import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

async function fixture(t) {
  const prior = process.env.DSH_COORD_DIR, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-leases-'))
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (prior === undefined) delete process.env.DSH_COORD_DIR; else process.env.DSH_COORD_DIR = prior
    assert.equal(path.dirname(dir), os.tmpdir()); assert.match(path.basename(dir), /^manual-leases-/); fs.rmSync(dir, { recursive:true, force:true })
  })
  const routes = new Map(), tools = new Map(), hooks = new Map(), agents = new Map(['A','B','C','child'].map(id => [id, { session: { id, header: id === 'child' ? {origin:'subagent'} : {}, snapshotEvents: () => [] }, status:'idle' }]))
  const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
  apply({tools:{register: t => tools.set(t.name,t)},systemPrompt:{section(){}},on:(k,fn)=>hooks.set(k,fn),inject(_,fn){fn({agents,connection:{fetch:{register:r=>routes.set(r.path,r)}}})}})
  const call = (endpoint,id,body) => routes.get('/api/coord-bus/'+endpoint).fetch(new Request('http://localhost/?sessionId='+id, body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:id,confirmed:true,...body})}))
  const mutate = (id,action,more={}) => call('leases',id,{role:'评审',action,...more})
  const run = (id,k,args) => tools.get('coord_'+k).execute(args,{agent:agents.get(id)})
  const digest = async id => (await hooks.get('agent/pre-step')({agent:agents.get(id),messages:[]},async()=>({kind:'enter',messages:[]}))).messages.map(m=>m.content[0].text).join('\n')
  return {call,mutate,run,digest}
}

test('manual shifts require CAS and confirmation, renew from now, expire without work, enforce exact ownership',async t=>{
  const b=await fixture(t); t.mock.timers.enable({apis:['Date'],now:Date.UTC(2030,0,15)})
  const get=async()=> (await b.call('leases','A')).json()
  assert.deepEqual((await get()).leases,[])
  for(const more of [{confirmed:false},{leaseHours:0},{leaseHours:49},{leaseHours:'3'},{role:' '},{continueWork:true}]) assert.equal((await b.mutate('A','claim',more)).status,400)
  assert.equal((await b.mutate('child','claim')).status,404)
  const first=await (await b.mutate('A','claim',{leaseHours:48})).json(); const firstId=first.leases[0].claimId
  assert.equal(Date.parse(first.leases[0].leaseUntil),Date.now()+48*3600000)
  assert.equal((await b.mutate('B','claim')).status,409)
  for(const [id,act] of [['B','release'],['B','renew'],['A','takeover']]) assert.equal((await b.mutate(id,act,{expectedClaimId:firstId})).status,409)
  t.mock.timers.tick(60000)
  const matches=await Promise.all([b.mutate('A','renew',{expectedClaimId:firstId,leaseHours:.5}),b.mutate('A','renew',{expectedClaimId:firstId,leaseHours:.5})]); assert.deepEqual(matches.map(r=>r.status).sort(),[200,409]);const next=(await get()).leases[0]
  assert.equal(Date.parse(next.leaseUntil),Date.now()+1800000)
  assert.equal((await b.mutate('B','takeover',{expectedClaimId:firstId})).status,409)
  const third=await(await b.mutate('B','takeover',{expectedClaimId:next.claimId})).json(); assert.equal(third.leases[0].holderId,'B')
  assert.equal((await b.mutate('B','release',{expectedClaimId:third.leases[0].claimId})).status,200);assert.deepEqual((await get()).leases,[])
  await b.mutate('B','claim',{leaseHours:.5}); t.mock.timers.tick(1800001);assert.deepEqual((await get()).leases,[])
  await b.call('advisor','C',{action:'retire'});assert.equal((await b.mutate('C','claim')).status,409);assert.equal((await(await b.call('leases','C')).json()).advisor,true)
})

test('manual shift never delivers old role mail, cards or task; same-second subsequent mail survives renewal',async t=>{
  const b=await fixture(t);t.mock.timers.enable({apis:['Date'],now:Date.UTC(2030,0,15)})
  await b.run('A','claim',{role:'评审',task:'previous duty',handoff:{pending:'old card'}})
  await b.run('C','post',{to:'@评审',kind:'ask',text:'prior message'})
  const cur=(await(await b.call('leases','B')).json()).leases[0]
  const moved=await(await b.mutate('B','takeover',{expectedClaimId:cur.claimId})).json();assert.equal(moved.leases[0].holderId,'B')
  await b.run('C','post',{to:'@评审',kind:'ask',text:'new message'})
  await b.mutate('B','renew',{expectedClaimId:moved.leases[0].claimId}); await b.run('B','claim',{role:'评审',leaseHours:3})
  const inbox=await b.digest('B'); assert.match(inbox,/new message/);assert.doesNotMatch(inbox,/prior message|old card|previous duty|【DSH会话联合插件·交接】|【顾问咨询/)
})
