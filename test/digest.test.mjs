import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

async function fixture(t, posts, legacy = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-digest-test-'))
  const previous = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = previous
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-digest-test-/)
    fs.rmSync(dir, { recursive: true })
  })
  const now = Date.UTC(2030, 5, 10, 12)
  t.mock.timers.enable({ apis: ['Date'], now })
  fs.mkdirSync(path.join(dir, 'log'))
  fs.mkdirSync(path.join(dir, 'state'))
  const log = path.join(dir, 'log', '2030-06.jsonl')
  const iso = offset => new Date(now + offset).toISOString()
  const rows = posts.map(({ offset, ...post }) => ({
    v: 1, kind: 'post', msg_kind: 'notify', from: { sid: 'sender', name: 'Sender' }, to: ['reader'],
    ts: iso(offset), text: 'Message', ...post,
  }))
  rows.push(...legacy.map(ref => ({ v: 1, id: `legacy-${ref}`, kind: 'delivered', ts: iso(0), ref, from: { sid: 'reader' } })))
  fs.writeFileSync(log, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  fs.writeFileSync(path.join(dir, 'state', 'reader.json'), JSON.stringify({ delivered: legacy }))
  const { apply } = await import(`../index.js?fixture=${encodeURIComponent(dir)}`)
  const hooks = new Map()
  apply({ tools: { register() {} }, systemPrompt: { section() {} }, inject() {}, on: (name, fn) => hooks.set(name, fn) })
  const agent = { session: { id: 'reader', header: {} } }
  return {
    async digest() {
      const result = await hooks.get('agent/pre-step')({ agent }, async () => ({ kind: 'enter', messages: [] }))
      return result.messages.flatMap(message => message.content.map(block => block.text)).join('\n')
    },
    listed() {
      return fs.readFileSync(log, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
        .filter(event => event.kind === 'delivered' && event.listed === true).map(event => event.ref)
    },
  }
}

const listedIds = digest => [...digest.matchAll(/^· .*? \[([^\]]+)\]/gm)].map(match => match[1])

test('newest and same-second posts are listed first and overflow arrives on the next step', async t => {
  const board = await fixture(t, [
    ...Array.from({ length: 7 }, (_, index) => ({ id: `post${index}`, offset: -1000 })),
    { id: 'old', offset: -80 * 3_600_000 },
  ], ['post0', 'post6', 'old'])
  const first = await board.digest()
  assert.deepEqual(listedIds(first), ['post6', 'post5', 'post4', 'post3', 'post2'])
  assert.deepEqual(board.listed(), listedIds(first))
  assert.match(first, /另有 2 条未列出/)
  assert.match(first, /1 条超过 72h/)
  const second = await board.digest()
  assert.deepEqual(listedIds(second), ['post1', 'post0'])
  assert.doesNotMatch(second, /旧未读/)
  assert.deepEqual(board.listed(), [...listedIds(first), ...listedIds(second)])
  assert.equal(await board.digest(), '')
})

test('character budget limits the complete digest and leaves unlisted posts pending', async t => {
  const board = await fixture(t, Array.from({ length: 5 }, (_, index) => ({
    id: `post${index}${'x'.repeat(55)}`, offset: -index * 1000,
    topic: 't'.repeat(100), text: 'm'.repeat(200), from: { sid: 'sender', name: 's'.repeat(100) },
  })))
  const first = (await board.digest()).split('\n\n').find(block => block.startsWith('【DSH会话联合插件】'))
  assert.ok(first)
  const shown = listedIds(first)
  assert.ok(first.length <= 720)
  assert.ok(shown.length > 0 && shown.length < 5)
  assert.deepEqual(board.listed(), shown)
  assert.match(first, new RegExp(`另有 ${5 - shown.length} 条未列出`))
  const second = listedIds(await board.digest())
  assert.equal(new Set([...shown, ...second]).size, 5)
  assert.equal(await board.digest(), '')
})
