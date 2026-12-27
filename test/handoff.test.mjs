import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

async function openBoard(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-handoff-test-'))
  const originalDir = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (originalDir === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = originalDir
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-handoff-test-/)
    fs.rmSync(dir, { recursive: true })
  })
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2030, 5, 8, 12) })
  const url = new URL('../index.js', import.meta.url)
  url.searchParams.set('board', path.basename(dir))
  const { apply } = await import(url.href)
  const tools = new Map()
  const hooks = new Map()
  const routes = new Map()
  const agents = new Map()
  apply({
    tools: { register: tool => tools.set(tool.name, tool) },
    systemPrompt: { section() {} },
    inject(_dependencies, register) {
      register({ connection: { fetch: { register(route) { routes.set(route.path, route) } } },
        agents: { get: id => agents.get(id), turnBoundaryOf: () => ({ lastTurn: 1 }) },
        sessions: { flush: async () => true }, sessionPersistence: { stat: id => ({ header: { id }, location: { kind: 'jsonl' } }) } })
    },
    on: (name, callback) => hooks.set(name, callback),
  })
  const agent = sid => ({ session: { id: sid, header: {} } })
  return {
    tools, agents, routes,
    postTopic(text) {
      return tools.get('coord_post').execute({ to: '#review', text }, { agent: agent('sender') })
    },
    takeover(sessionId, expectedClaimId, options = {}) {
      const route = routes.get('/api/coord-bus/takeover')
      return route.fetch(new Request('http://localhost' + route.path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'review', sessionId, expectedClaimId, confirmed: true, ...options }),
      }))
    },
    claim(sid, args = {}) {
      return tools.get('coord_claim').execute({ role: 'review', ...args }, { agent: agent(sid) })
    },
    async digest(sid) {
      const decision = await hooks.get('agent/pre-step')({ agent: agent(sid) }, async () => ({ messages: [] }))
      return decision.messages.flatMap(message => message.content.map(block => block.text)).join('\n')
    },
    events() {
      const logs = path.join(dir, 'log')
      return fs.readdirSync(logs).filter(file => file.endsWith('.jsonl')).flatMap(file =>
        fs.readFileSync(path.join(logs, file), 'utf8').trimEnd().split('\n').map(line => JSON.parse(line)))
    },
  }
}

test('same-second release and takeover deliver the latest complete card once', async t => {
  const board = await openBoard(t)
  const heading = /【DSH会话联合插件·交接】/g
  const redline = '保'.repeat(239) + '尾'
  await board.claim('writer', { handoff: { done: 'old-card' } })
  assert.doesNotMatch(await board.digest('writer'), heading)
  await board.claim('writer', { release: true, handoff: { done: 'latest-card', redlines: redline } })
  await board.claim('reader')
  const events = board.events()
  assert.equal(new Set(events.map(event => event.ts)).size, 1)
  const cards = events.filter(event => event.msg_kind === 'handoff')
  assert.deepEqual(cards[1].supersedes, [cards[0].id])
  const digest = await board.digest('reader')
  assert.equal(digest.match(heading)?.length, 1)
  assert.match(digest, /latest-card/)
  assert.ok(digest.includes(redline))
  assert.doesNotMatch(digest, /old-card/)
  assert.doesNotMatch(await board.digest('reader'), heading)
  await assert.rejects(board.claim('writer'), /reader/)
})

test('release validates the live holder and each card field before appending', async t => {
  const board = await openBoard(t)
  await board.claim('writer', { leaseHours: 0.5, handoff: { pending: 'resume-after-expiry' } })
  const before = board.events()
  await assert.rejects(board.claim('writer', { release: true }), /handoff/)
  await assert.rejects(board.claim('other', { release: true, handoff: { done: 'invalid' } }), /writer/)
  for (const key of ['done', 'pending', 'redlines', 'backups', 'live']) {
    const handoff = { [key]: 'sk-' + 'x'.repeat(20) }
    await assert.rejects(board.claim('writer', { release: true, handoff }), /拒绝写入/)
  }
  await assert.rejects(board.claim('writer', { handoff: { redlines: 'x'.repeat(241) } }), /240/)
  t.mock.timers.tick(31 * 60_000)
  await assert.rejects(board.claim('writer', { release: true, handoff: { done: 'late' } }), /持有人/)
  assert.deepEqual(board.events(), before)
  await board.claim('reader')
  assert.match(await board.digest('reader'), /resume-after-expiry/)
  assert.doesNotMatch(await board.digest('reader'), /resume-after-expiry/)
})

function destination(board, id, status = 'idle') {
  const prompts = []
  board.agents.set(id, { session: { id, header: { cwd: '/verified' } }, status, followup: prompt => prompts.push(prompt) })
  return prompts
}

test('owner route requires confirmation and CAS, transfers live lease once and requests only the confirmed followup', async t => {
  const board = await openBoard(t)
  const prompts = destination(board, 'recipient')
  destination(board, 'competitor')
  assert.deepEqual(board.routes.get('/api/coord-bus/takeover').methods, ['POST'])
  assert.deepEqual([...board.tools.keys()].sort(), ['coord_ack', 'coord_claim', 'coord_post', 'coord_read'])
  await board.claim('writer', { handoff: { pending: 'the actual remaining work' }, task: 'review tests' })
  const before = board.events()
  const id = before[0].id
  assert.equal((await board.takeover('recipient', id, { confirmed: false })).status, 400)
  assert.equal((await board.takeover('missing', id)).status, 404)
  assert.equal((await board.takeover('recipient', 'old')).status, 409)
  await assert.rejects(board.claim('recipient', { confirmed: true, force: true }), /writer/)
  assert.deepEqual(board.events(), before)
  const responses = await Promise.all([
    board.takeover('recipient', id, { continueWork: true, name: 'spoofed' }), board.takeover('competitor', id),
  ])
  assert.deepEqual(responses.map(r => r.status), [200, 409])
  const result = await responses[0].json()
  assert.equal(result.continuation, 'requested')
  assert.deepEqual(result.card, { pending: 'the actual remaining work' })
  assert.equal(prompts.length, 1)
  assert.ok(!prompts[0].content[0].text.includes('the actual remaining work'))
  const events = board.events()
  assert.equal(events.length, before.length + 1)
  assert.equal(events.at(-1).owner_transfer, id)
  assert.equal(events.at(-1).id, result.claimId)
  assert.deepEqual(events.at(-1).from, { sid: 'recipient', name: 'recipient', ws: '/verified' })
  await assert.rejects(board.claim('writer'), /recipient/)
  assert.match(await board.digest('recipient'), /the actual remaining work/)
  assert.doesNotMatch(await board.digest('recipient'), /the actual remaining work/)
  assert.equal((await board.takeover('recipient', id, { continueWork: true })).status, 409)
  assert.equal(prompts.length, 1)
})

test('missing card, plain transfer, busy target and followup failure each preserve a successful transfer', async t => {
  const board = await openBoard(t)
  let prompts = destination(board, 'first')
  await board.claim('writer')
  const first = await (await board.takeover('first', board.events()[0].id, { continueWork: true })).json()
  assert.equal(first.continuation, 'no-card')
  assert.equal(first.card, null)
  assert.equal(prompts.length, 0)
  await board.claim('first', { handoff: { done: 'saved work' } })
  const id = board.events().filter(e => e.kind === 'claim').at(-1).id
  prompts = destination(board, 'second')
  const second = await (await board.takeover('second', id)).json()
  assert.equal(second.continuation, 'not-requested')
  assert.equal(prompts.length, 0)
  prompts = destination(board, 'third', 'running')
  const third = await (await board.takeover('third', second.claimId, { continueWork: true })).json()
  assert.equal(third.continuation, 'busy')
  assert.equal(prompts.length, 0)
  board.agents.get('second').followup = () => { throw new Error('unavailable') }
  const fourth = await (await board.takeover('second', third.claimId, { continueWork: true })).json()
  assert.equal(fourth.continuation, 'failed')
  assert.equal(board.events().at(-1).from.sid, 'second')
})

test('topic subscriptions follow the transferred role and end on expiry or release', async t => {
  const board = await openBoard(t)
  destination(board, 'reader')
  await board.claim('writer', { topics: ['review'] })
  const result = await board.takeover('reader', board.events()[0].id)
  assert.equal(result.status, 200)
  await board.postTopic('only for live reader')
  assert.doesNotMatch(await board.digest('writer'), /only for live reader/)
  assert.match(await board.digest('reader'), /only for live reader/)
  t.mock.timers.tick(7 * 3_600_000)
  await board.postTopic('after expiry')
  assert.doesNotMatch(await board.digest('reader'), /after expiry/)
  await board.claim('writer', { topics: ['review'] })
  await board.claim('writer', { topics: ['review'], handoff: { done: 'finished' }, release: true })
  await board.postTopic('after release')
  assert.doesNotMatch(await board.digest('writer'), /after release/)
})
