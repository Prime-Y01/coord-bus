import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

/**
 * A board whose host reports one open session that has never run a step here.
 * Posting by that session's title must reach it instead of being refused.
 */
async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-discovery-'))
  const original = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (original === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = original
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-discovery-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const titled = (sid, title) => ({
    session: { id: sid, header: {}, snapshotEvents: () => [{ type: 'session/title', data: { title } }] },
    status: 'idle',
  })
  const sender = titled('sender', '发起方')
  const unopened = titled('memory-keeper', '记忆管理')
  const subagent = { session: { id: 'child', header: { origin: 'subagent' }, snapshotEvents: () => [] } }
  const tools = new Map()
  const host = await import(`../index.js?fixture=${randomUUID()}`)
  host.apply({
    tools: { register: tool => tools.set(tool.name, tool) },
    systemPrompt: { section() {} },
    on() {},
    inject(_deps, fn) {
      fn({ agents: { list: () => [sender, unopened, subagent] }, connection: { fetch: { register() {} } } })
    },
  })
  const post = (to, text, options = {}) => tools.get('coord_post').execute({ to, text, ...options }, { agent: sender })
  return { dir, post, recipient: unopened, read: name => fs.readFileSync(path.join(dir, name), 'utf8') }
}

test('posting by title reaches an open session that never registered here', async t => {
  const b = await fixture(t)
  const receipt = await b.post('记忆管理', '请出一版三列题')
  assert.match(receipt, /已发送/)
  assert.match(receipt, /回读一致：是/)
  const sessions = JSON.parse(b.read('sessions.json'))
  assert.equal(sessions['memory-keeper'].title, '记忆管理')
  assert.equal(sessions['child'], undefined, 'a subagent must not be registered as a board peer')
})

test('a direct ask wakes the recipient by default and an explicit opt-out stays quiet', async t => {
  const b = await fixture(t)
  const requests = []
  b.recipient.followup = message => {
    const logDir = path.join(b.dir, 'log')
    const log = b.read(path.join('log', fs.readdirSync(logDir).find(file => file.endsWith('.jsonl'))))
    const events = log.trim().split('\n').map(line => JSON.parse(line))
    const stored = events.filter(event => event.kind === 'post').at(-1)
    assert.ok(message.content[0].text.includes(stored.id), 'the follow-up must name the stored message')
    assert.equal(stored.wake, true, 'the audit trail records that this post asked for a wake')
    requests.push(message)
  }
  assert.match(await b.post('记忆管理', '默认提问', { kind: 'ask' }), /已请求接收会话启动/)
  assert.equal(requests.length, 1)
  assert.match(await b.post('记忆管理', '只存档', { kind: 'ask', wake: false }), /^已发送/)
  assert.equal(requests.length, 1)
  await b.post('*', '广播提问', { kind: 'ask' })
  await b.post('*', '广播决策', { kind: 'decision' })
  await b.post('记忆管理', '静默决策', { kind: 'decision', wake: false })
  assert.equal(requests.length, 1)
  assert.match(await b.post('记忆管理', '定向决策', { kind: 'decision', key: 'fixture-decision' }), /已请求接收会话启动/)
  assert.equal(requests.length, 2)
})

test('a busy recipient queues a follow-up and a failed follow-up leaves the message available', async t => {
  const b = await fixture(t)
  b.recipient.status = 'running'
  let queued = 0
  b.recipient.followup = () => { queued += 1 }
  assert.match(await b.post('记忆管理', '先排队', { kind: 'ask' }), /排入后续一轮/)
  assert.equal(queued, 1)
  b.recipient.followup = () => { throw new Error('fixture rejection') }
  assert.match(await b.post('记忆管理', '启动会失败', { kind: 'ask' }), /启动请求失败/)
  const log = fs.readdirSync(path.join(b.dir, 'log')).find(file => file.endsWith('.jsonl'))
  assert.match(b.read(path.join('log', log)), /启动会失败/)
})

test('discovery refreshes a renamed session without duplicating it', async t => {
  const b = await fixture(t)
  await b.post('记忆管理', '第一条')
  await b.post('记忆管理', '第二条')
  const sessions = JSON.parse(b.read('sessions.json'))
  const matches = Object.values(sessions).filter(row => row.title === '记忆管理')
  assert.equal(matches.length, 1)
})
