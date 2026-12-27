import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-advisor-'))
  const original = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (original === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = original
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-advisor-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const agents = new Map(['worker', 'other'].map(id => [id, { session: { id, header: {}, snapshotEvents: () => [] }, status: 'idle' }]))
  const tools = new Map(), routes = new Map(), hooks = new Map()
  let section
  async function reload() {
    const host = await import(`../index.js?fixture=${randomUUID()}`)
    host.apply({ tools: { register: tool => tools.set(tool.name, tool) },
      systemPrompt: { section: value => { section = value } }, on: (name, callback) => hooks.set(name, callback),
      inject(_deps, fn) { fn({ agents: { get: id => agents.get(id), turnBoundaryOf: () => ({ lastTurn: 1 }) },
        sessions: { flush: async () => true }, sessionPersistence: { stat: id => ({ header: { id }, location: { kind: 'jsonl' } }) },
        connection: { fetch: { register: route => routes.set(route.path, route) } } }) },
    })
  }
  await reload()
  function request(endpoint, body, query = '') {
    const route = routes.get('/api/coord-bus/' + endpoint)
    const init = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
    return route.fetch(new Request('http://localhost' + route.path + query, init))
  }
  const mode = (action, extra = {}) => request('advisor', { sessionId: 'worker', action, confirmed: true, ...extra })
  const status = () => request('advisor', undefined, '?sessionId=worker').then(r => r.json())
  const run = (sid, name, args) => tools.get('coord_' + name).execute(args, { agent: agents.get(sid) })
  const digest = async sid => (await hooks.get('agent/pre-step')({ agent: agents.get(sid) }, async () => ({ messages: [] }))).messages.map(m => m.content[0].text).join('\n')
  return { dir, agents, routes, reload, request, mode, status, run, digest, prompt: sid => section.text({ agent: agents.get(sid) }) }
}

test('confirmed retirement releases only owned live leases, retaining exact saved cards and takeover metadata', async t => {
  const b = await fixture(t)
  await b.run('worker', 'claim', { role: 'one', handoff: { pending: 'outdated' } })
  await b.run('worker', 'claim', { role: 'one', handoff: { pending: 'saved' }, task: 'finish', topics: ['topic'] })
  await b.run('worker', 'claim', { role: 'two' })
  await b.run('other', 'claim', { role: 'three' })
  const initial = await b.status()
  assert.deepEqual(initial.roles.map(row => [row.role, row.cardAvailable]), [['one', true], ['two', false]])
  const options = { expectedClaimIds: initial.roles.map(row => row.claimId).reverse() }
  b.agents.get('worker').status = 'running'
  assert.equal((await (await b.mode('retire', options)).json()).code, 'busy')
  assert.deepEqual(await b.status(), initial)
  b.agents.get('worker').status = 'idle'
  assert.equal((await (await b.mode('retire', { expectedClaimIds: [] })).json()).code, 'stale')
  assert.equal((await b.mode('retire', { confirmed: false })).status, 400)
  assert.deepEqual(await b.status(), initial)
  const retired = await (await b.mode('retire', options)).json()
  assert.deepEqual(retired.roles.map(r => [r.role, r.cardAvailable]), [['one', true], ['two', false]])
  const takeover = (sessionId, role, expectedClaimId) => b.request('takeover', { sessionId, role, expectedClaimId, confirmed: true })
  const { claimId } = retired.roles[0]
  assert.equal((await (await takeover('worker', 'one', claimId)).json()).code, 'advisor')
  assert.deepEqual((await (await takeover('other', 'one', claimId)).json()).card, { pending: 'saved' })
  assert.equal((await (await takeover('other', 'two', retired.roles[1].claimId)).json()).card, null)
  const ownerRoles = await (await b.request('advisor', undefined, '?sessionId=other')).json()
  assert.deepEqual(ownerRoles.roles.map(r => r.role).sort(), ['one', 'three', 'two'])
  assert.match(await b.digest('other'), /saved/)
  assert.doesNotMatch(await b.digest('other'), /saved/)
  const panel = await (await b.request('board')).json()
  assert.equal(panel.actors.rows.find(r => r.id === 'other').task, 'finish')
})

test('advisor mode survives retention and reload, suppresses routing and writes and resumes without a lease or away-time backlog', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2030, 0, 15) })
  const b = await fixture(t)
  await b.run('worker', 'claim', { role: 'review', name: 'Reviewer', handoff: { pending: 'long-lived' } })
  await b.digest('worker')
  const old = await b.run('other', 'post', { to: '*', text: 'old notice' })
  const id = old.match(/已发送 (\w+)/)[1]
  await b.mode('retire')
  t.mock.timers.tick(200 * 86400000)
  await b.run('other', 'post', { to: '*', text: 'away notice' })
  await b.reload()
  assert.deepEqual(await b.status(), { sessionId: 'worker', name: 'Reviewer', advisor: true, roles: [] })
  assert.match(b.prompt('worker'), /顾问模式/)
  assert.match(b.prompt('other'), /DSH会话联合插件·公约/)
  assert.equal(await b.digest('worker'), '')
  const chat = await b.run('other', 'post', { to: 'Reviewer', text: 'private' })
  assert.match(chat, /咨询请求/)
  assert.equal(chat, await b.run('other', 'post', { to: 'worker', text: 'private' }))
  for (const [tool, args] of [['claim', { role: 'review' }], ['post', { to: '*', text: 'x' }], ['ack', { id, status: 'done' }]]) {
    await assert.rejects(b.run('worker', tool, args), /顾问/)
  }
  assert.match(await b.run('worker', 'read', { id }), /old notice/)
  assert.doesNotMatch(await b.run('worker', 'read', { since: 0 }), /away notice/)
  b.agents.get('worker').status = 'running'
  assert.equal((await b.mode('resume')).status, 200)
  assert.deepEqual(await b.status(), { sessionId: 'worker', name: 'Reviewer', advisor: false, roles: [] })
  assert.doesNotMatch(await b.run('worker', 'read', { since: 0 }), /away notice/)
  await b.run('other', 'post', { to: 'Reviewer', text: 'back again' })
  assert.match(await b.digest('worker'), /back again/)
  await b.run('other', 'claim', { role: 'review' })
  assert.match(await b.digest('other'), /long-lived/)
})

test('board directory honors overrides, the existing Windows board, and portable profile and home defaults', async t => {
  const b = await fixture(t)
  assert.ok(b.prompt('worker').includes(b.dir))
  const originalProfile = process.env.DSH_PROFILE_DIR
  t.after(() => {
    if (originalProfile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = originalProfile
  })
  delete process.env.DSH_COORD_DIR
  process.env.DSH_PROFILE_DIR = path.join(b.dir, 'profile')
  const stat = fs.statSync.bind(fs)
  let legacyExists = false
  const legacy = 'D:\\DSH\\coord'
  t.mock.method(fs, 'statSync', (file, options) => file === path.join(legacy, 'log')
    ? { isDirectory: () => legacyExists } : stat(file, options))
  await b.reload()
  assert.ok(b.prompt('worker').includes(path.join(process.env.DSH_PROFILE_DIR, 'coord-bus')))
  delete process.env.DSH_PROFILE_DIR
  await b.reload()
  assert.ok(b.prompt('worker').includes(path.join(os.homedir(), '.dsh', 'coord-bus')))
  if (process.platform === 'win32') {
    legacyExists = true
    await b.reload()
    assert.ok(b.prompt('worker').includes(legacy))
  }
})

test('mode actions require a main session and explicit JSON intent', async t => {
  const b = await fixture(t)
  const route = b.routes.get('/api/coord-bus/advisor')
  assert.deepEqual(route.methods, ['GET', 'POST'])
  for (const [body, type, expected] of [['x', 'text/plain', 415], ['{', 'application/json', 400]]) {
    const response = await route.fetch(new Request('http://localhost' + route.path, { method: 'POST', headers: { 'Content-Type': type }, body }))
    assert.equal(response.status, expected)
  }
  assert.equal((await b.mode('retire', { sessionId: 'unknown' })).status, 404)
  assert.equal((await b.mode('invalid')).status, 400)
  assert.equal((await b.mode('retire', { expectedClaimIds: [123] })).status, 400)
  b.agents.get('worker').session.header.origin = 'subagent'
  assert.equal((await b.mode('retire')).status, 404)
})
