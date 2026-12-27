window.__ModuleLoader__.load({
  id: '@local/coord-bus',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const id = 'coord-bus'
    const dictionaries = {
      en: {
        evidenceHint: 'Counts use replies or decisions linked to the request, or completion receipts from its recipients. No linked record does not mean no one answered.',
        partial: 'Partially answered', waitingFor: 'Awaiting replies or completion receipts', collected: 'Received', completeByReply: 'Closed by reply', completeByReceipt: 'Closed by completion receipt', completeByBoth: 'Closed by replies and receipts',
        manageLeases: 'View leases', leaseHelp: 'A lease assigns messages for @role to one chat. It does not hand over work. Vacant roles can be claimed without renewal. The list shows leases active at the last refresh.', leaseNew: 'Claim a vacant role', roleHint: 'Role name', duration: 'Duration (hours)', leaseClaim: 'Claim', leaseRenew: 'Renew', leaseRelease: 'Release', leaseTake: 'Take over lease', leaseNone: 'No active leases.', leaseReadOnly: 'Advisors can view leases. Resume coordination to manage roles.', confirmLease: 'Confirm change', leaseCancel: 'Cancel', nowHeld: 'Current holder', leaseApplied: 'Lease updated.', leaseError: 'Could not verify the change. Refresh and check current ownership.', roleChanged: 'Role ownership changed. Refresh and review before trying again.', leaseInvalid: 'Use a valid role name and a duration of 0.5 to 48 hours.', leaseOnly: 'Only role ownership changes. No work or chat history is transferred.', releaseOnly: 'The role will be vacant; messages to @role will no longer go to this chat.',
        retireOnly: 'Enter advisor mode', noRoleRequired: 'This chat can be taken over without a role. After confirmation, open a new chat, choose Take over chat and select this chat by name.',
        succeed: 'Take over chat', chooseSession: 'Choose a previous chat', chooseAdvisor: 'Take over from an advisor', noAdvisors: 'No advisors available. In the previous chat, turn on Advisor mode first. A role is not required.', roleOptions: 'Role handoffs (optional)', sessionSource: 'Previous chat', sessionConfirm: 'Request handoff', sessionExplain: 'Ask this advisor to summarize progress, next steps and important files for this chat. No role or lease is needed; this does not copy the conversation.', successionSent: 'Handoff requested', successionReady: 'Continuation requested', successionSaved: 'Handoff saved', successionPending: 'The handoff request is saved but could not be delivered now. Retry from this same receiving chat.', alreadySucceeded: 'Another chat has already taken over from this advisor.', notAdvisor: 'The selected chat is no longer an available advisor. Reopen the list.', succeedWorker: 'Resume coordination in this receiving chat before taking over.', successionFailed: 'Could not verify the handoff. Reopen the picker and retry from this chat.', successionNotSaved: 'Could not save this receiving chat. Reopen the picker and retry.', guide: 'In a new chat, choose Take over chat beside the message box, then select the previous advisor. No role needed.',
        leases: 'Active role leases · all sessions', advisors: 'Advisors · all sessions', localLeaseHint: 'Other sessions may still hold roles. Open the DSH Session Coordination Plugin sidebar for all leases and advisors.',
        advisorMode: 'Advisor mode', modeFor: 'Current chat', enterAdvisor: 'Release roles and enter advisor mode', resumeCoord: 'Resume coordination', advisorEffects: 'Advisors can receive private chats, questions and handoff requests addressed to them by other main chats. They do not take assignments or broadcasts. Resume coordination to work and claim roles.', releaseScope: 'Roles to release', releasedScope: 'Roles released', noLeases: 'This chat holds no active role leases.', savedCard: 'Saved handoff card', unsavedCard: 'No saved handoff card', cardScope: 'Saved role cards are retained. After you enter advisor mode, a new chat can use Take over chat to request a work summary. This does not transfer a role.', resumeScope: 'Resuming restores board updates and coordination actions. Released roles must be claimed again.', modeBusy: 'This chat is working. Wait for the current turn to finish, then retry.', modeLoading: 'Checking session mode…', modeFailed: 'Could not verify this chat’s coordination mode. Refresh before trying again.', modeSaving: 'Updating mode…', advisorEntered: 'Advisor mode is on', coordResumed: 'Coordination resumed', modeStale: 'The active roles changed. Refresh to review them before confirming.', advisorTransfer: 'Choose Resume coordination beside the message box before taking over a role.',
        sessionNotSaved: 'The receiving session could not be saved. The role has not moved. Reopen the picker and retry.',
        panel: 'DSH Session Coordination Plugin', refresh: 'Refresh', loading: 'Loading…', failed: 'Could not load the board.', forbidden: 'Owner access required.', retry: 'Retry', updated: 'Updated', corrupt: 'Unreadable log entries skipped',
        waiting: 'No delivery recorded', delivered: 'Shown in digest', overdue: 'Overdue', receipts: 'Receipts',
        actions: 'Recent actions', decisions: 'Current decisions', requests: 'Replies outstanding', actors: 'Active sessions', where: 'To take over a role, open the receiving chat and choose Take over role beside the message box.', empty: 'No entries.', noMatch: 'No matches.', filter: 'Filter loaded entries', shown: 'shown of',
        notify: 'Message', ask: 'Question', decision: 'Decision', reply: 'Reply', claim: 'Role claimed', release: 'Role released', handoff: 'Role handoff', acked: 'Accepted', blocked: 'Blocked', done: 'Completed', due: 'Due',
        takeover: 'Take over role', destination: 'Receiving chat', source: 'Previous holder', role: 'Role', choose: 'Select a role', none: 'No retired advisors or released handoffs available.', showLive: 'Show active leases', hideLive: 'Hide active leases', advisorSource: 'Retired advisor', releasedSource: 'Released with card', until: 'Lease active until', ended: 'Lease ended', card: 'Handoff card', noCard: 'No handoff card',
        confirm: 'Transfer role', liveConfirm: 'Transfer active role', continueWork: 'Ask the previous holder for a handoff and continue in this chat', close: 'Close', sending: 'Transferring…', success: 'Role transferred', stale: 'The role has changed. Refresh and select it again.', missing: 'Select a workspace, then open the receiving chat and retry.', transferError: 'Could not verify the transfer. Refresh to check ownership.',
        advisorUnavailable: 'The previous holder is currently unavailable.', 'awaiting-reply': 'Asked the previous holder. Waiting for their reply.', deferred: 'Continuation is saved for a later turn.', requested: 'The receiving chat was asked to continue.', busy: 'This chat is busy. Continue when ready.', unavailable: 'Continuation unavailable.', 'no-card': 'The previous holder is unavailable and there is no saved handoff card.', 'followup-failed': 'Could not start continuation.', 'not-requested': 'Continuation was not requested.', pending: 'Remaining work', redlines: 'Restrictions', backups: 'Backups', live: 'Live state',
      },
      zh: {
        evidenceHint: '仅统计引用原提问的回复、决定或接收方的完成回执。没有关联记录，不代表实际没人回答。',
        partial: '部分已收齐', waitingFor: '未收齐回复或完成回执', collected: '已收齐', completeByReply: '已通过回复收齐', completeByReceipt: '已通过完成回执收齐', completeByBoth: '回复和回执混合收齐',
        manageLeases: '查看租约', leaseHelp: '租约决定发给 @岗位 的消息由谁接收，与接手会话无关。空岗位可直接认领，不需要续租。下表显示上次刷新时的有效租约。', leaseNew: '创建并认领空闲岗位', roleHint: '岗位名称', duration: '租期（小时）', leaseClaim: '认领岗位', leaseRenew: '续租', leaseRelease: '释放租约', leaseTake: '接管租约', leaseNone: '当前没有有效租约。', leaseReadOnly: '顾问只能查看租约。要管理岗位，请先恢复协作。', confirmLease: '确认变更', leaseCancel: '取消', nowHeld: '当前持有人', leaseApplied: '租约已更新。', leaseError: '无法确认变更，请刷新并核对归属。', roleChanged: '岗位归属已变化，请刷新核对后再操作。', leaseInvalid: '请输入有效的岗位名称，租期为 0.5 到 48 小时。', leaseOnly: '只改变岗位归属，不移交工作或聊天记录。', releaseOnly: '释放后岗位为空，发给 @岗位 的消息将不再送到本会话。',
        retireOnly: '进入顾问模式', noRoleRequired: '这个会话不需要角色就能交接。确认后，打开新会话，点「接手会话」，按名字选这个旧会话。',
        succeed: '接手会话', chooseSession: '选择要接手的旧会话', chooseAdvisor: '从顾问会话接手', noAdvisors: '暂无可接手的顾问。请先在旧会话开启「顾问模式」，不需要认领角色。', roleOptions: '按角色交接（可选）', sessionSource: '旧会话', sessionConfirm: '确认接手会话', sessionExplain: '请旧会话把进度、下一步和关键文件交给本会话，收到答复后接着做。不需要角色或租约，也不会复制整段聊天记录。', successionSent: '已发出交接请求', successionReady: '已请求新会话继续', successionSaved: '交接请求已保存', successionPending: '暂时无法通知对方，请求已保存。可以在本接收会话重新选择同一顾问重试。', alreadySucceeded: '这位顾问已由其他会话接手。', notAdvisor: '所选会话已不是可接手的顾问，请重新打开列表。', succeedWorker: '接收会话处于顾问模式。请先点击「恢复协作」，再接手。', successionFailed: '未能确认交接结果，请在本会话重新打开列表核对后重试。', successionNotSaved: '未能保存接收会话，请重新打开列表再试。', guide: '在新会话的输入框旁点「接手会话」，选择已进入顾问模式的旧会话即可，无需认领角色。',
        leases: '有效角色租约 · 全部会话', advisors: '顾问名录 · 全部会话', localLeaseHint: '其他会话仍可能持有角色。全部有效租约与顾问名单可在侧栏「DSH会话联合插件」查看。',
        advisorMode: '顾问模式', modeFor: '当前会话', enterAdvisor: '释放角色并进入顾问模式', resumeCoord: '恢复协作', advisorEffects: '顾问可以接收其他主会话点名的私聊、经验请教和交接请求，但不接派工或广播。恢复协作后可以处理工作和认领岗位。', releaseScope: '将释放的角色', releasedScope: '已释放的角色', noLeases: '本会话没有有效的角色租约。', savedCard: '有已保存的交接卡', unsavedCard: '无已保存的交接卡', cardScope: '已保存的角色卡会保留。进入顾问模式后，新会话可点「接手会话」请求工作摘要；接手会话不变更岗位归属。', resumeScope: '恢复后可再次接收自动投递、发消息、回执和认领角色。已释放的角色需要重新认领。', modeBusy: '本会话正在工作，请等当前轮次结束后重试。', modeLoading: '正在读取会话模式…', modeFailed: '无法确认本会话的协作模式，请刷新后重试。', modeSaving: '正在切换模式…', advisorEntered: '已进入顾问模式', coordResumed: '已恢复协作', modeStale: '有效角色已变化，请刷新后核对并确认。', advisorTransfer: '请先点击输入框旁的「恢复协作」，再接手角色。',
        sessionNotSaved: '接收会话未能保存，角色仍由原会话持有。请重新打开列表再试。',
        panel: 'DSH会话联合插件', refresh: '刷新', loading: '正在读取…', failed: '读取DSH会话联合插件失败。', forbidden: '仅配置所有者可用。', retry: '重试', updated: '更新于', corrupt: '已跳过无法读取的日志条目',
        waiting: '未见投递记录', delivered: '已列入摘要', overdue: '已超期', receipts: '回执',
        actions: '最近动态', decisions: '当前结论', requests: '未收齐答复', actors: '活跃会话', where: '要接手角色，请打开接收会话，点击输入框旁的「接手角色」。', empty: '暂无记录。', noMatch: '无匹配记录。', filter: '筛选已加载的记录', shown: '条，共',
        notify: '通知', ask: '提问', decision: '结论', reply: '回复', claim: '认领角色', release: '释放角色', handoff: '交接角色', acked: '已接手', blocked: '被阻塞', done: '已完成', due: '截止',
        takeover: '接手角色', destination: '接收会话', source: '原持有者', role: '角色', choose: '选择角色', none: '暂无已退任顾问的角色或主动交出的交接卡。', showLive: '查看有效租约', hideLive: '收起有效租约', advisorSource: '已退任顾问', releasedSource: '已交卡释放', until: '当前租约有效至', ended: '租约已结束', card: '交接卡', noCard: '无交接卡',
        confirm: '确认接手', liveConfirm: '确认接管有效租约', continueWork: '向原持有者询问交接情况，让本会话接续工作', close: '关闭', sending: '正在交接…', success: '已接手角色', stale: '角色归属已变化，请刷新后重新选择。', missing: '请选择工作区，打开接收任务的主会话后重试。', transferError: '无法确认交接结果，请刷新并核对归属。',
        advisorUnavailable: '原持有者当前不可用。', 'awaiting-reply': '已向原持有者询问，正在等待答复。', deferred: '接续请求已保留，待后续轮次处理。', requested: '已通知接收会话继续工作。', busy: '本会话正忙，可稍后继续。', unavailable: '当前无法启动后续工作。', 'no-card': '原持有者当前不可用，暂无已保存的交接卡。', 'followup-failed': '启动后续工作失败。', 'not-requested': '未请求启动后续工作。', pending: '待办', redlines: '限制', backups: '备份', live: '运行状态',
      },
    }
    const css = `
      .coord-board {box-sizing:border-box;height:100%;overflow:auto;padding:calc(20px + var(--dsh-frame-top-clearance,0px)) clamp(12px,3vw,36px) 24px;color:var(--dsw-alias-label-primary)}
      .coord-board article {max-width:1080px;margin:auto}.coord-board header,.coord-row,.coord-tools {display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px}
      .coord-board header {justify-content:space-between}.coord-board h1,.coord-board h2,.coord-dialog h2 {margin:0}.coord-board h1 {font-size:23px}.coord-board h2,.coord-dialog h2 {font-size:17px}
      .coord-board small,.coord-meta {color:var(--dsw-alias-label-secondary)}.coord-board ul {margin:0;padding:0;list-style:none}.coord-board li {padding:6px 0;border-top:1px solid var(--dsw-alias-border-l3)}
      .coord-board section {min-width:0;margin-top:16px}.coord-board section>header {margin-bottom:6px}.coord-board p,.coord-dialog p {margin:5px 0}.coord-text {white-space:pre-wrap;overflow-wrap:anywhere}.coord-board .coord-row {font-size:13px;line-height:1.45;overflow-wrap:anywhere}
      .coord-board .coord-text,.coord-dialog {font-size:14px;line-height:1.45}.coord-tools {margin:12px 0}.coord-board input {width:min(100%,23rem)}
      .coord-board button,.coord-board input,.coord-dialog button {font:inherit;color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;padding:4px 9px;max-width:100%}
      .coord-button,.coord-dialog button,.coord-board button {cursor:pointer}.coord-button {font-size:12px;white-space:nowrap}.coord-dialog {box-sizing:border-box;width:min(440px,calc(100% - 28px));max-height:85dvh;overflow:auto;border:1px solid var(--dsw-alias-border-l3);border-radius:12px;padding:18px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base,Canvas);overflow-wrap:anywhere}
      .coord-dialog label {display:block;margin:12px 0 4px}.coord-dialog select {display:block;width:100%;color-scheme:inherit;background-color:var(--dsw-alias-bg-base,Canvas)}.coord-dialog footer {display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:16px}.coord-dialog button:disabled {opacity:.55;cursor:default}.coord-dialog dl {margin:8px 0}.coord-dialog dt {font-weight:600}.coord-dialog dd {margin:0 0 6px;white-space:pre-wrap}
      .coord-trigger {display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 4px 0 8px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;font-weight:500;line-height:20px;white-space:nowrap;cursor:pointer}
      .coord-trigger:hover,.coord-trigger[aria-expanded=true],.coord-picker button:hover {background:var(--dsw-alias-interactive-bg-hover)}
      .coord-trigger:focus-visible,.coord-picker button:focus-visible {outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px}
      .coord-trigger svg {flex:none;width:14px;height:14px}.coord-chevron {color:var(--dsw-alias-label-caption)}.coord-trigger[aria-expanded=true] .coord-chevron {transform:rotate(180deg)}
      @container (max-width:460px) {.coord-trigger-label {display:none}}
      .coord-picker {position:fixed;inset:auto;margin:0;box-sizing:border-box;width:min(270px,calc(100vw - 16px));padding:4px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:var(--dsw-radius-md);box-shadow:var(--dsw-elevation-prominent);background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px}
      .coord-picker button {display:flex;align-items:baseline;gap:8px;width:100%;padding:5px 7px;border:0;border-radius:var(--dsw-radius-md);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .coord-picker button strong {flex:0 1 55%}.coord-picker button span {flex:1 1 45%}
      .coord-picker-label {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.coord-picker-note {color:var(--dsw-alias-label-secondary);font-size:12px}.coord-picker-status {margin:0;padding:5px 7px}
      .coord-board article {max-width:1180px}
      .coord-board .coord-overview {padding:20px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-hover)}
      .coord-board .coord-overview h1 {font-size:28px;line-height:1.2}
      .coord-board .coord-tools {margin:16px 0 0}
      .coord-board .coord-tools input {box-sizing:border-box;min-height:32px}
      .coord-board .coord-stats {display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;margin:14px 0 0}
      .coord-board .coord-stat {display:grid;gap:4px;padding:10px 12px;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l3)}
      .coord-board .coord-stat strong {font-size:22px;line-height:1;font-variant-numeric:tabular-nums}
      .coord-board section {padding:14px 16px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md)}
      .coord-board .coord-row .coord-badge:first-of-type {margin-left:auto}
      .coord-board .coord-badge {display:inline-flex;border-radius:var(--dsw-radius-sm);padding:2px 6px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-interactive-bg-hover);font-size:11px;line-height:16px}
      .coord-board .coord-badge[data-state=blocked],.coord-board .coord-badge[data-state=overdue] {color:var(--dsw-alias-state-error-primary)}
      .coord-board .coord-badge[data-state=acked],.coord-board .coord-badge[data-state=delivered] {color:var(--dsw-alias-state-business-primary)}
      .coord-board details {margin-top:5px;color:var(--dsw-alias-label-secondary);font-size:12px}
      .coord-board summary {cursor:pointer}
      .coord-board .coord-metadata {display:block;margin-top:3px;font-variant-numeric:tabular-nums}
      @media(min-width:850px){.coord-grid {display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:0 14px;align-items:start}}
    `

    function request(endpoint, options = {}) {
      const carrier = window.__DSH_TRANSPORT__?.fetch || window.fetch.bind(window)
      return carrier(`api/coord-bus/${endpoint}`, { credentials: 'same-origin', cache: 'no-store', ...options })
    }

    function useBoard() {
      const [snapshot, setSnapshot] = React.useState(null)
      const [error, setError] = React.useState('')
      const [loading, setLoading] = React.useState(true)
      const [revision, refresh] = React.useReducer(value => value + 1, 0)
      React.useEffect(() => {
        const controller = new AbortController()
        async function load() {
          setLoading(true)
          setError('')
          try {
            const response = await request('board', { signal: controller.signal })
            if (!response.ok) throw new Error([401, 403].includes(response.status) ? 'forbidden' : 'failed')
            const data = await response.json()
            if (!controller.signal.aborted) setSnapshot(data)
          } catch (err) {
            if (!controller.signal.aborted) {
              setSnapshot(null)
              setError(err.message === 'forbidden' ? 'forbidden' : 'failed')
            }
          } finally {
            if (!controller.signal.aborted) setLoading(false)
          }
        }
        void load()
        return () => controller.abort()
      }, [revision])
      return { snapshot, error, loading, refresh }
    }

    function BoardIcon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 3 }), h('path', { d: 'M8 9h8M8 12h5M8 15h7', strokeLinecap: 'round' }))
    }

    function Board({ t, useLocale }) {
      const language = useLocale(state => state.active)
      const date = value => value ? new Date(value).toLocaleString(language) : ''
      const { snapshot, error, loading, refresh } = useBoard()
      const [filter, setFilter] = React.useState('')
      const query = filter.trim().toLocaleLowerCase()
      function directory(key) {
        const rows = snapshot.directory?.[key]
        if (!Array.isArray(rows)) return null
        const matches = rows.filter(row => [row.name, row.sessionId, row.role].join(' ').toLocaleLowerCase().includes(query))
        return h('section', { key }, h('header', null, h('h2', null, t(key)), h('small', null, `${matches.length} ${t('shown')} ${rows.length}`)),
          matches.length === 0 && h('p', { className: 'coord-meta' }, t(rows.length ? 'noMatch' : 'empty')),
          h('ul', null, matches.map(row => h('li', { key: JSON.stringify([row.sessionId, row.role]) },
            h('div', { className: 'coord-row' }, h('strong', null, row.name), row.role && h('span', { className: 'coord-badge' }, row.role)),
            h('small', { className: 'coord-text coord-metadata' }, [row.sessionId, row.leaseUntil && `${t('until')} ${date(row.leaseUntil)}`].filter(Boolean).join(' · '))))))
      }
      function section(key) {
        const { rows, total } = snapshot[key]
        const matching = rows.filter(row => [row.actor, row.kind, row.kind && t(row.kind), row.status && t(row.status), row.overdue && t('overdue'), row.target, row.topic, row.role, ...(row.roles || []), row.text, row.task, row.id, row.ref].join(' ').toLocaleLowerCase().includes(query))
        return h('section', { key }, h('header', null, h('h2', null, t(key)), h('small', null, `${matching.length} ${t('shown')} ${total}`)),
          key === 'actors' && h('p', { className: 'coord-meta' }, t('guide')),
          key === 'requests' && snapshot.requests.summary && h('p', {className:'coord-meta'}, [['waitingFor','pending'], ['completeByReply','closedByReply'], ['completeByReceipt','closedByDone'], ['completeByBoth','closedMixed']].map(([label,field]) => `${t(label)} ${snapshot.requests.summary[field]}`).join(' · ')),
          key === 'requests' && h('small', {className:'coord-meta'}, t('evidenceHint')),
          matching.length === 0 && h('p', { className: 'coord-meta' }, t(rows.length ? 'noMatch' : 'empty')),
          h('ul', null, matching.map(row => {
            const detail = [row.role, ...(row.roles || []), row.topic, row.kind && `#${row.id}`, row.ref && `↳ #${row.ref}`, date(row.at), row.due && `${t('due')} ${date(row.due)}`].filter(Boolean)
            const badge = (state) => h('span', { className: 'coord-badge', 'data-state': state }, t(state))
            return h('li', { key: row.id },
              h('div', { className: 'coord-row' }, h('strong', null, row.actor), row.target && `→ ${row.target}`,
                (row.status || row.kind) && badge(row.status || row.kind), row.overdue && badge('overdue')),
               (row.text || row.task) && h('p', { className: 'coord-text' }, row.text || row.task),
               row.progress && h('p', {className:'coord-meta'}, `${t('collected')} ${row.progress.answered + row.progress.done}/${row.progress.total}`),
              h('small', { className: 'coord-text coord-metadata' }, detail.join(' · ')),
              row.receipts?.length > 0 && h('details', null, h('summary', null, t('receipts')),
                h('ul', null, row.receipts.map((receipt, index) => h('li', { key: index },
                  [receipt.actor, t(receipt.kind), date(receipt.at)].filter(Boolean).join(' · '))))))
          })))
      }
      return h('div', { className: 'coord-board' }, h('style', null, css), h('article', null,
        h('div', { className: 'coord-overview' },
          h('header', null, h('h1', null, t('panel')), h('button', { type: 'button', disabled: loading, onClick: refresh }, t(error ? 'retry' : 'refresh'))),
          snapshot && h('div', { className: 'coord-stats' }, ['requests', 'decisions', 'actors'].map(key =>
            h('div', { key, className: 'coord-stat' }, h('small', null, t(key)), h('strong', null, snapshot[key].total)))),
          h('div', { className: 'coord-tools' }, h('input', { type: 'search', value: filter, placeholder: t('filter'), 'aria-label': t('filter'), onChange: e => setFilter(e.target.value) }),
            h('small', { role: 'status' }, loading ? t('loading') : error ? t(error) : snapshot && `${t('updated')} ${date(snapshot.at)}`))),
        snapshot && h(React.Fragment, null, snapshot.corrupt > 0 && h('p', null, `${t('corrupt')} (${snapshot.corrupt})`),
          h('div', { className: 'coord-grid' }, directory('leases'), directory('advisors')),
          h('div', { className: 'coord-grid' },
            h('div', null, section('requests'), section('actions')),
            h('div', null, section('decisions'), section('actors'))))))
    }

    function TransferDialog({ sessionId, t, language, close, selected, recipient }) {
      const dialog = React.useRef(null)
      const inflight = React.useRef(false)
      const [busy, setBusy] = React.useState(false)
      const [failure, setFailure] = React.useState('')
      const [result, setResult] = React.useState(null)
      const [destination, setDestination] = React.useState(null)
      // Re-read the exact recipient when the user opens confirmation: a rename
      // does not change the session id or remount the composer.
      React.useEffect(() => {
        const controller = new AbortController()
        async function load() {
          const response = await request(`advisor?sessionId=${encodeURIComponent(sessionId)}`, { signal: controller.signal })
          if (response.ok) {
            const data = await readAdvisorState(response, sessionId)
            if (!controller.signal.aborted) setDestination(data)
          }
        }
        void load().catch(() => {})
        return () => controller.abort()
      }, [sessionId])
      React.useEffect(() => {
        const el = dialog.current
        el.showModal()
        return () => el.close()
      }, [])
      async function transfer() {
        if (inflight.current || failure) return
        inflight.current = true
        setBusy(true)
        try {
          const response = await request('succeed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId, advisorId: selected.sessionId, confirmed: true }) })
          if (!response.ok) {
            const error = await response.json().catch(() => ({}))
            setFailure(({ already_succeeded: 'alreadySucceeded', not_advisor: 'notAdvisor', advisor: 'succeedWorker', stale: 'notAdvisor', session_not_saved: 'successionNotSaved' })[error?.code] || ([401, 403].includes(response.status) ? 'forbidden' : 'successionFailed'))
            return
          }
          const outcome = await response.json()
          if (outcome?.sessionId !== sessionId || outcome.advisorId !== selected.sessionId || !outcome.requestId || !['awaiting-reply', 'requested', 'pending'].includes(outcome.continuation)) {
            setFailure('successionFailed')
            return
          }
          setResult(outcome)
        } catch {
          setFailure('successionFailed')
        } finally {
          inflight.current = false
          setBusy(false)
        }
      }
      const title = React.useId()
      return h('dialog', { ref: dialog, className: 'coord-dialog', 'aria-labelledby': title, onCancel: event => { event.preventDefault(); if (!inflight.current) close() } },
        h('h2', { id: title }, `${t(result ? ({ 'awaiting-reply': 'successionSent', requested: 'successionReady', pending: 'successionSaved' })[result.continuation] : 'succeed')} · ${selected.name}`),
        h('p', { className: 'coord-meta', title: sessionId }, `${t('destination')} · ${result?.destinationTitle || (destination?.sessionId === sessionId && destination.name) || recipient || sessionId}`),
        result ? h('p', { role: 'status' }, t(result.continuation === 'pending' ? 'successionPending' : result.continuation)) :
          h(React.Fragment, null,
            failure && h('p', { role: 'status' }, t(failure)),
            h('p', null, t('sessionExplain'))),
        h('footer', null, h('button', { type: 'button', disabled: busy, onClick: close, autoFocus: true }, t('close')),
          !result && !failure && h('button', { type: 'button', disabled: busy, onClick: transfer }, busy ? t('sending') : t('sessionConfirm'))))
    }

    async function readAdvisorState(response, sessionId) {
      const data = await response.json()
      if (data?.sessionId !== sessionId || typeof data.advisor !== 'boolean' || !Array.isArray(data.roles) ||
        !data.roles.every(row => typeof row?.role === 'string' && typeof row.claimId === 'string' && typeof row.cardAvailable === 'boolean')) {
        throw new Error('modeFailed')
      }
      return data
    }

    async function readLeases(response, sid) {
      const data = await response.json()
      if (!response.ok) throw new Error(({ advisor: 'leaseReadOnly', occupied: 'roleChanged', stale: 'roleChanged', invalid: 'leaseInvalid', missing: 'missing' })[data?.code] || ([401, 403].includes(response.status) ? 'forbidden' : 'leaseError'))
      if (data?.sessionId !== sid || typeof data.advisor !== 'boolean' || !Array.isArray(data.leases) || !data.leases.every(row => row?.role && row.holderId && row.claimId && Number.isFinite(Date.parse(row.leaseUntil)))) throw new Error('leaseError')
      return data
    }

    function LeaseDialog({ sessionId, close, language, t }) {
      const dialog = React.useRef(null), writing = React.useRef(false), title = React.useId()
      const [state, setState] = React.useState(null), [error, setError] = React.useState(''), [role, setRole] = React.useState(''), [hours, setHours] = React.useState('6')
      const [pending, setPending] = React.useState(null), [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState('')
      const [revision, refresh] = React.useReducer(n => n + 1, 0)
      React.useEffect(() => { const el = dialog.current; el.showModal(); return () => el.close() }, [])
      React.useEffect(() => {
        const ctl = new AbortController()
        setState(null); setError(''); setNotice(''); setPending(null)
        ;(async () => {
          const data = await readLeases(await request(`leases?sessionId=${encodeURIComponent(sessionId)}`, { signal: ctl.signal }), sessionId)
          if (!ctl.signal.aborted) setState(data)
        })().catch(err => { if (!ctl.signal.aborted) setError(err.message || 'leaseError') })
        return () => ctl.abort()
      }, [sessionId, revision])
      const validHours = Number.isFinite(Number(hours)) && Number(hours) >= 0.5 && Number(hours) <= 48
      const names = { claim: 'leaseClaim', renew: 'leaseRenew', release: 'leaseRelease', takeover: 'leaseTake' }
      function prepare(action, row) {
        if (!state || state.advisor || writing.current) return
        setNotice(''); setPending({ action, role: row?.role || role.trim(), ...(row ? { expectedClaimId: row.claimId, previous: row.holderName || row.holderId } : {}), ...(action === 'release' ? {} : { leaseHours: Number(hours) }) })
      }
      async function confirm() {
        if (writing.current || !pending || !state || state.advisor) return
        writing.current = true; setBusy(true); setNotice('')
        const { previous, ...mutation } = pending
        try {
          const data = await readLeases(await request('leases', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...mutation, sessionId, confirmed: true }) }), sessionId)
          setState(data); setNotice('leaseApplied'); setRole('')
        } catch (err) { setState(null); setError(err.message || 'leaseError') }
        finally { writing.current = false; setBusy(false); setPending(null) }
      }
      const btn = (label, onClick, disabled = false) => h('button', { type: 'button', onClick, disabled }, t(label))
      return h('dialog', { ref: dialog, className: 'coord-dialog', 'aria-labelledby': title, onCancel: e => { e.preventDefault(); if (!writing.current) close() } },
        h('h2', { id: title }, t('manageLeases')), h('p', { className: 'coord-meta' }, t('leaseHelp')),
        state && h('p', { title: sessionId }, `${t('modeFor')} · ${state.name || sessionId}`),
        h('div', { role: 'status' }, error ? t(['leaseReadOnly','roleChanged','leaseInvalid','missing','forbidden'].includes(error) ? error : 'leaseError') : !state ? t('loading') : notice && t(notice)),
        state && (pending ? h('section', null, h('h3', null, `${t(names[pending.action])} · @${pending.role}`),
          pending.previous && h('p', null, `${t('nowHeld')} · ${pending.previous}`),
          pending.leaseHours != null && h('p', null, `${t('duration')} · ${pending.leaseHours}`), h('p', null, t(pending.action === 'release' ? 'releaseOnly' : 'leaseOnly')),
          h('footer', null, btn('leaseCancel', () => setPending(null), busy), btn('confirmLease', confirm, busy))) : h(React.Fragment, null,
          state.advisor ? h('p', null, t('leaseReadOnly')) : h('section', null,
            h('label', null, t('duration'), h('input', { type:'number', min:0.5, max:48, step:'any', value:hours, onChange:e=>setHours(e.target.value) })),
            h('h3', null, t('leaseNew')), h('label', null, t('roleHint'), h('input', { type:'text', maxLength:24, value:role, onChange:e=>setRole(e.target.value) })),
            btn('leaseClaim', () => prepare('claim'), !/^[\w\u4e00-\u9fa5-]{1,24}$/.test(role.trim()) || !validHours || state.leases.some(r => r.role === role.trim()))),
          h('h3', null, t('leases')), !state.leases.length && h('p', null, t('leaseNone')),
          h('ul', null, state.leases.map(row => h('li', { key:row.claimId }, h('strong', null, `@${row.role}`), h('p', { title:row.holderId }, `${t('nowHeld')} · ${row.holderName || row.holderId}`),
            h('p', { className:'coord-meta' }, `${t('until')} ${new Date(row.leaseUntil).toLocaleString(language)}`),
            !state.advisor && (row.holderId === sessionId ? h(React.Fragment, null, btn('leaseRenew', () => prepare('renew',row), !validHours), btn('leaseRelease', () => prepare('release',row))) : btn('leaseTake', () => prepare('takeover',row), !validHours))))))),
        h('footer', null, !pending && btn('refresh', refresh, !state && !error), btn('close', close, busy)))
    }

    function AdvisorDialog({ sessionId, close, onMode, t }) {
      const dialog = React.useRef(null)
      const inflight = React.useRef(false)
      const title = React.useId()
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState('')
      const [saving, setSaving] = React.useState(false)
      const [changed, setChanged] = React.useState(false)
      const [revision, refresh] = React.useReducer(value => value + 1, 0)
      React.useEffect(() => {
        const el = dialog.current
        el.showModal()
        return () => el.close()
      }, [])
      React.useEffect(() => {
        const controller = new AbortController()
        async function load() {
          setState(null)
          setError('')
          try {
            const response = await request(`advisor?sessionId=${encodeURIComponent(sessionId)}`, { signal: controller.signal })
            if (!response.ok) throw new Error(({ 401: 'forbidden', 403: 'forbidden', 404: 'missing' })[response.status] || 'modeFailed')
            const data = await readAdvisorState(response, sessionId)
            if (!controller.signal.aborted) {
              setState(data)
              onMode(data)
            }
          } catch (err) {
            if (!controller.signal.aborted) setError(['forbidden', 'missing'].includes(err.message) ? err.message : 'modeFailed')
          }
        }
        void load()
        return () => controller.abort()
      }, [sessionId, revision, onMode])
      async function confirm() {
        if (inflight.current || !state || changed) return
        inflight.current = true
        setSaving(true)
        setError('')
        try {
          const action = state.advisor ? 'resume' : 'retire'
          const body = { sessionId, action, confirmed: true }
          if (action === 'retire') body.expectedClaimIds = state.roles.map(row => row.claimId).sort()
          const response = await request('advisor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
          if (!response.ok) {
            const data = await response.json().catch(() => ({}))
            const conflict = response.status === 409 && ({ busy: 'modeBusy', stale: 'modeStale' })[data?.code]
            setError(conflict || ({ 401: 'forbidden', 403: 'forbidden', 404: 'missing' })[response.status] || 'modeFailed')
            return
          }
          const data = await readAdvisorState(response, sessionId)
          setState(data)
          onMode(data)
          setChanged(true)
        } catch {
          setError('modeFailed')
        } finally {
          inflight.current = false
          setSaving(false)
        }
      }
      const needsRefresh = Boolean(error && error !== 'modeBusy')
      const showRoles = state && (changed ? state.advisor : !state.advisor)
      const heading = changed ? (state.advisor ? 'advisorEntered' : 'coordResumed') : state?.advisor ? 'resumeCoord' : 'advisorMode'
      return h('dialog', { ref: dialog, className: 'coord-dialog', 'aria-labelledby': title, onCancel: event => { event.preventDefault(); if (!inflight.current) close() } },
        h('h2', { id: title, 'aria-live': 'polite' }, t(heading)),
        h('p', { className: 'coord-meta', title: sessionId }, `${t('modeFor')} · ${(state?.sessionId === sessionId && state.name) || sessionId}`),
        h('div', { role: 'status' }, error ? t(error) : saving ? t('modeSaving') : !state ? t('modeLoading') : ''),
        state && !needsRefresh && h(React.Fragment, null,
          h('p', null, t(showRoles ? 'advisorEffects' : 'resumeScope')),
          showRoles && (!state.roles.length || changed) && h('p', null, t(changed ? 'guide' : 'noRoleRequired')),
          showRoles && !changed && !state.roles.length && h('small', { className: 'coord-meta' }, t('localLeaseHint')),
          showRoles && state.roles.length > 0 && h(React.Fragment, null,
            h('strong', null, t(changed ? 'releasedScope' : 'releaseScope')),
            h('ul', null, state.roles.map(row => h('li', { key: row.claimId }, `${row.role} · ${t(row.cardAvailable ? 'savedCard' : 'unsavedCard')}`))),
            h('p', { className: 'coord-meta' }, t('cardScope')))),
        h('footer', null,
          h('button', { type: 'button', autoFocus: true, disabled: saving, onClick: close }, t('close')),
          needsRefresh && h('button', { type: 'button', onClick: refresh }, t('refresh')),
          state && !changed && !needsRefresh && h('button', { type: 'button', disabled: saving, onClick: confirm }, t(saving ? 'modeSaving' : state.advisor ? 'resumeCoord' : state.roles.length ? 'enterAdvisor' : 'retireOnly'))))
    }

    function RolePicker({ sessionId, t, anchor, choose, closed, pickerId }) {
      const picker = React.useRef(null)
      const { snapshot, loading, error, refresh } = useBoard()
      React.useLayoutEffect(() => {
        const menu = picker.current
        const onToggle = () => { if (!menu.matches(':popover-open')) closed() }
        menu.addEventListener('toggle', onToggle)
        menu.showPopover()
        const position = () => {
          const box = anchor.current?.getBoundingClientRect()
          if (!box) return
          const roomAbove = box.top - 12
          const roomBelow = window.innerHeight - box.bottom - 12
          const desiredHeight = Math.min(320, menu.scrollHeight + 2)
          const above = desiredHeight <= roomAbove || roomAbove >= roomBelow
          menu.style.maxHeight = `${Math.max(0, Math.min(320, above ? roomAbove : roomBelow))}px`
          menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`
          menu.style.top = `${above ? Math.max(8, box.top - menu.offsetHeight - 4) : box.bottom + 4}px`
        }
        position()
        menu.focus()
        const observer = new ResizeObserver(position)
        observer.observe(menu)
        window.addEventListener('resize', position)
        window.addEventListener('scroll', position, true)
        return () => {
          observer.disconnect()
          menu.removeEventListener('toggle', onToggle)
          if (menu.matches(':popover-open')) menu.hidePopover()
          window.removeEventListener('resize', position)
          window.removeEventListener('scroll', position, true)
        }
      }, [anchor])
      const advisors = (snapshot?.directory?.advisors || []).filter(row => row.sessionId !== sessionId && !row.succeeded && (!row.successorId || row.successorId === sessionId))
      function navigate(event) {
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(picker.current.querySelectorAll('button:not(:disabled)'))
        if (!buttons.length) return
        event.preventDefault()
        const index = buttons.indexOf(document.activeElement)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
          event.key === 'ArrowDown' ? (index + 1) % buttons.length : index <= 0 ? buttons.length - 1 : index - 1
        buttons[next].focus()
      }
      return h('div', { ref: picker, id: pickerId, popover: 'auto', className: 'coord-picker', tabIndex: -1, role: 'group', 'aria-label': t('chooseSession'), onKeyDown: navigate,
        onBlur: event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== anchor.current) closed()
        } },
        h('strong', { className: 'coord-picker-status' }, t('chooseAdvisor')),
        (loading || error || advisors.length === 0) && h('p', { className: 'coord-picker-status', role: 'status' }, t(loading ? 'loading' : error || 'noAdvisors')),
        error && h('button', { type: 'button', onClick: refresh }, t('retry')),
        !loading && !error && advisors.map(row => h('button', { key: row.sessionId, type: 'button', title: `${row.name} · ${row.sessionId}`, onClick: () => choose({ ...row, kind: 'session' }) }, h('b', { className: 'coord-picker-label' }, row.name), advisors.some(other => other.sessionId !== row.sessionId && other.name === row.name) && h('small', null, row.sessionId.slice(-8)))))
    }

    function ComposerAction({ sessionId, t, useLocale, useSession }) {
      const childSession = useSession(state => Boolean(state.subagent))
      const language = useLocale(state => state.active)
      const anchor = React.useRef(null)
      const modeAnchor = React.useRef(null)
      const [modeFor, setModeFor] = React.useState(null)
      const [knownMode, setKnownMode] = React.useState(null)
      const modeLabel = knownMode?.sessionId === sessionId && knownMode.advisor ? 'resumeCoord' : 'advisorMode'
      React.useEffect(() => {
        if (!sessionId || childSession || modeFor === sessionId) return
        const controller = new AbortController()
        async function loadLabel() {
          try {
            const response = await request(`advisor?sessionId=${encodeURIComponent(sessionId)}`, { signal: controller.signal })
            const data = response.ok ? await readAdvisorState(response, sessionId) : null
            if (!controller.signal.aborted) setKnownMode(data)
          } catch {
            if (!controller.signal.aborted) setKnownMode(null)
          }
        }
        void loadLabel()
        return () => controller.abort()
      }, [sessionId, childSession, modeFor])
      const pickerId = React.useId()
      const [openFor, setOpenFor] = React.useState(null)
      const [selection, setSelection] = React.useState(null)
      const [leaseFor, setLeaseFor] = React.useState(null), leaseAnchor = React.useRef(null)
      React.useEffect(() => { setOpenFor(null); setSelection(null); setModeFor(null); setLeaseFor(null) }, [sessionId])
      if (!sessionId || childSession) return null
      const open = openFor === sessionId
      return h(React.Fragment, null, h('style', null, css),
        h('button', { ref: anchor, type: 'button', className: 'coord-trigger', 'aria-label': t('succeed'), title: t('succeed'), 'aria-expanded': open, 'aria-controls': open ? pickerId : undefined,
          onClick: () => setOpenFor(open ? null : sessionId) },
          h('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
            h('path', { d: 'M2 5h11m-3-3 3 3-3 3M14 11H3m3-3-3 3 3 3' })),
          h('span', { className: 'coord-trigger-label' }, t('succeed')),
          h('svg', { className: 'coord-chevron', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, 'aria-hidden': true },
            h('path', { d: 'm4.5 6.5 3.5 3.5 3.5-3.5', strokeLinecap: 'round', strokeLinejoin: 'round' }))),
        h('button', { ref: modeAnchor, type: 'button', className: 'coord-trigger', title: t(modeLabel), 'aria-label': t(modeLabel), 'aria-haspopup': 'dialog',
          onClick: () => { setOpenFor(null); setModeFor(sessionId) } },
          h('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round', 'aria-hidden': true },
            h('path', { d: 'M2.5 2.5h11v8H7l-3.5 3v-3h-1z' }), h('path', { d: 'M5 5.5h6M5 8h4' })),
          h('span', { className: 'coord-trigger-label' }, t(modeLabel))),
        h('button', { ref: leaseAnchor, type: 'button', className:'coord-trigger', title:t('manageLeases'), 'aria-label':t('manageLeases'), 'aria-haspopup':'dialog', onClick:() => { setOpenFor(null); setLeaseFor(sessionId) } },
          h('svg', { viewBox:'0 0 16 16', fill:'none', stroke:'currentColor', strokeWidth:1.3, 'aria-hidden':true }, h('rect',{x:2,y:2,width:12,height:12,rx:2}), h('path',{d:'M5 6h6M5 9h4'})),
          h('span', {className:'coord-trigger-label'}, t('manageLeases'))),
        leaseFor === sessionId && h(LeaseDialog, { key: 'lease-'+sessionId, sessionId, t, language, close:() => { setLeaseFor(null); leaseAnchor.current?.focus() } }),
        modeFor === sessionId && h(AdvisorDialog, { key: sessionId, sessionId, t, onMode: setKnownMode, close: () => { setModeFor(null); modeAnchor.current?.focus() } }),
        open && h(RolePicker, { sessionId, t, anchor, pickerId, closed: () => setOpenFor(null), choose: role => {
          setOpenFor(null)
          setSelection({ sessionId, role })
        } }),
        selection?.sessionId === sessionId && h(TransferDialog, { sessionId, t, language, selected: selection.role, recipient: knownMode?.sessionId === sessionId ? knownMode.name : null,
          close: () => { setSelection(null); anchor.current?.focus() } }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(id, dictionaries))
        const t = ctx.locale.bind(id)
        const inject = () => ({ hooks: { locale: ctx.locale } })
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id, locale: id, inject }, Board))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id, order: 10, label: () => t('panel'), locale: id }, BoardIcon))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({ name: 'conversation.input.left', id: 'coord-takeover', order: 10, locale: id, inject }, ComposerAction))
      },
    }
  },
})
