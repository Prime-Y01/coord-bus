import test from 'node:test'
import assert from 'node:assert/strict'
import { buildResponseResolver, projectBoard } from '../panel-bridge.js'

const ask = { id: 'q', kind: 'post', msg_kind: 'ask', from: { sid: 'a', name: 'Alice' }, to: ['Bob'], text: 'private-ask' }
const post = (id, kind, from, to, ref = 'q') => ({ id, kind: 'post', msg_kind: kind, from: { sid: from }, to, ref, text: 'private-answer' })
const ack = (id, sid, status) => ({ id, kind: 'ack', ref: 'q', from: { sid }, status, text: 'private-note' })
const delivered = (id, sid, name) => ({ id, kind: 'delivered', ref: 'q', from: { sid, name }, listed: true })
const sessions = { a: { title: 'Alice' }, b: { title: 'Bob' }, c: { title: 'Chris' } }
function fixture(events, superseded = [], records = sessions) {
  const state = { posts: new Map(), roles: new Map(), delivered: new Map(), acks: new Map(), superseded: new Set(superseded) }
  for (const e of events) {
    if (e.kind === 'post') state.posts.set(e.id, e)
    if (e.kind === 'ack') state.acks.set(e.ref+'|'+e.from.sid, e)
    if (e.kind === 'delivered' && e.listed) { if (!state.delivered.has(e.ref)) state.delivered.set(e.ref,new Set()); state.delivered.get(e.ref).add(e.from.sid) }
  }
  const resolve = buildResponseResolver(events,state,records,{})
  return { result: resolve(events[0]), board: projectBoard(events,state,records,{}) }
}

test('explicit reply or answering decision by recipient directed back to sender closes a question, not an acknowledgement', () => {
  for (const kind of ['reply','decision']) {
    const {board,result} = fixture([ask,ack('1','b','acked'),post('2',kind,'b','Alice')])
    assert.equal(result.closed,true); assert.equal(result.progress.answered,1); assert.equal(result.progress.done,0)
    assert.equal(board.requests.total,0); assert.equal(board.requests.summary.closedByReply,1)
    assert.doesNotMatch(JSON.stringify(board), /private-/)
  }
})

test('no reply inference from proximity, topic, unrelated reference, unrelated sender/destination, or replaced reply', () => {
  const events = [ask, delivered('1','b','Bob'),post('2','reply','b','a','different'),post('3','reply','b','other'),post('4','reply','other','a'),post('5','notify','b','a'),post('6','reply','b','a'),ack('7','other','done')]
  const {result} = fixture(events,['6']); assert.equal(result.closed,false); assert.equal(result.status,'delivered'); assert.equal(result.receipts.length,0)
})

test('multicast counts distinct recipients separately and resolves delivery-era names before renamed titles', () => {
  const q = { ...ask,to:['Bob','Chris'] }; const events = [q, delivered('1','b','Bob'),delivered('2','c','Chris'),post('3','reply','b','a'),ack('4','b','done')]
  const records = { ...sessions, b:{title:'Chris'}, c:{title:'Other'} }
  const first = fixture(events,[],records).result; assert.equal(first.closed,false); assert.equal(first.status,'partial'); assert.equal(first.progress.answered,1); assert.equal(first.progress.delivered,1)
  const {result,board} = fixture([...events,ack('5','c','done')],[],records); assert.equal(result.closed,true); assert.equal(board.requests.summary.closedMixed,1)
})

test('blocked or accepted is not answered, role delivery is required, ambiguous title never resolves by guess', () => {
  for (const status of ['blocked','acked']) assert.equal(fixture([ask,ack('ack','b',status)]).result.status,status)
  const role = {...ask,to:'@review'}
  assert.equal(fixture([role,post('r','reply','b','a')]).result.closed,false)
  assert.equal(fixture([role,delivered('1','b','Bob'),post('r','reply','b','a')]).result.closed,true)
  assert.equal(fixture([ask,post('r','reply','b','a')],[],{...sessions,c:{title:'Bob'}}).result.closed,false)
})
