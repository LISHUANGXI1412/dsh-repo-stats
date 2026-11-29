// Auto-detection: which packages installed in this profile are the user's own
// repos? Reads the profile manifest and each package's repository URL, so the
// panel needs no hand-written configuration to be useful.
import { normalizeRepo } from './stats.js'

/** Accepts an absolute repository URL / { url } object from package.json. */
export function repositoryUrlOf(packageJson) {
  const raw = packageJson?.repository
  if (!raw) return null
  const url = typeof raw === 'string' ? raw : raw.url
  return typeof url === 'string' ? normalizeRepo(url) : null
}

/**
 * @param {object} options
 * @param {string[]} options.dependencies  package names to inspect
 * @param {(name: string) => Promise<object|null>} options.readPackageJson
 */
export async function detectPackages(options) {
  const dependencies = Array.isArray(options?.dependencies) ? options.dependencies : []
  const readPackageJson = options?.readPackageJson
  if (typeof readPackageJson !== 'function') return []
  const rows = []
  for (const name of dependencies) {
    if (typeof name !== 'string' || !name.startsWith('dsh-')) continue
    let manifest = null
    try {
      manifest = await readPackageJson(name)
    } catch {
      manifest = null
    }
    if (!manifest || manifest.private === true) continue
    const github = repositoryUrlOf(manifest)
    if (!github) continue
    rows.push({ npm: typeof manifest.name === 'string' ? manifest.name : name, github })
  }
  return rows
}
