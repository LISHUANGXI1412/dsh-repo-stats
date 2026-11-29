import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  addTracked,
  normalizeTrackedList,
  readTracked,
  removeTracked,
  writeTracked,
} from '../lib/store.js'
import { Collector } from '../lib/collector.js'

async function workspace() {
  const dir = await mkdtemp(path.join(tmpdir(), 'repo-stats-tracked-'))
  return { dir, file: path.join(dir, 'tracked.json'), cleanup: () => rm(dir, { recursive: true, force: true }) }
}

function quietCollector(options) {
  return new Collector({
    packages: options.packages ?? [],
    detect: options.detect === true,
    detectPackages: options.detectPackages,
    trackedFile: options.trackedFile,
    historyFile: path.join(options.dir, 'history.jsonl'),
    now: () => 1_700_000_000_000,
    readRecords: async () => [],
    appendRecord: async () => {},
    npmDownloads: async () => ({ week: 1, month: 2 }),
    githubRepo: async () => ({ stars: 1, forks: 0, openIssues: 0 }),
    githubTraffic: async () => ({ views: { count: 1, uniques: 1, points: [] }, clones: null }),
  })
}

test('readTracked treats a missing or corrupt file as an empty list', async () => {
  const space = await workspace()
  try {
    assert.deepEqual(await readTracked(space.file), [])
    await writeFile(space.file, '{broken', 'utf8')
    assert.deepEqual(await readTracked(space.file), [])
  } finally {
    await space.cleanup()
  }
})

test('writeTracked persists an atomic document and readTracked round-trips it', async () => {
  const space = await workspace()
  try {
    await writeTracked(space.file, [
      { npm: 'dsh-demo', github: 'owner/demo', addedAt: 10 },
      { github: 'owner/only-github', addedAt: 20 },
    ])
    const text = await readFile(space.file, 'utf8')
    const document = JSON.parse(text)
    assert.equal(document.version, 1)
    assert.equal(document.items.length, 2)
    assert.deepEqual(await readTracked(space.file), [
      { npm: 'dsh-demo', github: 'owner/demo', addedAt: 10 },
      { npm: null, github: 'owner/only-github', addedAt: 20 },
    ])
  } finally {
    await space.cleanup()
  }
})

test('normalizeTrackedList accepts strings, objects, wrapper documents and dedupes', () => {
  assert.deepEqual(normalizeTrackedList(['dsh-demo', 'owner/repo', 'npm:dsh-other', '@scope/pkg']), [
    { npm: 'dsh-demo', github: null, addedAt: null },
    { npm: null, github: 'owner/repo', addedAt: null },
    { npm: 'dsh-other', github: null, addedAt: null },
    { npm: '@scope/pkg', github: null, addedAt: null },
  ])
  assert.deepEqual(
    normalizeTrackedList({
      items: [
        { npm: 'a', github: 'owner/a' },
        { npm: 'A', github: 'owner/a' },
        { npm: '' },
        null,
      ],
    }),
    [{ npm: 'a', github: 'owner/a', addedAt: null }],
  )
})

test('addTracked merges a matching identity instead of duplicating it', () => {
  const first = addTracked([], { npm: 'dsh-demo' }, 100)
  assert.equal(first.added, true)
  assert.deepEqual(first.items, [{ npm: 'dsh-demo', github: null, addedAt: 100 }])

  // A later manual entry naming the same npm package fills the repository.
  const second = addTracked(first.items, { npm: 'dsh-demo', github: 'owner/demo' }, 200)
  assert.equal(second.items.length, 1)
  assert.equal(second.items[0].github, 'owner/demo')
  assert.equal(second.items[0].addedAt, 100)

  const duplicate = addTracked(second.items, { github: 'owner/demo' }, 300)
  assert.equal(duplicate.items.length, 1)
  assert.equal(duplicate.added, false)
})

test('removeTracked drops only the matching identity', () => {
  const items = normalizeTrackedList([{ npm: 'a' }, { github: 'owner/b' }, { npm: 'c', github: 'owner/c' }])
  assert.deepEqual(removeTracked(items, { npm: 'a' }).items.map((row) => row.npm ?? row.github), ['owner/b', 'c'])
  assert.equal(removeTracked(items, { npm: 'missing' }).removed, false)
  assert.equal(removeTracked(items, null).removed, false)
})

test('Collector.track persists across a new Collector instance', async () => {
  const space = await workspace()
  try {
    const first = quietCollector({ dir: space.dir, trackedFile: space.file })
    assert.deepEqual(await first.track({ npm: 'dsh-demo', github: 'owner/demo' }), {
      added: true,
      item: { npm: 'dsh-demo', github: 'owner/demo' },
      tracked: [{ npm: 'dsh-demo', github: 'owner/demo' }],
    })
    assert.equal((await readTracked(space.file)).length, 1)

    // A fresh Collector (as after a DSH restart) reads the same file.
    const second = quietCollector({ dir: space.dir, trackedFile: space.file })
    const snapshot = await second.snapshot()
    assert.deepEqual(snapshot.packages.map((row) => row.npm), ['dsh-demo'])
    assert.equal(snapshot.packages[0].manual, true)
    assert.deepEqual(snapshot.tracked, [{ npm: 'dsh-demo', github: 'owner/demo' }])

    // Removing the manual entry persists too, and empties the panel state.
    await second.untrack({ npm: 'dsh-demo', github: 'owner/demo' })
    const after = await quietCollector({ dir: space.dir, trackedFile: space.file }).snapshot()
    assert.deepEqual(after.packages, [])
    assert.equal(after.emptyReason.code, 'detectDisabled')
  } finally {
    await space.cleanup()
  }
})

test('tracking a bare GitHub slug is accepted as a repository identity', async () => {
  const space = await workspace()
  try {
    const collector = quietCollector({ dir: space.dir, trackedFile: space.file })
    const result = await collector.track('Owner/Repo')
    assert.equal(result.item.github, 'Owner/Repo')
    const snapshot = await collector.snapshot()
    assert.equal(snapshot.packages[0].github, 'Owner/Repo')
  } finally {
    await space.cleanup()
  }
})
