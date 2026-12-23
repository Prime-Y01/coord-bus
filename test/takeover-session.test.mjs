import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

// Installed DSH 0.2.2-rc.5, api-session-controller/src/list.ts applySessionListMetadata
// and client-ui-workspace/src/client/tree.ts sessionVisible, for an unarchived main session.
const visible = (events, selected) => selected || events.some(event => event.type === 'turn/start')

async function fixture(t) {
  const previous = process.env.DSH_COORD_DIR
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-save-'))
  process.env.DSH_COORD_DIR = root
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = previous
    assert.equal(path.dirname(root), os.tmpdir())
    assert.match(path.basename(root), /^coord-save-/)
    fs.rmSync(root, { recursive: true, force: true })
  })
  const routes = new Map(), tools = new Map(), hooks = new Map(), agents = new Map(), disk = new Map()
  const deliveries = [], decisions = []
  for (const id of ['old', 'receiver', 'draft']) {
    const events = [], session = { id, header: { cwd: root }, snapshotEvents: () => events }
    let idle
    const agent = { session, status: 'idle', inbox: { hasPending: false, remove() {} }, whenIdle: () => idle,
      followup(message) {
        deliveries.push({ id, message })
        events.push({ type: 'turn/start' })
        if (id !== 'receiver') return
        idle = hooks.get('agent/pre-step')({ agent, messages: [message] }, async () => ({ kind: 'enter', messages: [message, { source: { kind: 'runtime-context' } }] }))
          .then(decision => { decisions.push(decision); events.push({ type: 'turn/end' }) })
      } }
    agents.set(id, agent)
  }
  const host = { agents: { get: id => agents.get(id), list: () => [...agents.values()], turnBoundaryOf: session => ({
    lastTurn: session.snapshotEvents().filter(e => e.type === 'turn/start').length,
  }) }, connection: { fetch: { register: route => routes.set(route.path, route) } },
    sessions: { async flush(session) { disk.set(session.id, structuredClone(session.snapshotEvents())); return true } },
    sessionPersistence: { stat: id => disk.has(id) && { header: { id }, location: { kind: 'jsonl' } } },
    sessionTitle: { get: session => session.snapshotEvents().findLast(e => e.type === 'session/title')?.data,
      rename(session, title) { session.snapshotEvents().push({ type: 'session/title', data: { title } }) } },
  }
  const { apply } = await import(`../index.js?test=${randomUUID()}`)
  apply({ inject: (_deps, fn) => fn(host), tools: { register: tool => tools.set(tool.name, tool) },
    on: (key, fn) => hooks.set(key, fn), systemPrompt: { section() {} } })
  const old = agents.get('old')
  await tools.get('coord_claim').execute({ role: 'review' }, { agent: old })
  const request = async (endpoint, body) => {
    const route = routes.get('/api/coord-bus/' + endpoint)
    const response = await route.fetch(new Request('http://localhost' + route.path, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: response.status, ...await response.json() }
  }
  const claim = (await request('advisor', { sessionId: 'old', action: 'retire', confirmed: true })).roles[0].claimId
  const take = (consult, options = {}) => request('takeover', { role: 'review', sessionId: 'receiver', expectedClaimId: claim,
    confirmed: true, continueWork: consult, consultAdvisor: consult, ...options })
  const transfers = () => fs.readdirSync(path.join(root, 'log')).filter(f => f.endsWith('.jsonl')).flatMap(f =>
    fs.readFileSync(path.join(root, 'log', f), 'utf8').trim().split('\n').map(line => JSON.parse(line))).filter(e => e.owner_transfer)
  return { host, agents, disk, deliveries, decisions, hooks, take, transfers }
}

for (const consult of [false, true]) test(`confirmed blank persists before lease and survives reselection (consult=${consult})`, async t => {
  const b = await fixture(t)
  const session = b.agents.get('receiver').session
  if (consult) b.host.sessionTitle.rename(session, 'My session')
  assert.equal(visible(session.snapshotEvents(), false), false)
  assert.equal((await b.take(consult, { confirmed: false })).status, 400)
  assert.equal((await b.take(consult, { expectedClaimId: 'stale' })).status, 409)
  assert.equal(b.deliveries.length, 0)
  const flush = b.host.sessions.flush
  b.host.sessions.flush = async live => {
    assert.deepEqual(b.transfers(), [])
    assert.equal(visible(live.snapshotEvents(), false), true)
    return flush(live)
  }
  const [one, retry] = await Promise.all([b.take(consult), b.take(consult)])
  assert.deepEqual([one.status, retry.status], [200, 200])
  assert.equal(one.claimId, retry.claimId)
  assert.equal(one.destinationTitle, consult ? 'My session' : '接手申请 · review')
  assert.equal(b.disk.get('receiver').filter(e => e.type === 'session/title').length, 1)
  assert.equal(visible(b.disk.get('receiver'), false), true)
  assert.deepEqual(b.decisions, [{ kind: 'enter', messages: [] }])
  assert.deepEqual(b.deliveries.map(d => d.id), consult ? ['receiver', 'old'] : ['receiver'])
  assert.equal(b.transfers().length, 1)
  assert.deepEqual(b.agents.get('draft').session.snapshotEvents(), [])
  const marker = b.deliveries[0].message
  const human = { id: 'other', source: { kind: 'user' } }
  const preStep = b.hooks.get('agent/pre-step')
  const result = await preStep({ agent: b.agents.get('receiver'), messages: [marker, human] },
    async () => ({ kind: 'enter', messages: [marker, human], startsRequestSeries: true }))
  assert.ok(result.messages.includes(human))
  assert.ok(!result.messages.includes(marker))
  assert.equal(result.startsRequestSeries, true)
  const proposed = { agent: b.agents.get('receiver'), messages: [marker] }
  assert.deepEqual(await preStep(proposed, async () => ({ kind: 'reject' })), { kind: 'reject' })
  assert.deepEqual(await preStep({ ...proposed, signal: AbortSignal.abort() }, async () => ({ kind: 'enter', messages: [marker] })), { kind: 'reject' })
})

test('failed durability, unmaterialized JSONL and missing turn each fence the claim; retry saves once', async t => {
  const b = await fixture(t)
  const agent = b.agents.get('receiver'), followup = agent.followup
  agent.followup = () => {}
  assert.equal((await b.take(false)).code, 'session_not_saved')
  assert.deepEqual(b.transfers(), [])
  agent.followup = followup
  const flush = b.host.sessions.flush
  b.host.sessions.flush = async () => false
  assert.equal((await b.take(false)).code, 'session_not_saved')
  assert.deepEqual(b.transfers(), [])
  b.host.sessions.flush = flush
  const stat = b.host.sessionPersistence.stat
  b.host.sessionPersistence.stat = id => ({ header: { id } })
  assert.equal((await b.take(false)).code, 'session_not_saved')
  assert.deepEqual(b.transfers(), [])
  b.host.sessionPersistence.stat = stat
  assert.equal((await b.take(false)).status, 200)
  assert.equal(b.deliveries.length, 1)
  assert.equal(b.transfers().length, 1)
})
