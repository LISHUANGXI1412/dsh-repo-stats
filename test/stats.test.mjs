import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTimeline,
  formatCount,
  normalizePackages,
  normalizeRepo,
  parseGhRepo,
  parseNpmPoint,
  parseTraffic,
  percentChange,
  sparkPoints,
  summarizeSeries,
  toNumber,
} from '../lib/stats.js'

test('formatCount compacts large numbers', () => {
  assert.equal(formatCount(0), '0')
  assert.equal(formatCount(999), '999')
  assert.equal(formatCount(1000), '1k')
  assert.equal(formatCount(1500), '1.5k')
  assert.equal(formatCount(2000000), '2.0M')
  assert.equal(formatCount('nope'), '—')
})

test('percentChange refuses to invent growth from zero', () => {
  assert.equal(percentChange(100, 150), 50)
  assert.equal(percentChange(100, 50), -50)
  assert.equal(percentChange(0, 0), 0)
  assert.equal(percentChange(0, 10), null)
  assert.equal(percentChange(undefined, 10), null)
})

test('summarizeSeries reports first, last and delta', () => {
  const summary = summarizeSeries([{ value: 10 }, { value: 20 }, { value: 30 }])
  assert.equal(summary.count, 3)
  assert.equal(summary.first, 10)
  assert.equal(summary.last, 30)
  assert.equal(summary.delta, 20)
  assert.equal(summary.deltaPct, 200)
})

test('summarizeSeries tolerates an empty series', () => {
  const summary = summarizeSeries([])
  assert.equal(summary.count, 0)
  assert.equal(summary.last, null)
})

test('buildTimeline filters by key, sorts and bounds', () => {
  const records = [
    { ts: 3000, kind: 'npm', key: 'a', week: 30 },
    { ts: 1000, kind: 'npm', key: 'a', week: 10 },
    { ts: 2000, kind: 'npm', key: 'b', week: 99 },
    { ts: 4000, kind: 'npm', key: 'a', week: null },
  ]
  const points = buildTimeline(records, { match: (record) => record.kind === 'npm' && record.key === 'a', field: 'week', limit: 2 })
  assert.deepEqual(points, [
    { t: 1000, value: 10 },
    { t: 3000, value: 30 },
  ])
})

test('sparkPoints maps values onto a fixed box', () => {  assert.equal(sparkPoints([1]), '')
  const points = sparkPoints([0, 10], 100, 20)
  assert.equal(points, '0.0,20.0 100.0,0.0')
  const flat = sparkPoints([5, 5], 100, 20)
  assert.equal(flat, '0.0,10.0 100.0,10.0')
})

test('normalizeRepo accepts slugs and URLs', () => {
  assert.equal(normalizeRepo('owner/name'), 'owner/name')
  assert.equal(normalizeRepo('https://github.com/owner/name'), 'owner/name')
  assert.equal(normalizeRepo('git+https://github.com/owner/name.git'), 'owner/name')
  assert.equal(normalizeRepo({ owner: 'owner', name: 'name' }), 'owner/name')
  assert.equal(normalizeRepo('not a repo'), null)
  assert.equal(normalizeRepo(null), null)
})

test('parseNpmPoint reads the downloads field only', () => {
  assert.equal(parseNpmPoint({ downloads: 1234 }), 1234)
  assert.equal(parseNpmPoint({ downloads: '1234' }), 1234)
  assert.equal(parseNpmPoint({ error: 'not found' }), null)
})

test('parseGhRepo maps GitHub repository fields', () => {
  const parsed = parseGhRepo({ stargazers_count: 7, forks_count: 2, open_issues_count: 1, subscribers_count: 3, pushed_at: '2026-01-01' })
  assert.deepEqual(parsed, { stars: 7, forks: 2, openIssues: 1, watchers: 3, pushedAt: '2026-01-01' })
  assert.equal(parseGhRepo({ message: 'Not Found' }), null)
})

test('parseTraffic keeps the daily breakdown ordered', () => {
  const parsed = parseTraffic({
    count: 10,
    uniques: 4,
    views: [
      { timestamp: '2026-01-02T00:00:00Z', count: 6 },
      { timestamp: '2026-01-01T00:00:00Z', count: 4 },
    ],
  })
  assert.equal(parsed.count, 10)
  assert.equal(parsed.uniques, 4)
  assert.deepEqual(parsed.points.map((point) => point.value), [4, 6])
  assert.equal(parseTraffic({ message: 'Forbidden' }), null)
})

test('toNumber rejects missing samples instead of coercing them to zero', () => {
  assert.equal(toNumber(null), null)
  assert.equal(toNumber(undefined), null)
  assert.equal(toNumber(''), null)
  assert.equal(toNumber(0), 0)
  assert.equal(toNumber('42'), 42)
})

test('buildTimeline skips a record whose metric is missing', () => {
  const records = [
    { ts: 1000, kind: 'npm', key: 'a', week: 10 },
    { ts: 2000, kind: 'npm', key: 'a', week: null },
  ]
  const points = buildTimeline(records, { match: (record) => record.key === 'a', field: 'week' })
  assert.deepEqual(points, [{ t: 1000, value: 10 }])
})

test('normalizePackages dedupes and drops empty rows', () => {
  const rows = normalizePackages([
    { npm: 'a', github: 'o/a' },
    { npm: 'a', github: 'o/a' },
    { npm: '' , github: null },
    null,
    { github: 'https://github.com/o/b' },
  ])
  assert.deepEqual(rows, [
    { npm: 'a', github: 'o/a' },
    { npm: null, github: 'o/b' },
  ])
})
