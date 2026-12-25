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

// Board events are in append order, including claims made in the same second.
// Only a retained claim identifies the prior holder. A role name in a title or
// a handoff card from an earlier holder does not establish ownership.
export function transferCandidates(events, state, now = Date.now()) {
  const holders = new Map(), cards = new Map(), releaseCards = new Set()
  for (let index = 0; index < events.length; index++) {
    const event = events[index]
    if (event.kind === 'claim') {
      if (holders.has(event.role) && holders.get(event.role) !== event.from?.sid) cards.delete(event.role)
      holders.set(event.role, event.from?.sid)
    } else if (event.kind === 'post' && event.msg_kind === 'handoff' && !state.superseded.has(event.id)) {
      if (!['done', 'pending', 'redlines', 'backups', 'live'].some(key => typeof event.handoff?.[key] === 'string' && event.handoff[key].trim())) {
        cards.delete(event.role)
        continue
      }
      cards.set(event.role, event)
      const claim = events[index - 1]
      if (claim?.kind === 'claim' && claim.from?.sid === event.from?.sid && claim.role === event.role &&
          Date.parse(claim.lease_until) <= Date.parse(claim.ts)) releaseCards.add(claim.id)
    }
  }
  const candidates = []
  for (const claim of state.roles.values()) {
    if (!claim.from?.sid || !claim.role || typeof claim.id !== 'string') continue
    const latestCard = cards.get(claim.role)
    const card = latestCard?.from?.sid === claim.from.sid ? latestCard : null
    let kind
    if (state.advisors?.has(claim.from.sid)) kind = 'advisor'
    else if (Date.parse(claim.lease_until) > now) kind = 'live'
    else if (releaseCards.has(claim.id) && card) kind = 'released'
    else continue
    candidates.push({ claim, kind, card })
  }
  const rank = { advisor: 0, released: 1, live: 2 }
  return candidates.sort((a, b) => rank[a.kind] - rank[b.kind] || Date.parse(b.claim.ts) - Date.parse(a.claim.ts))
}

// The old role-handoff flow recorded the predecessor on the successor's claim.
// Such a transfer already handed work over, even if its lease later expired or
// was released. Only claims from the advisor's current retirement interval count.
export function inheritedThroughRoleTransfer(events, state, advisorId) {
  const retirement = state.modeChanges?.get(advisorId)?.at(-1)?.at
  if (!Number.isFinite(retirement)) return false
  return events.some(event => event.kind === 'claim' && event.consult_from === advisorId
    && Boolean(event.from?.sid) && (state.positions?.get(event.id) ?? -1) >= retirement)
}

// One evidence rule for the sidebar and the generated Markdown. Never infer a
// reply merely because the same two sessions chatted later or reused a topic.
export function buildResponseResolver(events, state, sessions = {}, names = {}) {
  const acknowledgements = new Map()
  for (const ack of state.acks.values()) {
    if (!statuses.has(ack.status)) continue
    const entries = acknowledgements.get(ack.ref) || []
    entries.push({ sid: ack.from?.sid, actor: text(ack.from?.name, 100), kind: ack.status, at: time(ack.ts) })
    acknowledgements.set(ack.ref, entries)
  }
  const currentName = (sid, fallback) => text(sessions[sid]?.title || names[sid] || fallback || sid, 100)
  const known = new Set([...Object.keys(sessions), ...Object.keys(names)])
  const byName = new Map(), replies = new Map(), deliveries = new Map()
  const collect = (map, key, item) => { if (!map.has(key)) map.set(key, []); map.get(key).push(item) }
  for (const sid of known) collect(byName, currentName(sid), sid)
  for (const ev of events) {
    if (!ev.ref || !ev.from?.sid) continue
    if (ev.kind === 'post' && (ev.msg_kind === 'reply' || ev.msg_kind === 'decision') && !state.superseded.has(ev.id)) collect(replies, ev.ref, ev)
    if (ev.kind === 'delivered' && ev.listed === true) collect(deliveries, ev.ref, ev)
  }
  return function resolve(event) {
    const sender = event.from?.sid, senderName = event.from?.name
    const latest = (acknowledgements.get(event.id) || []).filter(r => r.sid && r.sid !== sender).sort((a,b) => b.at.localeCompare(a.at))
    const targets = [...new Set(Array.isArray(event.to) ? event.to : [event.to])]
    const delivered = state.delivered?.get(event.id) || new Set()
    const matches = (replies.get(event.id) || []).filter(r => (event.msg_kind === 'ask' || r.msg_kind === 'reply') && r.from.sid !== sender && [].concat(r.to || []).some(t =>
      t === sender || (sender && (t === currentName(sender) || t === senderName) && !(byName.get(t) || []).some(id => id !== sender))))
    const witnesses = [...latest.map(r => [r.sid,r.actor]), ...matches.map(r => [r.from.sid,r.from.name])]
    const progress = { total: 0, answered: 0, done: 0, acked: 0, blocked: 0, delivered: 0, waiting: 0 }
    const seen = new Set(), used = new Set()
    for (const target of targets) {
      let ids = new Set(), group = false
      if (target === '*') { group = true; ids = new Set([...delivered,...witnesses.map(([id])=>id)]) }
      else if (typeof target === 'string' && /^[@#]/.test(target)) {
        // Mixed routes cannot assign a delivery to a particular role/topic retroactively.
        group = true; if (targets.length === 1) ids = new Set(delivered)
      } else if (known.has(target) || delivered.has(target) || witnesses.some(([id])=>id===target)) ids.add(target)
      else if (targets.length === 1 && delivered.size) ids = new Set(delivered)
      else {
        for (const d of deliveries.get(event.id) || []) if (d.from.name === target) ids.add(d.from.sid)
        if (!ids.size) ids = new Set(byName.get(target) || [])
        if (!ids.size) for (const [id,title] of witnesses) if (!known.has(id) && title === target) ids.add(id)
      }
      ids.delete(sender)
      if (!group && ids.size !== 1) ids.clear()
      if (!group && ids.size && seen.has([...ids][0])) continue // title and ID may name the same participant
      if (!group) for (const id of ids) seen.add(id)
      const received = latest.filter(r => ids.has(r.sid)); for (const r of received) used.add(r)
      const answer = matches.some(r=>ids.has(r.from.sid))
      const bucket = answer ? 'answered' : received.find(r=>r.kind==='done') ? 'done' : received[0]?.kind || ([...ids].some(id=>delivered.has(id)) ? 'delivered' : 'waiting')
      progress[bucket]++; progress.total++
    }
    const complete = progress.answered + progress.done
    const closed = complete > 0 && complete === progress.total
    const status = closed ? (progress.answered ? 'answered' : 'done') : complete ? 'partial' : progress.blocked ? 'blocked' : progress.acked ? 'acked' : progress.delivered ? 'delivered' : 'waiting'
    return { closed, status, progress, receipts: [...used].slice(0, 5).map(({ actor, kind, at }) => ({ actor, kind, at })) }
  }
}

export function projectBoard(events, state, sessions, names, corrupt = 0) {
  const actions = [], decisions = [], requests = [], modeNames = new Map()
  const now = Date.now()
  const currentName = (sid, fallback) => text(sessions[sid]?.title || names[sid] || fallback || sid, 100)
  const resolve = buildResponseResolver(events, state, sessions, names)
  const summary = { total: 0, closedByReply: 0, closedByDone: 0, closedMixed: 0, pending: 0, byStatus: {} }
  function addRequest(event, row) {
    if (event.msg_kind !== 'ask' || state.superseded.has(event.id)) return
    const {closed,status,progress,receipts} = resolve(event)
    summary.total++
    if (closed) { summary[progress.answered && progress.done ? 'closedMixed' : progress.answered ? 'closedByReply' : 'closedByDone']++; return }
    summary.pending++; summary.byStatus[status] = (summary.byStatus[status] || 0) + 1
    requests.push({ ...row, ...(broadcast(event) ? { due: time(event.need_by), overdue: Date.parse(event.need_by) <= now } : {}), status, progress, receipts })
  }
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    if (event.kind === 'advisor-mode' && event.from?.sid && event.from.name && !modeNames.has(event.from.sid)) modeNames.set(event.from.sid, event.from.name)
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
      addRequest(event, row)
    } else if (event.kind === 'post') {
      const targets = Array.isArray(event.to) ? event.to : [event.to]
      const row = { ...base, kind: postKinds.has(event.msg_kind) ? event.msg_kind : 'notify', target: text(targets.map(value => text(value, 100)).join(', '), 160), ref: text(event.ref, 64) }
      actions.push(row)
      addRequest(event, row)
    }
  }
  const actors = new Map()
  function actor(sid, fallback) {
    if (!actors.has(sid)) actors.set(sid, { id: text(sid, 100), actor: currentName(sid, fallback), roles: [], task: '', at: time(sessions[sid]?.seen) })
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
  const roles = transferCandidates(events, state, now).map(({ claim, kind, card }) => {
    const holderId = text(claim.from.sid, 100)
    return { role: text(claim.role, 24), claimId: claim.id, holderId, kind,
      holderName: currentName(holderId, claim.from.name),
      leaseUntil: time(claim.lease_until), cardAvailable: Boolean(card) }
  })
  // Unlike the activity preview, this directory is complete and independent of
  // recency. A retired advisor does not need a role or a saved card to appear.
  const directory = {
    leases: roles.filter(row => row.kind === 'live').map(row => ({ sessionId: row.holderId, name: row.holderName, role: row.role, leaseUntil: row.leaseUntil })),
    advisors: [...(state.advisors || [])].map(sessionId => {
      const retirement = state.modeChanges?.get(sessionId)?.at(-1)?.at
      const thread = state.consultsBySession?.get(sessionId)?.find(({ request }) => request.succession === true && request.to === sessionId && state.positions?.get(request.id) >= retirement)
      return { sessionId, name: currentName(sessionId, modeNames.get(sessionId)),
        ...(thread ? { successorId: thread.request.from.sid } : {}),
        ...(inheritedThroughRoleTransfer(events, state, sessionId) ? { succeeded: true } : {}) }
    }),
  }
  return { actions: page(actions), decisions: page(decisions), requests: { ...page(requests), summary }, actors: page(roster), roles, directory, corrupt, at: new Date(now).toISOString() }
}

export function registerBoardPanel(ctx, readLog, fold, readSessions, readNames) {
  ctx.inject(['connection'], scoped => {
    scoped.connection.fetch.register({
      path: '/api/coord-bus/board', methods: ['GET'], requestBody: 'buffered',
      async fetch() {
        const { events, corrupt } = await readLog()
        return Response.json(projectBoard(events, fold(events), readSessions(), readNames(), corrupt), { headers: { 'Cache-Control': 'no-store' } })
      },
    })
  })
}
