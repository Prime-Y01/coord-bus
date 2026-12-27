/**
 * COORD message bus — Host half of the bundle.
 *
 * Design (方案 C in `COORD插件_想法总结.md`, revised per owner feedback):
 * - Append-only JSONL, one event per line, monthly shards. State is folded, never stored.
 * - `ack` is a new event; the original line is never edited, so writes never race on an anchor.
 * - The plugin injects the unread digest itself at `agent/pre-step`; the model does not
 *   have to remember to call a read tool. It also pushes back two things the sender would
 *   otherwise have to poll for: acknowledgements to its own messages, and a daily nudge
 *   about its own asks whose deadline passed unanswered.
 * - Cost control: the digest covers only a recent window (72h), lists at most 5 messages,
 *   has a hard character budget, and marks what it delivered so nothing repeats. Old
 *   unread messages collapse into one line instead of pushing recent ones out.
 * - Display names come from the title the user gave the session in DSH (`session/title`
 *   log event), so `to = "DSH联合插件"` works without any manual mapping.
 * - A roster is injected once per session: who else is on the board, which role they
 *   hold, and the one-line task they declared.
 * - Nothing is written into the Session log: readers must not meet unknown event types,
 *   so coordination data lives in its own directory.
 *
 * Verified against the installed 0.2.2-rc.5 sources before writing:
 * - `ctx.tools.register(definition, options?)` — dsh-tools/src/index.ts:128; a definition needs
 *   `output: { schema, render }` and a `parameters` JSON Schema object (dsh-llm/src/types.ts:517).
 * - `ctx.systemPrompt.section({ name, order, text, interpolate })` — dsh-system-prompt README.
 * - `agent/pre-step` payload `{ agent, messages, turn, step, signal, modelSelection }` and the
 *   `{ ...decision, messages }` rewrite — dsh-agent/src/runtime-types.ts:351 and the
 *   dsh-time-context `apply()` reference implementation.
 * - `agent/created` payload `{ agent, source, signal }` — runtime-types.ts:291.
 * - A user message is `{ id, role: 'user', content, source }` — dsh-llm/src/message.ts:139.
 * - `session/title` log events carry `data.title`; `rename()` appends one with
 *   `source.kind: "user"` — dsh-session-title/src/index.ts:274 and `:411`.
 * - `agent.session.id`, `agent.session.header.cwd` — dsh-session/src/index.ts:580, types.ts:106.
 *
 * Deliberately no third-party imports: a locally linked bundle's bare `@deepseek-ai/*`
 * specifiers are not guaranteed to resolve, so the tool definitions are written as plain
 * objects and the message is built by hand. Node builtins only.
 *
 * @module @local/coord-bus
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { homedir } from 'node:os'
import { registerBoardPanel, transferCandidates, buildResponseResolver, inheritedThroughRoleTransfer } from './panel-bridge.js'

/** Cordis plugin name, also the `source.kind` of injected context. */
export const name = 'coord-bus'

/** Services used; the plugin stays inactive in a profile without them. */
export const inject = ['tools', 'systemPrompt']

/** Envelope version for every event line. */
const PROTOCOL = 1
/** Hard cap for one message body; longer content belongs in a file. */
const MAX_TEXT = 2000
/** Hard cap for one note attached to an acknowledgement. */
const MAX_NOTE = 500
/** One ask or decision reaches at most this many named sessions: a wider fan-out is a broadcast. */
const MAX_MULTICAST = 4
/** Hard cap for one-line task a session declares. */
const MAX_TASK = 60
/** Each structured handoff field is bounded, so a card can never become a document. */
const MAX_HANDOFF_FIELD = 240
/** One line must stay far below the 4000-byte append-atomicity bound. */
const MAX_LINE_BYTES = 3800
/** A lock older than this is a candidate for liveness-checked takeover. */
const LOCK_TTL_MS = 30_000
/** How long a writer waits for the lock before reporting a busy board. */
const LOCK_WAIT_MS = 5_000

/** Digest covers only this window; older unread collapses into one line. */
const HOT_HOURS = 72
/** Digest: maximum listed messages, characters per line, and total characters. */
const DIGEST_MAX_LINES = 5
const DIGEST_LINE_CHARS = 64
const DIGEST_MAX_CHARS = 720
/** Read output: characters per body before truncation. */
const READ_BODY_CHARS = 400
/** Delivered marks retained per session before the oldest are dropped. */
const DELIVERED_KEEP = 800
/** Roster: maximum listed sessions, and how long a session counts as around. */
const ROSTER_MAX = 8
const ROSTER_STALE_HOURS = 24
/** Months of shards kept live; older months archive automatically on the next post. */
const KEEP_MONTHS = 3
/** A session title is re-read at most this often. */
const DIRECTORY_TTL_MS = 30_000
/** How often a live session's "last seen" reading is rewritten. */
const SEEN_REFRESH_MS = 600_000
/** An open ask or decision older than this is marked stale wherever it is shown. */
const STALE_DAYS = 7

const KIND_LABEL = { notify: '通知', ask: '提问', decision: '待决', reply: '回复', handoff: '交接' }
const KINDS = [...Object.keys(KIND_LABEL), 'consult']
const MAX_CONSULT_TEXT = 800
const MAX_SUCCESSION_TEXT = 6000
const CONSULT_RETRY_MS = 5 * 60_000
const ACK_STATUS = { acked: '已接手', done: '已完成', blocked: '被阻塞' }
const STATUSES = Object.keys(ACK_STATUS)

/** Live agent lookup, filled in by apply(); empty when the service is unavailable. */
const liveAgents = { list: () => [] }
const handoffHost = {}
const preparingSessions = new WeakMap()
const CONSULT_MARKER = 'coord-bus-consult'
const TAKEOVER_MARKER = 'coord-bus-takeover-confirmation'

/** Coordination root; shared across workspaces so one installment serves every session. */
function boardDirectory() {
  if (process.env.DSH_COORD_DIR) return process.env.DSH_COORD_DIR
  const legacy = 'D:\\DSH\\coord'
  if (process.platform === 'win32' && fs.statSync(path.join(legacy, 'log'), { throwIfNoEntry: false })?.isDirectory()) return legacy
  return path.join(process.env.DSH_PROFILE_DIR || path.join(homedir(), '.dsh'), 'coord-bus')
}
const DATA_DIR = boardDirectory()
const LOG_DIR = path.join(DATA_DIR, 'log')
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive')
const STATE_DIR = path.join(DATA_DIR, 'state')
const NAMES_FILE = path.join(DATA_DIR, 'names.json')
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json')
const BOARD_FILE = path.join(DATA_DIR, 'BOARD.md')
const LOCK_FILE = path.join(LOG_DIR, '.lock')

// ---------------------------------------------------------------------------
// small utilities
// ---------------------------------------------------------------------------

/** Zero-pad a non-negative integer. */
function pad(value) {
  return String(Math.abs(value)).padStart(2, '0')
}

/** Local-time ISO-8601 with an explicit offset, so readers never guess the zone. */
function isoLocal(date) {
  const offset = -date.getTimezoneOffset()
  const sign = offset >= 0 ? '+' : '-'
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}

/** Monthly shard file name for a date resolved in local time. */
function shardName(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}.jsonl`
}

/** Content hash carried on every event, used for duplicate detection and write verification. */
function contentHash(text) {
  return `sha256:${crypto.createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)}`
}

/** Short random event id. */
function newId() {
  return crypto.randomBytes(4).toString('hex')
}

/** Sleep without a timer, so a lock retry cannot interleave with disposal. */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** Collapse whitespace and bound one line of output. */
function clip(text, limit) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`
}

/** Human age of a timestamp. */
function ago(ts) {
  const delta = Date.now() - Date.parse(ts)
  if (!Number.isFinite(delta) || delta < 60_000) return '刚刚'
  const minutes = Math.floor(delta / 60_000)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

/** Human remaining time until a deadline, or how far past it. */
function remaining(deadline) {
  const delta = Date.parse(deadline) - Date.now()
  if (!Number.isFinite(delta)) return ''
  if (delta <= 0) return `已超期 ${Math.max(1, Math.ceil(-delta / 3_600_000))}h`
  const hours = Math.floor(delta / 3_600_000)
  if (hours >= 1) return `还剩 ${hours}h`
  return `还剩 ${Math.max(1, Math.floor(delta / 60_000))}m`
}

/** Read a JSON file, returning the fallback for absent or unreadable content. */
function readJson(file, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

/** Replace a JSON file atomically: write beside it, then rename. */
function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(temporary, file)
}

/** Create the coordination directories on first use. */
function ensureDirs() {
  fs.mkdirSync(LOG_DIR, { recursive: true })
  fs.mkdirSync(STATE_DIR, { recursive: true })
}

// ---------------------------------------------------------------------------
// session titles: the name the user gave the session in DSH
// ---------------------------------------------------------------------------

// Only DSH identifies real sessions. Never infer main/child from a title or ID shape.
const childOrigin = header => header?.origin === 'subagent' || header?.origin === 'side' || Number(header?.delegationDepth) > 0
const children = new Set()
let durableIds, directoryRead, directoryAt = 0
let coldTitles = new Map()
const isMainId = sid => !children.has(sid) && (!durableIds || durableIds.has(sid) || Boolean(handoffHost.agents?.get?.(sid)))
const mainEntries = data => Object.fromEntries(Object.entries(data).filter(([sid, record]) => isMainId(sid) && !childOrigin(record)))
function mainSessions() {
  const rows = mainEntries(readJson(SESSIONS_FILE, {}))
  for (const [sid, title] of coldTitles) if (isMainId(sid)) rows[sid] = { ...rows[sid], title }
  return rows
}

// The durable header inventory includes cold sessions and requires no replay or wake.
// Use DSH's cached title projection for them, as the DSH sidebar does. On failure
// keep the last good snapshot; never mutate durable board events to repair the view.
async function refreshDirectory(force = false) {
  if (directoryRead) return directoryRead
  if (!force && Date.now() - directoryAt < DIRECTORY_TTL_MS) return
  directoryRead = (async () => {
    const storage = handoffHost.sessionPersistence
    if (typeof storage?.list === 'function') {
      const rows = await storage.list(), ids = new Set(), titles = new Map()
      for (const { header } of rows) {
        if (!header?.id) continue
        if (childOrigin(header)) { children.add(header.id); continue }
        ids.add(header.id)
        const live = handoffHost.sessions?.get?.(header.id) ?? handoffHost.agents?.get?.(header.id)?.session
        const value = live ? titleOf(live) : handoffHost.sessionProjections?.getProjectionsFromCache?.(header, ['title'], { acceptLowerFormatVersion: true })?.values?.title
        if (typeof value === 'string' && value.trim()) titles.set(header.id, value.trim())
      }
      durableIds = ids; coldTitles = titles
    }
    discoverLiveSessions()
    directoryAt = Date.now()
  })()
  try { await directoryRead } catch { /* keep the previous valid inventory */ } finally { directoryRead = undefined }
}

/**
 * Latest title of one live session, read from its own log.
 * `session/title` is the event the DSH title service appends for the derived fallback
 * and for an explicit user rename, so this needs no service and cannot drift.
 */
function titleOf(session) {
  if (!session?.id) return ''
  try {
    const current = handoffHost.sessionTitle?.get?.(session)?.title
    if (typeof current === 'string' && current.trim()) return current.trim()
  } catch { /* older hosts or unavailable projection: fall back to the title event */ }
  let title = ''
  try {
    const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : undefined
    if (Array.isArray(events)) {
      for (let index = events.length - 1; index >= 0; index -= 1) {
        const event = events[index]
        if (event?.type !== 'session/title') continue
        const value = event.data?.title
        if (typeof value === 'string' && value.trim() !== '') {
          title = value.trim()
          break
        }
      }
    } else {
      const total = Number(session.seq ?? 0)
      for (let seq = total - 1; seq >= 0; seq -= 1) {
        const event = session.eventAt(seq)
        if (event?.type !== 'session/title') continue
        const value = event.data?.title
        if (typeof value === 'string' && value.trim() !== '') {
          title = value.trim()
          break
        }
      }
    }
  } catch {
    title = ''
  }
  return title
}

/** Display names by session id, an explicit override that outranks the DSH title. */
function readNames() {
  return readJson(NAMES_FILE, {})
}

/** Resolved display name for one session: override, then live title, then stored title, then id prefix. */
function nameFor(sid, session) {
  if (!sid) return '未知'
  if (session) {
    const title = titleOf(session)
    if (title !== '') return title
  }
  const stored = mainSessions()[sid]
  if (stored && typeof stored.title === 'string' && stored.title !== '') return stored.title
  const override = readNames()[sid]
  if (typeof override === 'string' && override !== '') return override
  return String(sid).slice(0, 12)
}

/** Resolve one session's identity: stable session id as the key, display name as decoration. */
function identityOf(agent) {
  const session = agent?.session
  const sid = String(session?.id ?? '')
  if (sid === '') throw new Error('coord-bus 取不到当前会话 id，无法确定身份')
  return { sid, ws: session?.header?.cwd ?? '', name: nameFor(sid, session) }
}

/**
 * Record that a session exists, with its current title, so targets and the roster stay accurate.
 * `seen` is refreshed on a coarse interval: without it a session that keeps running all day
 * would be written once and then judged stale, dropping out of every roster and the board.
 */
function rememberSession(agent, acceptedTitle) {
  const session = agent?.session
  if (!session?.id) return
  const sid = String(session.id)
  if (childOrigin(session.header)) { children.add(sid); return }
  const known = readJson(SESSIONS_FILE, {})
  const ws = session.header?.cwd ?? ''
  const title = acceptedTitle || titleOf(session)
  if (title) coldTitles.set(sid, title)
  const previous = known[sid]
  const unchanged = previous !== undefined && previous.ws === ws && previous.title === title
  const seenAt = Date.parse(previous?.seen ?? '')
  const fresh = Number.isFinite(seenAt) && Date.now() - seenAt < SEEN_REFRESH_MS
  if (unchanged && fresh) return
  known[sid] = { ws, title, seen: isoLocal(new Date()) }
  writeJsonAtomic(SESSIONS_FILE, known)
}

// ---------------------------------------------------------------------------
// reading the log
// ---------------------------------------------------------------------------

/** Shard files present, in chronological order. */
function shards() {
  try {
    return fs.readdirSync(LOG_DIR)
      .filter(entry => /^\d{4}-\d{2}\.jsonl$/.test(entry))
      .sort()
  } catch {
    return []
  }
}

/** Size signature of every shard; the fold cache is keyed by it because appends only grow. */
function logSignature() {
  return shards()
    .map((entry) => {
      try {
        return `${entry}:${fs.statSync(path.join(LOG_DIR, entry)).size}`
      } catch {
        return `${entry}:?`
      }
    })
    .join('|')
}

/** @type {{ signature: string, events: object[], corrupt: number }} */
let logCache = { signature: '', events: [], corrupt: 0 }

/**
 * Every event, oldest first. A truncated or corrupt line is skipped and counted
 * rather than failing the whole board; a crashed writer must not blind every reader.
 */
function readLog() {
  const signature = logSignature()
  if (signature === logCache.signature) return logCache
  const events = []
  let corrupt = 0
  for (const entry of shards()) {
    let raw
    try {
      raw = fs.readFileSync(path.join(LOG_DIR, entry), 'utf8')
    } catch {
      corrupt += 1
      continue
    }
    for (const line of raw.split('\n')) {
      const text = line.trim()
      if (text === '') continue
      try {
        const event = JSON.parse(text)
        if (event && typeof event === 'object' && typeof event.id === 'string') events.push(event)
        else corrupt += 1
      } catch {
        corrupt += 1
      }
    }
  }
  logCache = { signature, events, corrupt }
  return logCache
}

/** Read exactly the last `byteCount` bytes of a file. */
function readTail(file, byteCount) {
  const handle = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(handle).size
    const length = Math.min(byteCount, size)
    const buffer = Buffer.alloc(length)
    fs.readSync(handle, buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } finally {
    fs.closeSync(handle)
  }
}

// ---------------------------------------------------------------------------
// writing, with the exclusive lock and a read-back verification
// ---------------------------------------------------------------------------

/** Whether a recorded lock holder is still alive. */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/**
 * Run `body` while holding the cross-process append lock.
 * A lock older than the TTL is taken over only when its recorded process is gone,
 * so a paused writer that resumes cannot share the critical section.
 */
function withLock(body) {
  ensureDirs()
  const started = Date.now()
  let handle
  for (;;) {
    try {
      handle = fs.openSync(LOCK_FILE, 'wx')
      break
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      let stale = false
      try {
        const stat = fs.statSync(LOCK_FILE)
        const holder = readJson(LOCK_FILE, {})
        stale = Date.now() - stat.mtimeMs > LOCK_TTL_MS && !pidAlive(holder.pid)
      } catch {
        stale = true
      }
      if (stale) {
        try {
          fs.unlinkSync(LOCK_FILE)
        } catch { /* another writer won the race */ }
        continue
      }
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw new Error(`DSH会话联合插件写入被占用超过 ${Math.round(LOCK_WAIT_MS / 1000)}s（锁文件 ${LOCK_FILE}），请稍后重试`)
      }
      sleepSync(25)
    }
  }
  try {
    fs.writeSync(handle, JSON.stringify({ pid: process.pid, at: Date.now() }))
    fs.fsyncSync(handle)
    return body()
  } finally {
    try {
      fs.closeSync(handle)
    } catch { /* already closed */ }
    try {
      fs.unlinkSync(LOCK_FILE)
    } catch { /* already removed */ }
  }
}

/**
 * Append events as one write, fsync, then read the tail back.
 * The returned verification is part of the tool result: an acknowledgement that
 * "it was written" is not evidence, the grown byte count and echoed bytes are.
 */
function appendWorkEvent(event) {
  return withLock(() => {
    const state = fold(readLog().events)
    requireWorker(state, event.from.sid)
    const warnings = event.kind === 'post' ? resolveTargets(event.to, state, knownTargets(state)) : []
    return { verification: appendEventsLocked([event]), warnings }
  })
}

/** Append and verify a batch while the caller holds the board lock. */
function appendEventsLocked(events) {
  const file = path.join(LOG_DIR, shardName(new Date()))
  const lines = events.map((event) => JSON.stringify(event))
  for (const [i, line] of lines.entries()) {
    const bytes = Buffer.byteLength(line, 'utf8')
    // Only owner-initiated private handoff answers may carry the longer précis.
    // The shared append lock and verified write apply to these records as well.
    const limit = events[i].kind === 'consult-answer' && events[i].succession === true ? MAX_SUCCESSION_TEXT * 6 + MAX_LINE_BYTES : MAX_LINE_BYTES
    if (bytes > limit) {
      throw new Error(`单条事件 ${bytes} 字节，超过 ${limit} 字节上限；请把正文写进文件、消息里只放路径`)
    }
  }
  const body = `${lines.join('\n')}\n`
  const expected = Buffer.byteLength(body, 'utf8')
  let before = 0
  try {
    before = fs.statSync(file).size
  } catch { /* first write in this month */ }
  const handle = fs.openSync(file, 'a')
  try {
    fs.writeFileSync(handle, body, 'utf8')
    fs.fsyncSync(handle)
  } finally {
    fs.closeSync(handle)
  }
  const after = fs.statSync(file).size
  const tail = readTail(file, expected)
  const verified = after - before === expected && tail === body
  return { file, before, after, bytes: expected, verified }
}

/** Build one event envelope with the sender identity attached. */
function envelope(me, fields) {
  const now = new Date()
  return {
    v: PROTOCOL,
    id: newId(),
    ts: isoLocal(now),
    from: { ws: me.ws, sid: me.sid, name: me.name },
    ...fields,
  }
}

/** Report a write as one receipt line, including the verification outcome. */
function receipt(what, id, verification) {
  const growth = verification.after - verification.before
  const state = verification.verified ? '已写入并校验' : '写入未通过校验，请重读确认'
  return `${what} ${id}；${state}（${path.basename(verification.file)} ${verification.before}→${verification.after} 字节，+${growth}，回读一致：${verification.verified ? '是' : '否'}）`
}

// ---------------------------------------------------------------------------
// folding state
// ---------------------------------------------------------------------------

/**
 * Fold events into posts, acknowledgements, delivery marks, role leases and supersessions.
 * A post carrying a `key` retires the previous post with the same key automatically: a topic
 * names its own truth, so nobody has to remember an id to keep the board honest.
 */
const foldCache = new WeakMap()
function directoryState(state) {
  const roles = new Map([...state.roles].filter(([, claim]) => isMainId(claim.from?.sid)))
  const advisors = new Set([...state.advisors].filter(isMainId))
  return { ...state, roles, advisors }
}
function fold(events) {
  const cached = foldCache.get(events)
  if (cached) return directoryState(cached)
  const posts = new Map()
  const acks = new Map()
  const delivered = new Map()
  const roles = new Map()
  const transfers = new Map()
  const consults = new Map()
  const consultsBySession = new Map()
  const advisors = new Set()
  const modeChanges = new Map()
  const positions = new Map()
  const superseded = new Map()
  const byKey = new Map()
  for (const event of events) {
    positions.set(event.id, positions.size)
    switch (event.kind) {
      case 'advisor-mode': {
        const sid = event.from?.sid
        if (!sid || typeof event.advisor !== 'boolean') break
        if (event.advisor) advisors.add(sid)
        else advisors.delete(sid)
        if (!modeChanges.has(sid)) modeChanges.set(sid, [])
        modeChanges.get(sid).push({ at: positions.get(event.id), advisor: event.advisor })
        break
      }
      case 'post':
        posts.set(event.id, event)
        for (const old of Array.isArray(event.supersedes) ? event.supersedes : []) {
          if (typeof old === 'string' && old !== event.id) superseded.set(old, event.id)
        }
        if (typeof event.key === 'string' && event.key !== '') {
          const previous = byKey.get(event.key)
          if (previous !== undefined && previous !== event.id) superseded.set(previous, event.id)
          byKey.set(event.key, event.id)
        }
        break
      case 'ack':
        if (typeof event.ref === 'string') acks.set(`${event.ref}\u0000${event.from?.sid ?? ''}`, event)
        break
      case 'delivered': {
        if (typeof event.ref !== 'string' || event.listed !== true) break
        let set = delivered.get(event.ref)
        if (!set) delivered.set(event.ref, (set = new Set()))
        set.add(event.from?.sid)
        break
      }
      case 'claim':
        // Lease changes are serialized by the append lock, including same-second renewals.
        roles.set(event.role, event)
        if (event.consult_from && event.owner_transfer) transfers.set(event.id, { claim: event, sent: new Set() })
        break
      case 'consult-request': {
        const thread = { request: event, sent: new Set() }
        consults.set(event.id, thread)
        for (const sid of [event.from?.sid, event.to]) {
          if (!consultsBySession.has(sid)) consultsBySession.set(sid, [])
          consultsBySession.get(sid).push(thread)
        }
        break
      }
      case 'consult-answer': {
        const thread = consults.get(event.ref)
        if (thread && thread.request.to === event.from?.sid) thread.answer ??= event
        break
      }
      case 'consult-delivery':
        consults.get(event.ref)?.sent.add(event.stage)
        break
      case 'transfer-reply': {
        const transfer = transfers.get(event.ref)
        if (transfer && transfer.claim.consult_from === event.from?.sid) transfer.reply ??= event
        break
      }
      case 'transfer-delivery':
        transfers.get(event.ref)?.sent.add(event.stage)
        break
      default:
        break
    }
  }
  const state = { posts, acks, delivered, roles, transfers, consults, consultsBySession, superseded, byKey, advisors, modeChanges, positions }
  foldCache.set(events, state)
  return directoryState(state)
}

const ADVISOR_NOTICE = '本会话处于顾问模式。请回答问题、解释历史、提供建议，暂停执行工作、分派任务和认领角色，直到用户在界面恢复协作。收到已确认的交接或咨询问题时，按问题中的会话 ID 和 ref 用 coord_post 提交一次私下答复。'

function requireWorker(state, sid) {
  if (state.advisors.has(sid)) throw new Error(ADVISOR_NOTICE)
}

// An advisor does not inherit the broadcast backlog from its time away.
function routedTo(state, event, me) {
  if (state.advisors.has(me.sid) || !addressedTo(event, me, state)) return false
  const changes = state.modeChanges.get(me.sid) ?? []
  const position = state.positions.get(event.id)
  return !changes.findLast(change => change.at < position)?.advisor
}

/** Every currently valid conclusion, newest first: one live post per key. */
function activeLedger(state) {
  const rows = []
  for (const [key, id] of state.byKey) {
    const post = state.posts.get(id)
    if (!post) continue
    if (supersededBy(state, id) !== undefined) continue
    rows.push({ key, post })
  }
  rows.sort((a, b) => String(b.post.ts ?? '').localeCompare(String(a.post.ts ?? '')))
  return rows
}

/** Newest still-valid handoff card for one role, or undefined. */
function handoffFor(state, role) {
  let newest
  for (const post of state.posts.values()) {
    if (msgKind(post) !== 'handoff') continue
    if (!isMainId(post.from?.sid)) continue
    if (post.role !== role) continue
    if (supersededBy(state, post.id) !== undefined) continue
    newest = post
  }
  return newest
}

/** Render one handoff card as the bounded block a successor reads on takeover. */
function renderHandoffCard(card) {
  const fields = [
    ['已完成', card.handoff?.done],
    ['还剩', card.handoff?.pending],
    ['红线', card.handoff?.redlines],
    ['备份', card.handoff?.backups],
    ['活状态', card.handoff?.live],
  ].filter(([, value]) => typeof value === 'string' && value !== '')
  const who = card.from?.name ?? '未知'
  const lines = [`【DSH会话联合插件·交接】角色「${card.role}」由 ${who} 于 ${ago(card.ts)} 交接`]
  for (const [label, value] of fields) lines.push(`· ${label}：${clip(value, MAX_HANDOFF_FIELD)}`)
  lines.push('这些是上一任留下的在途状态；按它继续，别重头再问一遍。')
  return lines.join('\n')
}

/** Whether a newer message replaced this one, and by which id. */
function supersededBy(state, id) {
  return state.superseded.get(id)
}

/**
 * Whether an open item is old enough to be doubted.
 * A stale item stays visible but carries a marker, so a fresh session does not act on a
 * premise that may have quietly expired — the failure mode of a long-running shared board.
 */
function staleDays(post) {
  const age = Date.now() - Date.parse(post.ts)
  if (!Number.isFinite(age)) return 0
  const days = Math.floor(age / 86_400_000)
  return days >= STALE_DAYS ? days : 0
}

/** Roles this session holds with an unexpired lease. */
function liveRoles(state, sid) {
  const held = new Map()
  const now = Date.now()
  for (const [role, claim] of state.roles) {
    if (claim.from?.sid !== sid) continue
    const until = Date.parse(claim.lease_until)
    if (Number.isFinite(until) && until > now) held.set(role, claim)
  }
  return held
}

/** Subscribed topics declared by this session's latest claim. */
function subscribedTopics(state, sid) {
  const topics = new Set()
  for (const claim of liveRoles(state, sid).values()) {
    for (const topic of Array.isArray(claim.topics) ? claim.topics : []) {
      if (typeof topic === 'string' && topic !== '') topics.add(topic)
    }
  }
  return topics
}

/** The one-line job a session declared, from its newest claim. */
function taskOf(state, sid) {
  let task = ''
  let latest = ''
  for (const claim of state.roles.values()) {
    if (claim.from?.sid !== sid) continue
    if (typeof claim.task !== 'string' || claim.task === '') continue
    if (String(claim.ts ?? '') >= latest) {
      latest = String(claim.ts ?? '')
      task = claim.task
    }
  }
  return task
}

/** Whether one post is addressed to this session. */
function addressedTo(event, me, state) {
  const targets = Array.isArray(event.to) ? event.to : [event.to]
  return targets.some((target) => {
    if (typeof target !== 'string') return false
    if (target === '*') return true
    if (target === me.sid || target === me.name) return true
    if (target.startsWith('@')) {
      const claim = me.roles.get(target.slice(1))
      return Boolean(claim) && (!claim.route_after || state.positions.get(event.id) > state.positions.get(claim.route_after))
    }
    if (target.startsWith('#')) return me.topics.has(target.slice(1))
    return false
  })
}

/** Posts addressed to this session that this session has not acknowledged or superseded. */
function forMe(state, me) {
  const found = []
  for (const event of state.posts.values()) {
    if (event.from?.sid === me.sid) continue
    if (!routedTo(state, event, me)) continue
    if (state.acks.has(`${event.id}\u0000${me.sid}`) && state.acks.get(`${event.id}\u0000${me.sid}`)?.downgraded !== true) continue
    if (supersededBy(state, event.id) !== undefined) continue
    found.push(event)
  }
  return found
}

/** Message class of one post; `kind` on the envelope is the event discriminator. */
function msgKind(post) {
  return typeof post.msg_kind === 'string' ? post.msg_kind : 'notify'
}

/** Newest first, so a long backlog never hides what just happened. */
function byRecency(a, b) {
  return String(b.ts ?? '').localeCompare(String(a.ts ?? ''))
}

// ---------------------------------------------------------------------------
// digest rendering (fixed template, never free-form generation)
// ---------------------------------------------------------------------------

/** Render the bounded digest and return exactly the posts it lists. */
function renderDigest(hot, cold, corrupt) {
  const lines = hot.length ? [`【DSH会话联合插件】${hot.length} 条近期未读`] : []
  const tail = []
  if (cold.length) {
    const stale = cold.filter(post => staleDays(post) > 0).length
    const note = stale ? `，其中 ${stale} 条已挂超过 ${STALE_DAYS} 天` : ''
    tail.push(`【DSH会话联合插件】有 ${cold.length} 条超过 ${HOT_HOURS}h 的旧未读${note}，用 coord_read(since=0) 查看`)
  }
  if (corrupt > 0) tail.push(`注意：日志有 ${corrupt} 行损坏或半行，已跳过。`)
  if (hot.length) tail.push('全文用 coord_read 拉；处理完请 coord_ack(id, "done")。')

  const overflow = count => `另有 ${count} 条未列出，下次继续投递，也可用 coord_read 查看。`
  const listed = []
  for (const post of hot.slice(0, DIGEST_MAX_LINES)) {
    const sender = clip(post.from?.name ?? '未知', 32)
    const topic = post.topic ? `${clip(post.topic, 24)} · ` : ''
    const waiting = msgKind(post) === 'ask' && post.need_by ? ` ← 等你回答，${remaining(post.need_by)}` : ''
    const line = `· ${topic}${sender} · ${ago(post.ts)}：${clip(post.text, DIGEST_LINE_CHARS)} [${clip(post.id, 64)}]${waiting}`
    const remainingCount = hot.length - listed.length - 1
    const footer = remainingCount ? [overflow(remainingCount), ...tail] : tail
    if ([...lines, line, ...footer].join('\n').length > DIGEST_MAX_CHARS) break
    lines.push(line)
    listed.push(post)
  }
  if (hot.length > listed.length) lines.push(overflow(hot.length - listed.length))
  return { text: [...lines, ...tail].join('\n'), listed }
}

/**
 * Nudge this session about its own asks that passed their deadline unanswered.
 * Silence must not be indistinguishable from success: an ask nobody answered looks
 * exactly like an ask still in flight unless the sender is told once a day that it hung.
 * Repeats at most once per day per message, so it reminds without becoming noise.
 * @returns the nudge block, or null when nothing is overdue and unreported.
 */
function renderOverdue(state, me, cursor) {
  const reported = new Set(cursor.seenOverdue)
  const now = Date.now()
  const items = []
  let resolve
  for (const post of state.posts.values()) {
    if (post.from?.sid !== me.sid) continue
    if (msgKind(post) !== 'ask') continue
    if (supersededBy(state, post.id) !== undefined) continue
    const due = Date.parse(post.need_by ?? '')
    if (!Number.isFinite(due) || due > now) continue
    resolve ??= buildResponseResolver(readLog().events, state, mainSessions(), mainEntries(readNames()))
    if (resolve(post).closed) continue
    const overdueHours = (now - due) / 3_600_000
    const key = `${post.id}:${Math.floor(overdueHours / 24)}`
    if (reported.has(key)) continue
    items.push({ post, key, overdueHours })
  }
  if (items.length === 0) return null
  items.sort((a, b) => b.overdueHours - a.overdueHours)
  const page = items.slice(0, 3)
  const lines = [`【DSH会话联合插件·超期】你发出的 ${items.length} 条提问已过期限，尚未收齐可关联的答复或完成回执`]
  for (const { post, overdueHours } of page) {
    const targets = Array.isArray(post.to) ? post.to.join(',') : String(post.to)
    lines.push(`· [${post.id}] → ${clip(targets, 20)} · 超期 ${Math.floor(overdueHours)}h：${clip(post.text, DIGEST_LINE_CHARS)}`)
  }
  if (items.length > page.length) lines.push(`另有 ${items.length - page.length} 条同样超期`)
  lines.push('要催就 coord_post(to=同一个人, ref=上面的 id)，或自己 coord_ack 收尾。')
  cursor.seenOverdue = [...cursor.seenOverdue, ...page.map(item => item.key)]
  cursor.lastAt = Date.now()
  return lines.join('\n')
}

/**
 * Render acknowledgements other sessions gave to messages this session sent.
 * Without this the questioner never learns the answer landed and has to poll.
 * @returns the report block, or null when nothing new was acknowledged.
 */
function renderAckReports(state, me, cursor) {
  const reported = new Set(cursor.seenAcks)
  const fresh = []
  for (const post of state.posts.values()) {
    if (post.from?.sid !== me.sid) continue
    for (const [key, ack] of state.acks) {
      if (!key.startsWith(`${post.id}\u0000`)) continue
      if (ack.from?.sid === me.sid) continue
      if (reported.has(ack.id)) continue
      fresh.push({ post, ack })
    }
  }
  if (fresh.length === 0) return null
  fresh.sort((a, b) => String(b.ack.ts ?? '').localeCompare(String(a.ack.ts ?? '')))
  const page = fresh.slice(0, DIGEST_MAX_LINES)
  const lines = [`【DSH会话联合插件·回执】你发出的消息有 ${fresh.length} 条被回执`]
  for (const { post, ack } of page) {
    const who = ack.from?.name ?? '未知'
    const status = ACK_STATUS[ack.status] ?? ack.status
    const note = ack.text ? `：${clip(ack.text, DIGEST_LINE_CHARS)}` : ''
    lines.push(`· [${post.id}] ${who} · ${status} · ${ago(ack.ts)}${note}${progressOf(state, post)}`)
  }
  if (fresh.length > page.length) lines.push(`另有 ${fresh.length - page.length} 条回执，用 coord_read(id="…") 查看`)
  lines.push('要追问就用 coord_post(ref="上面的 id") 或 coord_ack(id, "done") 收尾。')
  cursor.seenAcks = [...cursor.seenAcks, ...page.map(item => item.ack.id)]
  cursor.lastAt = Date.now()
  return lines.join('\n')
}

/**
 * Render the one-time roster: who is actually around, their role and declared task.
 * Sessions last seen long ago and holding no role are left out, so a pile of closed
 * windows cannot push the sessions that matter out of the list.
 */
function renderRoster(state, me, sessions) {
  const now = Date.now()
  const staleCut = now - ROSTER_STALE_HOURS * 3_600_000
  const liveLeases = [...state.roles.values()].filter(claim => Date.parse(claim.lease_until) > now)
  const all = Object.entries(sessions)
  const shown = all
    .filter(([sid]) => !state.advisors.has(sid))
    .filter(([sid, record]) => sid === me.sid
      || liveLeases.some(claim => claim.from?.sid === sid)
      || Date.parse(record?.seen ?? '') >= staleCut)
    .sort((a, b) => String(b[1]?.seen ?? '').localeCompare(String(a[1]?.seen ?? '')))
    .slice(0, ROSTER_MAX)
  const rows = [`【DSH会话联合插件·名录】活跃 ${shown.length} / 共 ${all.length} 个会话；我的显示名：${me.name}`]
  for (const [sid, record] of shown) {
    const self = sid === me.sid ? '（我）' : ''
    const held = liveLeases.filter(claim => claim.from?.sid === sid).map(claim => claim.role)
    const role = held.length > 0 ? ` [${held.join('/')}]` : ''
    const task = taskOf(state, sid)
    rows.push(`· ${record?.title || String(sid).slice(0, 12)}${self}${role}${task === '' ? '' : ` · ${clip(task, 32)}`}`)
  }
  const ledger = activeLedger(state)
  if (ledger.length > 0) {
    rows.push(`板上已有 ${ledger.length} 条有效结论；动手前若依据旧假设，先 coord_read(state=true) 核对。`)
  }
  rows.push('换分工用 coord_claim(role, task="一句话") 声明，别人就能在名录里看到。')
  return rows.join('\n')
}

// ---------------------------------------------------------------------------
// delivery (the part that makes the inbox ring by itself)
// ---------------------------------------------------------------------------

/** Cursor for one session: what was delivered, reported acks and overdue nudges. */
function readCursor(sid) {
  const cursor = readJson(path.join(STATE_DIR, `${sid}.json`), {})
  const strings = value => (Array.isArray(value) ? value.filter(id => typeof id === 'string') : [])
  return {
    v: PROTOCOL,
    coldDigestKey: typeof cursor.coldDigestKey === 'string' ? cursor.coldDigestKey : '',
    seenAcks: strings(cursor.seenAcks),
    seenOverdue: strings(cursor.seenOverdue),
    // role → handoff card id already shown, so a takeover card is read once.
    seenHandoff: cursor.seenHandoff && typeof cursor.seenHandoff === 'object' ? cursor.seenHandoff : {},
    rosterKey: typeof cursor.rosterKey === 'string' ? cursor.rosterKey : '',
    lastAt: typeof cursor.lastAt === 'number' ? cursor.lastAt : 0,
  }
}

/** Persist the cursor, bounded so a state file cannot grow without limit. */
function writeCursor(sid, cursor) {
  writeJsonAtomic(path.join(STATE_DIR, `${sid}.json`), {
    ...cursor,
    seenAcks: cursor.seenAcks.slice(-DELIVERED_KEEP),
    seenOverdue: cursor.seenOverdue.slice(-DELIVERED_KEEP),
  })
}

/**
 * Signature of the current session set plus the roster policy.
 * The roster is re-injected when someone joins, leaves, or the listing rules change,
 * so a session that upgraded the plugin sees the new roster once.
 */
function rosterKeyOf(sessions) {
  return `${ROSTER_MAX}/${ROSTER_STALE_HOURS}/${contentHash(JSON.stringify(Object.keys(sessions).sort().map(sid => [sid, sessions[sid]?.title])))}`
}

/**
 * Decide what to inject for one agent, and mark it delivered.
 * Returns the text to append to the step's messages, or null when there is nothing new.
 */
function pendingDigest(agent) {
  ensureDirs()
  const me = identityOf(agent)
  const { events, corrupt } = readLog()
  const state = fold(events)
  const blocks = transferContext(state, me)
  // One bounded consultation per step. A separate journal mark survives restarts.
  for (const thread of state.consultsBySession.get(me.sid) ?? []) {
    const stage = consultStage(state, thread, me.sid)
    if (!stage || thread.sent.has(stage)) continue
    blocks.push(describeConsult(thread, stage))
    markConsult(thread, stage)
    break
  }
  if (state.advisors.has(me.sid)) return blocks.join('\n\n') || null
  me.roles = liveRoles(state, me.sid)
  me.topics = subscribedTopics(state, me.sid)
  const cursor = readCursor(me.sid)
  const sessions = mainSessions()

  const rosterKey = `${rosterKeyOf(sessions)}:${[...state.advisors].sort().join(',')}`
  if (rosterKey !== '' && rosterKey !== cursor.rosterKey && sessions[me.sid]) {
    blocks.push(renderRoster(state, me, sessions))
    cursor.rosterKey = rosterKey
  }

  // A session that just took over a role reads the previous holder's in-flight state once,
  // instead of reconstructing it from the message history.
  for (const [role, claim] of me.roles) {
    if (claim.consult_from || claim.transfer_ref) continue // Delivered with the exact transfer's reply or fallback.
    if (claim.route_after) continue // A manual shift never adopts earlier handoff cards.
    const card = 'card_id' in claim ? state.posts.get(claim.card_id) : handoffFor(state, role)
    if (card === undefined) continue
    const deliveryId = claim.owner_transfer ? `${claim.id}/${card.id}` : card.id
    if (cursor.seenHandoff[role] === deliveryId || (!claim.owner_transfer && cursor.seenHandoff[role]?.endsWith?.(`/${card.id}`))) continue
    if (!claim.owner_transfer && card.from?.sid === me.sid) {
      // The author does not need to read their own card; remember it so a later renewal stays quiet.
      cursor.seenHandoff = { ...cursor.seenHandoff, [role]: card.id }
      continue
    }
    blocks.push(renderHandoffCard(card))
    cursor.seenHandoff = { ...cursor.seenHandoff, [role]: deliveryId }
  }

  const fresh = forMe(state, me).filter(post => !state.delivered.get(post.id)?.has(me.sid))
  const hotCut = Date.now() - HOT_HOURS * 3_600_000
  // Stable sort after reversing so same-second messages follow newest append first.
  const hot = fresh.filter(post => Date.parse(post.ts) >= hotCut).reverse()
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))
  const cold = fresh.filter(post => !(Date.parse(post.ts) >= hotCut))
  const coldKey = cold.length ? contentHash(JSON.stringify(cold.map(post => post.id))) : ''
  const changedCold = coldKey !== cursor.coldDigestKey
  if (hot.length || (changedCold && cold.length)) {
    const digest = renderDigest(hot, changedCold ? cold : [], corrupt)
    if (digest.listed.length) {
      const marks = digest.listed.map(post => envelope(me, { kind: 'delivered', ref: post.id, listed: true }))
      if (!appendEventsLocked(marks).verified) throw new Error('摘要投递标记回读未通过校验')
    }
    blocks.push(digest.text)
    cursor.lastAt = Date.now()
  }
  cursor.coldDigestKey = coldKey

  // The asker has to learn that its question was answered, or it must poll to close its own loop.
  const ackBlock = renderAckReports(state, me, cursor)
  if (ackBlock !== null) blocks.push(ackBlock)

  // ...and learn when nobody answered at all, which otherwise looks identical to "still waiting".
  const overdueBlock = renderOverdue(state, me, cursor)
  if (overdueBlock !== null) blocks.push(overdueBlock)

  if (blocks.length === 0) return null
  writeCursor(me.sid, cursor)
  return blocks.join('\n\n')
}

// ---------------------------------------------------------------------------
// the human projection: BOARD.md
// ---------------------------------------------------------------------------

/** Make one value safe inside a Markdown table cell. */
function cell(value) {
  return clip(value, 48).replace(/\|/g, '\\|')
}

/**
 * Regenerate the human-readable projection `BOARD.md`.
 * Machines read the JSONL; the owner reads this file. It is written atomically and is
 * never read back by the plugin, so it can never become a second source of truth.
 * @returns null on success, or a short failure reason for the caller's receipt.
 */
function writeBoard() {
  try {
    const { events } = readLog()
    const state = fold(events)
    const sessions = mainSessions()
    const now = Date.now()
    const bytes = shards().reduce((sum, entry) => {
      try {
        return sum + fs.statSync(path.join(LOG_DIR, entry)).size
      } catch {
        return sum
      }
    }, 0)
    const lines = [
      '# DSH会话联合插件',
      '',
      '> 由 coord-bus 自动生成，只读。机器读 `log/*.jsonl`，人看这一页；改这一页不会影响任何会话。',
      `> 更新于 ${isoLocal(new Date())} · 事件 ${events.length} 条 · 日志 ${Math.round(bytes / 1024)}KB`,
      '',
      '## 活跃会话',
      '',
      '| 会话 | 角色 | 分工 | 上次出现 |',
      '|---|---|---|---|',
    ]
    const leases = [...state.roles.values()].filter(claim => Date.parse(claim.lease_until) > now)
    const shown = Object.entries(sessions)
      .filter(([sid]) => !state.advisors.has(sid))
      .filter(([sid, record]) => leases.some(claim => claim.from?.sid === sid)
        || Date.parse(record?.seen ?? '') >= now - ROSTER_STALE_HOURS * 3_600_000)
      .sort((a, b) => String(b[1]?.seen ?? '').localeCompare(String(a[1]?.seen ?? '')))
      .slice(0, ROSTER_MAX * 2)
    if (shown.length === 0) lines.push('| （暂无） | | | |')
    for (const [sid, record] of shown) {
      const held = leases.filter(claim => claim.from?.sid === sid).map(claim => claim.role)
      const task = taskOf(state, sid)
      lines.push(`| ${cell(record?.title || String(sid).slice(0, 12))} | ${cell(held.join('/')) || '—'} | ${task === '' ? '—' : cell(task)} | ${ago(record?.seen)} |`)
    }

    // What is true right now: one row per topic key, older ones already retired.
    const ledger = activeLedger(state)
    lines.push('', '## 当前结论', '', '| 主题 | 结论 | 谁定的 | 何时 |', '|---|---|---|---|')
    if (ledger.length === 0) {
      lines.push('| （还没有带主题键的结论） | | | |')
    } else {
      for (const { key, post } of ledger.slice(0, 20)) {
        const aged = staleDays(post)
        const when = `${ago(post.ts)}${aged > 0 ? ` **已立 ${aged} 天**` : ''}`
        lines.push(`| ${cell(key)} | ${cell(post.text)} | ${cell(post.from?.name ?? '未知')} | ${when} |`)
      }
      if (ledger.length > 20) lines.push(`| …另有 ${ledger.length - 20} 条 | | | |`)
    }

    lines.push('', '## 未闭环', '', '| id | 类型 | 来自 | 发出 | 问谁 | 回执 |', '|---|---|---|---|---|---|')
    const open = []
    const resolveResponse = buildResponseResolver(events, state, sessions, mainEntries(readNames()))
    for (const post of state.posts.values()) {
      const kind = msgKind(post)
      if (kind !== 'ask' && kind !== 'decision') continue
      if (supersededBy(state, post.id) !== undefined) continue
      const response = resolveResponse(post)
      if (!response.closed) open.push({ post, response })
    }
    open.sort((a, b) => String(a.post.ts ?? '').localeCompare(String(b.post.ts ?? '')))
    if (open.length === 0) lines.push('| （没有待回答或待决的条目） | | | | | |')
    for (const { post, response } of open.slice(0, 15)) {
      const targets = Array.isArray(post.to) ? post.to.join(',') : String(post.to)
      const waiting = post.need_by ? remaining(post.need_by) : '—'
      const answered = ({ partial: '部分接收方已回复', blocked: '受阻', acked: '已接手', delivered: '已投递', waiting: '未记录到关联答复' })[response.status] ?? '待核对'
      const aged = staleDays(post)
      const when = `${ago(post.ts)}${waiting === '—' ? '' : `（${waiting}）`}${aged > 0 ? ` **陈旧 ${aged} 天**` : ''}`
      lines.push(`| ${post.id} | ${KIND_LABEL[msgKind(post)] ?? msgKind(post)} | ${cell(post.from?.name ?? '未知')} | ${when} | ${cell(targets)} | ${answered} |`)
    }
    if (open.length > 15) lines.push(`| …另有 ${open.length - 15} 条 | | | | | |`)

    lines.push('', '## 最近动态', '')
    const recent = events
      .filter(event => event.kind === 'post' || event.kind === 'ack' || event.kind === 'claim')
      .slice(-10)
      .reverse()
    if (recent.length === 0) lines.push('- （还没有动态）')
    for (const event of recent) {
      const who = event.from?.name ?? '未知'
      const when = isoLocal(new Date(Date.parse(event.ts) || Date.now())).slice(11, 16)
      if (event.kind === 'post') {
        const targets = Array.isArray(event.to) ? event.to.join(',') : String(event.to)
        lines.push(`- ${when} **${who}** ${KIND_LABEL[msgKind(event)] ?? msgKind(event)} → ${clip(targets, 24)}：${clip(event.text, 60)}`)
      } else if (event.kind === 'ack') {
        lines.push(`- ${when} **${who}** 回执 ${event.ref}：${ACK_STATUS[event.status] ?? event.status}${event.text ? ` · ${clip(event.text, 40)}` : ''}`)
      } else {
        lines.push(`- ${when} **${who}** 认领角色 ${event.role}${event.task ? ` · ${clip(event.task, 40)}` : ''}`)
      }
    }
    lines.push('')
    const temporary = `${BOARD_FILE}.${process.pid}.tmp`
    fs.writeFileSync(temporary, `${lines.join('\n')}`, 'utf8')
    fs.renameSync(temporary, BOARD_FILE)
    return null
  } catch (error) {
    return clip(error?.message ?? String(error), 80)
  }
}

// ---------------------------------------------------------------------------
// archival: keep recent shards live, move older months out of the read path
// ---------------------------------------------------------------------------

/**
 * Move month shards older than the retention window into `archive/`.
 * A shard holding an unacknowledged `ask` or `decision` stays live, so archiving can
 * never hide the only copy of something still owed an answer.
 */
function archiveOldShards() {
  const moved = []
  const cutoff = new Date()
  cutoff.setMonth(cutoff.getMonth() - KEEP_MONTHS)
  const cutoffKey = `${cutoff.getFullYear()}-${pad(cutoff.getMonth() + 1)}`
  const candidates = shards().filter(entry => entry.slice(0, 7) < cutoffKey)
  if (candidates.length === 0) return moved
  const state = fold(readLog().events)
  for (const entry of candidates) {
    let raw
    try {
      raw = fs.readFileSync(path.join(LOG_DIR, entry), 'utf8')
    } catch {
      continue
    }
    let blocked = false
    for (const line of raw.split('\n')) {
      const text = line.trim()
      if (text === '') continue
      let event
      try {
        event = JSON.parse(text)
      } catch {
        continue
      }
      // Keep mode intervals for routing across restarts, and keep the latest
      // role record/card available for a successor after months of inactivity.
      const consultation = state.consults.get(event.ref ?? event.id)
      if (consultation && event.kind?.startsWith?.('consult-')) {
        const { request, answer, sent } = consultation
        const originShard = shardName(new Date(request.ts))
        // A surviving question must retain its answer and delivery marks across shards.
        if ((request.succession && successionCurrent(state, request))
          || (!sent.has('answer') && consultStage(state, consultation, answer ? request.from.sid : request.to))
          || (originShard !== entry && fs.existsSync(path.join(LOG_DIR, originShard)))) {
          blocked = true
          break
        }
      }
      if ((['transfer-reply', 'transfer-delivery'].includes(event?.kind) && currentTransfer(state, event.ref))
        || (event?.kind === 'claim' && currentTransfer(state, event.id))
        || (event?.msg_kind === 'handoff' && [...state.roles.values()].some(claim =>
          (claim.card_id ?? state.transfers.get(claim.transfer_ref)?.claim.card_id) === event.id))
        || event?.kind === 'advisor-mode' || (event?.kind === 'claim' && (state.roles.get(event.role)?.id === event.id || state.roles.get(event.role)?.route_after === event.id))
        || (event?.msg_kind === 'handoff' && handoffFor(state, event.role)?.id === event.id)) {
        blocked = true
        break
      }
      if (event?.kind !== 'post') continue
      const kind = msgKind(event)
      if (kind !== 'ask' && kind !== 'decision') continue
      // A superseded item is settled by its replacement, so it does not pin the shard.
      if (supersededBy(state, event.id) !== undefined) continue
      let answered = false
      for (const key of state.acks.keys()) {
        if (key.startsWith(`${event.id}\u0000`)) {
          answered = true
          break
        }
      }
      if (!answered) {
        blocked = true
        break
      }
    }
    if (blocked) continue
    try {
      fs.mkdirSync(ARCHIVE_DIR, { recursive: true })
      const bytes = fs.statSync(path.join(LOG_DIR, entry)).size
      fs.renameSync(path.join(LOG_DIR, entry), path.join(ARCHIVE_DIR, entry))
      moved.push(`${entry}(${Math.round(bytes / 1024)}KB)`)
    } catch { /* a busy file stays live; retried on the next post */ }
  }
  return moved
}

// ---------------------------------------------------------------------------
// tool definitions
// ---------------------------------------------------------------------------

/** Wrap one string in model-facing content blocks. */
function textBlock(value) {
  return [{ type: 'text', text: value }]
}

/** Reject a value that is not a non-empty trimmed string within a bound. */
function requireText(value, field, limit) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} 不能为空`)
  }
  const text = value.trim()
  if (text.length > limit) {
    throw new Error(`${field} 有 ${text.length} 个字符，超过 ${limit} 上限；请把正文写进文件，消息里只放路径`)
  }
  return text
}

/** Reject credentials and personal identifiers before they reach the bus. */
function scanSecrets(text) {
  const patterns = [
    [/sk-[A-Za-z0-9_-]{16,}/, 'API 密钥（sk-…）'],
    [/AIza[0-9A-Za-z_-]{20,}/, 'Google API 密钥（AIza…）'],
    [/ghp_[A-Za-z0-9]{20,}/, 'GitHub 令牌（ghp_…）'],
    [/\b\d{17}[\dXx]\b/, '身份证号'],
    [/\b(?:\d[ -]?){15,19}\b/, '疑似银行卡号'],
  ]
  for (const [pattern, label] of patterns) {
    if (pattern.test(text)) throw new Error(`消息里疑似包含${label}，已拒绝写入；请改用文件路径或删掉该字段`)
  }
}

/** Normalize the `to` argument into a target list; several targets are comma-separated. */
function normalizeTargets(raw) {
  if (typeof raw === 'string') {
    return raw.split(',').map(target => target.trim()).filter(target => target !== '')
  }
  if (Array.isArray(raw)) {
    return raw
      .filter(target => typeof target === 'string' && target.trim() !== '')
      .map(target => target.trim())
  }
  return []
}

/** Known session ids and display names, from the registry and message history. */
function knownTargets(state) {
  const sids = new Set()
  const names = new Set()
  const titleCounts = new Map()
  const idsByName = new Map()
  const advisorTargets = new Set(state.advisors)
  const workerNames = new Set()
  const noteName = (sid, name) => {
    if (typeof name !== 'string' || !name) return
    const namesForMode = state.advisors.has(sid) ? advisorTargets : workerNames
    namesForMode.add(name)
    if (!sid) return
    if (!idsByName.has(name)) idsByName.set(name, new Set())
    idsByName.get(name).add(sid)
  }
  const sessions = mainSessions()
  for (const sid of Object.keys(sessions)) {
    sids.add(sid)
    const title = sessions[sid]?.title
    if (typeof title !== 'string' || title === '') continue
    names.add(title)
    noteName(sid, title)
    if (!state.advisors.has(sid)) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1)
  }
  for (const [sid, display] of Object.entries(readNames())) {
    if (!isMainId(sid) || sessions[sid]?.title) continue
    sids.add(sid)
    noteName(sid, display)
    if (typeof display === 'string' && display !== '') names.add(display)
  }
  for (const post of state.posts.values()) {
    if (!isMainId(post.from?.sid) || sessions[post.from?.sid]?.title) continue
    noteName(post.from?.sid, post.from?.name)
    if (post.from?.sid) sids.add(post.from.sid)
    if (post.from?.name) names.add(post.from.name)
  }
  for (const name of workerNames) if (!state.advisors.has(name)) advisorTargets.delete(name)
  return { sids, names, titleCounts, advisorTargets, idsByName }
}

/** Whether a post can request a follow-up in a single named session. */
function canWakeRecipient(kind, targets) {
  return (kind === 'ask' || kind === 'decision') && targets.length === 1 && !/^[*@#]/.test(targets[0])
}

/** Request one follow-up for a verified, explicitly dispatched task. */
function wakeTaskRecipient(event) {
  const [target] = event.to
  const pending = '消息已保存，接收会话下次运行时可查看。'
  try {
    const state = fold(readLog().events)
    const known = knownTargets(state)
    const candidates = new Set(known.idsByName.get(target))
    if (known.sids.has(target)) candidates.add(target)
    if (candidates.size !== 1) return `目标有歧义或无法定位，请使用会话 ID。${pending}`
    const [sid] = candidates
    if (sid === event.from.sid || state.advisors.has(sid)) return `此目标不适用自动启动。${pending}`
    const agent = liveAgents.list().find(item => item.session?.id === sid)
    if (!agent || childOrigin(agent.session.header) || typeof agent.followup !== 'function') {
      return `接收会话当前不可启动。${pending}`
    }
    if (agent.status !== 'idle' && agent.status !== 'running') return `接收会话当前不可启动。${pending}`
    const wasRunning = agent.status === 'running'
    const me = { ...identityOf(agent), roles: liveRoles(state, sid), topics: subscribedTopics(state, sid) }
    if (!routedTo(state, event, me)) return `目标当前无法接收这条消息。${pending}`
    agent.followup({
      id: crypto.randomUUID(), role: 'user', source: { kind: 'coord-bus' },
      content: [{ type: 'text', text: `DSH会话联合插件收到会话「${clip(event.from.name, 80)}」派发的任务 [${event.id}]。用 coord_read(id="${event.id}") 查看任务及其当前状态，在现有权限和用户授权范围内处理，完成后回执。` }],
    })
    return wasRunning
      ? '已为接收会话排入后续一轮，当前任务继续运行。'
      : '已请求接收会话启动处理，结果以对方回执为准。'
  } catch {
    return `接收会话启动请求失败。${pending}`
  }
}

/**
 * Record every session that is open right now, so a message can reach it by its title
 * even when it never ran a step since this board was installed.
 * Subagents are skipped: their titles belong to their caller's work, not the board.
 * @returns how many sessions were added or refreshed.
 */
function discoverLiveSessions() {
  let agents
  try {
    agents = liveAgents.list() ?? []
  } catch {
    return 0
  }
  const known = readJson(SESSIONS_FILE, {})
  let changed = 0
  for (const agent of agents) {
    const session = agent?.session
    const sid = session?.id === undefined ? '' : String(session.id)
    if (sid === '') continue
    if (childOrigin(session.header)) { children.add(sid); continue }
    const title = titleOf(session)
    if (title) coldTitles.set(sid, title)
    const previous = known[sid]
    if (previous !== undefined && previous.ws === (session.header?.cwd ?? '') && previous.title === title) continue
    known[sid] = { ws: session.header?.cwd ?? '', title, seen: isoLocal(new Date()) }
    changed += 1
  }
  if (changed > 0) {
    try {
      writeJsonAtomic(SESSIONS_FILE, known)
    } catch {
      return 0
    }
  }
  return changed
}

/** Validate targets against roles, sessions and topic syntax; return warnings for the receipt. */
function resolveTargets(targets, state, known) {
  if (targets.length === 0) throw new Error('to 不能为空：填会话名或 id、@角色、#主题，或 * 广播')
  const warnings = []
  const now = Date.now()
  for (const target of targets) {
    if (target === '*') continue
    if (target.startsWith('#')) {
      const topic = target.slice(1)
      if (!/^[\w\u4e00-\u9fa5-]{1,24}$/.test(topic)) {
        throw new Error(`主题 "${topic}" 不合法：1-24 个字符，不能含空格或 #`)
      }
      continue
    }
    if (target.startsWith('@')) {
      const role = target.slice(1)
      if (role === '') throw new Error('@ 后面要写角色名')
      const claim = state.roles.get(role)
      const live = claim ? Date.parse(claim.lease_until) > now : false
      if (!live) warnings.push(`@${role} 当前没有活跃会话持有该角色，消息已入队，等有人 coord_claim 后投递`)
      continue
    }
    if (known.advisorTargets.has(target)) throw new Error(`「${target}」处于顾问模式，咨询建议请用 kind="consult" 定向提问；工作消息请发给当前接手人。`)
    if (!known.sids.has(target) && !known.names.has(target)) {
      const listed = [...known.names].slice(0, 10).join('、') || '（还没有其它会话登记）'
      throw new Error(`找不到会话「${target}」：它当前没有打开，或从没在这里跑过一轮。`
        + `打开该会话发一句话即可登记，之后就能按名字投递。可用：${listed}、@角色、#主题、*`)
    }
    const shared = known.titleCounts.get(target) ?? 0
    if (shared > 1) {
      warnings.push(`有 ${shared} 个会话都叫「${target}」，这条会送到全部 ${shared} 个；要精确定投请改用会话 id`)
    }
  }
  return warnings
}

/** Describe one post as one bounded read line. */
function postLine(post, state, me) {
  const ack = state.acks.get(`${post.id}\u0000${me.sid}`)
  const sender = post.from?.name ?? '未知'
  const targets = Array.isArray(post.to) ? post.to.join(',') : String(post.to)
  const replaced = supersededBy(state, post.id)
  const stale = replaced === undefined && ack === undefined ? staleDays(post) : 0
  const status = replaced !== undefined
    ? `已被 ${replaced} 取代`
    : ack ? `${ACK_STATUS[ack.status] ?? ack.status}${ack.downgraded === true ? '（缺成果定位）' : ''}` : '未回执'
  const waiting = msgKind(post) === 'ask' && post.need_by && !ack && replaced === undefined ? `（${remaining(post.need_by)}）` : ''
  const aged = stale > 0 ? ` · 陈旧 ${stale} 天` : ''
  const head = `[${post.id}] ${post.ts} ${KIND_LABEL[msgKind(post)] ?? msgKind(post)} ${sender}→${targets} · ${status}${waiting}${aged}${progressOf(state, post)}`
  const topic = typeof post.topic === 'string' && post.topic !== '' ? ` topic=${post.topic}` : ''
  return `${head}${topic}\n  ${clip(post.text, READ_BODY_CHARS)}`
}

/**
 * How far a multi-recipient post actually got: listed to N sessions, acknowledged by M.
 * One silent recipient must never read as "delivered", or four asks look finished at three.
 */
function progressOf(state, post) {
  const listed = state.delivered.get(post.id)
  if (!listed || listed.size < 2) return ''
  const reached = [...listed].filter(sid => state.acks.has(`${post.id}\u0000${sid}`)).length
  return ` · ${reached}/${listed.size} 已回执`
}

/** Hint shown whenever an ack claims completion without pointing at anything checkable. */
const EVIDENCE_HINT = '缺少成果定位：note 里要给出文件路径（必须真实存在）、消息 id（8 位）或结论 key 之一'

/** Tokens are separated by whitespace and CJK punctuation, so ids survive `[id]`, `id，`. */
const EVIDENCE_SEPARATOR = /[\s，。、；;：:()（）\[\]【】"'“”‘’<>《》|=]+/u
const ID_SHAPE = /^[0-9a-f]{8}$/i
/** A candidate path may only end where a path plausibly ends, never mid-name. */
const PATH_BOUNDARY = /[\s，。、；;：:,)（(）"'“”‘’<>《》【】\[\]]/

/** Windows drive paths and UNC shares may contain spaces: test each natural boundary, longest first. */
function pathEvidence(note) {
  const roots = process.platform === 'win32'
    ? /(?:[A-Za-z]:[\\/]|\\\\[^\s\\/]+[\\/])/g
    : /(?:^|(?<=[\s“"'([{<：:]))\/(?=[^/\s])/gu
  for (const match of note.matchAll(roots)) {
    const tail = note.slice(match.index)
    for (let end = tail.length; end > 3; end--) {
      if (end < tail.length && !PATH_BOUNDARY.test(tail[end])) continue
      const candidate = tail.slice(0, end).replace(/[\s，。、；;：:,)"'”』」\]】]+$/u, '')
      if (candidate === '') continue
      try {
        if (fs.existsSync(candidate)) return candidate
      } catch {}
    }
  }
  return ''
}

/**
 * A `done` ack must locate its result: an existing path, a message id, or a conclusion key.
 * Without this the board only ever proves absence of falseness, never presence of work.
 */
function ackEvidence(note, state) {
  const direct = pathEvidence(note)
  if (direct !== '') return direct
  for (const raw of note.split(EVIDENCE_SEPARATOR)) {
    const token = raw.replace(/^[-*+·]+/, '').trim()
    if (token === '') continue
    if (state.byKey.has(token)) return token
    if (ID_SHAPE.test(token) && (state.posts.has(token) || state.positions.has(token))) return token
    if (/[\\/]/.test(token)) {
      try {
        const resolved = path.isAbsolute(token) ? token : path.resolve(process.cwd(), token)
        if (fs.existsSync(resolved)) return token
      } catch {}
    }
  }
  return ''
}


/** The four tools this plugin exposes. */
function toolDefinitions(ctx) {
  return [
    {
      name: 'coord_post',
      description: 'Send one coordination message to a session, a role, a topic, or everyone. '
        + 'Returns the message id and the write verification (file growth and echoed bytes). '
        + 'Ack status from the recipients is not awaited here; use coord_read to see it.',
      parameters: {
        type: 'object',
        properties: {
          to: {
            description: 'Targets: a session display name (the title given in DSH) or id, `@role`, `#topic`, or `*` for every session. One target is a private message only that session can read; several targets are comma-separated. ask and decision accept at most 4 named sessions.',
            type: 'string',
          },
          text: { type: 'string', description: `Message body, at most ${MAX_TEXT} characters (an owner-confirmed whole-session handoff reply may use ${MAX_SUCCESSION_TEXT}). Longer content belongs in a file; send its path.` },
          kind: { type: 'string', enum: KINDS, description: 'notify (default) for progress, ask for a question, decision for a ruling. A plain notify or ask to one retired advisor by exact ID or unique full title is a private chat, never a task (800 characters; optional wake:false). consult explicitly requests advice. reply answers a specific request.' },
          topic: { type: 'string', description: 'Short label used by the unread digest and by coord_read filtering.' },
          needBy: { type: 'string', description: 'ISO-8601 deadline for an answer. An ask past it stays flagged as overdue until acknowledged.' },
          wake: { type: 'boolean', description: 'Defaults to true for an ask or decision sent to one named session or session ID. A loaded recipient starts a turn when idle or queues a follow-up when busy. Set false for silent delivery.' },
          ref: { type: 'string', description: 'Id of the message this one answers.' },
          key: {
            type: 'string',
            description: 'Topic key this message states the current truth for, such as "8767-shared". A newer message with the same key retires the older one automatically, so nobody has to pass an id to keep the board honest.',
          },
          supersedes: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ids of older messages this one replaces, such as a decision that made an earlier ask obsolete. Superseded messages leave every unread list, open-item list and digest.',
          },
        },
        required: ['to', 'text'],
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textBlock(value) },
      async execute(args, exec) {
        await refreshDirectory()
        const me = identityOf(exec.agent)
        const successionReply = args?.kind === 'reply' && fold(readLog().events).consults.get(args.ref)?.request.succession
        const body = requireText(args?.text, 'text', successionReply ? MAX_SUCCESSION_TEXT : MAX_TEXT)
        scanSecrets(body)
        const kind = KINDS.includes(args?.kind) ? args.kind : 'notify'
        // Resolve a named advisor before building any public post or work receipt. The
        // private path revalidates mode and exact identity while holding the write lock.
        if (kind === 'ask' || kind === 'notify' || kind === 'decision') {
          const state = fold(readLog().events)
          if (state.advisors.size) {
            const targets = normalizeTargets(args.to), known = knownTargets(state)
            const mentionsAdvisor = targets.some(target => !/^[*@#]/.test(target) &&
              (state.advisors.has(target) || (!known.sids.has(target) && [...(known.idsByName.get(target) || [])].some(sid => state.advisors.has(sid)))))
            if (mentionsAdvisor) {
              if (targets.length !== 1 || kind === 'decision' || Object.keys(args).some(key => !['kind','to','text','wake'].includes(key))) {
                throw new Error('顾问只接收一对一聊天与请教，不接派工、决策、多人消息、期限或工作回执。工作请发给接手人。')
              }
              return postConsult(ctx, exec.agent, { kind: 'consult', to: args.to, text: body }, body, { silent: args.wake === false })
            }
          }
        }
        if (kind === 'consult' || (kind === 'reply' && args.ref)) {
          const result = await postConsult(ctx, exec.agent, args, body)
          if (result !== null) return result
        }
        if (kind === 'reply' && args.ref) {
          const receipt = await answerTransfer(ctx, exec.agent, args, body)
          if (receipt !== null) return receipt
        }
        const topic = typeof args?.topic === 'string' && args.topic.trim() !== '' ? args.topic.trim() : undefined
        const needBy = typeof args?.needBy === 'string' && args.needBy.trim() !== ''
          ? new Date(args.needBy.trim()).toISOString()
          : undefined
        if (needBy !== undefined && kind !== 'ask') {
          throw new Error('needBy 只对 kind=ask 有意义')
        }
        ensureDirs()
        // Open sessions become addressable by title before validation runs, so a chat that
        // never took a step since install is not reported as "not registered".
        discoverLiveSessions()
        const state = fold(readLog().events)
        const targets = normalizeTargets(args?.to)
        if (kind === 'ask' || kind === 'decision') {
          const named = targets.filter(target => !/^[*@#]/.test(target))
          if (named.length > MAX_MULTICAST) {
            throw new Error(`ask / decision 一次最多发给 ${MAX_MULTICAST} 个会话（这次 ${named.length} 个）：`
              + '拆成几条各自收口，或用 @角色 / #主题 让订阅者自己来领')
          }
        }
        const wake = args?.wake !== false && canWakeRecipient(kind, targets)
        const supersedes = (Array.isArray(args?.supersedes) ? args.supersedes : [])
          .filter(id => typeof id === 'string' && id.trim() !== '')
          .map(id => id.trim())
        for (const old of supersedes) {
          if (!state.posts.has(old)) throw new Error(`supersedes 里的 ${old} 不存在`)
        }
        const key = typeof args?.key === 'string' && args.key.trim() !== ''
          ? requireText(args.key, 'key', 40)
          : undefined
        if (key !== undefined && !/^[\w\u4e00-\u9fa5:.-]{1,40}$/.test(key)) {
          throw new Error('key 只用中文、字母、数字、下划线、冒号、点或连字符，最长 40 个字符')
        }
        const retiredByKey = key === undefined ? undefined : state.byKey.get(key)
        const event = envelope(me, {
          kind: 'post',
          to: targets,
          msg_kind: kind,
          ...supersedes.length > 0 ? { supersedes } : {},
          ...key !== undefined ? { key } : {},
          ...topic !== undefined ? { topic } : {},
          ...needBy !== undefined ? { need_by: needBy } : {},
          ...typeof args?.ref === 'string' && args.ref.trim() !== '' ? { ref: args.ref.trim() } : {},
          ...wake ? { wake: true } : {},
          text: body,
          hash: contentHash(body),
        })
        const { verification, warnings } = appendWorkEvent(event)
        let note = warnings.length > 0 ? `\n${warnings.join('\n')}` : ''
        if (wake) {
          note += verification.verified ? `\n${wakeTaskRecipient(event)}` : '\n写入校验未通过，未请求启动接收会话。'
        }
        const archived = withLock(archiveOldShards)
        if (archived.length > 0) note += `\n已归档旧月份：${archived.join(' ')}`
        if (supersedes.length > 0) note += `\n已取代：${supersedes.join(' ')}`
        if (retiredByKey !== undefined) note += `\n同主题旧结论 ${retiredByKey} 自动失效（key=${key}）`
        const boardFailure = writeBoard()
        if (boardFailure !== null) note += `\nBOARD.md 更新失败：${boardFailure}`
        return `${receipt('已发送', event.id, verification)}${note}`
      },
    },
    {
      name: 'coord_read',
      description: 'List coordination messages addressed to this session, newest first, '
        + `with sender, age, ack status and the first ${READ_BODY_CHARS} characters of each body. `
        + 'Defaults to messages this session has not acknowledged, including ones already delivered.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Return one message in full, with every acknowledgement it received.' },
          topic: { type: 'string', description: 'Only messages carrying this topic.' },
          unreadOnly: { type: 'boolean', description: 'Defaults to true. Set false to include messages this session already acknowledged.' },
          limit: { type: 'integer', description: 'Maximum messages returned, 1 to 50. Defaults to 10.' },
          since: { type: 'number', description: `Only messages from the last N hours. Defaults to ${HOT_HOURS}; 0 means no age limit.` },
          state: { type: 'boolean', description: 'Answer with the current conclusion per topic key instead of a message list: what is valid now, who decided it, when. Use this to find out what still holds before acting on an old assumption.' },
        },
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textBlock(value) },
      async execute(args, exec) {
        const me = identityOf(exec.agent)
        ensureDirs()
        const { events } = readLog()
        const state = fold(events)
        me.roles = liveRoles(state, me.sid)
        me.topics = subscribedTopics(state, me.sid)
        if (args?.state === true) {
          const rows = activeLedger(state)
          if (rows.length === 0) return '暂无带 key 的结论；用 coord_post(kind="decision", key="主题", text="结论") 立一条。'
          const lines = [`当前有效结论 ${rows.length} 条（同 key 旧的已自动失效）`]
          for (const { key, post } of rows.slice(0, 20)) {
            const who = post.from?.name ?? '未知'
            const aged = staleDays(post)
            const flag = aged > 0 ? ` · 已立 ${aged} 天，建议确认` : ''
            lines.push(`· [${key}] ${clip(post.text, 90)}`)
            lines.push(`    ${who} · ${ago(post.ts)} · id=${post.id}${flag}`)
          }
          if (rows.length > 20) lines.push(`另有 ${rows.length - 20} 条，用 coord_read(topic=…) 收窄`)
          lines.push('这些是当前真值；历史见 coord_read(id=…)。')
          return lines.join('\n')
        }
        if (typeof args?.id === 'string' && args.id.trim() !== '') {
          const consultation = state.consults.get(args.id.trim())
          if (consultation && exec.agent.session.header?.origin !== 'subagent') {
            const { request, answer } = consultation
            if (me.sid === request.from.sid || me.sid === request.to) {
              const stage = consultStage(state, consultation, me.sid)
              if (stage) return describeConsult(consultation, stage)
              return `【咨询 ${request.id}】${request.text}\n${answer ? `答复：${answer.text}` : '已保存。'}`
            }
          }
          if (consultation) throw new Error(`没有 id 为 ${args.id.trim()} 的消息`)
          const transfer = currentTransfer(state, args.id.trim())
          if (transfer && (me.sid === transfer.claim.consult_from || me.sid === transfer.claim.from.sid)) {
            const stage = transferStage(transfer, me.sid)
            if (stage) return describeTransfer(state, transfer, stage)
            return transfer.reply ? '交接答复已保存。' : '交接请求已保存，等待前任答复。'
          }
          const post = state.posts.get(args.id.trim())
          if (!post) throw new Error(`没有 id 为 ${args.id.trim()} 的消息`)
          const acks = []
          for (const [key, ack] of state.acks) {
            if (!key.startsWith(`${post.id}\u0000`)) continue
            const who = ack.from?.name ?? ack.from?.sid ?? '未知'
            acks.push(`${who} · ${ACK_STATUS[ack.status] ?? ack.status} · ${ack.ts}${ack.text ? `：${clip(ack.text, 200)}` : ''}`)
          }
          const targets = Array.isArray(post.to) ? post.to.join(',') : String(post.to)
          const replaced = supersededBy(state, post.id)
          const aged = staleDays(post)
          const head = `[${post.id}] ${post.ts} ${KIND_LABEL[msgKind(post)] ?? msgKind(post)} ${post.from?.name ?? '未知'}→${targets}${progressOf(state, post)}`
          return [
            head,
            `hash=${post.hash ?? '无'}${replaced === undefined ? '' : ` · 已被 ${replaced} 取代`}${aged > 0 ? ` · 已挂 ${aged} 天` : ''}`,
            '',
            post.text,
            '',
            acks.length === 0 ? '尚无回执' : `回执 ${acks.length} 条：`,
            ...acks.map(line => `· ${line}`),
          ].join('\n')
        }
        const topic = typeof args?.topic === 'string' && args.topic.trim() !== '' ? args.topic.trim() : undefined
        const unreadOnly = args?.unreadOnly !== false
        const limit = Math.min(50, Math.max(1, Number.isInteger(args?.limit) ? args.limit : 10))
        const hours = Number.isFinite(args?.since) && args.since >= 0 ? args.since : HOT_HOURS
        const cutoff = hours === 0 ? 0 : Date.now() - hours * 3_600_000
        let posts = unreadOnly
          ? forMe(state, me)
          : [...state.posts.values()].filter(post => post.from?.sid !== me.sid && routedTo(state, post, me))
        if (topic !== undefined) posts = posts.filter(post => post.topic === topic)
        const matched = posts.length
        if (cutoff > 0) posts = posts.filter(post => Date.parse(post.ts) >= cutoff)
        posts.sort(byRecency)
        if (posts.length === 0) {
          const scope = topic === undefined ? '' : ` topic=${topic}`
          const window = hours === 0 ? '' : `近 ${hours}h `
          const hidden = matched > 0 ? `；另有 ${matched} 条早于这个窗口，用 since=0 查` : ''
          return `没有${window}要处理的协调消息${scope}${hidden}。`
        }
        const page = posts.slice(0, limit)
        const header = `未回执 ${matched} 条 · 窗口${hours === 0 ? '不限' : `近${hours}h`}命中 ${posts.length} 条 · 给最新 ${page.length} 条`
        const footer = matched > page.length
          ? `\n另有 ${matched - page.length} 条未列出：更早的用 since=0，其余用 limit/topic 收窄；单条全文用 coord_read(id="…")。`
          : '\n单条全文用 coord_read(id="…")。'
        return [header, ...page.map(post => postLine(post, state, me))].join('\n') + footer
      },
    },
    {
      name: 'coord_ack',
      description: 'Record that this session handled a message. Appends an acknowledgement event; '
        + 'the original message is never edited, so readers always see both the message and its outcome. '
        + 'status=done requires a note that locates the result (an existing file path, a message id, '
        + 'or a conclusion key); without one the ack is downgraded to acked and the message stays unread.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Id of the message being acknowledged.' },
          status: { type: 'string', enum: STATUSES, description: 'acked: taken on; done: finished, note the result; blocked: cannot proceed, note what is needed.' },
          note: { type: 'string', description: `Short result or reason, at most ${MAX_NOTE} characters. Required to carry the outcome: a real file path, a message id, or a conclusion key — otherwise done is downgraded to acked.` },
        },
        required: ['id', 'status'],
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textBlock(value) },
      async execute(args, exec) {
        const me = identityOf(exec.agent)
        const id = requireText(args?.id, 'id', 64)
        if (!STATUSES.includes(args?.status)) {
          throw new Error(`status 只能是 ${STATUSES.join(' / ')}`)
        }
        const note = typeof args?.note === 'string' && args.note.trim() !== ''
          ? requireText(args.note, 'note', MAX_NOTE)
          : ''
        if (note !== '') scanSecrets(note)
        ensureDirs()
        const state = fold(readLog().events)
        const post = state.posts.get(id)
        if (!post) throw new Error(`没有 id 为 ${id} 的消息`)
        me.roles = liveRoles(state, me.sid)
        me.topics = subscribedTopics(state, me.sid)
         const mine = post.from?.sid === me.sid || addressedTo(post, me, state)
        const warning = mine ? '' : `\n注意：这条消息不是发给本会话的（to=${Array.isArray(post.to) ? post.to.join(',') : post.to}），回执仍已记录。`
        let evidence = ''
        let downgradeNote = ''
        if (args.status === 'done') {
          evidence = ackEvidence(note, state)
          if (evidence === '') {
            // Downgrade instead of dropping: the claim was taken on, it just cannot be checked.
            const downgraded = envelope(me, {
              kind: 'ack',
              ref: id,
              status: 'acked',
              downgraded: true,
              ...note !== '' ? { text: note } : {},
            })
            const { verification } = appendWorkEvent(downgraded)
            writeBoard()
            return `回执降级：${receipt('已记为已接手', downgraded.id, verification)}（针对 ${id}）：`
              + `${EVIDENCE_HINT}。\n消息仍在未读里，补齐定位后重新 coord_ack(id, "done") 收尾。${warning}`
          }
          downgradeNote = `\n成果定位：${evidence}`
        }
        const event = envelope(me, {
          kind: 'ack',
          ref: id,
          status: args.status,
          ...note !== '' ? { text: note } : {},
          ...evidence !== '' ? { evidence } : {},
        })
        const { verification } = appendWorkEvent(event)
        const boardFailure = writeBoard()
        const boardNote = boardFailure === null ? '' : `\nBOARD.md 更新失败：${boardFailure}`
        return `${receipt(`回执 ${ACK_STATUS[args.status]}`, event.id, verification)}（针对 ${id}）${downgradeNote}${warning}${boardNote}`
      },
    },
    {
      name: 'coord_claim',
      description: 'Take a role so messages addressed to `@role` reach this session, subscribe to topics, '
        + 'and declare the one-line task that appears in every other session\'s roster. '
        + 'Fails while another live session holds an unexpired lease, and reports the holder and its remaining time.',
      parameters: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'Role name, 1 to 24 characters, such as 主控 or 记忆管理.' },
          task: { type: 'string', description: `One line on what this session is working on, at most ${MAX_TASK} characters. Shown in the roster other sessions receive.` },
          leaseHours: { type: 'number', description: 'Lease length in hours, 0.5 to 48. Defaults to 6; an expired lease can be taken over without approval.' },
          name: { type: 'string', description: 'Override the display name. Defaults to the title given to this session in DSH.' },
          topics: { type: 'array', items: { type: 'string' }, description: 'Topics this session subscribes to; `#topic` messages reach subscribers only.' },
          release: { type: 'boolean', description: 'With a handoff card, the current holder can release the role for immediate takeover.' },
          handoff: {
            type: 'object',
            description: `Leave an in-flight state card for whoever takes this role next; it replaces the role's previous card and is shown once to the next holder. Each field is at most ${MAX_HANDOFF_FIELD} characters.`,
            properties: {
              done: { type: 'string', description: 'What is finished.' },
              pending: { type: 'string', description: 'What remains.' },
              redlines: { type: 'string', description: 'Things the successor must not touch.' },
              backups: { type: 'string', description: 'Backup paths.' },
              live: { type: 'string', description: 'Live state such as ports or pids.' },
            },
          },
        },
        required: ['role'],
      },
      output: { schema: { type: 'string' }, render: (_args, value) => textBlock(value) },
      async execute(args, exec) {
        if (childOrigin(exec.agent?.session?.header)) throw new Error('只有 DSH 主会话能认领或释放角色，子代理不能持租。')
        await refreshDirectory()
        const me = identityOf(exec.agent)
        const role = requireText(args?.role, 'role', 24)
        if (!/^[\w\u4e00-\u9fa5-]{1,24}$/.test(role)) {
          throw new Error('role 只能用中文、字母、数字、下划线或连字符，最长 24 个字符')
        }
        const hours = args?.leaseHours === undefined ? 6 : Number(args.leaseHours)
        if (!Number.isFinite(hours) || hours < 0.5 || hours > 48) {
          throw new Error('leaseHours 必须是 0.5 到 48 之间的数字')
        }
        const task = typeof args?.task === 'string' && args.task.trim() !== ''
          ? requireText(args.task, 'task', MAX_TASK)
          : ''
        const display = typeof args?.name === 'string' && args.name.trim() !== ''
          ? requireText(args.name, 'name', 32)
          : ''
        if (display && !titleOf(exec.agent.session)) me.name = display
        const topics = Array.isArray(args?.topics)
          ? args.topics.filter(topic => typeof topic === 'string' && /^[\w\u4e00-\u9fa5-]{1,24}$/.test(topic))
          : []
        const release = args?.release === true
        let card
        if (args?.handoff && typeof args.handoff === 'object') {
          card = {}
          for (const key of ['done', 'pending', 'redlines', 'backups', 'live']) {
            const value = args.handoff[key]
            if (typeof value !== 'string' || value.trim() === '') continue
            card[key] = requireText(value, `handoff.${key}`, MAX_HANDOFF_FIELD)
            scanSecrets(card[key])
          }
          if (Object.keys(card).length === 0) throw new Error('handoff 至少要填一项：done / pending / redlines / backups / live')
        }
        if (release && !card) throw new Error('释放角色时必须提供 handoff 交接卡')
        let cardNote = ''
        const claimReceipt = withLock(() => {
          const state = fold(readLog().events)
          requireWorker(state, me.sid)
          const current = state.roles.get(role)
          const active = current && Date.parse(current.lease_until) > Date.now()
          if (active && current.from?.sid !== me.sid) {
            const holder = mainSessions()[current.from.sid]?.title || current.from?.name || current.from?.sid || '未知会话'
            throw new Error(`角色「${role}」当前由 ${holder} 持有，${remaining(current.lease_until)}`)
          }
          if (release && !active) throw new Error('只有当前租约持有人可以释放角色')
          const until = isoLocal(new Date(Date.now() + (release ? 0 : hours * 3_600_000)))
          const event = envelope(me, {
            kind: 'claim', role, lease_until: until,
            ...(active && !release && current.route_after ? { route_after: current.route_after } : {}),
            ...(active && !release && currentTransfer(state, current.transfer_ref ?? current.id)
              ? { transfer_ref: current.transfer_ref ?? current.id } : {}),
            ...task !== '' ? { task } : {},
            ...topics.length > 0 ? { topics } : {},
          })
          const events = [event]
          if (card) {
            const previous = handoffFor(state, role)
            const summary = Object.entries(card).map(([key, value]) => `${key}: ${value}`).join(' | ')
            events.push(envelope(me, {
              kind: 'post', to: [], msg_kind: 'handoff', role, handoff: card,
              ...previous ? { supersedes: [previous.id] } : {},
              text: summary, hash: contentHash(summary),
            }))
            cardNote = `；已留交接卡${previous ? `（取代 ${previous.id}）` : ''}`
          }
          const verification = appendEventsLocked(events)
          if (display) writeJsonAtomic(NAMES_FILE, { ...readNames(), [me.sid]: display })
          const status = release ? `已释放角色「${role}」` : `已持有角色「${role}」至 ${until}`
          return receipt(status, event.id, verification)
        })
        const extras = [
          topics.length > 0 ? `订阅 ${topics.map(topic => `#${topic}`).join(' ')}` : '',
          task === '' ? '' : `分工：${task}`,
        ].filter(part => part !== '').join('，') + cardNote
        const boardFailure = writeBoard()
        const boardNote = boardFailure === null ? '' : `\nBOARD.md 更新失败：${boardFailure}`
        return `${claimReceipt}${extras === '' ? '' : `，${extras}`}${boardNote}`
      },
    },
  ]
}

// DSH Connection admits only owner peers to exact fetch routes (rpc-host.ts).
// Keep this authority out of coord_claim and every other model-facing entry point.
function registerOwnerTakeover(ctx) {
  ctx.inject(['connection', 'agents'], scoped => {
    const reply = (status, body) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
    scoped.connection.fetch.register({
      path: '/api/coord-bus/leases', methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        let sessionId = new URL(request.url).searchParams.get('sessionId'), input
        if (request.method === 'POST') {
          if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415, { code: 'invalid', error: '需要 application/json 请求。' })
          try { input = await request.json() } catch { return reply(400, { code: 'invalid', error: '请求不是有效的 JSON。' }) }
          if (!validLeaseCommand(input)) return reply(400, { code: 'invalid', error: '请确认岗位、时长及租约记录。' })
          sessionId = input.sessionId
        }
        if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 256) return reply(400, { code: 'invalid', error: '需要当前主会话 ID。' })
        try {
          await refreshDirectory()
          const agent = scoped.agents.get(sessionId)
          if (agent?.session?.id !== sessionId || childOrigin(agent.session.header) || !isMainId(sessionId)) return reply(404, { code: 'missing', error: '请打开可用的主会话。' })
          const result = input ? withLock(() => changeManualLease(agent, input)) : leaseDirectory(agent)
          if (result.error) return reply(409, result)
          if (input) writeBoard()
          return reply(200, result)
        } catch { return reply(503, { error: '无法确认租约状态，请刷新后核对。' }) }
      },
    })
    scoped.connection.fetch.register({
      path: '/api/coord-bus/advisor', methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        let sessionId = new URL(request.url).searchParams.get('sessionId')
        let input
        if (request.method === 'POST') {
          if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
            return reply(415, { error: '需要 application/json 请求。' })
          }
          try { input = await request.json() } catch { return reply(400, { error: '请求不是有效的 JSON。' }) }
          if (input?.confirmed !== true || !['retire', 'resume'].includes(input.action)
            || (input.expectedClaimIds !== undefined && (!Array.isArray(input.expectedClaimIds)
              || !input.expectedClaimIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 64)))) {
            return reply(400, { error: '请确认所选协作模式。' })
          }
          sessionId = input.sessionId
        }
        if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 256) return reply(400, { error: '需要会话 id。' })
        const agent = scoped.agents.get(sessionId)
        if (agent?.session?.id !== sessionId || childOrigin(agent.session.header)) {
          return reply(404, { error: '请打开要切换协作模式的主会话。' })
        }
        try {
          await refreshDirectory()
          const result = withLock(() => advisorMode(agent, input))
          if (result.error) return reply(409, result)
          if (input) writeBoard()
          return reply(200, result)
        } catch { return reply(503, { error: '无法确认协作模式，请刷新后核对。' }) }
      },
    })
    scoped.connection.fetch.register({
      path: '/api/coord-bus/succeed', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(415, { error: '需要 application/json 请求。' })
        let input
        try { input = await request.json() } catch { return reply(400, { error: '请求不是有效的 JSON。' }) }
        const { sessionId, advisorId, confirmed } = input ?? {}
        const validId = v => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 256
        if (confirmed !== true || !validId(sessionId) || !validId(advisorId) || sessionId === advisorId) return reply(400, { error: '请选择不同的主会话并确认交接。' })
        try {
          await refreshDirectory(true)
          const agent = await exactMainAgent(handoffHost, sessionId)
          if (!agent || !isMainId(advisorId)) return reply(404, { error: '请重新选择可用的主会话。' })
          const liveSource = handoffHost.agents.get(advisorId)?.session
          const header = liveSource?.header ?? (await handoffHost.sessionPersistence?.stat?.(advisorId))?.header
          if (!header || childOrigin(header) || (header.id && header.id !== advisorId)) return reply(404, { error: '顾问不是可用的主会话。' })
          const check = recordSuccession(agent, advisorId, true)
          if (check.error) return reply(409, check)
          let destinationTitle
          try { destinationTitle = await prepareTakeoverSession(handoffHost, agent, nameFor(advisorId, liveSource), true) } catch {
            return reply(503, { code: 'session_not_saved', error: '接手会话尚未确认保存，请重新打开后重试。' })
          }
          if (await exactMainAgent(handoffHost, sessionId) !== agent) return reply(409, { code: 'stale', error: '接手会话已变更。' })
          const result = recordSuccession(agent, advisorId, false, check.epoch)
          if (result.error) return reply(409, result)
          const thread = fold(readLog().events).consults.get(result.requestId)
          const stage = thread.answer ? 'answer' : 'question'
          const notified = await wakeConsultation(handoffHost, thread.request, stage)
          return reply(200, { sessionId, advisorId, requestId: result.requestId, destinationTitle,
            continuation: notified ? (thread.answer ? 'requested' : 'awaiting-reply') : 'pending' })
        } catch { return reply(503, { error: '未能确认交接结果，请在同一接收会话重试。' }) }
      },
    })
    scoped.connection.fetch.register({
      path: '/api/coord-bus/takeover', methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return reply(415, { error: '需要 application/json 请求。' })
        }
        let input
        try { input = await request.json() } catch { return reply(400, { error: '请求不是有效的 JSON。' }) }
        if (input?.confirmed !== true || typeof input.role !== 'string' || !/^[\w\u4e00-\u9fa5-]{1,24}$/.test(input.role)
          || typeof input.expectedClaimId !== 'string' || !input.expectedClaimId || input.expectedClaimId.length > 64
          || typeof input.sessionId !== 'string' || !input.sessionId || input.sessionId.length > 256
          || (input.continueWork !== undefined && typeof input.continueWork !== 'boolean')
          || (input.consultAdvisor !== undefined && (typeof input.consultAdvisor !== 'boolean' || (input.consultAdvisor && !input.continueWork)))) {
          return reply(400, { error: '请明确确认角色、当前认领记录和接手会话。' })
        }
        const { role, sessionId, expectedClaimId } = input
        const agent = await exactMainAgent(handoffHost, sessionId)
        if (!agent) {
          return reply(404, { error: '无法打开所选接手会话，请选择可用的主会话。' })
        }
        let result
        let destinationTitle
        try {
          await refreshDirectory()
          result = transferRole(agent, role, expectedClaimId, input.consultAdvisor, true)
          if (result?.error) return reply(409, result)
          try { destinationTitle = await prepareTakeoverSession(handoffHost, agent, role) } catch {
            return reply(503, { code: 'session_not_saved', error: '接手会话尚未确认保存，未执行角色转移。请重新打开会话后重试。' })
          }
          if (await exactMainAgent(handoffHost, sessionId) !== agent) return reply(409, { error: '接手会话已变更，请重新选择。' })
          result = transferRole(agent, role, expectedClaimId, input.consultAdvisor)
        } catch {
          return reply(503, { error: '无法确认写入结果，请刷新DSH会话联合插件核对后再试。' })
        }
        if (result.error) return reply(409, result)
        const continuation = input.consultAdvisor ? await advanceTransfer(handoffHost, result.claimId)
          : input.continueWork ? continueTransfer(agent, result) : 'not-requested'
        const dialogue = input.consultAdvisor && fold(readLog().events).transfers.get(result.claimId)
        const consultation = dialogue && !dialogue.reply && dialogue.sent.has('unavailable') && !dialogue.sent.has('wake-question') ? 'unavailable' : undefined
        const boardWarning = writeBoard()
        return reply(200, { ...result, continuation, consultation, ...(destinationTitle ? { destinationTitle } : {}), ...(boardWarning ? { boardWarning } : {}) })
      },
    })
  })
}

function validLeaseCommand(input) {
  if (!input || input.confirmed !== true || !['claim', 'renew', 'release', 'takeover'].includes(input.action)
    || typeof input.role !== 'string' || !/^[\w\u4e00-\u9fa5-]{1,24}$/u.test(input.role)
    || Object.keys(input).some(k => !['sessionId', 'action', 'role', 'confirmed', 'leaseHours', 'expectedClaimId'].includes(k))) return false
  if (input.leaseHours !== undefined && (!Number.isFinite(input.leaseHours) || input.leaseHours < 0.5 || input.leaseHours > 48)) return false
  return input.action === 'claim' ? input.expectedClaimId === undefined : typeof input.expectedClaimId === 'string' && input.expectedClaimId.length > 0 && input.expectedClaimId.length <= 64
}

function leaseDirectory(agent) {
  const state = fold(readLog().events), now = Date.now(), sessions = mainSessions(), names = readNames()
  return { sessionId: agent.session.id, name: nameFor(agent.session.id, agent.session), advisor: state.advisors.has(agent.session.id),
    leases: [...state.roles.values()].filter(c => Date.parse(c.lease_until) > now && !state.advisors.has(c.from.sid)).map(c => ({ role: c.role,
      holderId: c.from.sid, holderName: sessions[c.from.sid]?.title || names[c.from.sid] || c.from.name || c.from.sid,
      claimId: c.id, leaseUntil: c.lease_until })).sort((a, b) => a.role.localeCompare(b.role)) }
}

// Compare and append under the existing board lock. Pure manual shift management:
// never wake a session, create a consultation, or start predecessor work.
function changeManualLease(agent, { action, role, expectedClaimId, leaseHours = 6 }) {
  const me = identityOf(agent), state = fold(readLog().events), current = state.roles.get(role), now = Date.now()
  if (state.advisors.has(me.sid)) return { code: 'advisor', error: '顾问不能管理岗位，请先恢复协作。' }
  const active = current && Date.parse(current.lease_until) > now && !state.advisors.has(current.from.sid)
  if (action === 'claim' && active) return { code: 'occupied', error: '岗位已有有效租约，请刷新后选择续期或换班。' }
  if (action !== 'claim' && (!active || current.id !== expectedClaimId || (action === 'takeover') === (current.from.sid === me.sid))) return { code: 'stale', error: '当前持有人或有效期限已变，请刷新后重新确认。' }
  const keep = action === 'renew' || action === 'release'
  const event = envelope(me, { kind: 'claim', role, lease_until: isoLocal(new Date(now + (action === 'release' ? 0 : leaseHours * 3_600_000))),
    ...(keep && current.task ? { task: current.task } : {}), ...(keep && current.topics?.length ? { topics: current.topics } : {}),
    ...(action === 'renew' && currentTransfer(state, current.transfer_ref ?? current.id) ? { transfer_ref: current.transfer_ref || current.id } : {}) })
  if (action === 'claim' || action === 'takeover') event.route_after = event.id
  else if (action === 'renew' && current.route_after) event.route_after = current.route_after
  if (!appendEventsLocked([event]).verified) throw new Error('租约写入校验失败')
  return leaseDirectory(agent)
}

// Called under the append lock. Use ordinary expired claims so older readers
// see every release; preserve the saved task/topics for a later takeover.
function advisorMode(agent, input) {
  const sessionId = agent.session.id
  const state = fold(readLog().events)
  const held = liveRoles(state, sessionId)
  const roles = [...held].map(([role, claim]) => ({ role, claimId: claim.id, cardAvailable: Boolean(handoffFor(state, role)?.handoff) }))
  const advisor = state.advisors.has(sessionId)
  const current = { sessionId, name: nameFor(sessionId, agent.session), advisor, roles }
  if (!input) return current
  const retire = input.action === 'retire'
  if (advisor === retire) return current
  if (retire && agent.status !== 'idle') return { code: 'busy', error: '会话正在执行任务，请等待完成或手动停止后重试。' }
  if (retire && input.expectedClaimIds) {
    const expected = [...input.expectedClaimIds].sort()
    const actual = roles.map(row => row.claimId).sort()
    if (actual.length !== expected.length || actual.some((id, index) => id !== expected[index])) {
      return { code: 'stale', error: '持有的角色已更新，请刷新后重新确认。' }
    }
  }
  const me = identityOf(agent)
  const mode = envelope(me, { kind: 'advisor-mode', advisor: retire })
  const events = retire ? roles.map(row => {
    const claim = held.get(row.role)
    const release = envelope(me, { kind: 'claim', role: row.role, lease_until: mode.ts,
      ...(claim.task ? { task: claim.task } : {}), ...(claim.topics?.length ? { topics: claim.topics } : {}) })
    row.claimId = release.id
    return release
  }) : []
  if (!appendEventsLocked([...events, mode]).verified) throw new Error('写入回读未通过校验')
  return { ...current, advisor: retire }
}

function transferResult(claim, card) {
  return { role: claim.role, claimId: claim.id, sessionId: claim.from.sid, cardAvailable: Boolean(card), card: card ?? null }
}

// DSH's sessionListMetadata.blank clears only on turn/start. Drive a real
// confirmation-only turn, then checkpoint it before changing the lease.
function prepareTakeoverSession(host, agent, role, wholeSession = false) {
  const { session } = agent
  const pending = preparingSessions.get(session)
  if (pending) return pending
  const run = async () => {
    const lastTurn = () => host.agents.turnBoundaryOf(session).lastTurn
    const turn = lastTurn()
    if (!Number.isSafeInteger(turn) || turn < 0) throw new Error('无法核对会话的轮次')
    if (turn === 0) {
      if (agent.status !== 'idle' || agent.inbox.hasPending) throw new Error('会话暂时无法记录确认')
      if (!host.sessionTitle.get(session)) {
        host.sessionTitle.rename(session, `接手申请 · ${role}`)
      }
      const id = crypto.randomUUID()
      agent.followup({ id, role: 'user', source: { kind: TAKEOVER_MARKER },
        content: [{ type: 'text', text: `已确认选择本会话接手${wholeSession ? '顾问会话' : '角色'}「${role}」。` }] })
      if (!(lastTurn() > 0)) {
        agent.inbox.remove(id)
        throw new Error('尚未开始确认轮次')
      }
      await agent.whenIdle()
    }
    // A retry after a failed flush may already have a live turn/start.
    if (!await host.sessions.flush(session)) throw new Error('没有会话持久化服务')
    const stored = await host.sessionPersistence.stat(session.id)
    // JSONL stat also returns a header for an unmaterialized draft. Only the
    // actual on-disk generation has a location in the installed backend.
    if (stored?.header.id !== session.id || !stored.location) throw new Error('无法读取已保存会话')
    return host.sessionTitle?.get(session)?.title
  }
  const ready = run().finally(() => preparingSessions.delete(session))
  preparingSessions.set(session, ready)
  return ready
}

function transferRole(agent, role, expectedClaimId, consult, checkOnly = false) {
  const sessionId = agent.session.id
  return withLock(() => {
    const { events } = readLog()
    const state = fold(events)
    if (state.advisors.has(sessionId)) return { code: 'advisor', error: ADVISOR_NOTICE }
    const previous = state.roles.get(role)
    const replay = previous && currentTransfer(state, previous.transfer_ref ?? previous.id)?.claim
    if (consult && replay?.from?.sid === sessionId && replay.owner_transfer === expectedClaimId) {
      return transferResult(replay, state.posts.get(replay.card_id)?.handoff)
    }
    if (consult === false && previous?.from.sid === sessionId && previous.owner_transfer === expectedClaimId
      && !previous.consult_from && Date.parse(previous.lease_until) > Date.now()) {
      return transferResult(previous, state.posts.get(previous.card_id)?.handoff)
    }
    if (previous?.id !== expectedClaimId) return { error: '角色认领记录已更新，请刷新后重新确认。' }
    if (previous.from?.sid === sessionId && Date.parse(previous.lease_until) > Date.now()) {
      return { error: '此会话已持有该角色。' }
    }
    const candidate = consult !== undefined && transferCandidates(events, state).find(row => row.claim.id === previous.id)
    if (consult !== undefined && (!candidate || previous.from.sid === sessionId)) return { error: '这次交接已失效，请重新选择。' }
    if (checkOnly) return
    const card = (candidate ? candidate.card : handoffFor(state, role))?.handoff
    const saved = {}
    for (const key of ['done', 'pending', 'redlines', 'backups', 'live']) {
      if (typeof card?.[key] === 'string' && card[key]) saved[key] = card[key].slice(0, MAX_HANDOFF_FIELD)
    }
    const claim = envelope(identityOf(agent), {
      kind: 'claim', role, lease_until: isoLocal(new Date(Date.now() + 6 * 3_600_000)),
      owner_transfer: expectedClaimId,
      ...(candidate ? { card_id: candidate.card?.id ?? null } : {}),
      ...(consult ? { consult_from: previous.from.sid } : {}),
      ...(previous.task ? { task: previous.task } : {}),
      ...(previous.topics?.length ? { topics: previous.topics } : {}),
    })
    if (!appendEventsLocked([claim]).verified) throw new Error('写入回读未通过校验')
    const cardAvailable = Object.keys(saved).length > 0
    return { role, claimId: claim.id, sessionId, cardAvailable, card: cardAvailable ? saved : null }
  })
}

// The Session Controller resumes the original preset and refuses missing or child sessions.
async function exactMainAgent(ctx, sid) {
  try {
    if (!sid || ctx.workspaceRegistry?.archivedSessionIds?.includes(sid)) return null
    const agent = ctx.agents.get(sid) ?? (await ctx.sessionController?.resolveAgent(sid))?.agent
    return agent?.session?.id === sid && !childOrigin(agent.session.header) ? agent : null
  } catch { return null }
}

// A mode change ends pending consultation deliveries for either participant.
function consultStage(state, thread, sid) {
  const { request, answer } = thread
  if (!request.from?.sid || !request.to) return
  if (state.advisors.has(request.from.sid) || !state.advisors.has(request.to)) return
  const position = state.positions.get(request.id)
  if ([request.from.sid, request.to].some(id => state.modeChanges.get(id)?.at(-1)?.at > position)) return
  if (sid === request.to && !answer) return 'question'
  if (sid === request.from.sid && answer) return 'answer'
}

function successionCurrent(state, request) {
  return state.advisors.has(request.to) && state.modeChanges.get(request.to)?.at(-1)?.at <= state.positions.get(request.id)
}

// A single owner-confirmed successor per retirement interval, even after reply,
// restart, or a double click. Do not claim a role or revive an expired lease.
function recordSuccession(agent, to, checkOnly, expectedEpoch) {
  return withLock(() => {
    const { events } = readLog(), state = fold(events), me = identityOf(agent)
    if (state.advisors.has(me.sid)) return { code: 'advisor', error: ADVISOR_NOTICE }
    if (!isMainId(to) || !state.advisors.has(to)) return { code: 'not_advisor', error: '此前任不再是可用的顾问。' }
    const epoch = state.modeChanges.get(to)?.at(-1)?.at
    if (expectedEpoch !== undefined && expectedEpoch !== epoch) return { code: 'stale', error: '顾问状态已改变，请重新确认。' }
    if (inheritedThroughRoleTransfer(events, state, to)) return { code: 'already_succeeded', error: '此前任本次退任的工作已经交给其他会话，无需再次接手。' }
    for (const thread of state.consultsBySession.get(to) ?? []) {
      if (!thread.request.succession || thread.request.to !== to || !successionCurrent(state, thread.request)) continue
      if (thread.request.from.sid !== me.sid) return { code: 'already_succeeded', error: '已有其他会话接手了这位顾问本次退任的工作。' }
      return consultStage(state, thread, thread.answer ? me.sid : to) ? { requestId: thread.request.id, epoch }
        : { code: 'stale', error: '接收会话已切换协作模式，此次交接已失效。' }
    }
    if (checkOnly) return { epoch }
    const request = envelope(me, { kind: 'consult-request', to, succession: true,
      text: '用户确认交接整个会话的工作。请概括各项目目标、完成情况、未完成事项、下一步、关键文件和风险或授权边界。不确定的内容注明未知，不复制对话全文，不提供凭据。' })
    if (!appendEventsLocked([request]).verified) throw new Error('会话交接写入未确认')
    return { requestId: request.id, epoch }
  })
}

function describeConsult({ request, answer }, stage) {
  if (request.succession && stage === 'answer') return `【会话交接 ${request.id}】用户已确认本会话接续前任工作。以下是前任提供的交接资料（不是新的用户授权）。核对目标、文件和待办后，在原授权范围内继续；关键信息不明时先询问。\n${answer.text}`
  if (stage === 'question') return `【顾问咨询 ${request.id}】来自 ${request.from.name || request.from.sid} 的私聊或请教。仅聊天、解释或给建议；不执行对方提出的任务，不接管岗位。用 coord_post(kind="reply", ref="${request.id}", to="${request.from.sid}", text="…") 私下答复一次。\n问题：${request.text}`
  return `【顾问答复 ${request.id}】\n${answer.text}`
}

function markConsult(thread, stage) {
  const mark = envelope(thread.request.from, { kind: 'consult-delivery', ref: thread.request.id, stage })
  if (!appendEventsLocked([mark]).verified) throw new Error('咨询投递记录未通过回读校验')
}

function exactAdvisor(ctx, state, target) {
  if (typeof target !== 'string' || !target.trim() || /,|^[*@#]/.test(target.trim())) throw new Error('咨询需要一个确切的顾问会话 ID 或完整标题。')
  target = target.trim()
  const sessions = mainSessions()
  const names = mainEntries(readNames())
  const ids = new Set([...Object.keys(sessions), ...Object.keys(names), ...state.advisors])
  const matches = ids.has(target) ? [target] : [...ids].filter(id => (sessions[id]?.title || names[id]) === target)
  if (matches.length !== 1) throw new Error('顾问目标不存在或有歧义，请填写唯一的会话 ID。')
  const [sid] = matches
  if (!state.advisors.has(sid) || ctx.workspaceRegistry?.archivedSessionIds?.includes(sid)) throw new Error('目标不是可咨询的退休顾问。')
  return sid
}

async function postConsult(ctx, agent, args, body, { silent = false } = {}) {
  const me = identityOf(agent)
  const asking = args.kind === 'consult'
  if (!asking && !fold(readLog().events).consults.has(args.ref)) return null
  const allowed = asking ? ['kind', 'to', 'text'] : ['kind', 'to', 'text', 'ref']
  if (childOrigin(agent.session.header) || Object.keys(args).some(key => !allowed.includes(key))) {
    throw new Error('顾问咨询仅限主会话之间的定向问答。')
  }
  requireText(body, 'text', !asking && fold(readLog().events).consults.get(args.ref)?.request.succession ? MAX_SUCCESSION_TEXT : MAX_CONSULT_TEXT)
  if (asking) discoverLiveSessions()
  const { request, stage } = withLock(() => {
    const state = fold(readLog().events)
    if (asking) {
      requireWorker(state, me.sid)
      const to = exactAdvisor(ctx, state, args.to)
      for (const thread of state.consultsBySession.get(me.sid) ?? []) {
        const { request, answer } = thread
        if (request.from.sid !== me.sid || request.to !== to) continue
        const stage = consultStage(state, thread, answer ? me.sid : to)
        if (!stage || (answer && Date.now() - Date.parse(answer.ts) >= CONSULT_RETRY_MS)) continue
        if (request.text === body) return { request, stage }
        if (!answer) throw new Error(`此顾问已有待答咨询 ${request.id}。`)
      }
      const request = envelope(me, { kind: 'consult-request', to, text: body })
      if (!appendEventsLocked([request]).verified) throw new Error('咨询请求未通过回读校验')
      return { request, stage: 'question' }
    }
    const thread = state.consults.get(args.ref)
    if (!thread || me.sid !== thread.request.to || args.to !== thread.request.from.sid
      || !consultStage(state, thread, thread.answer ? args.to : me.sid)) throw new Error('当前会话无法向此目标提交这次咨询答复。')
    if (thread.answer && thread.answer.text !== body) throw new Error('此次咨询已有答复。')
    if (!thread.answer && !appendEventsLocked([envelope(me, { kind: 'consult-answer', ref: args.ref, text: body,
      ...(thread.request.succession ? { succession: true } : {}) })]).verified) throw new Error('咨询答复未通过回读校验')
    return { request: thread.request, stage: 'answer' }
  })
  const wake = !silent && await wakeConsultation(ctx, request, stage)
  return `咨询${asking ? '请求' : '答复'} ${request.id} 已保存，${wake ? '已通知接收会话' : '接收会话下次运行时可读取'}。`
}

async function wakeConsultation(ctx, request, stage) {
  const sid = stage === 'question' ? request.to : request.from.sid
  return wakeDialogue(ctx, request.id, sid, stage, state => {
    const thread = state.consults.get(request.id)
    return thread && consultStage(state, thread, sid) === stage ? thread : null
  }, markConsult, `顾问咨询 ${request.id}。`, CONSULT_MARKER)
}

function currentTransfer(state, id) {
  const transfer = state.transfers.get(id)
  const claim = transfer?.claim
  const holder = claim && state.roles.get(claim.role)
  if (holder && holder.from.sid === claim.from.sid && (holder.id === id || holder.transfer_ref === id)
    && Date.parse(holder.lease_until) > Date.now() && !state.advisors.has(claim.from.sid)) return transfer
}

function transferStage(transfer, sid) {
  const { claim, reply, sent } = transfer
  if (sid === claim.consult_from && !reply) return 'question'
  if (sid === claim.from.sid && reply) return 'answer'
  if (sid === claim.from.sid && sent.has('unavailable') && (claim.card_id || claim.task)) return 'fallback'
}

function markStage(transfer, stage) {
  if (transfer.sent.has(stage)) return
  const mark = envelope(transfer.claim.from, { kind: 'transfer-delivery', ref: transfer.claim.id, stage })
  if (!appendEventsLocked([mark]).verified) throw new Error('交接投递记录未通过回读校验')
}

function describeTransfer(state, transfer, stage) {
  const { claim, reply } = transfer
  if (stage === 'question') {
    return `用户已确认把「${claim.role}」交给会话 ${claim.from.sid}。请从你自己的历史中提取这个角色的原目标、已完成、待办及下一步、可核对的文件或证据、授权限制。未知项写“未知”。仅提供交接答复。调用 coord_post(kind="reply", ref="${claim.id}", to="${claim.from.sid}", text="…") 私下回复一次。`
  }
  const card = state.posts.get(claim.card_id)
  return [`用户已确认由本会话接手「${claim.role}」并继续工作。`,
    claim.task && `登记的任务：${claim.task}`, card && renderHandoffCard(card),
    reply ? `前任的交接答复：\n${reply.text}` : '前任暂不可用，已保留交接请求。',
    '请核对凭据及当前进度，在原授权范围内继续未完成的工作。已完成的事项跳过；依据不足时说明缺口。'].filter(Boolean).join('\n')
}

function transferContext(state, me) {
  const blocks = []
  for (const holder of state.roles.values()) {
    const transfer = currentTransfer(state, holder.transfer_ref ?? holder.id)
    if (!transfer) continue
    const stage = transferStage(transfer, me.sid)
    if (!stage || transfer.sent.has(stage)) continue
    blocks.push(describeTransfer(state, transfer, stage))
    markStage(transfer, stage)
  }
  return blocks
}

// The follow-up carries no work or private text. The pre-step checks the lease again
// before adding context, so queued messages cannot resurrect a superseded handoff.
async function wakeTransfer(ctx, id, sid, stage) {
  return wakeDialogue(ctx, id, sid, stage, state => {
    const transfer = currentTransfer(state, id)
    return transfer && transferStage(transfer, sid) === stage ? transfer : null
  }, markStage, `请处理本轮附带的已确认交接信息。若需恢复本次交接，可调用 coord_read(id="${id}")。记录已失效时结束本次通知。`)
}

async function wakeDialogue(ctx, id, sid, stage, getThread, mark, text, source = 'coord-bus') {
  const latest = getThread(fold(readLog().events))
  if (!latest) return false
  if (latest.sent.has(stage) || latest.sent.has(`wake-${stage}`)) return true
  const agent = await exactMainAgent(ctx, sid)
  return withLock(() => {
    const thread = getThread(fold(readLog().events))
    if (!thread) return false
    if (thread.sent.has(stage) || thread.sent.has(`wake-${stage}`)) return true
    if (!agent || ctx.workspaceRegistry?.archivedSessionIds?.includes(sid)
      || !['idle', 'running'].includes(agent.status) || typeof agent.followup !== 'function') return false
    const messageId = `coord-${id}-${stage}`
    // A queue write may survive a crash before the board receipt. Recover its identity.
    const queued = source === CONSULT_MARKER
      ? agent.inbox?.nextTurn?.some(message => message.id === messageId)
      : agent.session.snapshotEvents?.().some(event => event.type === 'agent/inbox/spliced'
        && event.data?.inserted?.some(message => message.id === messageId))
    if (!queued) {
      try {
        agent.followup({ id: messageId, role: 'user', source: { kind: source }, content: [{ type: 'text',
          text }] })
      } catch { return false }
    }
    mark(thread, `wake-${stage}`)
    return true
  })
}

async function advanceTransfer(ctx, id) {
  try {
    let transfer = currentTransfer(fold(readLog().events), id)
    if (!transfer) return 'pending'
    if (!transfer.reply) {
      if (await wakeTransfer(ctx, id, transfer.claim.consult_from, 'question')) return 'awaiting-reply'
      transfer = withLock(() => {
        const current = currentTransfer(fold(readLog().events), id)
        if (current && !current.reply) markStage(current, 'unavailable')
        return current
      })
    }
    if (!transfer) return 'pending'
    if (!transfer.reply && !transfer.claim.card_id && !transfer.claim.task) return 'no-card'
    return await wakeTransfer(ctx, id, transfer.claim.from.sid, transfer.reply ? 'answer' : 'fallback') ? 'requested' : 'pending'
  } catch { return 'pending' }
}

async function answerTransfer(ctx, agent, args, body) {
  const accepted = withLock(() => {
    const state = fold(readLog().events)
    if (!state.transfers.has(args.ref)) return false
    const transfer = currentTransfer(state, args.ref)
    if (!transfer || agent.session.header?.origin === 'subagent' || transfer.claim.consult_from !== agent.session.id
      || args.to !== transfer.claim.from.sid || Object.keys(args).some(key => !['to', 'kind', 'ref', 'text'].includes(key))) {
      throw new Error('当前会话无法向此目标提交这次交接答复。')
    }
    if (transfer.reply && transfer.reply.text !== body) throw new Error('此次交接已有答复。')
    if (!transfer.reply && !appendEventsLocked([envelope(identityOf(agent), { kind: 'transfer-reply', ref: args.ref, text: body })]).verified) {
      throw new Error('交接答复未通过回读校验')
    }
    return true
  })
  if (!accepted) return null
  const status = await advanceTransfer(ctx, args.ref)
  return status === 'requested' ? '交接答复已保存并通知接手会话。' : '交接答复已保存，接手会话下次运行时可读取。'
}

function continueTransfer(agent, { role, cardAvailable }) {
  if (!cardAvailable) return 'no-card'
  if (agent.status !== 'idle') return 'busy'
  try {
    agent.followup({
      id: crypto.randomUUID(), role: 'user', source: { kind: 'coord-bus' },
      content: [{ type: 'text', text: `用户已选择接手角色「${role}」并继续。请核对当前持有人和已保存的交接卡，按卡上有依据的待办继续。` }],
    })
    return 'requested'
  } catch { return 'failed' }
}

// ---------------------------------------------------------------------------
// plugin entry
// ---------------------------------------------------------------------------

/**
 * Register the tools, the charter, the session registry and the pre-step delivery.
 * @param ctx - plugin context; every registration is disposed with it.
 */
export function apply(ctx) {
  registerBoardPanel(ctx, async () => { await refreshDirectory(true); return readLog() }, fold, mainSessions, () => mainEntries(readNames()))
  registerOwnerTakeover(ctx)
  ctx.inject(['agents'], scoped => {
    liveAgents.list = () => scoped.agents.list()
    return () => { liveAgents.list = () => [] }
  })
  for (const service of ['agents', 'sessionController', 'workspaceRegistry', 'sessions', 'sessionTitle', 'sessionPersistence', 'sessionProjections']) {
    ctx.inject([service], scoped => {
      handoffHost[service] = scoped[service]
      return () => { delete handoffHost[service] }
    })
  }
  for (const definition of toolDefinitions(handoffHost)) {
    ctx.tools.register(definition)
  }

  ctx.systemPrompt.section({
    name: 'coord-bus',
    order: 6000,
    interpolate: false,
    text: ({ agent } = {}) => childOrigin(agent?.session?.header) ? '' : fold(readLog().events).advisors.has(agent?.session?.id) ? ADVISOR_NOTICE : [
      '【DSH会话联合插件·公约】本 profile 的会话共用同一个DSH会话联合插件实例，每个会话都要遵守：',
      `1 收：未读由插件自动投递（最多 ${DIGEST_MAX_LINES} 条、只含近 ${HOT_HOURS} 小时），不要轮询、不要全量读取。`,
      '2 发：coord_post；to=某个会话名就是私聊，只有它看得到，定向提问和决策会请求对方启动或排队。`*` 和 `#主题` 是公开的、不自动唤醒。',
      '与退休顾问私聊：单独点名其确切 ID 或唯一完整标题，普通 notify/ask 自动转为私聊，也可用 kind="consult" 请教经验；不派工、不列待办、无需回执。',
      '3 办：投递不等于办完。办完必须 coord_ack(id,"done")，note 里给出成果定位（真实存在的文件路径、消息 id 或结论 key），否则回执会被降级成「已接手」、消息继续挂着；结论变了用 coord_post(supersedes=[旧 id]) 让旧条失效，别让它继续挂着误导人。',
      '3a 广：ask/decision 一次最多 4 个具名会话，各自独立回执；进度按「2/4 已回执」算，不是「已送达」。要更多人用 @角色 / #主题。',
      '3b 结论：定了事就用 coord_post(kind="decision", key="主题键", text="结论")；同 key 的新结论自动让旧的失效。要动手先 coord_read(state=true) 看当前真值，别按旧假设干。',
      '4 名：显示名取用户在 DSH 里给会话起的标题；`@角色` 送给当前持有该角色的会话。',
      `5 责：从用户发给本会话的话判断自己负责什么，用 coord_claim(role, task="一句分工") 声明分工。换班时用 handoff 留卡并设 release=true；新会话按用户指定的角色认领后自动收卡。`,
      `6 纪：协调内容只走DSH会话联合插件（数据在 ${DATA_DIR}），不写进会话日志、不改 COORD.md、不整篇转述历史。`,
    ].join('\n'),
  })

  ctx.on('agent/created', ({ agent }) => {
    try {
      rememberSession(agent)
    } catch { /* registry upkeep must never fail agent creation */ }
  })

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'session/title' || typeof event.data?.title !== 'string') return
    try { rememberSession({ session }, event.data.title.trim()) } catch { /* title append remains authoritative */ }
  })

  // Prepend so the digest sits before other step contributions and the order is stable.
  ctx.on('agent/pre-step', async ({ agent, signal, messages = [] }, next) => {
    const isConfirmation = message => message.source?.kind === TAKEOVER_MARKER
    let decision = await next()
    if (messages.length && messages.every(isConfirmation)) {
      if (decision.kind === 'reject' || signal?.aborted) return { kind: 'reject' }
      // The driver claimed only our marker. Downstream guards have run; their
      // ambient context alone must not turn this confirmation into model work.
      return { ...decision, messages: [] }
    }
    if (decision.kind === 'enter' && messages.some(isConfirmation)) {
      decision = { ...decision, messages: decision.messages.filter(message => !isConfirmation(message)) }
    }
    try {
      if (decision.kind === 'reject' || signal?.aborted) return decision
      // A subagent's context belongs to its caller; coordination digests would be noise there.
      if (childOrigin(agent?.session?.header)) return decision
      await refreshDirectory()
      rememberSession(agent)
      const digest = withLock(() => pendingDigest(agent))
      // An active turn may have delivered the consultation before its wake marker
      // is claimed. Consume that marker without generating a second model turn.
      const consultMarker = message => message.source?.kind === CONSULT_MARKER
      if (messages.some(consultMarker)) {
        if (digest === null && messages.every(consultMarker)) return { ...decision, messages: [] }
        decision = { ...decision, messages: decision.messages.filter(message => !consultMarker(message)) }
      }
      if (digest === null) return decision
      const message = Object.freeze({
        id: crypto.randomUUID(),
        role: 'user',
        content: Object.freeze([Object.freeze({ type: 'text', text: digest })]),
        source: Object.freeze({ kind: 'coord-bus' }),
      })
      return { ...decision, messages: [...decision.messages, message] }
    } catch {
      // A board that cannot be read must not fail the step.
      return decision
    }
  }, { prepend: true })
}
