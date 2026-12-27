// Run from the published repository root after committing each bundle release:
// node scripts/generate-market-index.mjs v0.12.0 [v0.9.3 ...]
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const repository = 'https://github.com/Prime-Y01/coord-bus'
const name = '@local/coord-bus'
const refs = process.argv.slice(2)
if (!refs.length) throw new Error('Pass at least one committed release tag or commit.')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const seen = new Set()
const versions = refs.map(ref => {
  const commit = git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Expected full Git SHA for ${ref}`)
  const manifest = JSON.parse(git('show', `${commit}:package.json`))
  if (manifest.name !== name || !manifest.dsh?.bundle?.patch) throw new Error(`Expected ${name} bundle at ${ref}`)
  const { version } = manifest
  if (seen.has(version)) throw new Error(`Repeated bundle version ${version}`)
  seen.add(version)
  return {
    version,
    publishTimestamp: Number(git('show', '-s', '--format=%ct', commit)),
    source: { type: 'git', url: repository, commit },
    ...(manifest.engines?.dsh ? { engines: { dsh: manifest.engines.dsh } } : {}),
  }
})

const title = { en: 'DSH Session Coordination Plugin', zh: 'DSH会话联合插件' }
const index = { format: 1, title, plugins: [{ name, title,
  description: { en: 'Messages, receipts and role handoffs between DSH sessions.', zh: '让 DSH 会话互发消息、回执和交接角色。' },
  author: 'Prime-Y01', homepage: repository, repository: { url: repository }, versions,
}] }
writeFileSync('index.json', JSON.stringify(index, null, 2) + '\n')
