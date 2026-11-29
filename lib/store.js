// Append-only history store. One JSON object per line, which keeps writes cheap
// and a corrupt tail from destroying earlier samples.
//
// The same file also owns the hand-managed tracking list (`tracked.json`), which
// is a normal JSON document rewritten atomically on every change.
import { mkdir, appendFile, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { normalizePackageEntry } from './stats.js'

export async function appendRecord(file, record) {
  await mkdir(path.dirname(file), { recursive: true })
  await appendFile(file, `${JSON.stringify(record)}\n`, 'utf8')
}

/** Parse as many journal lines as possible; malformed lines are skipped. */
export function parseRecords(text) {
  const records = []
  for (const line of String(text ?? '').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object') records.push(parsed)
    } catch {
      // A torn last line is expected after a crash mid-append.
    }
  }
  return records
}

export async function readRecords(file, options = {}) {
  const limit = Number(options.limit) > 0 ? Number(options.limit) : 5000
  let text = ''
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return []
  }
  const records = parseRecords(text)
  return records.slice(-limit)
}

/** Drop history older than `retentionDays`, rewriting the file atomically. */
export async function compact(file, options = {}) {
  const retentionDays = Number(options.retentionDays) > 0 ? Number(options.retentionDays) : 365
  const now = Number(options.now) || Date.now()
  const cutoff = now - retentionDays * 86400000
  const records = (await readRecords(file, { limit: 100000 })).filter((record) => (Number(record.ts) || 0) >= cutoff)
  const text = records.map((record) => JSON.stringify(record)).join('\n')
  const temporary = `${file}.tmp`
  await mkdir(path.dirname(file), { recursive: true })
  await appendFile(temporary, text ? `${text}\n` : '', 'utf8')
  await rename(temporary, file)
  return records.length
}

/* ─────────────────────────── tracked stats objects ─────────────────────────── */

export const TRACKED_VERSION = 1

/**
 * Accept the persisted document in every shape seen so far: an array, an
 * `{ items: [] }` wrapper, or bare strings ("pkg", "owner/repo", "npm:pkg").
 */
export function normalizeTrackedList(value) {
  const raw = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : []
  const rows = []
  const seen = new Set()
  for (const item of raw) {
    const row = normalizePackageEntry(item)
    if (!row) continue
    const key = `${row.npm ? row.npm.toLowerCase() : ''}|${row.github ? row.github.toLowerCase() : ''}`
    if (seen.has(key)) continue
    seen.add(key)
    const addedAt = item && typeof item === 'object' ? Number(item.addedAt) || null : null
    rows.push({ npm: row.npm, github: row.github, addedAt })
  }
  return rows
}

/** Read `tracked.json`; a missing or corrupt file is an empty list, not an error. */
export async function readTracked(file) {
  try {
    return normalizeTrackedList(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return []
  }
}

/** Rewrite `tracked.json` atomically so a crash cannot leave half a document. */
export async function writeTracked(file, entries) {
  const items = normalizeTrackedList(entries).map((row) => {
    const item = {}
    if (row.npm) item.npm = row.npm
    if (row.github) item.github = row.github
    if (row.addedAt) item.addedAt = row.addedAt
    return item
  })
  const text = `${JSON.stringify({ version: TRACKED_VERSION, updatedAt: Date.now(), items }, null, 2)}\n`
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.tmp`
  await writeFile(temporary, text, 'utf8')
  await rename(temporary, file)
  return items
}

/** Add one identity; an existing npm or GitHub match is merged, not duplicated. */
export function addTracked(entries, entry, now = Date.now()) {
  const row = normalizePackageEntry(entry)
  const items = normalizeTrackedList(entries)
  if (!row) return { items, added: false }
  const sameNpm = row.npm ? row.npm.toLowerCase() : null
  const sameGithub = row.github ? row.github.toLowerCase() : null
  const hit = items.find(
    (item) =>
      (sameNpm && item.npm && item.npm.toLowerCase() === sameNpm) ||
      (sameGithub && item.github && item.github.toLowerCase() === sameGithub),
  )
  if (hit) {
    let changed = false
    if (!hit.npm && row.npm) {
      hit.npm = row.npm
      changed = true
    }
    if (!hit.github && row.github) {
      hit.github = row.github
      changed = true
    }
    if (!hit.addedAt) hit.addedAt = now
    return { items, added: changed }
  }
  items.push({ npm: row.npm, github: row.github, addedAt: now })
  return { items, added: true }
}

/** Remove by npm name or GitHub slug; returns whether anything matched. */
export function removeTracked(entries, entry) {
  const row = normalizePackageEntry(entry)
  const items = normalizeTrackedList(entries)
  if (!row) return { items, removed: false }
  const sameNpm = row.npm ? row.npm.toLowerCase() : null
  const sameGithub = row.github ? row.github.toLowerCase() : null
  const next = items.filter(
    (item) =>
      !(
        (sameNpm && item.npm && item.npm.toLowerCase() === sameNpm) ||
        (sameGithub && item.github && item.github.toLowerCase() === sameGithub)
      ),
  )
  return { items: next, removed: next.length !== items.length }
}
