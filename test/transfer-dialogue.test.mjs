import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

async function board(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-dialogue-'))
  const original = process.env.DSH_COORD_DIR
  process.env.DSH_COORD_DIR = dir
  t.after(() => {
    if (original === undefined) delete process.env.DSH_COORD_DIR
    else process.env.DSH_COORD_DIR = original
    assert.equal(path.dirname(dir), os.tmpdir())
    assert.match(path.basename(dir), /^coord-dialogue-/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const routes = new Map(), tools = new Map(), hooks = new Map(), live = new Map(), saved = new Map(), resolutions = []
  const archive = []
  for (const id of ['old', 'next', 'other']) {
    const events = [], prompts = []
    const agent = { session: { id, header: {}, snapshotEvents: () => events }, status: 'idle', prompts,
      followup(message) { prompts.push(message); events.push({ type: 'agent/inbox/spliced', data: { inserted: [message] } }) } }
    saved.set(id, agent)
    live.set(id, agent)
  }
  const services = { connection: { fetch: { register: route => routes.set(route.path, route) } },
    agents: { get: id => live.get(id), list: () => [...live.values()], turnBoundaryOf: () => ({ lastTurn: 1 }) },
    sessions: { flush: async () => true }, sessionPersistence: { stat: id => ({ header: { id }, location: { kind: 'jsonl' } }) },
    workspaceRegistry: { archivedSessionIds: archive },
    sessionController: { async resolveAgent(id) {
      resolutions.push(id)
      const agent = saved.get(id)
      if (!agent || agent.session.header.origin === 'subagent') return { error: 'unavailable' }
      live.set(id, agent)
      return { agent }
    } } }
  const reload = async () => {
    const { apply } = await import(`../index.js?fixture=${randomUUID()}`)
    apply({ inject: (_deps, callback) => callback(services), tools: { register: tool => tools.set(tool.name, tool) },
      on: (name, callback) => hooks.set(name, callback), systemPrompt: { section() {} } })
  }
  await reload()
  async function request(endpoint, body) {
    const route = routes.get('/api/coord-bus/' + endpoint)
    const response = await route.fetch(new Request('http://localhost' + route.path, body && { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: response.status, ...await response.json() }
  }
  function run(id, name, args) { return tools.get('coord_' + name).execute(args, { agent: saved.get(id) }) }
  const events = () => fs.readdirSync(path.join(dir, 'log')).filter(file => file.endsWith('.jsonl')).sort()
    .flatMap(file => fs.readFileSync(path.join(dir, 'log', file), 'utf8').trim().split('\n').map(line => JSON.parse(line)))
  async function digest(id) {
    const decision = await hooks.get('agent/pre-step')({ agent: saved.get(id) }, async () => ({ kind: 'enter', messages: [] }))
    return decision.messages.map(row => row.content[0].text).join('\n')
  }
  const retire = () => request('advisor', { sessionId: 'old', action: 'retire', confirmed: true })
  const take = (expectedClaimId, extra) => request('takeover', { role: 'review', sessionId: 'next', expectedClaimId,
    confirmed: true, continueWork: true, consultAdvisor: true, ...extra })
  const answer = (id, ref, text = 'private-response', extra) => run(id, 'post', { to: 'next', ref, kind: 'reply', text, ...extra })
  return { dir, live, saved, archive, resolutions, reload, request, events, run, digest, retire, take, answer }
}

test('confirmed takeover wakes exact cold advisor, retains card and private reply, survives reload and renewal', async t => {
  const b = await board(t)
  await b.run('old', 'claim', { role: 'review', task: 'finish review', handoff: { pending: 'saved-card' } })
  const source = (await b.retire()).roles[0].claimId
  b.live.clear()
  assert.equal((await b.take(source, { confirmed: false })).status, 400)
  assert.deepEqual(b.resolutions, [])
  const [one, retry] = await Promise.all([b.take(source), b.take(source)])
  assert.deepEqual([one.status, retry.status], [200, 200])
  assert.equal(one.claimId, retry.claimId)
  assert.equal(one.continuation, 'awaiting-reply')
  assert.deepEqual(new Set(b.resolutions), new Set(['old', 'next']))
  assert.equal(b.saved.get('old').prompts.length, 1)
  assert.equal(b.saved.get('next').prompts.length, 0)
  assert.doesNotMatch(await b.digest('next'), /saved-card/)
  assert.match(await b.digest('old'), /原目标、已完成、待办及下一步、可核对的文件或证据、授权限制/)
  assert.equal(await b.digest('old'), '')
  await b.reload()
  await assert.rejects(b.run('old', 'claim', { role: 'anything' }), /顾问/)
  await assert.rejects(b.run('old', 'post', { to: 'next', text: 'unsolicited' }), /顾问/)
  await assert.rejects(b.answer('other', one.claimId), /无法/)
  await assert.rejects(b.answer('old', one.claimId, 'leak', { to: '*' }), /无法/)
  await assert.rejects(b.answer('old', one.claimId, 'leak', { key: 'public' }), /无法/)
  await b.run('next', 'claim', { role: 'review', task: 'same holder' })
  b.live.delete('next')
  b.saved.get('next').status = 'running'
  await Promise.all([b.answer('old', one.claimId), b.answer('old', one.claimId)])
  assert.equal(b.saved.get('next').prompts.length, 1)
  const answer = b.events().filter(row => row.kind === 'transfer-reply')
  assert.equal(answer.length, 1)
  await assert.rejects(b.answer('old', one.claimId, 'replacement'), /已有答复/)
  assert.match(await b.digest('next'), /saved-card[\s\S]*private-response/)
  assert.doesNotMatch(await b.digest('next'), /saved-card|private-response/)
  assert.doesNotMatch(await b.digest('other'), /saved-card|private-response/)
  assert.match(await b.run('next', 'read', { id: one.claimId }), /private-response/)
  await assert.rejects(b.run('other', 'read', { id: one.claimId }), /没有/)
  await assert.rejects(b.run('other', 'read', { id: answer[0].id }), /没有/)
  assert.doesNotMatch(JSON.stringify(await b.request('board')), /private-response|saved-card/)
  assert.doesNotMatch(fs.readFileSync(path.join(b.dir, 'BOARD.md'), 'utf8'), /private-response/)
  assert.equal((await b.take(source)).continuation, 'requested')
  assert.equal(b.saved.get('next').prompts.length, 1)
})

test('cardless advisor reply and failed successor wake recover on next step; superseded transfers are fenced', async t => {
  const b = await board(t)
  await b.run('old', 'claim', { role: 'review' })
  const source = (await b.retire()).roles[0].claimId
  const first = await b.take(source)
  assert.equal(first.continuation, 'awaiting-reply')
  assert.equal(first.cardAvailable, false)
  await b.digest('old')
  b.saved.get('next').followup = () => { throw new Error('unavailable') }
  assert.match(await b.answer('old', first.claimId), /下次运行/)
  await b.reload()
  assert.match(await b.digest('next'), /private-response/)
  const replacement = await b.take(first.claimId, { sessionId: 'other' })
  assert.equal(replacement.status, 200)
  await assert.rejects(b.answer('old', first.claimId), /无法/)
  assert.equal((await b.take(source)).status, 409)
  assert.doesNotMatch(await b.digest('other'), /private-response/)
})

test('unavailable predecessor falls back once to saved card and can later supply the outstanding answer', async t => {
  const b = await board(t)
  await b.run('old', 'claim', { role: 'review', handoff: { pending: 'saved-card' } })
  const source = (await b.retire()).roles[0].claimId
  b.archive.push('old')
  const first = await b.take(source)
  assert.equal(first.consultation, 'unavailable')
  assert.equal(first.continuation, 'requested')
  assert.equal((await b.take(source)).claimId, first.claimId)
  assert.equal(b.saved.get('next').prompts.length, 1)
  assert.match(await b.digest('next'), /saved-card/)
  b.archive.pop()
  assert.match(await b.digest('old'), /coord_post/)
  await b.answer('old', first.claimId)
  assert.equal(b.saved.get('next').prompts.length, 2)
  assert.match(await b.digest('next'), /private-response/)
})

test('nonexistent, archived or child destination cannot acquire lease; plain takeover never opens a dialogue', async t => {
  const b = await board(t)
  await b.run('old', 'claim', { role: 'review' })
  const source = (await b.retire()).roles[0].claimId
  const count = b.events().length
  assert.equal((await b.take(source, { sessionId: 'missing' })).status, 404)
  b.archive.push('next')
  assert.equal((await b.take(source)).status, 404)
  b.archive.pop()
  b.saved.get('next').session.header.origin = 'subagent'
  assert.equal((await b.take(source)).status, 404)
  assert.equal(b.events().length, count)
  delete b.saved.get('next').session.header.origin
  const plain = await b.take(source, { consultAdvisor: false, continueWork: false })
  assert.equal(plain.continuation, 'not-requested')
  assert.equal(b.saved.get('old').prompts.length, 0)
  await assert.rejects(b.answer('old', plain.claimId), /顾问/)
})
