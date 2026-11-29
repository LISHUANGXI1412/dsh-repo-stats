// Upstream access. Every network or process dependency is injected, so the
// collector can be tested with fakes and the host can decide what to provide.
//
// Network calls are deliberately direct: the Host process inherits
// HTTP(S)_PROXY from the desktop shell, and the local proxy kernel is reaped
// after 15 idle minutes. A proxy-aware HTTP client then fails with
// `proxyconnect ... ECONNREFUSED` even though direct connections work. So
// `fetchJson` uses node:https with `agent: false` and never reads proxy env, and
// the `gh` child process has proxy variables stripped as well.
import https from 'node:https'
import { parseGhRepo, parseNpmPoint, parseTraffic } from './stats.js'

const USER_AGENT = 'dsh-repo-stats/0.1.0'
const NPM_BASE = 'https://api.npmjs.org/downloads/point'
const GITHUB_API = 'https://api.github.com'
const GITHUB_NO_PROXY = 'api.github.com,github.com'
const DEFAULT_TIMEOUT_MS = 15000

/* ─────────────────────────────── errors ─────────────────────────────── */

function requestError(kind, code, message, extra = {}) {
  const error = new Error(message)
  error.kind = kind
  error.code = code
  Object.assign(error, extra)
  return error
}

export function timeoutError(timeoutMs) {
  return requestError('timeout', 'ETIMEDOUT', `timed out after ${timeoutMs}ms`)
}

/** Wrap a socket/DNS failure so the panel can say "network unreachable". */
export function networkError(cause) {
  const code = typeof cause?.code === 'string' ? cause.code : 'ENETWORK'
  const detail = cause?.message ? `: ${cause.message}` : ''
  return requestError('network', code, `network unreachable (${code})${detail}`, { cause })
}

/** Classify an already-emitted request error (timeout, DNS, refused, reset…). */
export function classifyRequestError(error) {
  if (error && (error.kind === 'timeout' || error.kind === 'network' || error.kind === 'invalid')) return error
  if (error && (error.code === 'ETIMEDOUT' || error.name === 'TimeoutError')) return timeoutError(undefined)
  if (error && /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE/i.test(String(error.code))) {
    return networkError(error)
  }
  return networkError(error)
}

/** HTTP 401/403/404/other, with a message that names the class explicitly. */
export function httpError(status, json) {
  const code = Number(status) || 0
  const detail = String((json && (json.message || json.error || json.error_description)) || '')
  const label =
    code === 401 ? 'HTTP 401 unauthorized' : code === 403 ? 'HTTP 403 forbidden' : code === 404 ? 'HTTP 404 not found' : `HTTP ${code}`
  const kind = code === 401 ? 'auth' : code === 403 ? 'forbidden' : code === 404 ? 'not-found' : 'http'
  return requestError(kind, `HTTP_${code}`, `${label}${detail ? `: ${detail}` : ''}`, { status: code })
}

/* ───────────────────────────── direct HTTPS ───────────────────────────── */

/**
 * A direct HTTPS request with a hard timeout. The https module is injectable so
 * the timeout/401/network paths can be unit-tested without real sockets.
 */
export function createDirectRequest(httpsModule = https) {
  return function directRequest(options = {}) {
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
    return new Promise((resolve, reject) => {
      let settled = false
      let timer = null
      const settle = (fn, value) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        fn(value)
      }

      let target
      try {
        target = new URL(options.url)
      } catch {
        settle(reject, requestError('invalid', 'EINVALIDURL', `invalid URL: ${String(options.url)}`))
        return
      }

      let request
      try {
        request = httpsModule.request(
          {
            method: options.method || 'GET',
            hostname: target.hostname,
            port: target.port || 443,
            path: `${target.pathname}${target.search}`,
            headers: options.headers ?? {},
            // Direct socket: no shared agent, no environment proxy.
            agent: false,
          },
          (response) => {
            const chunks = []
            response.on('data', (chunk) => {
              chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
            })
            response.on('end', () => {
              settle(resolve, {
                status: response.statusCode,
                statusText: response.statusMessage,
                headers: response.headers ?? {},
                body: Buffer.concat(chunks).toString('utf8'),
              })
            })
            response.on('error', (error) => settle(reject, classifyRequestError(error)))
          },
        )
      } catch (error) {
        settle(reject, classifyRequestError(error))
        return
      }

      if (request && typeof request.setTimeout === 'function') {
        request.setTimeout(timeoutMs, () => {
          const error = timeoutError(timeoutMs)
          try {
            request.destroy?.(error)
          } catch {
            // The destroy may already have rejected through `error`; settle guards it.
          }
          settle(reject, error)
        })
      }
      request.on('error', (error) => settle(reject, classifyRequestError(error)))
      request.end()
    })
  }
}

const defaultDirectRequest = createDirectRequest()

/** GET JSON over a direct connection; throws timeout/network/HTTP-classed errors. */
export async function fetchJson(url, options = {}) {
  const request = options.request ?? defaultDirectRequest
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
  const headers = { 'user-agent': USER_AGENT, accept: 'application/json', ...(options.headers ?? {}) }

  let response
  try {
    response = await request({ url, headers, timeoutMs })
  } catch (error) {
    throw classifyRequestError(error)
  }

  const status = Number(response?.status) || 0
  const text = String(response?.body ?? '')
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  if (status < 200 || status >= 300) throw httpError(status, json)
  return json
}

/** npm exposes only fixed windows; there is no daily series through this API. */
export async function npmDownloads(name, options = {}) {
  if (!name) throw new Error('missing npm package name')
  const encoded = encodeURIComponent(name)
  const [week, month] = await Promise.all([
    fetchJson(`${NPM_BASE}/last-week/${encoded}`, options),
    fetchJson(`${NPM_BASE}/last-month/${encoded}`, options),
  ])
  return { week: parseNpmPoint(week), month: parseNpmPoint(month) }
}

/* ─────────────────────────────── gh CLI ─────────────────────────────── */

const GH_ERROR_CODES = {
  'gh-not-installed': 'GH_NOT_INSTALLED',
  'gh-not-authenticated': 'GH_NOT_AUTHENTICATED',
  'gh-forbidden': 'GH_FORBIDDEN',
  'gh-proxy': 'GH_PROXY',
  'gh-bad-response': 'GH_BAD_RESPONSE',
  'gh-unknown': 'GH_UNKNOWN',
}

/** Actionable hints and commands shown by the panel for each gh failure kind. */
export const GH_HINTS = {
  'gh-not-installed': 'Install the GitHub CLI, then run `gh auth login`.',
  'gh-not-authenticated': 'Log in with `gh auth login`, then verify with `gh auth status`.',
  'gh-forbidden': 'Traffic needs push access to this repository. Run `gh auth status` and switch to an account with write access.',
  'gh-proxy': 'The GitHub CLI could not reach GitHub even after dropping proxy variables; check the network.',
  'gh-bad-response': 'The GitHub CLI returned something that was not JSON.',
  'gh-unknown': 'The GitHub CLI failed.',
}

export const GH_COMMANDS = {
  'gh-not-installed': ['winget install --id GitHub.cli', 'gh auth login'],
  'gh-not-authenticated': ['gh auth login', 'gh auth status'],
  'gh-forbidden': ['gh auth status'],
  'gh-proxy': ['gh api repos/{owner}/{repo}'],
  'gh-bad-response': [],
  'gh-unknown': [],
}

export function ghError(kind, message, extra = {}) {
  const mapped = GH_ERROR_CODES[kind] ?? 'GH_UNKNOWN'
  const error = requestError(kind, mapped, message, extra)
  error.hint = GH_HINTS[kind] ?? null
  error.commands = GH_COMMANDS[kind] ?? []
  return error
}

/**
 * Map `gh` output onto the three actionable traffic failures plus proxy/unknown.
 * 403 is checked before proxy wording so a permission error is never mistaken
 * for a connection error.
 */
export function classifyGhFailure(result = {}) {
  const text = [result.stderr, result.stdout, result.errorMessage, result.message]
    .filter((part) => typeof part === 'string' && part.trim())
    .join(' ')
    .trim()
  const errorCode = typeof result.errorCode === 'string' ? result.errorCode : null

  if (
    errorCode === 'ENOENT' ||
    /not recognized as an internal or external command|command not found|executable file not found|^gh: not found|spawn gh ENOENT/i.test(
      text,
    )
  ) {
    return ghError('gh-not-installed', 'the GitHub CLI (gh) is not installed')
  }
  if (/HTTP 401|401 unauthorized|authentication required|gh auth login|not logged in|no oauth token|to get started with github cli/i.test(text)) {
    return ghError('gh-not-authenticated', text || 'the GitHub CLI is not logged in')
  }
  if (/HTTP 403|403 forbidden|resource not accessible|forbidden|must have push access|write access|permission/i.test(text)) {
    return ghError('gh-forbidden', text || 'this account has no push access to the repository')
  }
  if (/proxyconnect|connectex|ECONNREFUSED|dial tcp .*: connect|proxy/i.test(text)) {
    return ghError('gh-proxy', text || 'the GitHub CLI failed to connect')
  }
  if (result.code !== 0 && result.code !== undefined && result.code !== null) {
    return ghError('gh-unknown', text || `gh exited with code ${result.code}`)
  }
  return ghError('gh-unknown', text || 'the GitHub CLI failed')
}

/** Proxy variables are removed and GitHub hosts are pinned to a direct route. */
export function sanitizeProxyEnv(env = process.env) {
  const next = {}
  for (const [key, value] of Object.entries(env ?? {})) {
    if (/^(https?_proxy|all_proxy|no_proxy)$/i.test(key)) continue
    next[key] = value
  }
  const existingNoProxy = env?.NO_PROXY ?? env?.no_proxy ?? ''
  const merged = [existingNoProxy, GITHUB_NO_PROXY].filter(Boolean).join(',')
  next.NO_PROXY = merged
  next.no_proxy = merged
  return next
}

/**
 * Wrap `gh` CLI into a minimal runner. Using gh means the panel never stores a
 * GitHub token: it borrows the user's existing CLI login, and traffic endpoints
 * (which require push access) work without extra configuration.
 *
 * The child gets a proxy-free environment. If it still fails with a proxy-style
 * connection error, it is retried once (also proxy-free) before surfacing an
 * actionable failure.
 */
export function makeGhRunner(execFileImpl, options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000
  const baseEnv = options.env ?? process.env
  return async function gh(args) {
    if (typeof execFileImpl !== 'function') {
      throw ghError('gh-not-installed', 'the GitHub CLI (gh) is not available')
    }
    const commandArgs = ['api', ...args]
    const env = sanitizeProxyEnv(baseEnv)
    let lastFailure = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await execFileImpl('gh', commandArgs, { timeoutMs, env })
      if (result && result.code === 0) {
        const text = String(result.stdout ?? '').trim()
        if (!text) return null
        try {
          return JSON.parse(text)
        } catch {
          throw ghError('gh-bad-response', 'the GitHub CLI returned invalid JSON')
        }
      }
      const failure = classifyGhFailure(result)
      lastFailure = failure
      if (attempt === 0 && failure.kind === 'gh-proxy') continue
      throw failure
    }
    throw lastFailure ?? ghError('gh-unknown', 'the GitHub CLI failed')
  }
}

export async function githubRepo(slug, options = {}) {
  if (!slug) throw new Error('missing repository slug')
  if (typeof options.gh === 'function') {
    try {
      return parseGhRepo(await options.gh([`repos/${slug}`]))
    } catch {
      // Fall through to the anonymous endpoint; a missing gh login is not fatal.
    }
  }
  return parseGhRepo(await fetchJson(`${GITHUB_API}/repos/${slug}`, options))
}

/** Views and clones are 14-day rolling windows and require push access. */
export async function githubTraffic(slug, options = {}) {
  if (typeof options.gh !== 'function') return null
  const [views, clones] = await Promise.all([
    options.gh([`repos/${slug}/traffic/views`, '-H', 'Accept: application/vnd.github+json']),
    options.gh([`repos/${slug}/traffic/clones`, '-H', 'Accept: application/vnd.github+json']),
  ])
  return { views: parseTraffic(views), clones: parseTraffic(clones) }
}
