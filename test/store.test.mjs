import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { appendRecord, compact, parseRecords, readRecords } from '../lib/store.js'

async function workspace() {
  const dir = await mkdtemp(path.join(tmpdir(), 'repo-stats-'))
  return { dir, file: path.join(dir, 'history.jsonl'), cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('parseRecords skips blank and torn lines', () => {
  const records = parseRecords('{"a":1}\n\nnot json\n{"b":2}\n{"c":')
  assert.deepEqual(records, [{ a: 1 }, { b: 2 }])
})

test('appendRecord creates the directory and appends', async () => {
  const space = await workspace()
  try {
    await appendRecord(space.file, { ts: 1, week: 10 })
    await appendRecord(space.file, { ts: 2, week: 20 })
    const text = await readFile(space.file, 'utf8')
    assert.equal(text.trim().split('\n').length, 2)
    assert.deepEqual(await readRecords(space.file), [
      { ts: 1, week: 10 },
      { ts: 2, week: 20 },
    ])
  } finally {
    await space.cleanup()
  }
})

test('readRecords returns the newest tail when limited', async () => {
  const space = await workspace()
  try {
    for (let i = 0; i < 5; i += 1) await appendRecord(space.file, { ts: i })
    const records = await readRecords(space.file, { limit: 2 })
    assert.deepEqual(records.map((record) => record.ts), [3, 4])
  } finally {
    await space.cleanup()
  }
})

test('readRecords treats a missing file as empty history', async () => {
  assert.deepEqual(await readRecords(path.join(tmpdir(), 'definitely-missing-repo-stats.jsonl')), [])
})

test('compact drops records older than the retention window', async () => {
  const space = await workspace()
  try {
    const day = 86400000
    const now = 100 * day
    await appendRecord(space.file, { ts: now - 400 * day })
    await appendRecord(space.file, { ts: now - 10 * day })
    await appendRecord(space.file, { ts: now - 1 * day })
    await appendRecord(space.file, { ts: now })
    const kept = await compact(space.file, { retentionDays: 30, now })
    assert.equal(kept, 3)
    const records = await readRecords(space.file)
    assert.equal(records.length, 3)
    assert.ok(records.every((record) => record.ts >= now - 30 * day))
  } finally {
    await space.cleanup()
  }
})

test('appendRecord keeps a single record atomic per line', async () => {
  const space = await workspace()
  try {
    await appendRecord(space.file, { ts: 1, nested: { a: [1, 2, 3] }, text: 'line\nbreak' })
    const records = await readRecords(space.file)
    assert.equal(records.length, 1)
    assert.equal(records[0].text, 'line\nbreak')
  } finally {
    await space.cleanup()
  }
})

test('compact on an empty file writes nothing and reports zero', async () => {
  const space = await workspace()
  try {
    await writeFile(space.file, '', 'utf8')
    assert.equal(await compact(space.file, { retentionDays: 30, now: Date.now() }), 0)
    assert.deepEqual(await readRecords(space.file), [])
  } finally {
    await space.cleanup()
  }
})
