import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  GH_COMMANDS,
  GH_HINTS,
  classifyGhFailure,
  createDirectRequest,
  fetchJson,
  githubTraffic,
  makeGhRunner,
  npmDownloads,
  sanitizeProxyEnv,
} from '../lib/sources.js'
import { Collector } from '../lib/collector.js'

function fakeResponse(status, body, statusMessage = '') {
  const response = new EventEmitter()
  response.statusCode = status
  response.statusMessage = statusMessage
  response.headers = {}
  response.emitBody = function () {
    if (body !== undefined && body !== null) response.emit('data', body)
    response.emit('end')
  }
  return response
}

/**
 * Minimal stand-in for node:https. `behaviour(req, onResponse)` decides whether
 * to answer, emit a socket error, or stay silent (timeout).
 */
function fakeHttps(behaviour) {
  const module = {
    lastRequest: null,
    request(options, onResponse) {
      const request = new EventEmitter()
      request.options = options
      request.timeoutMs = null
      request.timeoutCallback = null
      request.destroyed = false
      request.setTimeout = function (ms, callback) {
        request.timeoutMs = ms
        request.timeoutCallback = callback
        return request
      }
      request.destroy = function (error) {
        request.destroyed = true
        if (error) request.emit('error', error)
      }
      request.end = function () {
        behaviour(request, onResponse)
      }
      module.lastRequest = request
      return request
    },
  }
  return module
}

test('sanitizeProxyEnv strips proxy variables and pins GitHub hosts direct', () => {
  const clean = sanitizeProxyEnv({
    PATH: '/bin',
    HTTP_PROXY: 'http://127.0.0.1:7897',
    HTTPS_PROXY: 'http://127.0.0.1:7897',
    ALL_PROXY: 'socks5://127.0.0.1:7897',
    no_proxy: 'localhost',
  })
  assert.equal(clean.HTTP_PROXY, undefined)
  assert.equal(clean.HTTPS_PROXY, undefined)
  assert.equal(clean.ALL_PROXY, undefined)
  assert.equal(clean.PATH, '/bin')
  assert.match(clean.NO_PROXY, /api\.github\.com/)
  assert.match(clean.NO_PROXY, /github\.com/)
  assert.match(clean.NO_PROXY, /localhost/)
  assert.equal(clean.no_proxy, clean.NO_PROXY)
})

test('createDirectRequest performs a 200 response over the fake https layer', async () => {
  const https = fakeHttps((request, onResponse) => {
    const response = fakeResponse(200, '{"ok":true}')
    onResponse(response)
    response.emitBody()
  })
  const body = await createDirectRequest(https)({ url: 'https://api.example.com/x?y=1', timeoutMs: 500 })
  assert.equal(body.status, 200)
  assert.equal(body.body, '{"ok":true}')
  assert.equal(https.lastRequest.options.agent, false)
  assert.equal(https.lastRequest.options.hostname, 'api.example.com')
  assert.equal(https.lastRequest.options.path, '/x?y=1')
})

test('fetchJson tags HTTP 401/403/404 with distinct codes and kinds', async () => {
  const respond = (status, json) => fakeHttps((request, onResponse) => {
    const response = fakeResponse(status, JSON.stringify(json))
    onResponse(response)
    response.emitBody()
  })
  const requestFor = (https) => (options) => createDirectRequest(https)(options)

  const unauthorized = await fetchJson('https://api.github.com/user', { request: requestFor(respond(401, { message: 'Bad credentials' })) }).catch(
    (error) => error,
  )
  assert.equal(unauthorized.code, 'HTTP_401')
  assert.equal(unauthorized.kind, 'auth')
  assert.equal(unauthorized.status, 401)
  assert.match(unauthorized.message, /401/)

  const forbidden = await fetchJson('https://api.github.com/repos/a/b', { request: requestFor(respond(403, { message: 'Forbidden' })) }).catch(
    (error) => error,
  )
  assert.equal(forbidden.code, 'HTTP_403')
  assert.equal(forbidden.kind, 'forbidden')

  const missing = await fetchJson('https://api.npmjs.org/downloads/point/last-week/nope', {
    request: requestFor(respond(404, { error: 'not found' })),
  }).catch((error) => error)
  assert.equal(missing.code, 'HTTP_404')
  assert.equal(missing.kind, 'not-found')
})

test('fetchJson classifies timeout and network failures separately', async () => {
  const timeoutHttps = fakeHttps(() => {
    // Stay silent; the timeout callback fires it.
  })
  const pending = fetchJson('https://api.npmjs.org/x', { request: createDirectRequest(timeoutHttps), timeoutMs: 50 })
  setTimeout(() => timeoutHttps.lastRequest.timeoutCallback(), 5)
  const timeout = await pending.catch((error) => error)
  assert.equal(timeout.kind, 'timeout')
  assert.equal(timeout.code, 'ETIMEDOUT')

  const refusedHttps = fakeHttps((request) => {
    request.emit('error', Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:7897'), { code: 'ECONNREFUSED' }))
  })
  const refused = await fetchJson('https://api.npmjs.org/x', { request: createDirectRequest(refusedHttps) }).catch((error) => error)
  assert.equal(refused.kind, 'network')
  assert.equal(refused.code, 'ECONNREFUSED')
  assert.match(refused.message, /network unreachable/)
})

test('fetchJson sends JSON headers and returns null for an unparsable body', async () => {
  let seenHeaders = null
  const https = fakeHttps((request, onResponse) => {
    seenHeaders = request.options.headers
    const response = fakeResponse(200, '<html>not json</html>')
    onResponse(response)
    response.emitBody()
  })
  const result = await fetchJson('https://api.example.com/x', { request: createDirectRequest(https) })
  assert.equal(result, null)
  assert.match(seenHeaders['user-agent'], /dsh-repo-stats/)
  assert.equal(seenHeaders.accept, 'application/json')
})

test('npmDownloads fetches both windows through the injected transport', async () => {
  const urls = []
  const request = async ({ url }) => {
    urls.push(url)
    return { status: 200, body: JSON.stringify({ downloads: url.includes('last-week') ? 10 : 40 }) }
  }
  const result = await npmDownloads('@scope/pkg', { request })
  assert.deepEqual(result, { week: 10, month: 40 })
  assert.equal(urls.length, 2)
  assert.ok(urls.every((url) => url.includes('%40scope%2Fpkg')))
})

test('classifyGhFailure separates missing CLI, login and push permission', () => {
  const missing = classifyGhFailure({ code: 1, stderr: '', errorCode: 'ENOENT' })
  assert.equal(missing.kind, 'gh-not-installed')
  assert.equal(missing.code, 'GH_NOT_INSTALLED')
  assert.ok(missing.hint.length > 0)
  assert.ok(missing.commands.length > 0)

  const login = classifyGhFailure({ code: 1, stderr: 'To get started with GitHub CLI, please run: gh auth login' })
  assert.equal(login.kind, 'gh-not-authenticated')
  assert.equal(login.code, 'GH_NOT_AUTHENTICATED')
  assert.ok(login.commands.includes('gh auth login'))

  const forbidden = classifyGhFailure({ code: 1, stderr: 'gh: Resource not accessible by integration (HTTP 403)' })
  assert.equal(forbidden.kind, 'gh-forbidden')
  assert.equal(forbidden.code, 'GH_FORBIDDEN')
  assert.match(forbidden.hint, /push access/i)
  assert.ok(forbidden.commands.includes('gh auth status'))

  // The three actionable hints exist for the panel to surface.
  for (const kind of ['gh-not-installed', 'gh-not-authenticated', 'gh-forbidden']) {
    assert.equal(typeof GH_HINTS[kind], 'string')
    assert.ok(Array.isArray(GH_COMMANDS[kind]))
  }
})

test('makeGhRunner strips proxy vars from the child environment and parses JSON', async () => {
  const calls = []
  const runner = makeGhRunner(async (file, args, options) => {
    calls.push({ file, args, env: options.env })
    return { code: 0, stdout: '{"stargazers_count":7}', stderr: '' }
  })
  const json = await runner(['repos/owner/repo'])
  assert.equal(json.stargazers_count, 7)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].file, 'gh')
  assert.deepEqual(calls[0].args, ['api', 'repos/owner/repo'])
  assert.equal(calls[0].env.HTTPS_PROXY, undefined)
  assert.equal(calls[0].env.HTTP_PROXY, undefined)
  assert.equal(calls[0].env.ALL_PROXY, undefined)
  assert.match(calls[0].env.NO_PROXY, /api\.github\.com/)
})

test('makeGhRunner retries once without a proxy after a proxyconnect failure', async () => {
  const calls = []
  const runner = makeGhRunner(
    async (file, args, options) => {
      calls.push(options.env)
      if (calls.length === 1) {
        return {
          code: 1,
          stdout: '',
          stderr:
            'Get "https://api.github.com/repos/a/b/traffic/views": proxyconnect tcp: dial tcp 127.0.0.1:7897: connectex: No connection could be made',
        }
      }
      return { code: 0, stdout: '{"count":3,"uniques":1}', stderr: '' }
    },
    { env: { HTTPS_PROXY: 'http://127.0.0.1:7897', PATH: '/bin' } },
  )
  const json = await runner(['repos/a/b/traffic/views'])
  assert.equal(json.count, 3)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].HTTPS_PROXY, undefined)
  assert.equal(calls[1].HTTPS_PROXY, undefined)
})

test('makeGhRunner does not retry a permission failure and surfaces gh-forbidden', async () => {
  let calls = 0
  const runner = makeGhRunner(async () => {
    calls += 1
    return { code: 1, stdout: '', stderr: 'gh: Resource not accessible by integration (HTTP 403)' }
  })
  const error = await runner(['repos/a/b/traffic/clones']).catch((failure) => failure)
  assert.equal(calls, 1)
  assert.equal(error.kind, 'gh-forbidden')
  assert.equal(error.code, 'GH_FORBIDDEN')
})

test('makeGhRunner reports a missing CLI without a real spawn', async () => {
  const runner = makeGhRunner(async () => ({ code: 1, stdout: '', stderr: '', errorCode: 'ENOENT' }))
  const error = await runner(['repos/a/b/traffic/views']).catch((failure) => failure)
  assert.equal(error.kind, 'gh-not-installed')
  assert.match(error.message, /not installed/)
})

test('makeGhRunner gives up after two proxy failures with an actionable error', async () => {
  let calls = 0
  const runner = makeGhRunner(async () => {
    calls += 1
    return { code: 1, stdout: '', stderr: 'proxyconnect tcp: dial tcp 127.0.0.1:7897: connectex refused' }
  })
  const error = await runner(['repos/a/b/traffic/views']).catch((failure) => failure)
  assert.equal(calls, 2)
  assert.equal(error.kind, 'gh-proxy')
  assert.match(error.message, /proxyconnect/)
})

test('githubTraffic propagates the actionable gh failure', async () => {
  const runner = makeGhRunner(async () => ({ code: 1, stdout: '', stderr: '(HTTP 403) Resource not accessible' }))
  const error = await githubTraffic('owner/repo', { gh: runner }).catch((failure) => failure)
  assert.equal(error.kind, 'gh-forbidden')
})

test('collector isolates per-source errors and records structured details', async () => {
  const records = []
  const collector = new Collector({
    packages: [{ npm: 'pkg-a', github: 'owner/repo-a' }],
    historyFile: 'history.jsonl',
    readRecords: async () => records.slice(),
    appendRecord: async (_file, record) => {
      records.push(record)
    },
    npmDownloads: async () => {
      const error = new Error('network unreachable (ECONNREFUSED)')
      error.kind = 'network'
      error.code = 'ECONNREFUSED'
      throw error
    },
    githubRepo: async () => ({ stars: 5, forks: 1, openIssues: 0 }),
    githubTraffic: async () => {
      const error = new Error('gh: Resource not accessible by integration (HTTP 403)')
      error.kind = 'gh-forbidden'
      error.code = 'GH_FORBIDDEN'
      error.hint = GH_HINTS['gh-forbidden']
      error.commands = GH_COMMANDS['gh-forbidden']
      throw error
    },
    now: () => 1_700_000_000_000,
  })
  await collector.refresh()
  const snapshot = await collector.snapshot()
  // npm and traffic failed independently; GitHub stars were still written.
  assert.match(snapshot.errors.npm, /network unreachable/)
  assert.equal(snapshot.errors.traffic, 'gh: Resource not accessible by integration (HTTP 403)')
  assert.equal(snapshot.errors.github, undefined)
  assert.equal(snapshot.errorDetails.npm.kind, 'network')
  assert.equal(snapshot.errorDetails.traffic.kind, 'gh-forbidden')
  assert.ok(snapshot.errorDetails.traffic.commands.includes('gh auth status'))
  assert.equal(snapshot.packages[0].stars.length, 1)
  assert.equal(snapshot.packages[0].views.length, 0)
})
