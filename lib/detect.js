// Auto-detection: which packages installed in this (or any) DSH profile are the
// user's own repos?
//
// The old implementation only looked at profile package.json dependency *names*
// and kept those starting with `dsh-`. That misses every plugin installed as a
// linked directory (`link:` / `file:` / `workspace:`), which is exactly how
// `plugin_manager install_bundle` mounts local bundles — and it never consulted
// the linked directory's own package.json, so its real `name` and
// `repository.url` were invisible. This module resolves the spec to a real
// directory, reads that manifest, and also scans `node_modules` plus the
// profile's declared bundles.
import path from 'node:path'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { normalizeRepo } from './stats.js'

/** Accepts an absolute repository URL / { url } object from package.json. */
export function repositoryUrlOf(packageJson) {
  const raw = packageJson?.repository
  if (!raw) return null
  const url = typeof raw === 'string' ? raw : raw.url
  return typeof url === 'string' ? normalizeRepo(url) : null
}

/**
 * Resolve a dependency spec to the directory that actually holds the package.
 * `link:` / `file:` / `workspace:` are resolved against the profile directory;
 * anything else (a range, tag, or npm alias) lives at node_modules/<name>.
 */
export function dependencyDir(spec, name, options = {}) {
  const profileDir = options.profileDir ? path.resolve(options.profileDir) : null
  const nodeModulesDir = options.nodeModulesDir
    ? path.resolve(options.nodeModulesDir)
    : profileDir
      ? path.join(profileDir, 'node_modules')
      : null
  const installed = nodeModulesDir && name ? path.join(nodeModulesDir, name) : null
  const text = typeof spec === 'string' ? spec.trim() : ''
  if (!text) return installed

  // `file:///E:/x` is a real URL; fileURLToPath understands the Windows form.
  if (/^file:\/\//i.test(text)) {
    try {
      return fileURLToPath(new URL(text))
    } catch {
      return installed
    }
  }

  const match = /^(link|file|workspace):(.*)$/i.exec(text)
  if (!match) return installed
  const rest = match[2].trim()
  if (!rest || rest === '*' || rest.startsWith('^') || rest.startsWith('~')) return installed
  if (path.isAbsolute(rest) || /^[A-Za-z]:[\\/]/.test(rest)) return path.normalize(rest)
  return profileDir ? path.resolve(profileDir, rest) : installed
}

/** A package earns a stats row when it looks like one of the user's DSH plugins. */
export function isPluginManifest(name, manifest, options = {}) {
  if (options.requirePlugin === false) return true
  if (!name) return false
  if (/^dsh-/i.test(name)) return true
  if (manifest && manifest.dsh) return true
  const keywords = Array.isArray(manifest?.keywords) ? manifest.keywords.map((keyword) => String(keyword).toLowerCase()) : []
  return keywords.includes('dsh-plugin')
}

/**
 * Build one candidate row. `repository` stays null when the manifest has none —
 * such a plugin can still be tracked as an npm package.
 */
export function candidateOf(name, manifest, dir, options = {}) {
  const realName =
    manifest && typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name.trim() : typeof name === 'string' ? name.trim() : ''
  if (!realName) return null
  const repository = repositoryUrlOf(manifest)
  if (!isPluginManifest(realName, manifest, { requirePlugin: options.requirePlugin, repository })) return null
  return {
    name: realName,
    version: manifest && typeof manifest.version === 'string' ? manifest.version : null,
    dir: dir ? path.resolve(dir) : null,
    repository,
  }
}

async function readJsonFile(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

async function listDirectory(dir) {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => ({ name: entry.name }))
  } catch {
    return []
  }
}

async function candidateAt(dir, name, options) {
  const manifest = await (options.readManifest ?? readJsonFile)(path.join(dir, 'package.json'))
  if (!manifest) return null
  return candidateOf(name, manifest, dir, { requirePlugin: options.requirePlugin })
}

/**
 * Scan one profile directory. Returns `{ name, version, dir, repository }` rows
 * for the profile's own dependencies (resolving link/file/workspace specs) and
 * for every DSH-looking package already materialized in node_modules.
 */
export async function detectInProfile(profileDir, options = {}) {
  if (!profileDir) return []
  const readManifest = options.readManifest ?? readJsonFile
  const listDir = options.listDir ?? listDirectory
  const root = path.resolve(profileDir)
  const nodeModulesDir = path.join(root, 'node_modules')
  const manifest = await readManifest(path.join(root, 'package.json'))

  const rows = []
  const seen = new Set()
  const add = (row) => {
    if (!row) return
    const key = row.name.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    rows.push(row)
  }

  const dependencies = { ...(manifest?.dependencies ?? {}), ...(manifest?.devDependencies ?? {}) }
  for (const [name, spec] of Object.entries(dependencies)) {
    const linked = /^(link|file|workspace):/i.test(String(spec ?? ''))
    const dir = dependencyDir(spec, name, { profileDir: root, nodeModulesDir })
    let declared = dir ? await readManifest(path.join(dir, 'package.json')) : null
    if (!declared) declared = await readManifest(path.join(nodeModulesDir, name, 'package.json'))
    if (!declared) continue
    // A linked directory is an explicit user choice, so its real package name
    // may be anything; a normal dependency must look like a DSH plugin.
    add(candidateOf(name, declared, dir ?? path.join(nodeModulesDir, name), { requirePlugin: !linked }))
  }

  for (const entry of await listDir(nodeModulesDir)) {
    const entryName = typeof entry === 'string' ? entry : entry?.name
    if (!entryName || entryName === '.bin' || entryName === '.pnpm' || entryName.startsWith('.')) continue
    if (entryName.startsWith('@')) {
      for (const child of await listDir(path.join(nodeModulesDir, entryName))) {
        const childName = typeof child === 'string' ? child : child?.name
        if (!childName) continue
        add(await candidateAt(path.join(nodeModulesDir, entryName, childName), childName, { readManifest, requirePlugin: true }))
      }
      continue
    }
    add(await candidateAt(path.join(nodeModulesDir, entryName), entryName, { readManifest, requirePlugin: true }))
  }

  // Bundles are declared in `dsh.profile.bundles`; linked ones already showed up
  // in node_modules, but scoped names resolve through the same path.
  for (const bundle of manifest?.dsh?.profile?.bundles ?? []) {
    if (typeof bundle !== 'string' || !bundle.trim()) continue
    const bundleDir = path.join(nodeModulesDir, bundle.trim())
    add(await candidateAt(bundleDir, bundle.trim(), { readManifest, requirePlugin: true }))
  }

  return rows.sort((a, b) => a.name.localeCompare(b.name))
}

/** Scan several profiles (usually one) and dedupe by package name. */
export async function detectCandidates(options = {}) {
  const profileDirs = (Array.isArray(options.profileDirs) ? options.profileDirs : []).filter(
    (dir) => typeof dir === 'string' && dir.trim(),
  )
  const rows = []
  const seen = new Set()
  for (const profileDir of profileDirs) {
    let found = []
    try {
      found = await detectInProfile(profileDir, options)
    } catch {
      found = []
    }
    for (const row of found) {
      const key = row.name.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      rows.push(row)
    }
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name))
}
