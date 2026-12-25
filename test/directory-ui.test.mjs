import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { projectBoard, inheritedThroughRoleTransfer } from '../panel-bridge.js'

const now = Date.now()
const iso = delta => new Date(now + delta).toISOString()
function fixture() {
  const claims = Array.from({ length: 25 }, (_, i) => ({ kind: 'claim', role: `role${i}`, id: `claim${i}`, ts: iso(-10000), lease_until: iso(86400000), from: { sid: `s${i}`, name: 'Historical' } }))
  claims.push({ ...claims[0], id: 'expired', role: 'expiredRole', lease_until: iso(-5000) })
  const modes = ['retired', 'no-role'].map(sid => ({ kind: 'advisor-mode', from: { sid, name: `Fallback ${sid}` }, advisor: true }))
  const state = { roles: new Map(claims.map(c => [c.role, c])), advisors: new Set(modes.map(m => m.from.sid)), posts: new Map(), acks: new Map(), superseded: new Map() }
  return projectBoard([...claims, ...modes], state, { s24: { title: 'User rename' }, retired: { title: 'Retired now' } }, { s24: 'Old', retired: 'Old' })
}

test('directory is complete beyond the actor preview, names current owners, and includes advisors without roles', () => {
  const data = fixture()
  assert.equal(data.actors.rows.length, 20)
  assert.equal(data.directory.leases.length, 25)
  assert.ok(data.directory.leases.some(row => row.sessionId === 's24' && row.name === 'User rename' && row.role === 'role24'))
  assert.deepEqual(data.directory.advisors, [{ sessionId: 'retired', name: 'Retired now' }, { sessionId: 'no-role', name: 'Fallback no-role' }])
  assert.ok(!data.directory.leases.some(row => row.role === 'expiredRole'))
})

test('an advisor already handed over through the old role flow is not offered again', () => {
  const events = [
    { kind: 'advisor-mode', id: 'retire', advisor: true, from: { sid: 'old', name: 'Old' } },
    { kind: 'claim', id: 'takeover', role: '主控', consult_from: 'old', from: { sid: 'new', name: 'New' }, lease_until: iso(-1000) },
  ]
  const state = { advisors: new Set(['old']), modeChanges: new Map([['old', [{ at: 0, advisor: true }]]]),
    positions: new Map(events.map((event, at) => [event.id, at])), roles: new Map(), posts: new Map(), acks: new Map(), superseded: new Map() }
  assert.equal(inheritedThroughRoleTransfer(events, state, 'old'), true)
  assert.deepEqual(projectBoard(events, state, { old: { title: '主控-五代' }, new: { title: '主控-六代' } }, {}).directory.advisors,
    [{ sessionId: 'old', name: '主控-五代', succeeded: true }])
  // A later retirement is a new interval: the earlier successor does not block it.
  const later = { kind: 'advisor-mode', id: 'again', advisor: true, from: { sid: 'old', name: 'Old' } }
  assert.equal(inheritedThroughRoleTransfer([...events, later], { ...state, positions: new Map([...state.positions, [later.id, 2]]), modeChanges: new Map([['old', [{ at: 0, advisor: true }, { at: 2, advisor: true }]]]) }, 'old'), false)
  // A plain claim by a new holder never had a predecessor handoff.
  assert.equal(inheritedThroughRoleTransfer([events[0], { ...events[1], consult_from: undefined }], state, 'old'), false)
})

test('a stale alias cannot keep a completed named request open or close it with the wrong receipt', () => {
  const post = { kind: 'post', msg_kind: 'ask', id: 'req', from: { sid: 'sender' }, to: '甲' }
  const receipt = { ref: post.id, from: { sid: 'current', name: '乙' }, status: 'done' }
  const state = { roles: new Map(), posts: new Map(), acks: new Map([['ack', receipt]]), superseded: new Map(), delivered: new Map() }
  const sessions = { current: { title: '甲' }, unrelated: { title: '丙' } }, names = { current: '乙', unrelated: '甲' }
  const pending = () => projectBoard([post], state, sessions, names).requests.total
  assert.equal(pending(), 0)
  state.delivered.set(post.id, new Set(['current']))
  sessions.current.title = '丁'
  assert.equal(pending(), 0)
  receipt.from = { sid: 'unrelated', name: '甲' }
  assert.equal(pending(), 1)
  state.delivered.clear()
  assert.equal(pending(), 1)
})

// Render the registered components with deterministic hook snapshots so the test
// exercises their labels and filtering, not a duplicate selector or the live UI.
function client() {
  const slots = new Map(); let values = []
  const React = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props, children }), useState: fallback => [values.length ? values.shift() : fallback, () => {}], useRef: () => ({}), useId: () => 'id', useEffect() {}, useLayoutEffect() {}, useReducer: () => [0, () => {}] }
  const loader = { load({ factory }) { factory(() => React).apply({ effect() {}, locale: { bind: () => key => key }, slots: { inject: (_, fn) => fn(), register: (opts, fn) => slots.set(opts.name, fn) } }) } }
  vm.runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window: { __ModuleLoader__: loader } })
  return { slots, render(component, props, state) { values = [...state]; return component({ t: key => key, useLocale: () => 'en', useSession: () => false, ...props }) } }
}
function nodes(node) { return !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(nodes) : [node, ...node.children.flatMap(nodes)] }
function text(node) { return node == null || typeof node === 'boolean' ? '' : Array.isArray(node) ? node.map(text).join(' ') : typeof node === 'object' ? text(node.children) : String(node) }

test('both directory sections obey board search by session id or role', () => {
  const { slots, render } = client()
  for (const [query, match, excluded] of [['s24', 'User rename', 'Fallback no-role'], ['role24', 'User rename', 'Retired now'], ['no-role', 'Fallback no-role', 'User rename']]) {
    const board = render(slots.get('main'), {}, [fixture(), '', false, query])
    const dir = nodes(board).filter(n => n.type === 'section' && ['leases', 'advisors'].includes(n.props?.key))
    assert.equal(dir.length, 2); assert.ok(text(dir).includes(match)); assert.ok(!text(dir).includes(excluded))
  }
})

test('advisor and transfer confirmation use the exact destination, never another open session name', () => {
  const { slots, render } = client()
  const sessionId = 'dest', role = { role: 'writer', holderName: 'previous' }
  const view = render(slots.get('conversation.input.left'), { sessionId }, [sessionId, { sessionId: 'other', name: 'Wrong name' }, null, { sessionId, role }])
  const children = nodes(view).filter(n => typeof n.type === 'function')
  const advisor = children.find(n => n.type.name === 'AdvisorDialog'), transfer = children.find(n => n.type.name === 'TransferDialog')
  assert.equal(transfer.props.recipient, null)
  const state = { sessionId, name: 'Current title', advisor: false, roles: [] }
  const advisorText = text(render(advisor.type, advisor.props, [state, '', false, false]))
  assert.match(advisorText, /modeFor · Current title/); assert.match(advisorText, /localLeaseHint/)
  assert.match(text(render(transfer.type, transfer.props, [false, '', null, state])), /destination · Current title/)
  assert.doesNotMatch(text(render(transfer.type, transfer.props, [false, '', null, { ...state, sessionId: 'other' }])), /Current title/)
})
