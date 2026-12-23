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
test('roleless advisors appear first; self and other successors are excluded; role handoffs are secondary',()=>{
  const {composer,render}=harness(); let selected
  const c=render(composer,{sessionId},[null,null,sessionId,null]); const picker=nodes(c).find(n=>n.type?.name==='RolePicker')
  const snapshot={directory:{advisors:[{sessionId,name:'Self'},selection,{sessionId:'other',name:'Gone',successorId:'another'}]},roles:[{kind:'released',holderId:'past',holderName:'RoleOnly',claimId:'c',role:'lead'}]}
  const p=render(picker.type,{...picker.props,choose:r=>selected=r},[false,false,snapshot,'',false]); assert.match(txt(p),/Former.*roleOptions/); assert.doesNotMatch(txt(p),/Self|Gone|RoleOnly/)
  nodes(p).find(n=>n.type==='button'&&txt(n).includes('Former')).props.onClick(); assert.equal(selected.kind,'session'); assert.equal(selected.sessionId,'retired')
})
test('session handoff validates both chat identities, posts only the agreed body and distinguishes pending from a delivered request',async()=>{
  for (const continuation of ['awaiting-reply','pending','requested','wrong-destination']) {
    const outcome={sessionId:continuation==='wrong-destination'?'other':sessionId,advisorId:'retired',requestId:'r',continuation}
    const {composer,render,calls,writes}=harness({ok:true,json:async()=>outcome}); const c=render(composer,{sessionId},[null,null,null,{sessionId,role:selection}]); const dialog=nodes(c).find(n=>n.type?.name==='TransferDialog')
    const d=render(dialog.type,dialog.props); assert.doesNotMatch(txt(d),/lease|ended|noCard/)
    await nodes(d).find(n=>n.type==='button' && txt(n)==='sessionConfirm').props.onClick(); assert.deepEqual(calls,[['api/coord-bus/succeed',{sessionId,advisorId:'retired',confirmed:true}]])
    if (continuation==='wrong-destination') { assert.equal(writes[2],'successionFailed'); continue }
    assert.equal(writes[3],outcome); const done=render(dialog.type,dialog.props,[true,false,'',outcome,null]); assert.match(txt(done),new RegExp(({pending:'successionPending',requested:'successionReady','awaiting-reply':'successionSent'})[continuation]))
  }
})
