// Host shell: binds the collector to Cordis and exposes `repoStats` over RPC.
//
// No GitHub token is stored or configured. Repo and traffic reads go through the
// user's existing `gh` CLI login when it is available, and fall back to the
// anonymous public API (stars only, no traffic) otherwise.
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { Collector } from './collector.js'
import { detectPackages } from './detect.js'
import { makeGhRunner } from './sources.js'

const DATA_DIR = path.join(homedir(), '.dsh', 'repo-stats')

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

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

function ghExec(file, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: options.timeoutMs ?? 20000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      },
    )
  })
}

function profileDirectory() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  if (process.env.DSH_PROFILE) return path.join(homedir(), '.dsh', 'profiles', process.env.DSH_PROFILE)
  return null
}

/** Which of the installed dsh-* packages are published repos of the user's own. */
async function detectInstalled() {
  const dir = profileDirectory()
  if (!dir) return []
  const manifest = await readJsonFile(path.join(dir, 'package.json'))
  const dependencies = Object.keys({ ...(manifest?.dependencies ?? {}), ...(manifest?.devDependencies ?? {}) })
  return detectPackages({
    dependencies,
    readPackageJson: (name) => readJsonFile(path.join(dir, 'node_modules', name, 'package.json')),
  })
}

export class RepoStatsRemoteService extends TypertRemoteService {
  static inject = []

  constructor(ctx, config = {}) {
    super(ctx, 'repoStats')
    this.collector = new Collector({
      packages: config.packages,
      detect: config.detect !== false,
      detectPackages: detectInstalled,
      historyFile: path.join(DATA_DIR, 'history.jsonl'),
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
}

for (const method of ['snapshot', 'refresh']) markRemoteMethod(RepoStatsRemoteService, method)
