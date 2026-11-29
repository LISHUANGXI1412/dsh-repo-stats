import test from 'node:test'
import assert from 'node:assert/strict'
import { Collector } from '../lib/collector.js'

function harness(options = {}) {
  let now = options.now ?? 1_700_000_000_000
  const records = []
  const calls = { npm: 0, repo: 0, traffic: 0 }
  const errors = options.errors ?? {}
  const collector = new Collector({
    packages: options.packages ?? [{ npm: 'pkg-a', github: 'owner/repo-a' }],
    detect: options.detect === true,
    detectPackages: options.detectPackages,
    historyFile: 'history.jsonl',
    refreshMinutes: options.refreshMinutes ?? 30,
    now: () => now,
    readRecords: async () => records.slice(),
    appendRecord: async (_file, record) => {
      records.push(record)
    },
    npmDownloads: async () => {
      calls.npm += 1
      if (errors.npm) throw new Error(errors.npm)
      return { week: 100, month: 400 }
    },
    githubRepo: async () => {
      calls.repo += 1
      if (errors.github) throw new Error(errors.github)
      return { stars: 7, forks: 2, openIssues: 1, watchers: 0, pushedAt: null }
    },
    githubTraffic: async () => {
      calls.traffic += 1
      return { views: { count: 30, uniques: 9, points: [] }, clones: { count: 3, uniques: 2, points: [] } }
    },
  })
  return {
    collector,
    records,
    calls,
    advance(ms) {
      now += ms
    },
  }
}

test('the default dependencies are wired without injection', () => {
  // Regression: an import alias typo once made the Host service throw while
  // constructing, which no injected-dependency test could catch.
  const collector = new Collector({ historyFile: 'history.jsonl' })
  for (const name of ['npmDownloads', 'githubRepo', 'githubTraffic', 'readRecords', 'appendRecord']) {
    assert.equal(typeof collector[name], 'function', name + ' must be wired to a real implementation')
  }
})

test('refresh writes one record per metric and source', async () => {
  const h = harness()
  await h.collector.refresh()
  const kinds = h.records.map((record) => record.kind).sort()
  assert.deepEqual(kinds, ['github', 'npm', 'traffic'])
  assert.equal(h.records.find((record) => record.kind === 'npm').week, 100)
  assert.equal(h.records.find((record) => record.kind === 'github').stars, 7)
  assert.equal(h.records.find((record) => record.kind === 'traffic').views, 30)
})

test('snapshot turns history into per-metric series', async () => {
  const h = harness()
  await h.collector.refresh()
  h.advance(3600_000)
  await h.collector.refresh()
  const snapshot = await h.collector.snapshot()
  const row = snapshot.packages[0]
  assert.equal(row.npm, 'pkg-a')
  assert.equal(row.npmWeek.length, 2)
  assert.equal(row.stars.length, 2)
  assert.equal(row.views.length, 2)
  assert.equal(snapshot.historyFile, 'history.jsonl')
  assert.equal(snapshot.refreshMinutes, 30)
})

test('maybeRefresh honours the refresh window', async () => {
  const h = harness()
  const first = h.collector.maybeRefresh()
  assert.ok(first)
  await first
  assert.equal(h.calls.npm, 1)
  // Inside the window: no new refresh is scheduled.
  assert.equal(h.collector.maybeRefresh(), null)
  h.advance(31 * 60_000)
  const again = h.collector.maybeRefresh()
  assert.ok(again)
  await again
  assert.equal(h.calls.npm, 2)
})

test('a failing source is reported without losing the others', async () => {
  const h = harness({ errors: { github: 'rate limited' } })
  await h.collector.refresh()
  const snapshot = await h.collector.snapshot()
  assert.equal(snapshot.errors.github, 'rate limited')
  assert.equal(snapshot.packages[0].stars.length, 0)
  assert.equal(snapshot.packages[0].npmWeek.length, 1)
})

test('auto-detection is used only while no package is configured', async () => {
  let detected = 0
  const h = harness({
    packages: [],
    detect: true,
    detectPackages: async () => {
      detected += 1
      return [{ npm: 'detected-pkg', github: 'owner/detected' }]
    },
  })
  await h.collector.refresh()
  assert.equal(detected, 1)
  assert.equal(h.records[0].key, 'detected-pkg')
  const snapshot = await h.collector.snapshot()
  assert.equal(snapshot.packages.length, 1)
  assert.equal(snapshot.packages[0].github, 'owner/detected')
})

test('explicit config wins over detection', async () => {
  let detected = 0
  const h = harness({
    packages: [{ npm: 'explicit-pkg' }],
    detect: true,
    detectPackages: async () => {
      detected += 1
      return [{ npm: 'detected-pkg' }]
    },
  })
  await h.collector.refresh()
  assert.equal(detected, 0)
  assert.equal(h.records[0].key, 'explicit-pkg')
})

test('an empty configuration yields an empty snapshot, not a crash', async () => {
  const h = harness({ packages: [], detect: false })
  const snapshot = await h.collector.snapshot()
  assert.deepEqual(snapshot.packages, [])
  assert.equal(snapshot.refreshing, false)
})

test('snapshot does not wait for the refresh it triggers', async () => {
  const h = harness()
  const snapshot = await h.collector.snapshot()
  // The first snapshot is served before the background refresh completes.
  assert.equal(snapshot.packages.length, 1)
  assert.equal(snapshot.packages[0].npmWeek.length, 0)
  await h.collector.refreshing
  const later = await h.collector.snapshot()
  assert.equal(later.packages[0].npmWeek.length, 1)
})

test('traffic failures do not block repo data', async () => {
  const h = harness()
  h.collector.githubTraffic = async () => {
    throw new Error('needs push access')
  }
  await h.collector.refresh()
  const snapshot = await h.collector.snapshot()
  assert.equal(snapshot.errors.traffic, 'needs push access')
  assert.equal(snapshot.packages[0].stars.length, 1)
})
