// Append-only history store. One JSON object per line, which keeps writes cheap
// and a corrupt tail from destroying earlier samples.
import { mkdir, appendFile, readFile } from 'node:fs/promises'
import path from 'node:path'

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
  const { rename } = await import('node:fs/promises')
  await rename(temporary, file)
  return records.length
}
