// Upstream access. Every network or process dependency is injected, so the
// collector can be tested with fakes and the host can decide what to provide.
import { parseGhRepo, parseNpmPoint, parseTraffic } from './stats.js'

const USER_AGENT = 'dsh-repo-stats/0.1.0'
const NPM_BASE = 'https://api.npmjs.org/downloads/point'
const GITHUB_API = 'https://api.github.com'

export async function fetchJson(url, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') throw new Error('no fetch implementation is available')
  const timeoutMs = options.timeoutMs ?? 15000
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...(options.headers ?? {}) },
      signal: controller.signal,
    })
    const text = typeof response.text === 'function' ? await response.text() : ''
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      json = null
    }
    if (!response.ok) {
      const detail = (json && (json.error || json.message)) || `HTTP ${response.status}`
      const error = new Error(String(detail))
      error.status = response.status
      throw error
    }
    return json
  } finally {
    clearTimeout(timer)
  }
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

/**
 * Wrap `gh` CLI into a minimal runner. Using gh means the panel never stores a
 * GitHub token: it borrows the user's existing CLI login, and traffic endpoints
 * (which require push access) work without extra configuration.
 */
export function makeGhRunner(execFileImpl, options = {}) {
  return async function gh(args) {
    if (typeof execFileImpl !== 'function') throw new Error('gh is not available')
    const result = await execFileImpl('gh', ['api', ...args], { timeoutMs: options.timeoutMs ?? 20000 })
    if (result.code !== 0) {
      throw new Error(String(result.stderr || '').trim() || `gh exited with code ${result.code}`)
    }
    const text = String(result.stdout || '').trim()
    return text ? JSON.parse(text) : null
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
