import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-consult-'))
  const old = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (old === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = old
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-consult-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const agents = new Map(), loaded = new Map(), resolutions = [], tools = new Map(), hooks = new Map(), routes = new Map()
  for (const [id, title] of Object.entries({ adv: 'Retired advisor', asker: 'Active', other: 'Shared', adv2: 'Shared' })) {
    const agent = { session: { id, header: {}, snapshotEvents: () => [{ type: 'session/title', data: { title } }] },
      status: 'idle', inbox: { nextTurn: [] }, followup(message) { this.inbox.nextTurn.push(message) } }
    agents.set(id, agent)
    loaded.set(id, agent)
  }
  const services = { agents: { get: id => loaded.get(id), list: () => [...loaded.values()] },
    workspaceRegistry: { archivedSessionIds: [] }, connection: { fetch: { register: route => routes.set(route.path, route) } },
    sessionController: { resolveAgent: async id => {
      resolutions.push(id)
      const agent = agents.get(id)
      if (agent) loaded.set(id, agent)
      return { agent }
    } } }
  const reload = async () => {
    const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
    apply({ inject: (deps, fn) => deps.every(dep => services[dep]) && fn(services),
      tools: { register: tool => tools.set(tool.name, tool) }, systemPrompt: { section() {} }, on: (name, fn) => hooks.set(name, fn) })
  }
  await reload()
  for (const agent of agents.values()) hooks.get('agent/created')({ agent })
  const mode = async (id, action) => {
    const result = await routes.get('/api/coord-bus/advisor').fetch(new Request('http://localhost/', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: id, action, confirmed: true }) }))
    assert.equal(result.status, 200)
  }
  const run = (sid, name, args) => tools.get('coord_' + name).execute(args, { agent: agents.get(sid) })
  const ask = (to = 'adv', text = 'private-question', extra = {}) => run('asker', 'post', { kind: 'consult', to, text, ...extra })
  const answer = (ref, text = 'private-answer', extra = {}) => run('adv', 'post', { kind: 'reply', ref, to: 'asker', text, ...extra })
  const digest = async (id, messages = []) => (await hooks.get('agent/pre-step')({ agent: agents.get(id), messages }, async () => ({ kind: 'enter', messages }))).messages.map(row => row.content[0].text).join('\n')
  const events = () => fs.readdirSync(path.join(dir, 'log')).filter(file => file.endsWith('.jsonl')).sort()
    .flatMap(file => fs.readFileSync(path.join(dir, 'log', file), 'utf8').trim().split('\n').map(line => JSON.parse(line)))
  const queue = id => agents.get(id).inbox.nextTurn
  return { agents, loaded, resolutions, mode, run, ask, answer, digest, queue, events, reload, routes, dir, services }
}

test('roleless advisor and requester resume by exact ID; concurrent retries and stale wake markers deliver each stage once', async t => {
  const b = await fixture(t)
  await b.mode('adv', 'retire')
  b.loaded.clear()
  const results = await Promise.all([b.ask('Retired advisor'), b.ask('adv')])
  const [request] = b.events().filter(e => e.kind === 'consult-request')
  assert.equal(request.to, 'adv')
  assert.ok(results.every(text => text.includes(request.id)))
  assert.equal(b.queue('adv').length, 1)
  assert.deepEqual(new Set(b.resolutions), new Set(['adv']))
  assert.doesNotMatch(JSON.stringify(b.queue('adv')), /private-question/)
  assert.match(await b.digest('adv'), new RegExp(`ref="${request.id}", to="asker"`))
  await b.reload()
  assert.equal(await b.digest('adv', b.queue('adv')), '')
  assert.match(await b.run('adv', 'read', { id: request.id }), /private-question/)
  assert.match(await b.run('asker', 'read', { id: request.id }), /private-question/)
  await assert.rejects(b.ask('adv', 'second'), /待答/)
  await assert.rejects(b.run('other', 'read', { id: request.id }), /没有/)
  await assert.rejects(b.run('other', 'post', { kind: 'reply', ref: request.id, to: 'asker', text: 'spoof' }), /无法/)
  for (const extra of [{ to: 'Active' }, { to: '*' }, { key: 'public' }]) await assert.rejects(b.answer(request.id, 'invalid', extra))
  b.agents.get('asker').status = 'running'
  await Promise.all([b.answer(request.id), b.answer(request.id)])
  assert.ok(b.resolutions.includes('asker'))
  assert.equal(b.queue('asker').length, 1)
  assert.equal(b.events().filter(e => e.kind === 'consult-answer').length, 1)
  await assert.rejects(b.answer(request.id, 'changed'), /已有答复/)
  assert.match(await b.digest('asker', b.queue('asker')), /private-answer/)
  assert.equal(await b.digest('asker', b.queue('asker')), '')
  assert.match(await b.ask(), new RegExp(request.id))
  assert.equal(b.queue('adv').length, 1)
  assert.equal(b.queue('asker').length, 1)
  assert.doesNotMatch(await b.digest('other'), /private-question|private-answer/)
  assert.doesNotMatch(await b.run('other', 'read', { state: true }), /private-question|private-answer/)
  assert.doesNotMatch(await (await b.routes.get('/api/coord-bus/board').fetch()).text(), /private-question|private-answer/)
  await b.run('other', 'post', { text: 'regenerate board', to: '*' })
  assert.doesNotMatch(fs.readFileSync(path.join(b.dir, 'BOARD.md'), 'utf8'), /private-question|private-answer/)
  assert.equal(b.events().filter(e => e.kind === 'claim').length, 0)
  assert.doesNotMatch(await b.ask('adv', 'new question'), new RegExp(request.id))
})

test('consult requires an eligible exact target and bounded private input; failed delivery recovers after reload', async t => {
  const b = await fixture(t)
  await b.mode('adv', 'retire')
  await b.mode('adv2', 'retire')
  for (const to of ['Shared', '*', '@role', '#topic', 'adv,adv2', 'Retired', 'asker', 'other']) await assert.rejects(b.ask(to))
  for (const extra of [{ wake: false }, { ref: 'forged' }, { supersedes: [] }, { key: 'public' }]) await assert.rejects(b.ask('adv', 'question', extra))
  await assert.rejects(b.ask('adv', 'x'.repeat(801)), /800/)
  await assert.rejects(b.run('adv', 'post', { kind: 'consult', to: 'adv2', text: 'delegate' }), /顾问/)
  await assert.rejects(b.run('asker', 'post', { kind: 'ask', to: 'adv', text: 'delegate', needBy: '2030-01-01' }), /不接派工/)
  b.services.workspaceRegistry.archivedSessionIds.push('adv')
  await assert.rejects(b.ask())
  b.services.workspaceRegistry.archivedSessionIds.pop()
  b.agents.get('asker').session.header.origin = 'subagent'
  await assert.rejects(b.ask())
  delete b.agents.get('asker').session.header.origin
  b.agents.get('adv').followup = () => { throw Error('offline') }
  assert.match(await b.ask(), /下次运行/)
  const request = b.events().find(e => e.kind === 'consult-request')
  const privateId = request.id
  await b.reload()
  assert.match(await b.digest('adv'), /private-question/)
  await assert.rejects(b.answer(privateId, 'a'.repeat(801)), /800/)
  await b.mode('adv', 'resume')
  await b.mode('adv', 'retire')
  await assert.rejects(b.answer(privateId), /无法/)
  const receipt = await b.ask('adv', 'new question')
  assert.doesNotMatch(receipt, new RegExp(privateId))
  assert.match(await b.digest('adv'), /new question/)
  assert.equal(await b.digest('adv'), '')
  assert.deepEqual(b.queue('asker'), [])
})

test('direct notify and ask become private advice, never work; silent chat stays silent and scoped', async t => {
  const b = await fixture(t)
  await b.mode('adv', 'retire'); await b.mode('adv2', 'retire')
  const send = extra => b.run('asker', 'post', { to: 'Retired advisor', text: 'chat-only', ...extra })
  for (const extra of [{ kind:'decision' }, { to:'Shared' }, { to:'adv,other' }, { to:'*,adv' }, { topic:'task' }, { kind:'ask', key:'work' }]) await assert.rejects(send(extra))
  b.agents.get('asker').session.header.delegationDepth = 1
  await assert.rejects(send({}), /主会话/); delete b.agents.get('asker').session.header.delegationDepth
  assert.match(await send({ wake:false }), /下次运行/); assert.equal(b.queue('adv').length,0)
  const thread = b.events().find(e=>e.kind==='consult-request')
  assert.match(await b.digest('adv'), /不执行.*chat-only/s)
  await b.answer(thread.id, 'chat-private-reply'); assert.match(await b.digest('asker'), /chat-private-reply/)
  assert.match(await send({kind:'ask',text:'experience-question'}), /已通知/)
  assert.doesNotMatch(await b.digest('other'), /chat-only|experience-question|chat-private-reply/)
  const board = await (await b.routes.get('/api/coord-bus/board').fetch()).json()
  assert.equal(board.requests.total,0); assert.doesNotMatch(JSON.stringify(board),/chat-only|experience-question|chat-private-reply/)
  assert.equal(b.events().filter(e=>e.kind==='post').length,0)
})
