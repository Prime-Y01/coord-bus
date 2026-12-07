const LIMIT = 20
const postKinds = new Set(['notify', 'ask', 'decision', 'reply', 'handoff'])
const statuses = new Set(['acked', 'done', 'blocked'])
const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : ''
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : ''
const page = rows => ({ total: rows.length, rows: rows.slice(0, LIMIT) })

// This global panel has no session identity. Only an explicit broadcast can
// contribute message content, including when a caller supplies query parameters.
function broadcast(post) {
  return post?.kind === 'post' && (post.to === '*' || (Array.isArray(post.to) && post.to.includes('*')))
}

export function projectBoard(events, state, sessions, names, corrupt = 0) {
  const actions = [], decisions = [], requests = []
  const done = new Set([...state.acks.values()].filter(ack => ack.status === 'done').map(ack => ack.ref))
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    const base = { id: text(event.id, 64), actor: text(event.from?.name, 100), at: time(event.ts) }
    if (event.kind === 'claim') {
      actions.push({ ...base, kind: Date.parse(event.lease_until) <= Date.parse(event.ts) ? 'release' : 'claim', role: text(event.role, 24) })
    } else if (event.kind === 'ack' && state.posts.has(event.ref) && statuses.has(event.status)) {
      const original = state.posts.get(event.ref)
      actions.push({ ...base, kind: event.status, target: text(original.from?.name, 100), ref: text(event.ref, 64) })
    } else if (event.kind === 'post' && event.msg_kind === 'handoff') {
      actions.push({ ...base, kind: 'handoff', role: text(event.role, 24) })
    } else if (broadcast(event)) {
      const kind = postKinds.has(event.msg_kind) ? event.msg_kind : 'notify'
      const body = text(event.text, 500)
      const row = { ...base, kind, text: body.length < (event.text?.length || 0) ? `${body}…` : body, topic: text(event.key || event.topic, 100), due: time(event.need_by) }
      actions.push(row)
      if (state.superseded.has(event.id)) continue
      if (kind === 'decision' || (event.key && kind !== 'ask')) decisions.push(row)
      if (kind === 'ask' && !done.has(event.id)) requests.push(row)
    } else if (event.kind === 'post') {
      const targets = Array.isArray(event.to) ? event.to : [event.to]
      actions.push({ ...base, kind: postKinds.has(event.msg_kind) ? event.msg_kind : 'notify', target: text(targets.map(value => text(value, 100)).join(', '), 160), ref: text(event.ref, 64) })
    }
  }
  const now = Date.now()
  const actors = new Map()
  function actor(sid, fallback) {
    if (!actors.has(sid)) actors.set(sid, { id: text(sid, 100), actor: text(names[sid] || sessions[sid]?.title || fallback || sid, 100), roles: [], task: '', at: time(sessions[sid]?.seen) })
    return actors.get(sid)
  }
  for (const [sid, record] of Object.entries(sessions)) {
    if (Date.parse(record?.seen) >= now - 86400000) actor(sid)
  }
  const claims = [...state.roles.values()].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  for (const claim of claims) {
    if (!(Date.parse(claim.lease_until) > now) || !claim.from?.sid) continue
    const row = actor(claim.from.sid, claim.from.name)
    row.roles.push(text(claim.role, 24))
    if (claim.task) row.task = text(claim.task, 60)
    if (time(claim.ts) > row.at) row.at = time(claim.ts)
  }
  const roster = [...actors.values()].sort((a, b) => b.at.localeCompare(a.at))
  for (const row of roster) row.roles = row.roles.slice(0, LIMIT)
  const cards = new Set()
  for (const post of state.posts.values()) {
    if (post.msg_kind === 'handoff' && !state.superseded.has(post.id)) cards.add(post.role)
  }
  const roles = claims.slice().reverse().flatMap(claim => {
    const holderId = text(claim.from?.sid, 100)
    const role = text(claim.role, 24)
    if (!holderId || !role || typeof claim.id !== 'string') return []
    return [{ role, claimId: claim.id, holderId,
      holderName: text(names[holderId] || sessions[holderId]?.title || claim.from.name || holderId, 100),
      leaseUntil: time(claim.lease_until), cardAvailable: cards.has(role) }]
  })
  return { actions: page(actions), decisions: page(decisions), requests: page(requests), actors: page(roster), roles, corrupt, at: new Date(now).toISOString() }
}

export function registerBoardPanel(ctx, readLog, fold, readSessions, readNames) {
  ctx.inject(['connection'], scoped => {
    scoped.connection.fetch.register({
      path: '/api/coord-bus/board', methods: ['GET'], requestBody: 'buffered',
      async fetch() {
        const { events, corrupt } = readLog()
        return Response.json(projectBoard(events, fold(events), readSessions(), readNames(), corrupt), { headers: { 'Cache-Control': 'no-store' } })
      },
    })
  })
}
