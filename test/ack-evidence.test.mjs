import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-evidence-'))
  const previous = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = previous
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-evidence-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const tools = new Map()
  const hooks = new Map()
  const titles = { sender: 'Sender', one: 'One', two: 'Two', three: 'Three', four: 'Four', five: 'Five' }
  const agents = new Map()
  for (const [id, title] of Object.entries(titles)) {
    agents.set(id, { session: { id, header: {}, snapshotEvents: () => [{ type: 'session/title', data: { title } }] }, status: 'idle', inbox: { nextTurn: [] }, followup(message) { this.inbox.nextTurn.push(message) } })
  }
  const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
  apply({
    inject: () => {},
    tools: { register: tool => tools.set(tool.name, tool) },
    systemPrompt: { section() {} },
    on: (name, fn) => hooks.set(name, fn),
  })
  for (const agent of agents.values()) hooks.get('agent/created')({ agent })
  const run = (sid, name, args) => tools.get('coord_' + name).execute(args, { agent: agents.get(sid) })
  const events = () => fs.readdirSync(path.join(dir, 'log')).filter(file => file.endsWith('.jsonl')).sort()
    .flatMap(file => fs.readFileSync(path.join(dir, 'log', file), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)))
  const digest = async id => {
    const result = await hooks.get('agent/pre-step')({ agent: agents.get(id) }, async () => ({ kind: 'enter', messages: [] }))
    return result.messages.flatMap(message => message.content.map(block => block.text)).join('\n')
  }
  return { run, events, digest, agents, dir }
}

const sentId = text => /已发送 ([0-9a-f]{8})；/.exec(text)[1]
const ackOf = (rows, status) => rows.filter(row => row.kind === 'ack' && row.status === status)

test('done without evidence is downgraded to acked and the message stays unread', async t => {
  const board = await fixture(t)
  const id = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '把接口改完' }))
  const downgraded = await board.run('one', 'ack', { id, status: 'done', note: '改完了，测试也过了' })
  assert.match(downgraded, /降级/)
  assert.match(downgraded, /缺少成果定位/)
  const rows = board.events()
  assert.equal(ackOf(rows, 'done').length, 0)
  const acked = ackOf(rows, 'acked')
  assert.equal(acked.length, 1)
  assert.equal(acked[0].downgraded, true)
  // Still open for the recipient, and still visible to nobody else.
  const unread = await board.run('one', 'read', {})
  assert.match(unread, new RegExp(id))
  assert.match(unread, /缺成果定位/)
})

test('done succeeds when the note names an existing file path', async t => {
  const board = await fixture(t)
  const file = path.join(board.dir, 'result file.txt')
  fs.writeFileSync(file, 'ok')
  const id = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '写个文件' }))
  const receipt = await board.run('one', 'ack', { id, status: 'done', note: `已写 ${file}，测试通过` })
  assert.match(receipt, /已完成/)
  assert.match(receipt, /成果定位/)
  const rows = board.events()
  assert.equal(ackOf(rows, 'done').length, 1)
  assert.equal(ackOf(rows, 'done')[0].evidence, file)
})

test('a path that does not exist is not evidence', async t => {
  const board = await fixture(t)
  const id = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '写个文件' }))
  const missing = path.join(board.dir, 'never-written.txt')
  const receipt = await board.run('one', 'ack', { id, status: 'done', note: `结果在 ${missing}` })
  assert.match(receipt, /降级/)
  assert.equal(ackOf(board.events(), 'done').length, 0)
})

test('a message id or a conclusion key also counts as evidence', async t => {
  const board = await fixture(t)
  const decisionId = sentId(await board.run('sender', 'post', { to: 'one', kind: 'decision', key: '接口口径', text: '按 v2 走' }))
  const askId = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '照结论改' }))
  assert.match(await board.run('one', 'ack', { id: askId, status: 'done', note: `已按 [${decisionId}] 改完` }), /已完成/)
  const secondId = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '再改一处' }))
  assert.match(await board.run('one', 'ack', { id: secondId, status: 'done', note: 'key=接口口径 已落实' }), /已完成/)
  assert.equal(ackOf(board.events(), 'done').length, 2)
})

test('acked and blocked still need no evidence', async t => {
  const board = await fixture(t)
  const id = sentId(await board.run('sender', 'post', { to: 'one', kind: 'ask', text: '看一下' }))
  assert.match(await board.run('one', 'ack', { id, status: 'acked' }), /已接手/)
  assert.match(await board.run('one', 'ack', { id, status: 'blocked', note: '缺密钥' }), /被阻塞/)
  assert.equal(ackOf(board.events(), 'acked')[0].downgraded, undefined)
})

test('ask and decision fan out to at most four named sessions', async t => {
  const board = await fixture(t)
  assert.match(await board.run('sender', 'post', { to: 'one,two,three,four', kind: 'ask', text: '四个够了' }), /已发送/)
  await assert.rejects(
    () => board.run('sender', 'post', { to: 'one,two,three,four,five', kind: 'ask', text: '五个太多' }),
    /最多发给 4 个会话/,
  )
  // notify is not capped: progress notes can reach a wider audience.
  assert.match(await board.run('sender', 'post', { to: 'one,two,three,four,five', text: '周知' }), /已发送/)
})

test('a multicast ask counts receipts per recipient instead of reading as delivered', async t => {
  const board = await fixture(t)
  const id = sentId(await board.run('sender', 'post', { to: 'one,two,three', kind: 'ask', text: '三个人各回一句' }))
  for (const sid of ['one', 'two', 'three']) await board.digest(sid)
  await board.run('one', 'ack', { id, status: 'acked' })
  await board.run('two', 'ack', { id, status: 'acked' })
  assert.match(await board.digest('sender'), /2\/3 已回执/)
  assert.match(await board.run('sender', 'read', { id }), /2\/3 已回执/)
})
