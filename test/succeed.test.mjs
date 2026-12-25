import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-succeed-')), prev = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => { if (prev === undefined) delete process.env.DSH_COORD_DIR; else process.env.DSH_COORD_DIR = prev
    assert.equal(path.dirname(dir), os.tmpdir()); assert.match(path.basename(dir), /^coord-succeed-/); fs.rmSync(dir, { recursive: true, force: true }) })
  const all = new Map(), hooks = new Map(), routes = new Map(), tools = new Map()
  for (const id of ['old','new','other','child']) all.set(id, { session: { id, header: { id, ...(id === 'child' ? { origin: 'subagent' } : {}) }, snapshotEvents: () => [] }, turn: id === 'new' ? 0 : 1,
    inbox: { nextTurn: [], hasPending: false }, status: 'idle', whenIdle: async () => {},
    followup(m) { this.inbox.nextTurn.push(m); if (m.source.kind === 'coord-bus-takeover-confirmation') this.turn++ } })
  const svc = { agents: { get: id => all.get(id), list: () => [...all.values()], turnBoundaryOf: s => ({ lastTurn: all.get(s.id).turn }) },
    sessionPersistence: { stat: async id => ({ header: { id }, location: { kind: 'jsonl' } }) }, sessions: { flush: async () => true },
    sessionTitle: { get: s => s.title || (s.id === 'old' ? { title: '原主会话' } : null), rename: (s,title) => { s.title = {title} } },
    connection: { fetch: { register: r => routes.set(r.path, r) } } }
  const reload = async () => { const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
    apply({ inject: (deps, fn) => deps.every(d => svc[d]) && fn(svc), tools: { register: t => tools.set(t.name, t) }, systemPrompt: { section() {} }, on: (k, fn) => hooks.set(k, fn) }) }
  await reload()
  const call = (endpoint, body) => routes.get('/api/coord-bus/'+endpoint).fetch(new Request('http://localhost/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}))
  const succeed = (sessionId='new', advisorId='old', confirmed=true) => call('succeed',{sessionId,advisorId,confirmed})
  const mode = (action,id='old') => call('advisor',{sessionId:id,action,confirmed:true})
  const digest = async id => (await hooks.get('agent/pre-step')({agent:all.get(id),messages:[]},async()=>({kind:'enter',messages:[]}))).messages.map(m=>m.content[0].text).join('\n')
  const answer = (ref,text,to='new',sid='old') => tools.get('coord_post').execute({kind:'reply',ref,to,text},{agent:all.get(sid)})
  const run = (sid, name, args) => tools.get('coord_' + name).execute(args, { agent: all.get(sid) })
  return { all, svc, mode, succeed, answer, digest, reload, routes, run, request: call }
}

test('roleless advisor succession persists blank main, is idempotent across reload and wakes successor exactly once', async t => {
  const b = await setup(t)
  assert.equal((await b.succeed()).status,409); assert.equal((await b.mode('retire')).status,200)
  const [first, second] = await Promise.all([b.succeed(),b.succeed()]); assert.equal(first.status,200)
  const r = await first.json(); assert.equal(r.continuation,'awaiting-reply'); assert.equal(r.requestId,(await second.json()).requestId)
  assert.equal(b.all.get('new').turn,1); assert.equal(b.all.get('old').inbox.nextTurn.length,1)
  assert.match(await b.digest('old'),/概括各项目目标/); assert.doesNotMatch(await b.digest('other'), /概括各项目目标/)
  await b.reload(); assert.equal((await (await b.succeed('other')).json()).code,'already_succeeded')
  await assert.rejects(b.answer(r.requestId,'spoof','new','other')); await assert.rejects(b.answer(r.requestId,'hello','other'))
  await assert.rejects(b.answer(r.requestId,'答'.repeat(6001)),/6000/)
  const summary='项目路径及遗留问题'.repeat(400); await b.answer(r.requestId,summary); await b.answer(r.requestId,summary)
  assert.equal(b.all.get('new').inbox.nextTurn.length,2); assert.match(await b.digest('new'),/核对目标、文件和待办/)
  assert.doesNotMatch(await b.digest('new'),/核对目标、文件和待办/)
  assert.equal((await (await b.succeed()).json()).continuation,'requested'); assert.doesNotMatch(await (await b.routes.get('/api/coord-bus/board').fetch()).text(),/项目路径及遗留问题/)
  await b.mode('resume'); await b.mode('retire'); assert.equal((await b.succeed('other')).status,200)
})

test('session succession refuses bad sources and destinations, preserves pending wake and retries without a new request', async t => {
  const b=await setup(t); await b.mode('retire')
  assert.equal((await b.succeed('old')).status,400); assert.equal((await b.succeed('new','old',false)).status,400)
  assert.equal((await b.succeed('child')).status,404); assert.equal((await b.succeed('new','child')).status,404)
  await b.mode('retire','other'); assert.equal((await (await b.succeed('other')).json()).code,'advisor')
  b.svc.sessions.flush=async()=>false; assert.equal((await (await b.succeed()).json()).code,'session_not_saved'); b.svc.sessions.flush=async()=>true
  const a=b.all.get('old'), fn=a.followup; a.followup=()=>{throw Error('unavailable')}
  const pending=await (await b.succeed()).json(); assert.equal(pending.continuation,'pending'); a.followup=fn
  const retry=await (await b.succeed()).json(); assert.equal(retry.requestId,pending.requestId); assert.equal(retry.continuation,'awaiting-reply')
  await b.mode('resume'); await assert.rejects(b.answer(retry.requestId,'stale'))
})

test('an advisor whose work was already handed over by the old role flow is not succeeded a second time', async t => {
  const b = await setup(t)
  await b.run('old', 'claim', { role: '主控', task: '负责总控' })
  assert.equal((await b.mode('retire')).status, 200)
  const before = await (await b.routes.get('/api/coord-bus/board').fetch()).json()
  assert.equal(before.directory.advisors.find(row => row.sessionId === 'old').succeeded, undefined)
  const candidate = before.roles.find(row => row.role === '主控')
  assert.equal(candidate.kind, 'advisor')
  const transferred = await b.request('takeover', { sessionId: 'new', role: '主控', expectedClaimId: candidate.claimId, confirmed: true, continueWork: true, consultAdvisor: true })
  assert.equal(transferred.status, 200)
  const after = await (await b.routes.get('/api/coord-bus/board').fetch()).json()
  assert.equal(after.directory.advisors.find(row => row.sessionId === 'old').succeeded, true)
  assert.match(await b.digest('old'), /私下回复一次/)
  for (const receiver of ['new', 'other']) {
    const response = await b.succeed(receiver, 'old')
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'already_succeeded')
  }
  assert.doesNotMatch(await b.digest('old'), /请概括各项目目标/)
})
