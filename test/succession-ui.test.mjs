import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

function harness(reply) {
  const slots = {}, calls = [], writes = []
  let values = [], i = 0
  const React = { createElement: (type, props, ...children) => ({ type, props, children }), Fragment: 'fragment', useEffect() {}, useLayoutEffect() {}, useId: () => 'id', useRef: current => ({ current }), useReducer: () => [0, () => {}], useState(fallback) { const k=i++; return [k in values ? values[k] : fallback, val => writes[k]=val] } }
  const loader = {load({factory}) {factory(() => React).apply({ effect() {}, locale: { bind: () => k => k }, slots: { inject: (_, fn) => fn(), register: (opts, fn) => slots[opts.name]=fn } })}}
  vm.runInNewContext(readFileSync(new URL('../client.js',import.meta.url),'utf8'), { window: { __ModuleLoader__: loader, fetch: async (url,opts) => { calls.push([url,JSON.parse(opts.body)]); return reply } } })
  const render = (fn, props, state = []) => { values=state; i=0; return fn({ t:k=>k,useLocale:()=> 'en',useSession:()=>false,...props }) }
  return { composer: slots['conversation.input.left'], render, calls, writes }
}
const nodes = n => !n || typeof n!=='object'? [] : Array.isArray(n)? n.flatMap(nodes):[n,...n.children.flatMap(nodes)]
const txt = n => n == null || typeof n==='boolean' ? '' : Array.isArray(n)? n.map(txt).join(' '):typeof n==='object'?txt(n.children):String(n)
const sessionId='new'; const selection={kind:'session',sessionId:'retired',name:'Former'}
test('only available advisor chats appear in the succession picker; no roles are offered here',()=>{
  const {composer,render}=harness(); let selected
  const c=render(composer,{sessionId},[null,null,sessionId,null]); const picker=nodes(c).find(n=>n.type?.name==='RolePicker')
  const snapshot={directory:{advisors:[{sessionId,name:'Self'},selection,{sessionId:'other',name:'Gone',successorId:'another'},{sessionId:'legacy',name:'AlreadySucceeded',succeeded:true}]},roles:[{kind:'released',holderId:'past',holderName:'RoleOnly',claimId:'c',role:'lead'}]}
  const p=render(picker.type,{...picker.props,choose:r=>selected=r},[snapshot,'',false]); assert.match(txt(p),/Former/); assert.doesNotMatch(txt(p),/Self|Gone|AlreadySucceeded|RoleOnly|roleOptions/)
  nodes(p).find(n=>n.type==='button'&&txt(n).includes('Former')).props.onClick(); assert.equal(selected.kind,'session'); assert.equal(selected.sessionId,'retired')
})
test('session handoff validates both chat identities, posts only the agreed body and distinguishes pending from a delivered request',async()=>{
  for (const continuation of ['awaiting-reply','pending','requested','wrong-destination']) {
    const outcome={sessionId:continuation==='wrong-destination'?'other':sessionId,advisorId:'retired',requestId:'r',continuation}
    const {composer,render,calls,writes}=harness({ok:true,json:async()=>outcome}); const c=render(composer,{sessionId},[null,null,null,{sessionId,role:selection}]); const dialog=nodes(c).find(n=>n.type?.name==='TransferDialog')
    const d=render(dialog.type,dialog.props); assert.doesNotMatch(txt(d),/lease|ended|noCard/)
    await nodes(d).find(n=>n.type==='button' && txt(n)==='sessionConfirm').props.onClick(); assert.deepEqual(calls,[['api/coord-bus/succeed',{sessionId,advisorId:'retired',confirmed:true}]])
    if (continuation==='wrong-destination') { assert.equal(writes[1],'successionFailed'); continue }
    assert.equal(writes[2],outcome); const done=render(dialog.type,dialog.props,[false,'',outcome,null]); assert.match(txt(done),new RegExp(({pending:'successionPending',requested:'successionReady','awaiting-reply':'successionSent'})[continuation]))
  }
})

test('leases are separate, permit only the applicable actions, and confirm a selected duration and revision',async()=>{
  const ours={role:'ourRole',holderName:'New',holderId:sessionId,claimId:'own',leaseUntil:'2040-02-02'}, theirs={...ours,role:'theirRole',holderName:'Old',holderId:'other',claimId:'prior'}
  const state={sessionId,name:'New',advisor:false,leases:[ours,theirs]}
  const {composer,render,calls,writes}=harness({ok:true,json:async()=>state}); const root=render(composer,{sessionId},[null,null,null,null,sessionId]); const d=nodes(root).find(n=>n.type?.name==='LeaseDialog')
  const panel=(s,pending=null,role='open',hours='12')=>render(d.type,d.props,[s,'',role,hours,pending,false,''])
  const button=(tree,label)=>nodes(tree).find(n=>n.type==='button'&&txt(n)===label)
  const lease=panel(state); assert.ok(nodes(root).some(n=>n.type==='button' && n.props['aria-label']==='manageLeases')); const rows=nodes(lease).filter(n=>n.type==='li'); assert.match(txt(rows[0]),/leaseRenew.*leaseRelease/); assert.doesNotMatch(txt(rows[1]),/leaseRenew|leaseRelease/); assert.match(txt(rows[1]),/leaseTake/)
  for(const [label,action,role,claim] of [['leaseClaim','claim','open'],['leaseRenew','renew','ourRole','own'],['leaseRelease','release','ourRole','own'],['leaseTake','takeover','theirRole','prior']]){
    button(lease,label).props.onClick(); const dialog=panel(state,writes[4]); assert.match(txt(dialog),new RegExp(role)); const count=calls.length; await button(dialog,'confirmLease').props.onClick(); assert.equal(calls.length,count+1); assert.deepEqual(calls.at(-1),['api/coord-bus/leases',{ action,role,...claim&&{expectedClaimId:claim},...action!=='release'&&{leaseHours:12},sessionId,confirmed:true }]); assert.equal(writes[0],state)
  }
  assert.equal(button(panel(state,null,'ourRole'),'leaseClaim').props.disabled,true); assert.equal(button(panel(state,null,'test','49'),'leaseClaim').props.disabled,true)
  const advisor=panel({...state,advisor:true}); assert.match(txt(advisor),/leaseReadOnly/); assert.doesNotMatch(txt(advisor),/leaseClaim|leaseTake|leaseRenew|leaseRelease/)
})
