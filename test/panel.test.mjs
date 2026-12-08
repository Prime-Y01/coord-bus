import assert from 'node:assert/strict'
import test from 'node:test'
import { projectBoard } from '../panel-bridge.js'

test('the board lists released roles with saved cards and keeps card contents out of the response', () => {
  const claim = { kind: 'claim', id: 'claim1', role: 'review', from: { sid: 'old', name: 'Old title' }, ts: '2026-12-01T10:00:00Z', lease_until: '2026-12-01T10:00:00Z' }
  const card = { kind: 'post', msg_kind: 'handoff', id: 'card1', role: 'review', from: claim.from, text: 'private-card-content' }
  const state = { roles: new Map([[claim.role, claim]]), posts: new Map([[card.id, card]]), acks: new Map(), superseded: new Map() }
  const data = projectBoard([claim, card], state, { old: { title: 'Latest title' } }, {})
  assert.deepEqual(data.roles, [{ role: 'review', claimId: 'claim1', holderId: 'old', holderName: 'Latest title', leaseUntil: '2026-12-01T10:00:00.000Z', cardAvailable: true }])
  assert.doesNotMatch(JSON.stringify(data), /private-card-content/)
  state.superseded.set(card.id, 'replacement')
  assert.equal(projectBoard([claim, card], state, {}, {}).roles[0].cardAvailable, false)
})

test('the board links directed posts and acknowledgements without including their contents', () => {
  const post = { kind: 'post', msg_kind: 'ask', id: 'request1', from: { name: '甲' }, to: ['乙'], text: 'private-question', topic: 'private-topic' }
  const ack = { kind: 'ack', id: 'ack1', ref: post.id, from: { name: '乙' }, status: 'done', text: 'private-result' }
  const state = { roles: new Map(), posts: new Map([[post.id, post]]), acks: new Map([[ack.id, ack]]), superseded: new Map() }
  const data = projectBoard([post, ack], state, {}, {})
  assert.deepEqual(data.actions.rows.map(({ actor, kind, target, ref }) => ({ actor, kind, target, ref })), [
    { actor: '乙', kind: 'done', target: '甲', ref: 'request1' },
    { actor: '甲', kind: 'ask', target: '乙', ref: '' },
  ])
  assert.doesNotMatch(JSON.stringify(data), /private-/)
})

test('request cards distinguish delivery from acceptance and keep unrelated receipts from closing tasks', () => {
  const post = { kind: 'post', msg_kind: 'ask', id: 'task', from: { sid: 'author', name: '甲' }, to: ['receiver'], text: 'private-question', need_by: '2020-01-01T00:00:00Z' }
  const state = { roles: new Map(), posts: new Map([[post.id, post]]), acks: new Map(), superseded: new Map(), delivered: new Map() }
  const project = () => projectBoard([post], state, {}, {}).requests
  assert.equal(project().rows[0].status, 'waiting')
  assert.equal(project().rows[0].overdue, undefined)
  const publicAsk = { ...post, to: ['*'], text: 'Public question' }
  assert.equal(projectBoard([publicAsk], state, {}, {}).requests.rows[0].overdue, true)
  state.delivered.set(post.id, new Set(['receiver']))
  assert.equal(project().rows[0].status, 'delivered')
  state.acks.set('other', { ref: post.id, status: 'done', from: { sid: 'other', name: '丙' } })
  assert.equal(project().rows[0].status, 'delivered')
  state.acks.set('receiver', { ref: post.id, status: 'blocked', from: { sid: 'receiver', name: '乙' }, text: 'private-receipt' })
  assert.equal(project().rows[0].status, 'blocked')
  assert.doesNotMatch(JSON.stringify(project()), /private-/)
  state.acks.get('receiver').status = 'done'
  assert.equal(project().total, 0)
})
