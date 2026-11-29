// Orchestrates detection, upstream fetches, history storage and the view the
// panel renders. All I/O is injected, so this file is unit-testable.
import { normalizePackages, toNumber } from './stats.js'
import { readRecords as defaultReadRecords, appendRecord as defaultAppendRecord } from './store.js'
import {
  githubRepo as defaultGithubRepo,
  githubTraffic as defaultGithubTraffic,
  npmDownloads as defaultNpmDownloads,
} from './sources.js'

const DEFAULT_REFRESH_MINUTES = 30

export class Collector {
  constructor(options = {}) {
    this.packages = normalizePackages(options.packages)
    this.detect = options.detect === true
    this.detectPackages = typeof options.detectPackages === 'function' ? options.detectPackages : null
    this.historyFile = options.historyFile
    this.refreshMs = Math.max(1, Number(options.refreshMinutes) || DEFAULT_REFRESH_MINUTES) * 60000
    this.now = options.now ?? Date.now
    this.npmDownloads = options.npmDownloads ?? defaultNpmDownloads
    this.githubRepo = options.githubRepo ?? defaultGithubRepo
    this.githubTraffic = options.githubTraffic ?? defaultGithubTraffic
    this.readRecords = options.readRecords ?? defaultReadRecords
    this.appendRecord = options.appendRecord ?? defaultAppendRecord
    this.sourceOptions = options.sourceOptions ?? {}
    this.refreshing = null
    this.lastRefreshAt = 0
    this.errors = {}
    this.detectedAt = 0
  }

  async resolvePackages() {
    if (this.packages.length > 0) return this.packages
    if (!this.detect || typeof this.detectPackages !== 'function') return []
    if (this.detectedAt && this.now() - this.detectedAt < 10 * 60000) return this.packages
    try {
      const detected = normalizePackages(await this.detectPackages())
      this.detectedAt = this.now()
      if (detected.length > 0) this.packages = detected
    } catch (error) {
      this.errors.detect = String(error?.message ?? error)
    }
    return this.packages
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

  async refresh() {
    const packages = await this.resolvePackages()
    const ts = this.now()
    this.errors = {}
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
          this.errors.npm = String(error?.message ?? error)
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
          this.errors.github = String(error?.message ?? error)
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
          this.errors.traffic = String(error?.message ?? error)
        }
      }
    }
    this.lastRefreshAt = ts
    return { ts, packages }
  }

  async snapshot() {
    // Kick a refresh when the data is stale, but do not make the panel wait on
    // the network: the next poll picks the result up.
    const pending = this.maybeRefresh()
    if (pending) pending.catch(() => {})

    const packages = await this.resolvePackages()
    const records = await this.readRecords(this.historyFile, { limit: 5000 })
    const series = (match, field) =>
      records
        .filter((record) => record.kind === match.kind && record.key === match.key && toNumber(record[field]) !== null)
        .map((record) => ({ t: Number(record.ts), v: toNumber(record[field]) }))
        .sort((a, b) => a.t - b.t)
        .slice(-60)

    return {
      now: this.now(),
      historyFile: this.historyFile,
      refreshMinutes: Math.round(this.refreshMs / 60000),
      lastRefreshAt: this.lastRefreshAt,
      refreshing: this.refreshing !== null,
      errors: { ...this.errors },
      packages: packages.map((row) => ({
        npm: row.npm,
        github: row.github,
        npmWeek: row.npm ? series({ kind: 'npm', key: row.npm }, 'week') : [],
        npmMonth: row.npm ? series({ kind: 'npm', key: row.npm }, 'month') : [],
        stars: row.github ? series({ kind: 'github', key: row.github }, 'stars') : [],
        forks: row.github ? series({ kind: 'github', key: row.github }, 'forks') : [],
        views: row.github ? series({ kind: 'traffic', key: row.github }, 'views') : [],
        uniques: row.github ? series({ kind: 'traffic', key: row.github }, 'uniques') : [],
      })),
    }
  }
}
