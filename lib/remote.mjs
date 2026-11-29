// Host shell: binds the collector to Cordis and exposes `repoStats` over RPC.
//
// No GitHub token is stored or configured. Repo and traffic reads go through the
// user's existing `gh` CLI login when it is available, and fall back to the
// anonymous public API (stars only, no traffic) otherwise.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Collector } from './collector.js'
import { detectCandidates } from './detect.js'
import { makeGhRunner } from './sources.js'

const DSH_HOME = process.env.DSH_HOME ? path.resolve(process.env.DSH_HOME) : path.join(homedir(), '.dsh')
const DATA_DIR = path.join(DSH_HOME, 'repo-stats')

function markRemoteMethod(serviceClass, method, exportName = method) {
  const instance = Object.create(serviceClass.prototype)
  const decorate = Remote(exportName)
  decorate(undefined, {
    kind: 'method',
    name: method,
    static: false,
    private: false,
    addInitializer(fn) {
      fn.call(instance)
    },
  })
}

/**
 * Run `gh`. The env object comes from makeGhRunner, which strips proxy variables
 * before spawning the child; without passing it here the child would inherit the
 * dead proxy from the Host process.
 */
function ghExec(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      {
        timeout: options.timeoutMs ?? 20000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        ...(options.env ? { env: options.env } : {}),
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        const errorCode = error && typeof error.code === 'string' ? error.code : null
        resolve({
          code,
          stdout: String(stdout ?? ''),
          // A missing binary has an empty stderr but an ENOENT code/message.
          stderr: String(stderr ?? '') || (error && String(error.message || '')) || '',
          errorCode,
        })
      },
    )
  })
}

/**
 * Locate the profile directory (or directories) to scan.
 *
 * The Host process does **not** get DSH_PROFILE_DIR — that variable is only
 * injected into child shells — so the original env-only check always returned
 * null here and auto-detection silently produced zero candidates. The launch
 * arguments carry the profile directory (`host.js <app.asar> <profileDir>
 * <resources>`), and when even those are absent we scan every existing profile
 * as a fallback. All of this is read-only.
 */
export function resolveProfileInfo(options = {}) {
  const env = options.env ?? process.env
  const argv = options.argv ?? process.argv
  const home = env.DSH_HOME ? path.resolve(env.DSH_HOME) : path.join(homedir(), '.dsh')
  const root = path.join(home, 'profiles')
  const hasManifest = (dir) => {
    try {
      return existsSync(path.join(dir, 'package.json'))
    } catch {
      return false
    }
  }

  const candidates = []
  const add = (dir, via) => {
    if (typeof dir !== 'string' || !dir.trim()) return
    const resolved = path.resolve(dir.trim())
    if (candidates.some((candidate) => candidate.dir.toLowerCase() === resolved.toLowerCase())) return
    candidates.push({ dir: resolved, via })
  }

  if (options.profileDir) add(options.profileDir, 'config.profileDir')
  if (env.DSH_PROFILE_DIR) add(env.DSH_PROFILE_DIR, 'env.DSH_PROFILE_DIR')
  if (candidates.length === 0 && env.DSH_PROFILE) add(path.join(root, env.DSH_PROFILE), 'env.DSH_PROFILE')
  if (candidates.length === 0) {
    for (const raw of argv ?? []) {
      const match = /[\\/]profiles[\\/]([^\\/]+)[\\/]?$/.exec(String(raw))
      if (!match) continue
      add(raw, 'process.argv')
      break
    }
  }

  const resolved = candidates.filter((candidate) => hasManifest(candidate.dir))
  if (resolved.length > 0) return { root, candidates: resolved, scannedAllProfiles: false }

  const scanned = []
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'node_modules') continue
      const dir = path.join(root, entry.name)
      if (hasManifest(dir)) scanned.push({ dir, via: 'profiles scan' })
    }
  } catch {
    // No profiles root: the diagnosis reports zero profiles and the panel says so.
  }
  return { root, candidates: scanned, scannedAllProfiles: true }
}

function detectOptions(config = {}) {
  return { profileDir: config.profileDir, env: process.env, argv: process.argv }
}

/** Which installed/linked DSH packages are the user's own candidates. */
async function detectInstalled(config = {}) {
  const info = resolveProfileInfo(detectOptions(config))
  return detectCandidates({ profileDirs: info.candidates.map((candidate) => candidate.dir) })
}

/** The scan facts the panel needs to explain an empty state. */
function diagnose(config = {}) {
  const info = resolveProfileInfo(detectOptions(config))
  return {
    root: info.root,
    profiles: info.candidates.map((candidate) => candidate.dir),
    via: [...new Set(info.candidates.map((candidate) => candidate.via))],
    scannedAllProfiles: info.scannedAllProfiles,
    trackedFile: path.join(DATA_DIR, 'tracked.json'),
  }
}

function trackInput(npmOrInput, github) {
  if (npmOrInput && typeof npmOrInput === 'object') {
    return { npm: npmOrInput.npm, github: npmOrInput.github ?? npmOrInput.repo }
  }
  return { npm: npmOrInput, github }
}

export class RepoStatsRemoteService extends TypertRemoteService {
  static inject = []

  constructor(ctx, config = {}) {
    super(ctx, 'repoStats')
    this.config = config
    this.collector = new Collector({
      packages: config.packages,
      detect: config.detect !== false,
      detectPackages: () => detectInstalled(config),
      discoverPackages: () => detectInstalled(config),
      diagnostics: () => diagnose(config),
      historyFile: path.join(DATA_DIR, 'history.jsonl'),
      trackedFile: path.join(DATA_DIR, 'tracked.json'),
      refreshMinutes: config.refreshMinutes,
      sourceOptions: { gh: makeGhRunner(ghExec) },
      now: Date.now,
    })
  }

  /** One render's worth of data; may include a stale-before-refresh kick. */
  snapshot() {
    return this.collector.snapshot()
  }

  /** Force a refetch, bypassing the refresh window. */
  refresh() {
    if (this.collector.refreshing) return this.collector.refreshing
    this.collector.lastRefreshAt = 0
    return this.collector.refresh()
  }

  /**
   * Add a stats object: an npm package name, a GitHub `owner/repo`, or both.
   * Persisted to ~/.dsh/repo-stats/tracked.json, so it survives restarts.
   */
  track(npmOrInput, github) {
    return this.collector.track(trackInput(npmOrInput, github))
  }

  /** Remove a manually tracked stats object (auto-detected rows stay auto). */
  untrack(npmOrInput, github) {
    return this.collector.untrack(trackInput(npmOrInput, github))
  }
}

for (const method of ['snapshot', 'refresh', 'track', 'untrack']) markRemoteMethod(RepoStatsRemoteService, method)
