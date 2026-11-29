// Pure helpers for parsing upstream responses and turning stored samples into
// sparkline-friendly series. No clocks, no fs, no network: everything is passed in.

export function formatCount(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  if (abs < 1000) return String(Math.round(n))
  if (abs < 1e6) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k`
  if (abs < 1e9) return `${(n / 1e6).toFixed(1)}M`
  return `${(n / 1e9).toFixed(1)}B`
}

/** Growth between two samples; null when a percentage would be meaningless. */
export function percentChange(previous, current) {
  const a = Number(previous)
  const b = Number(current)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  if (a === 0) return b === 0 ? 0 : null
  return Number((((b - a) / a) * 100).toFixed(1))
}

export function summarizeSeries(points) {
  const values = (Array.isArray(points) ? points : [])
    .map((point) => (typeof point === 'number' ? point : Number(point?.value)))
    .filter((value) => Number.isFinite(value))
  if (values.length === 0) return { count: 0, last: null, first: null, delta: null, deltaPct: null, min: null, max: null }
  const first = values[0]
  const last = values[values.length - 1]
  return {
    count: values.length,
    last,
    first,
    delta: last - first,
    deltaPct: percentChange(first, last),
    min: Math.min(...values),
    max: Math.max(...values),
  }
}

/** Number(null) is 0, which would turn a missing sample into a fake zero. */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Sample points `{ t, value }` for one metric out of stored history records. */
export function buildTimeline(records, options = {}) {
  const { match, field, limit = 60 } = options
  const rows = (Array.isArray(records) ? records : [])
    .filter((record) => (typeof match === 'function' ? match(record) : true))
    .map((record) => ({ t: Number(record.ts) || 0, value: toNumber(record[field]) }))
    .filter((point) => point.value !== null)
    .sort((a, b) => a.t - b.t)
  return rows.slice(-limit)
}

/** Polygon points for an inline SVG sparkline, oldest first. */
export function sparkPoints(values, width = 96, height = 22) {
  const numbers = (Array.isArray(values) ? values : []).map(Number).filter((value) => Number.isFinite(value))
  if (numbers.length < 2) return ''
  const min = Math.min(...numbers)
  const max = Math.max(...numbers)
  const span = max - min
  const step = width / (numbers.length - 1)
  return numbers
    .map((value, index) => {
      const ratio = span === 0 ? 0.5 : (value - min) / span
      return `${(index * step).toFixed(1)},${(height - ratio * height).toFixed(1)}`
    })
    .join(' ')
}

/** Accept "owner/name", a github URL, or an object; return "owner/name" or null. */
export function normalizeRepo(value) {
  if (!value) return null
  if (typeof value === 'object' && value.owner && value.name) return `${value.owner}/${value.name}`
  const text = String(value).trim()
  const urlMatch = text.match(/github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i)
  const slug = urlMatch ? `${urlMatch[1]}/${urlMatch[2]}` : text
  const match = slug.match(/^([\w.-]+)\/([\w.-]+)$/)
  if (!match) return null
  return `${match[1]}/${match[2].replace(/\.git$/i, '')}`
}

export function parseNpmPoint(json) {
  const downloads = Number(json?.downloads)
  return Number.isFinite(downloads) ? downloads : null
}

export function parseGhRepo(json) {
  if (!json || typeof json !== 'object') return null
  const stars = Number(json.stargazers_count)
  if (!Number.isFinite(stars)) return null
  return {
    stars,
    forks: Number(json.forks_count) || 0,
    openIssues: Number(json.open_issues_count) || 0,
    watchers: Number(json.subscribers_count) || 0,
    pushedAt: typeof json.pushed_at === 'string' ? json.pushed_at : null,
  }
}

/** GitHub traffic payloads are 14-day rolling windows with a daily breakdown. */
export function parseTraffic(json) {
  if (!json || typeof json !== 'object') return null
  const count = Number(json.count)
  const uniques = Number(json.uniques)
  if (!Number.isFinite(count) || !Number.isFinite(uniques)) return null
  const points = (Array.isArray(json.views) ? json.views : [])
    .map((entry) => ({ t: Date.parse(entry?.timestamp), value: Number(entry?.count) || 0 }))
    .filter((point) => Number.isFinite(point.t))
    .sort((a, b) => a.t - b.t)
  return { count, uniques, points }
}

export function normalizePackages(list) {
  const seen = new Set()
  const rows = []
  for (const entry of Array.isArray(list) ? list : []) {
    if (!entry || typeof entry !== 'object') continue
    const npm = typeof entry.npm === 'string' && entry.npm.trim() ? entry.npm.trim() : null
    const github = normalizeRepo(entry.github ?? entry.repo ?? null)
    if (!npm && !github) continue
    const key = `${npm ?? ''}|${github ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ npm, github })
  }
  return rows
}
