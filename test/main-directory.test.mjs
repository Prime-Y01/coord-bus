import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

test('DSH headers fence old child/phantom leases without removing durable main advisors; titles refresh before a renamed session speaks', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-main-directory-'))
  const previous = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_COORD_DIR; else process.env.DSH_COORD_DIR = previous
    assert.equal(path.dirname(dir), os.tmpdir()); assert.match(path.basename(dir), /^coord-main-directory-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const main = { session: { id: 'main', header: { id: 'main' }, title: 'DSH current' }, status: 'idle' }
  const child = { session: { id: 'child', header: { id: 'child', origin: 'subagent' }, title: 'DSH current' } }
  const headers = [main.session.header, child.session.header, { id: 'offline' }, { id: 'old-child', origin: 'subagent' }]
  const hooks = {}, routes = {}, tools = {}, host = {
    agents: { list: () => [main, child], get: sid => [main, child].find(agent => agent.session.id === sid) },
    sessionPersistence: { list: async () => headers.map(header => ({ header })) },
    sessionTitle: { get: s => ({ title: s.title }) },
    sessionProjections: { getProjectionsFromCache: h => ({ values: { title: h.id === 'offline' ? 'Cold advisor' : null } }) },
    connection: { fetch: { register: route => routes[route.path.split('/').at(-1)] = route } },
  }
  const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
  apply({ inject: (_deps, fn) => fn(host), tools: { register: tool => tools[tool.name] = tool },
    on: (key, fn) => hooks[key] = fn, systemPrompt: { section() {} } })
  const ts = new Date().toISOString(), until = new Date(Date.now() + 3600000).toISOString()
  const records = ['offline', 'main', 'old-child', 'blank-persist'].map(sid => [sid, { seen: ts, title: 'obsolete' }])
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(Object.fromEntries(records)))
  const history = records.map(([sid]) => ({ v: 1, kind: 'claim', id: sid, role: sid, from: { sid, name: 'outdated' }, ts, lease_until: until }))
  history.push(...['offline','old-child','blank-persist'].map(sid => ({ v: 1, kind: 'advisor-mode', id: `${sid}-off`, from: { sid }, advisor: true, ts })))
  const logfile = path.join(dir, 'log', ts.slice(0, 7) + '.jsonl'); fs.mkdirSync(path.dirname(logfile), { recursive: true })
  fs.writeFileSync(logfile, history.map(e => JSON.stringify(e)).join('\n') + '\n')
  hooks['agent/created']({ agent: child })
  assert.equal('child' in JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'))), false)
  await assert.rejects(tools.coord_claim.execute({ role: 'no' }, { agent: child }), /主会话/)
  const board = () => routes.board.fetch().then(r => r.json())
  const first = await board()
  assert.deepEqual(first.roles.map(r => r.holderId).sort(), ['main','offline'])
  assert.deepEqual(first.directory.advisors, [{ sessionId: 'offline', name: 'Cold advisor' }])
  assert.equal(first.roles.find(r => r.holderId === 'main').holderName, 'DSH current')
  await tools.coord_claim.execute({ role: 'old-child' }, { agent: main })
  const digest = () => hooks['agent/pre-step']({ agent: main }, async () => ({ messages: [] })).then(d => d.messages.map(m => m.content[0].text).join(' '))
  assert.doesNotMatch(await digest(), /blank-persist|old-child.*outdated/)
  main.session.title = 'Renamed'; hooks['session/event'](main.session, { type: 'session/title', data: { title: 'Renamed' } })
  assert.match(await digest(), /我的显示名：Renamed/)
  const advisor = await routes.advisor.fetch(new Request('http://localhost/api/coord-bus/advisor?sessionId=main')).then(r => r.json())
  assert.equal(advisor.name, 'Renamed'); assert.equal(advisor.sessionId, 'main')
  assert.equal((await board()).roles.find(r => r.holderId === 'main').holderName, 'Renamed')
  assert.ok(fs.readFileSync(logfile, 'utf8').includes('blank-persist'))
})
