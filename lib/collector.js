// Orchestrates detection, upstream fetches, history storage and the view the
// panel renders. All I/O is injected, so this file is unit-testable.
import { mergePackages, normalizePackages, normalizePackageEntry, toNumber } from './stats.js'
import {
  readRecords as defaultReadRecords,
  appendRecord as defaultAppendRecord,
  readTracked as defaultReadTracked,
  writeTracked as defaultWriteTracked,
  addTracked,
  removeTracked,
  normalizeTrackedList,
} from './store.js'
import {
  githubRepo as defaultGithubRepo,
  githubTraffic as defaultGithubTraffic,
  npmDownloads as defaultNpmDownloads,
} from './sources.js'

const DEFAULT_REFRESH_MINUTES = 30
const DETECT_CACHE_MS = 10 * 60000

function noTracked() {
  return []
}

/**
 * Why is the panel empty? Pure so the panel's explanation can be unit-tested.
 * Codes are localized client-side: detectDisabled / detectUnavailable /
 * detectFailed / noProfile / noCandidates / notTracked / trackedOnly.
 */
export function emptyReasonOf(options = {}) {
  const packages = Array.isArray(options.packages) ? options.packages : []
  if (packages.length > 0) return null
  const tracked = Array.isArray(options.tracked) ? options.tracked : []
  if (tracked.length > 0) return { code: 'trackedOnly' }
  if (options.detect !== true) return { code: 'detectDisabled' }
  if (typeof options.detectPackages !== 'function') return { code: 'detectUnavailable' }
  if (options.detectError) return { code: 'detectFailed', message: String(options.detectError) }
  const diagnostics = options.diagnostics && typeof options.diagnostics === 'object' ? options.diagnostics : {}
  const profiles = Array.isArray(diagnostics.profiles) ? diagnostics.profiles : []
  if (profiles.length === 0) return { code: 'noProfile' }
  const detected = Array.isArray(options.detected) ? options.detected : []
  if (detected.length > 0) return { code: 'notTracked', count: detected.length }
  return { code: 'noCandidates', profiles: profiles.length }
}

export class Collector {
  constructor(options = {}) {
    this.packages = normalizePackages(options.packages)
    this.detect = options.detect === true
    this.detectPackages = typeof options.detectPackages === 'function' ? options.detectPackages : null
    // Read-only scan used only to populate the empty state's one-click list when
    // auto-counting is off. It never adds rows to the stats on its own.
    this.discoverPackages = typeof options.discoverPackages === 'function' ? options.discoverPackages : null
    this.diagnostics = typeof options.diagnostics === 'function' ? options.diagnostics : null
    this.historyFile = options.historyFile
    this.trackedFile = options.trackedFile ?? null
    this.refreshMs = Math.max(1, Number(options.refreshMinutes) || DEFAULT_REFRESH_MINUTES) * 60000
    this.now = options.now ?? Date.now
    this.npmDownloads = options.npmDownloads ?? defaultNpmDownloads
    this.githubRepo = options.githubRepo ?? defaultGithubRepo
    this.githubTraffic = options.githubTraffic ?? defaultGithubTraffic
    this.readRecords = options.readRecords ?? defaultReadRecords
    this.appendRecord = options.appendRecord ?? defaultAppendRecord
    this.readTracked = options.readTracked ?? (this.trackedFile ? defaultReadTracked : noTracked)
    this.writeTracked = options.writeTracked ?? (this.trackedFile ? defaultWriteTracked : null)
    this.sourceOptions = options.sourceOptions ?? {}
    this.refreshing = null
    this.lastRefreshAt = 0
    this.errors = {}
    this.errorDetails = {}
    this.detectedAt = 0
    this.detectedCandidates = []
    this.detectError = null
    this.detecting = null
    this.trackedCache = null
    this.resolvedCache = null
  }

  /** Manual list first, then explicit config; auto-detection fills the rest. */
  async resolvePackages() {
    if (this.resolvedCache) return this.resolvedCache
    const tracked = await this.loadTracked()
    const configured = normalizePackages(this.packages)
    let detected = []
    // An explicit config is authoritative; otherwise merge tracked rows with
    // auto-detection so the candidate buttons keep working after one track.
    if (configured.length === 0 && this.detect && typeof this.detectPackages === 'function') {
      await this.runDetection()
      detected = this.detectedPackages()
    }
    const merged = mergePackages(tracked, configured, detected)
    this.resolvedCache = merged
    return merged
  }

  async runDetection() {
    if (this.detecting) return this.detecting
    if (this.detectedAt && this.now() - this.detectedAt < DETECT_CACHE_MS) return this.detectedCandidates
    this.detecting = (async () => {
      try {
        const candidates = await this.detectPackages()
        this.detectedCandidates = Array.isArray(candidates) ? candidates : []
        this.detectedAt = this.now()
        this.detectError = null
      } catch (error) {
        this.detectError = String(error?.message ?? error)
        this.detectedCandidates = []
        this.detectedAt = this.now()
      }
      return this.detectedCandidates
    })().finally(() => {
      this.detecting = null
    })
    return this.detecting
  }

  async runDiscovery() {
    if (this.detecting) return this.detecting
    if (this.detectedAt && this.now() - this.detectedAt < DETECT_CACHE_MS) return this.detectedCandidates
    this.detecting = (async () => {
      try {
        const candidates = await this.discoverPackages()
        this.detectedCandidates = Array.isArray(candidates) ? candidates : []
        this.detectedAt = this.now()
        this.detectError = null
      } catch (error) {
        this.detectError = String(error?.message ?? error)
        this.detectedCandidates = []
        this.detectedAt = this.now()
      }
      return this.detectedCandidates
    })().finally(() => {
      this.detecting = null
    })
    return this.detecting
  }

  /** Detected candidates are `{name, version, dir, repository}`; map to stats rows. */
  detectedPackages() {
    return normalizePackages(
      (this.detectedCandidates ?? []).map((candidate) => ({
        npm: candidate?.npm ?? candidate?.name ?? null,
        github: candidate?.github ?? candidate?.repository ?? null,
      })),
    )
  }

  async loadTracked(force = false) {
    if (!force && this.trackedCache) return this.trackedCache
    let rows = []
    try {
      rows = await this.readTracked(this.trackedFile)
    } catch (error) {
      this.errors.tracked = String(error?.message ?? error)
      rows = []
    }
    this.trackedCache = normalizeTrackedList(rows)
    return this.trackedCache
  }

  async readDiagnostics() {
    if (typeof this.diagnostics !== 'function') return {}
    try {
      const info = await this.diagnostics()
      return info && typeof info === 'object' ? info : {}
    } catch (error) {
      return { error: String(error?.message ?? error) }
    }
  }

  /** Add a stats object (npm name and/or GitHub slug) and persist it. */
  async track(input) {
    const row = normalizePackageEntry(input)
    if (!row) throw new Error('a stats object needs an npm package name or a GitHub owner/repo')
    if (typeof this.writeTracked !== 'function') throw new Error('tracking is unavailable: no tracked file is configured')
    const current = await this.loadTracked(true)
    const { items, added } = addTracked(current, row, this.now())
    await this.writeTracked(this.trackedFile, items)
    this.trackedCache = normalizeTrackedList(items)
    this.resolvedCache = null
    return { added, item: row, tracked: this.trackedCache.map(({ npm, github }) => ({ npm, github })) }
  }

  /** Stop tracking a manually added object; auto-detected rows stay auto. */
  async untrack(input) {
    const row = normalizePackageEntry(input)
    if (!row) throw new Error('a stats object needs an npm package name or a GitHub owner/repo')
    if (typeof this.writeTracked !== 'function') throw new Error('tracking is unavailable: no tracked file is configured')
    const current = await this.loadTracked(true)
    const { items, removed } = removeTracked(current, row)
    if (removed) await this.writeTracked(this.trackedFile, items)
    this.trackedCache = normalizeTrackedList(items)
    this.resolvedCache = null
    return { removed, tracked: this.trackedCache.map(({ npm, github }) => ({ npm, github })) }
  }

  /** Never start a second refresh; return the in-flight one instead. */
  maybeRefresh() {
    if (this.refreshing) return this.refreshing
    if (this.lastRefreshAt && this.now() - this.lastRefreshAt < this.refreshMs) return null
    this.refreshing = this.refresh().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  /** Keep the string form for compatibility and a structured form for the panel. */
  recordError(source, error) {
    const message = String(error?.message ?? error)
    this.errors[source] = message
    this.errorDetails[source] = {
      code: error?.code ?? null,
      kind: error?.kind ?? null,
      status: error?.status ?? null,
      hint: typeof error?.hint === 'string' ? error.hint : null,
      commands: Array.isArray(error?.commands) ? error.commands.slice(0, 3) : [],
      message,
    }
  }

  async refresh() {
    this.errors = {}
    this.errorDetails = {}
    const packages = await this.resolvePackages()
    const ts = this.now()
    for (const row of packages) {
      if (row.npm) {
        try {
          const downloads = await this.npmDownloads(row.npm, this.sourceOptions)
          await this.appendRecord(this.historyFile, {
            ts,
            kind: 'npm',
            key: row.npm,
            week: downloads?.week ?? null,
            month: downloads?.month ?? null,
          })
        } catch (error) {
          this.recordError('npm', error)
        }
      }
      if (row.github) {
        try {
          const repo = await this.githubRepo(row.github, this.sourceOptions)
          if (repo) {
            await this.appendRecord(this.historyFile, {
              ts,
              kind: 'github',
              key: row.github,
              stars: repo.stars,
              forks: repo.forks,
              issues: repo.openIssues,
            })
          }
        } catch (error) {
          this.recordError('github', error)
        }
        try {
          const traffic = await this.githubTraffic(row.github, this.sourceOptions)
          if (traffic?.views) {
            await this.appendRecord(this.historyFile, {
              ts,
              kind: 'traffic',
              key: row.github,
              views: traffic.views.count,
              uniques: traffic.views.uniques,
              clones: traffic.clones?.count ?? null,
            })
          }
        } catch (error) {
          this.recordError('traffic', error)
        }
      }
    }
    this.lastRefreshAt = ts
    if (this.detectError) this.errors.detect = this.detectError
    return { ts, packages }
  }

  async snapshot() {
    // Kick a refresh when the data is stale, but do not make the panel wait on
    // the network: the next poll picks the result up.
    const pending = this.maybeRefresh()
    if (pending) pending.catch(() => {})
    // An expired detection cache also invalidates the merged row cache.
    if (this.detect && this.detectedAt && this.now() - this.detectedAt >= DETECT_CACHE_MS) {
      this.resolvedCache = null
    }

    const packages = await this.resolvePackages()
    // Read history before any other await: the panel must render the previous
    // samples, not a refresh this same snapshot kicked off.
    const records = await this.readRecords(this.historyFile, { limit: 5000 })
    const tracked = await this.loadTracked()
    let detected = this.detectedCandidates ?? []
    const diagnostics = await this.readDiagnostics()
    // Auto-counting is off but the panel is empty: still offer what is installed
    // locally, so the empty state has one-click actions instead of just a reason.
    if (packages.length === 0 && detected.length === 0 && this.detect === false && typeof this.discoverPackages === 'function') {
      await this.runDiscovery()
      detected = this.detectedCandidates ?? []
    }
    const series = (match, field) =>
      records
        .filter((record) => record.kind === match.kind && record.key === match.key && toNumber(record[field]) !== null)
        .map((record) => ({ t: Number(record.ts), v: toNumber(record[field]) }))
        .sort((a, b) => a.t - b.t)
        .slice(-60)

    const trackedNpm = new Set(tracked.filter((row) => row.npm).map((row) => row.npm.toLowerCase()))
    const trackedGithub = new Set(tracked.filter((row) => row.github).map((row) => row.github.toLowerCase()))
    const detectedNpm = new Set(detected.filter((row) => row.name).map((row) => row.name.toLowerCase()))
    const detectedGithub = new Set(detected.filter((row) => row.repository).map((row) => row.repository.toLowerCase()))

    const rows = packages.map((row) => ({
      npm: row.npm,
      github: row.github,
      manual: Boolean(
        (row.npm && trackedNpm.has(row.npm.toLowerCase())) || (row.github && trackedGithub.has(row.github.toLowerCase())),
      ),
      auto: Boolean(
        (row.npm && detectedNpm.has(row.npm.toLowerCase())) || (row.github && detectedGithub.has(row.github.toLowerCase())),
      ),
      npmWeek: row.npm ? series({ kind: 'npm', key: row.npm }, 'week') : [],
      npmMonth: row.npm ? series({ kind: 'npm', key: row.npm }, 'month') : [],
      stars: row.github ? series({ kind: 'github', key: row.github }, 'stars') : [],
      forks: row.github ? series({ kind: 'github', key: row.github }, 'forks') : [],
      views: row.github ? series({ kind: 'traffic', key: row.github }, 'views') : [],
      uniques: row.github ? series({ kind: 'traffic', key: row.github }, 'uniques') : [],
    }))

    const candidates = (this.detectedCandidates ?? [])
      .filter((candidate) => candidate && (candidate.name || candidate.npm || candidate.github))
      .map((candidate) => {
        const npm = candidate.npm ?? candidate.name ?? null
        const github = candidate.github ?? candidate.repository ?? null
        const isTracked =
          (npm && trackedNpm.has(String(npm).toLowerCase())) ||
          (github && trackedGithub.has(String(github).toLowerCase()))
        return {
          name: npm ?? github,
          npm,
          github,
          version: candidate.version ?? null,
          dir: candidate.dir ?? null,
          repository: github,
          tracked: Boolean(isTracked),
        }
      })
      .filter((candidate) => !candidate.tracked)
      .slice(0, 50)

    return {
      now: this.now(),
      historyFile: this.historyFile,
      trackedFile: this.trackedFile,
      refreshMinutes: Math.round(this.refreshMs / 60000),
      lastRefreshAt: this.lastRefreshAt,
      refreshing: this.refreshing !== null,
      errors: { ...this.errors, ...(this.detectError ? { detect: this.detectError } : {}) },
      errorDetails: { ...this.errorDetails },
      diagnostics,
      emptyReason: emptyReasonOf({
        packages: rows,
        tracked,
        detected: this.detectedCandidates,
        detect: this.detect,
        detectPackages: this.detectPackages,
        detectError: this.detectError,
        diagnostics,
      }),
      tracked: tracked.map((row) => ({ npm: row.npm, github: row.github })),
      candidates,
      packages: rows,
    }
  }
}
