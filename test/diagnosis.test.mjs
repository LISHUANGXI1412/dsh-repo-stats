import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Collector, emptyReasonOf } from '../lib/collector.js'
import { mergePackages, normalizePackageEntry } from '../lib/stats.js'

function harness(options = {}) {
  let now = options.now ?? 1_700_000_000_000
  const calls = { detect: 0, npm: 0 }
  const collector = new Collector({
    packages: options.packages ?? [],
    detect: options.detect === true,
    detectPackages:
      options.detectPackages ??
      (async () => {
        calls.detect += 1
        return options.candidates ?? []
      }),
    diagnostics: options.diagnostics ?? (async () => ({ profiles: ['/profiles/clean'], via: ['process.argv'] })),
    discoverPackages: options.discoverPackages,
    readTracked: options.readTracked ?? (async () => options.tracked ?? []),
    writeTracked: options.writeTracked,
    historyFile: 'history.jsonl',
    refreshMinutes: 30,
    now: () => now,
    readRecords: async () => [],
    appendRecord: async () => {},
    npmDownloads: async () => {
      calls.npm += 1
      return { week: 1, month: 2 }
    },
    githubRepo: async () => ({ stars: 1, forks: 0, openIssues: 0 }),
    githubTraffic: async () => ({ views: { count: 1, uniques: 1, points: [] }, clones: null }),
  })
  return {
    collector,
    calls,
    advance(ms) {
      now += ms
    },
  }
}

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'repo-stats-diagnosis-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('normalizePackageEntry understands the panel input shapes', () => {
  assert.deepEqual(normalizePackageEntry('dsh-demo'), { npm: 'dsh-demo', github: null })
  assert.deepEqual(normalizePackageEntry('npm:dsh-demo'), { npm: 'dsh-demo', github: null })
  assert.deepEqual(normalizePackageEntry('@scope/dsh-demo'), { npm: '@scope/dsh-demo', github: null })
  assert.deepEqual(normalizePackageEntry('owner/repo'), { npm: null, github: 'owner/repo' })
  assert.deepEqual(normalizePackageEntry('gh:owner/repo'), { npm: null, github: 'owner/repo' })
  assert.deepEqual(normalizePackageEntry('https://github.com/owner/repo'), { npm: null, github: 'owner/repo' })
  assert.deepEqual(normalizePackageEntry({ npm: 'a', repo: 'owner/b' }), { npm: 'a', github: 'owner/b' })
  assert.equal(normalizePackageEntry(''), null)
  assert.equal(normalizePackageEntry({}), null)
})

test('mergePackages keeps manual rows first and only fills empty fields', () => {
  const merged = mergePackages(
    [{ npm: 'manual-a', github: 'owner/manual' }, { npm: 'manual-b' }],
    [{ npm: 'config-b', github: 'owner/config-b' }],
    [{ npm: 'manual-a', github: 'owner/auto' }, { npm: 'manual-b' }, { npm: 'auto-c', github: 'owner/auto-c' }],
  )
  assert.deepEqual(merged, [
    { npm: 'manual-a', github: 'owner/manual' },
    { npm: 'manual-b', github: null },
    { npm: 'config-b', github: 'owner/config-b' },
    { npm: 'auto-c', github: 'owner/auto-c' },
  ])
})

test('emptyReasonOf names every empty cause', () => {
  assert.equal(emptyReasonOf({ packages: [{ npm: 'x' }] }), null)
  assert.deepEqual(emptyReasonOf({ packages: [], detect: false }), { code: 'detectDisabled' })
  assert.deepEqual(
    emptyReasonOf({ packages: [], detect: true, detectPackages: undefined }),
    { code: 'detectUnavailable' },
  )
  assert.deepEqual(
    emptyReasonOf({ packages: [], detect: true, detectPackages: () => [], detectError: 'boom', diagnostics: { profiles: ['/p'] } }),
    { code: 'detectFailed', message: 'boom' },
  )
  assert.deepEqual(
    emptyReasonOf({ packages: [], detect: true, detectPackages: () => [], diagnostics: { profiles: [] } }),
    { code: 'noProfile' },
  )
  assert.deepEqual(
    emptyReasonOf({ packages: [], detect: true, detectPackages: () => [], diagnostics: { profiles: ['/p'] } }),
    { code: 'noCandidates', profiles: 1 },
  )
  assert.deepEqual(
    emptyReasonOf({
      packages: [],
      detect: true,
      detectPackages: () => [],
      detected: [{ name: 'dsh-x' }],
      diagnostics: { profiles: ['/p'] },
    }),
    { code: 'notTracked', count: 1 },
  )
})

test('a tracked npm name is enriched by the auto-detected repository', async () => {
  const h = harness({
    tracked: [{ npm: 'dsh-demo' }],
    detect: true,
    candidates: [{ name: 'dsh-demo', version: '1.0.0', dir: '/x', repository: 'owner/demo' }],
  })
  const snapshot = await h.collector.snapshot()
  assert.deepEqual(snapshot.packages.map((row) => [row.npm, row.github, row.manual, row.auto]), [
    ['dsh-demo', 'owner/demo', true, true],
  ])
  assert.equal(snapshot.emptyReason, null)
})

test('auto-detected packages are counted, and untracked candidates stay available', async () => {
  const h = harness({
    tracked: [{ npm: 'dsh-tracked' }],
    detect: true,
    candidates: [
      { name: 'dsh-tracked', version: '1.0.0', dir: '/a', repository: 'owner/tracked' },
      { name: 'dsh-extra', version: '2.0.0', dir: '/b', repository: 'owner/extra' },
    ],
  })
  const snapshot = await h.collector.snapshot()
  assert.deepEqual(snapshot.packages.map((row) => row.npm), ['dsh-tracked', 'dsh-extra'])
  assert.equal(snapshot.packages[1].manual, false)
  assert.equal(snapshot.packages[1].auto, true)
  assert.deepEqual(snapshot.candidates.map((candidate) => candidate.name), ['dsh-extra'])
  assert.equal(snapshot.candidates[0].repository, 'owner/extra')
  assert.equal(snapshot.diagnostics.profiles[0], '/profiles/clean')
})

test('an explicit config still wins over detection', async () => {
  const h = harness({ packages: [{ npm: 'config-pkg' }], detect: true, candidates: [{ name: 'dsh-detected' }] })
  await h.collector.snapshot()
  assert.equal(h.calls.detect, 0)
})

test('detection runs once per cache window, not on every poll', async () => {
  const h = harness({ detect: true, candidates: [{ name: 'dsh-demo', repository: 'owner/demo' }] })
  await h.collector.snapshot()
  await h.collector.snapshot()
  assert.equal(h.calls.detect, 1)
  h.advance(11 * 60_000)
  await h.collector.snapshot()
  assert.equal(h.calls.detect, 2)
})

test('with detection off, the empty state still lists installable local plugins', async () => {
  const h = harness({
    detect: false,
    discoverPackages: async () => [
      { name: 'dsh-extra', version: '1.2.0', dir: '/plugins/dsh-extra', repository: 'owner/extra' },
      { name: 'dsh-npm-only', version: '0.1.0', dir: '/plugins/npm-only', repository: null },
    ],
  })
  const snapshot = await h.collector.snapshot()
  assert.deepEqual(snapshot.packages, [])
  assert.deepEqual(snapshot.emptyReason, { code: 'detectDisabled' })
  assert.deepEqual(
    snapshot.candidates.map((candidate) => [candidate.name, candidate.version, candidate.repository]),
    [
      ['dsh-extra', '1.2.0', 'owner/extra'],
      ['dsh-npm-only', '0.1.0', null],
    ],
  )
})

test('snapshot explains a missing profile instead of staying blank', async () => {
  const h = harness({
    detect: true,
    diagnostics: async () => ({ root: '/profiles', profiles: [], via: [], scannedAllProfiles: true }),
  })
  const snapshot = await h.collector.snapshot()
  assert.deepEqual(snapshot.packages, [])
  assert.deepEqual(snapshot.emptyReason, { code: 'noProfile' })
  assert.deepEqual(snapshot.candidates, [])
})

test('a detection failure is reported and explains the empty state', async () => {
  const h = harness({
    detect: true,
    detectPackages: async () => {
      throw new Error('profile unreadable')
    },
  })
  await h.collector.refresh()
  const snapshot = await h.collector.snapshot()
  assert.equal(snapshot.errors.detect, 'profile unreadable')
  assert.deepEqual(snapshot.emptyReason, { code: 'detectFailed', message: 'profile unreadable' })
})

test('untrack only removes the manual identity; auto-detection keeps counting it', async () => {
  const space = await tempDir()
  try {
    const make = () =>
      new Collector({
        detect: true,
        detectPackages: async () => [{ name: 'dsh-demo', version: '1.0.0', repository: 'owner/demo' }],
        diagnostics: async () => ({ profiles: ['/profiles/clean'] }),
        trackedFile: path.join(space.dir, 'tracked.json'),
        historyFile: path.join(space.dir, 'history.jsonl'),
        now: () => 1_700_000_000_000,
        readRecords: async () => [],
        appendRecord: async () => {},
        npmDownloads: async () => ({ week: 1, month: 2 }),
        githubRepo: async () => ({ stars: 1, forks: 0, openIssues: 0 }),
        githubTraffic: async () => ({ views: { count: 1, uniques: 1, points: [] }, clones: null }),
      })
    const collector = make()
    await collector.track({ npm: 'dsh-demo' })
    assert.equal((await collector.untrack({ npm: 'dsh-demo' })).removed, true)
    const snapshot = await make().snapshot()
    assert.deepEqual(
      snapshot.packages.map((row) => [row.npm, row.manual, row.auto]),
      [['dsh-demo', false, true]],
    )
    assert.deepEqual(snapshot.tracked, [])
  } finally {
    await space.cleanup()
  }
})
