import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  candidateOf,
  dependencyDir,
  detectCandidates,
  detectInProfile,
  repositoryUrlOf,
} from '../lib/detect.js'

async function workspace() {
  const dir = await mkdtemp(path.join(tmpdir(), 'repo-stats-detect-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

async function writePackage(dir, manifest) {
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8')
}

test('repositoryUrlOf accepts strings, git+ URLs and { url } objects', () => {
  assert.equal(repositoryUrlOf({ repository: 'https://github.com/owner/name' }), 'owner/name')
  assert.equal(repositoryUrlOf({ repository: 'git+https://github.com/owner/name.git' }), 'owner/name')
  assert.equal(repositoryUrlOf({ repository: { type: 'git', url: 'https://github.com/owner/name.git' } }), 'owner/name')
  assert.equal(repositoryUrlOf({}), null)
  assert.equal(repositoryUrlOf(null), null)
})

test('dependencyDir resolves link/file/workspace specs to real directories', () => {
  const profileDir = path.resolve(tmpdir(), 'profile')
  const nodeModulesDir = path.join(profileDir, 'node_modules')
  const linked = path.resolve(tmpdir(), 'my-linked-plugin')

  // A normal range/tag/npm alias lives in node_modules.
  assert.equal(dependencyDir('^1.2.3', 'dsh-a', { profileDir }), path.join(nodeModulesDir, 'dsh-a'))
  assert.equal(dependencyDir('latest', 'dsh-a', { profileDir }), path.join(nodeModulesDir, 'dsh-a'))
  assert.equal(dependencyDir(undefined, 'dsh-a', { profileDir }), path.join(nodeModulesDir, 'dsh-a'))

  // `link:` and `file:` are the install_bundle shape on this machine.
  assert.equal(dependencyDir(`link:${linked}`, 'dsh-a', { profileDir }), path.normalize(linked))
  assert.equal(dependencyDir('link:./plugins/a', 'dsh-a', { profileDir }), path.join(profileDir, 'plugins', 'a'))
  assert.equal(dependencyDir('file:../outside/a', 'dsh-a', { profileDir }), path.resolve(profileDir, '../outside/a'))
  assert.equal(dependencyDir('workspace:*', 'dsh-a', { profileDir }), path.join(nodeModulesDir, 'dsh-a'))

  // A real file URL is decoded through fileURLToPath.
  const withSpace = path.join(profileDir, 'dir with space', 'pkg')
  assert.equal(dependencyDir(pathToFileURL(withSpace).href, 'dsh-a', { profileDir }), path.normalize(withSpace))
})

test('detectInProfile resolves linked dependencies through their target package.json', async () => {
  const space = await workspace()
  try {
    const linkedDir = path.join(space.dir, 'linked', 'my-linked-plugin')
    await writePackage(linkedDir, {
      name: 'my-linked-plugin',
      version: '1.0.0',
      repository: { type: 'git', url: 'git+https://github.com/owner/linked.git' },
    })
    await writePackage(path.join(space.dir, 'profile', 'node_modules', 'dsh-normal'), {
      name: 'dsh-normal',
      version: '1.2.3',
      repository: 'https://github.com/owner/normal',
    })
    await writePackage(path.join(space.dir, 'profile', 'node_modules', 'zod'), {
      name: 'zod',
      version: '3.0.0',
      repository: 'https://github.com/colinhacks/zod',
    })
    // dsh-* but no repository: still a candidate (npm name only), and private
    // packages are the user's own work in progress, not noise.
    await writePackage(path.join(space.dir, 'profile', 'node_modules', 'dsh-no-repo'), {
      name: 'dsh-no-repo',
      version: '0.0.1',
      private: true,
    })
    // Non-dsh npm name, but dsh-plugin keyword: still a plugin.
    await writePackage(path.join(space.dir, 'profile', 'node_modules', 'keyword-plugin'), {
      name: 'keyword-plugin',
      version: '2.0.0',
      keywords: ['dsh-plugin'],
    })
    await writePackage(path.join(space.dir, 'profile'), {
      private: true,
      dependencies: {
        'my-linked-plugin': `link:${linkedDir}`,
        'dsh-normal': '^1.2.3',
        zod: '^3.0.0',
      },
    })

    const rows = await detectInProfile(path.join(space.dir, 'profile'))
    const byName = Object.fromEntries(rows.map((row) => [row.name, row]))
    assert.deepEqual(Object.keys(byName).sort(), ['dsh-no-repo', 'dsh-normal', 'keyword-plugin', 'my-linked-plugin'])
    assert.equal(byName['my-linked-plugin'].version, '1.0.0')
    assert.equal(byName['my-linked-plugin'].repository, 'owner/linked')
    assert.equal(byName['my-linked-plugin'].dir, path.resolve(linkedDir))
    assert.equal(byName['dsh-normal'].repository, 'owner/normal')
    assert.equal(byName['dsh-no-repo'].repository, null)
    assert.equal(byName.zod, undefined)
  } finally {
    await space.cleanup()
  }
})

test('detectInProfile follows a relative file: link and scans undeclared node_modules packages', async () => {
  const space = await workspace()
  try {
    const profile = path.join(space.dir, 'profile')
    const localPlugin = path.join(space.dir, 'local-plugin')
    await writePackage(localPlugin, { name: 'local-plugin', version: '0.2.0', repository: 'github:owner/local' })
    await writePackage(path.join(profile, 'node_modules', 'dsh-undeclared'), {
      name: 'dsh-undeclared',
      version: '4.5.6',
      repository: { url: 'https://github.com/owner/undeclared' },
    })
    await writePackage(path.join(profile, 'node_modules', '@scope', 'dsh-scoped'), {
      name: '@scope/dsh-scoped',
      version: '1.0.0',
      dsh: { client: {} },
      repository: 'https://github.com/owner/scoped',
    })
    await writePackage(profile, {
      dsh: { profile: { bundles: ['@scope/dsh-scoped', 'missing-bundle'] } },
      dependencies: { 'local-plugin': 'file:../local-plugin' },
    })

    const rows = await detectInProfile(profile)
    const byName = Object.fromEntries(rows.map((row) => [row.name, row]))
    assert.deepEqual(Object.keys(byName).sort(), ['@scope/dsh-scoped', 'dsh-undeclared', 'local-plugin'])
    assert.equal(byName['local-plugin'].dir, path.resolve(localPlugin))
    assert.equal(byName['local-plugin'].repository, 'owner/local')
    assert.equal(byName['dsh-undeclared'].repository, 'owner/undeclared')
    assert.equal(byName['@scope/dsh-scoped'].version, '1.0.0')
  } finally {
    await space.cleanup()
  }
})

test('detectCandidates merges profiles and dedupes by package name', async () => {
  const space = await workspace()
  try {
    await writePackage(path.join(space.dir, 'profile-a', 'node_modules', 'dsh-shared'), {
      name: 'dsh-shared',
      version: '1.0.0',
      repository: 'https://github.com/owner/a',
    })
    await writePackage(path.join(space.dir, 'profile-b', 'node_modules', 'dsh-shared'), {
      name: 'dsh-shared',
      version: '2.0.0',
      repository: 'https://github.com/owner/b',
    })
    await writePackage(path.join(space.dir, 'profile-b', 'node_modules', 'dsh-only-b'), {
      name: 'dsh-only-b',
      version: '1.0.0',
      repository: 'https://github.com/owner/only-b',
    })
    for (const name of ['profile-a', 'profile-b']) {
      await writePackage(path.join(space.dir, name), { private: true })
    }
    const rows = await detectCandidates({ profileDirs: [path.join(space.dir, 'profile-a'), path.join(space.dir, 'profile-b')] })
    assert.deepEqual(rows.map((row) => row.name), ['dsh-only-b', 'dsh-shared'])
    assert.equal(rows.find((row) => row.name === 'dsh-shared').version, '1.0.0')
  } finally {
    await space.cleanup()
  }
})

test('detectInProfile tolerates missing directories and broken manifests', async () => {
  const space = await workspace()
  try {
    assert.deepEqual(await detectInProfile(null), [])
    assert.deepEqual(await detectInProfile(path.join(space.dir, 'nope')), [])
    const broken = path.join(space.dir, 'broken')
    await mkdir(broken, { recursive: true })
    await writeFile(path.join(broken, 'package.json'), '{not json', 'utf8')
    assert.deepEqual(await detectInProfile(broken), [])
    // A declared link whose target vanished must not throw.
    await writePackage(path.join(space.dir, 'broken'), {
      dependencies: { 'gone-plugin': 'link:./does-not-exist' },
    })
    assert.deepEqual(await detectInProfile(broken), [])
  } finally {
    await space.cleanup()
  }
})

test('candidateOf ignores a non-plugin package without a repository', () => {
  assert.equal(candidateOf('plain-lib', { name: 'plain-lib', version: '1.0.0' }, '/tmp/plain'), null)
  assert.equal(candidateOf('plain-lib', { name: 'plain-lib', version: '1.0.0', repository: 'owner/plain' }, '/tmp/plain'), null)
  // A linked dependency is an explicit choice, so requirePlugin:false accepts it.
  const linked = candidateOf('plain-lib', { name: 'plain-lib', version: '1.0.0', repository: 'owner/plain' }, '/tmp/plain', {
    requirePlugin: false,
  })
  assert.equal(linked.name, 'plain-lib')
  assert.equal(linked.repository, 'owner/plain')
  assert.equal(linked.dir, path.resolve('/tmp/plain'))
})
