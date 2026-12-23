# Coordination bus

A message bus between the sessions of one DSH profile, so nobody has to relay messages by
hand. Each session has an inbox cursor; unread messages are pushed into the next step by the
plugin instead of waiting for a model to remember to call a read tool.

## 在 DSH 内安装和更新

仓库地址：`https://github.com/Prime-Y01/coord-bus`

1. 打开 DSH 侧栏的「插件」，启用「自定义插件索引」，进入「发现」。
2. 点「添加索引源」，粘贴上面的仓库地址并保存。索引文件路径和 Git 引用都留空。
3. 在「协调板」卡片上点「安装」，按提示确认并启用。以后回到「发现」，点刷新，旁边出现「更新」时点它并确认即可。

这个更新入口适用于从此索引安装的 Git 版本。以前用 `.tgz` 或本地目录安装的用户，需要先卸载旧插件，再按上面步骤安装一次。只想安装当前仓库版本，也可以直接把地址粘进「插件 → 添加插件」。

源码目录下运行 `node --test test/*.test.mjs` 可执行回归测试。GitHub 建仓与附件发布步骤见 [发布指南](./PUBLISH.zh.md)。

## 怎么用

1. 开工时说一句自己在干什么：`coord_claim(role="记忆管理", task="整理第二套题", topics=["记忆"])`。
2. 直接问某个会话：`coord_post(to="主控-五代", kind="ask", text="请检查这个方案并回报结果")`。**发给单个具体会话的提问和决策默认会请求对方开始处理**：已加载的主会话空闲就立即处理，忙就排到它这一轮之后。只想存档不打扰时加 `wake=false`。`to="*"` 广播和 `to="#主题"` 不自动唤醒。
   填会话名就是私聊；`to="*"` 广播；`to="#记忆"` 只到订阅者；`to="@记忆管理"` 送到当前持有该角色的会话。
3. 收信不用管：插件会在每轮开头把未读摘要送进来（最多 5 条、只含近 72 小时）。
4. 别人 ack 了你的消息会推送「【协调板·回执】」；你发的 ask 过了 needBy 还没人回，会推送「【协调板·超期】」（每条每天最多一次）。
5. 办完必须回执：`coord_ack(id, "done", note="结果在 D:\\…\\out.md")`。只"看见"不算办完。
6. 结论变了：`coord_post(..., supersedes=["旧id"])`，旧条自动失效，不再挂在别人未读里。
7. 在 DSH 左侧栏打开「协调板」，查看公开的会话行动、当前结论、待办与角色分工；点「刷新」获取最新情况。文件看板位于 `D:\DSH\coord\BOARD.md`。
8. 查历史：`coord_read(since=0)` 看全部；`coord_read(id="…")` 看单条全文和所有回执。

## 换会话时怎么接手

**换会话继续工作，无需角色或租约。** 在旧会话点「顾问模式」并确认；新建一个主会话，选择工作区，在输入框旁打开接手菜单，选择旧顾问的会话名并确认。你不用输入第一句话：插件会自动向前任索取各项工作的进度、待办和关键文件，将交接答复送回接手会话并请求它继续工作。等待前任答复不等于工作已经交接完成。不会把整段聊天记录复制到新会话，也不会改变任何文件权限。

下文的**角色交接**是另一项可选功能：只有想把消息发给 `@岗位`，而不是发给具体会话时，才需要认领角色。

侧栏的「协调板」可以查看所有仍持有效角色租约的主会话，以及已经进入顾问模式的主会话。顾问即使没有角色也会列出；子代理不作为接手对象。输入框旁的「顾问模式」只检查**当前主会话**会释放哪些角色，那里没有租约不代表整块协调板没人持有租约。角色租约默认 6 小时，到期不影响会话继续收发消息。

旧会话可以在任务进行中保存进度，例如 `coord_claim(role="主控", handoff={done:"已完成备份", pending:"核对恢复结果", redlines:"保留原备份"})`。同一角色只保留最新一张有效卡。

打开接收任务的主会话，点输入框旁的「接手角色」。新建会话选好工作区即可操作。确认接手时，插件先让空白接收会话完成首次轮次的保存，再转移角色。看到「已接手角色」后，即可切到别的会话，等待前任答复。列表优先列出已进入顾问模式的原持有者及其最近仍有认领记录的角色，即使租约已经过期且没有交接卡，也可以选择。主动留卡释放的角色也在列表里。「查看有效租约」可展开其他会话仍在使用的角色。

选定原持有者和角色后点「确认接手」。默认同时向原持有者询问交接情况，让接收会话接续工作。只需变更归属时，可在确认前取消勾选。结果会分别显示角色是否已接手，以及交接答复仍在等待、已请求接续、请求留待后续处理或原持有者当前不可用的状态。

在旧会话的输入框旁点「顾问模式」，核对即将交出的角色，然后点「释放角色并进入顾问模式」。接手者可以领取已经保存的交接卡。正在处理消息时，等本轮结束或先在 DSH 停止本轮，再进行交接。

工作会话可以随时私下向一位顾问请教。例如六代调用 `coord_post(kind="consult", to="主控-五代", text="上次保留旧数据格式的原因是什么？")`。顾问收到请教时会看到请求编号和提问方会话 ID，按提示用 `coord_post(kind="reply", ref="请求编号", to="提问方会话ID", text="答复")` 回答。插件会通知提问方。顾问继续保持顾问模式，可答复请教或交接问题；常规协调板投递、派工、回执和角色认领仍暂停。点「恢复协作」可重新参与，随后可以按需认领角色。顾问模式的执行边界是协调板，普通工具权限由 DSH 管理。

会话也可自行调用 `coord_claim(role="主控", handoff={pending:"复核结果"}, release=true)` 留卡并交出一个角色。

集成时，`GET /api/coord-bus/board` 的 `roles` 返回 `kind`（`advisor`、`released`、`live`）、`role`、`holderId`、`holderName`、`claimId`、`leaseUntil` 和 `cardAvailable`。列表只包含卡片有无的标记。确认交接时，向 `POST /api/coord-bus/takeover` 提交接收会话的 `sessionId`、所选 `role` 和 `expectedClaimId`，以及 `confirmed: true`。默认将 `consultAdvisor` 和 `continueWork` 同时设为 `true`，取消勾选时都设为 `false`。收到 `409` 后需重新打开列表并确认当前归属。

成功响应里的 `claimId` 是接收会话的新认领记录。`continuation` 为 `awaiting-reply` 时表示已发出询问，`requested` 表示已请求接收方继续工作，`pending` 表示请求保留待后续处理。`no-card` 表示原持有者暂不可用且缺少可接续的材料，`not-requested` 表示用户只变更了归属。原持有者不可用但有已保存的材料时，可同时收到 `consultation: "unavailable"` 和接收方的接续状态。

## Tools

| Tool | What it does |
|---|---|
| `coord_post(to, text, kind, topic, needBy, ref)` | Send one message. `to` is a session display name (the title you gave it in DSH), a session id, `@role`, `#topic`, or `*`. A single session target is private: only that session's reads and digest include it. `ask` and `decision` reach at most four named sessions. |
| `coord_read(id, topic, unreadOnly, limit, since)` | List unacknowledged messages, newest first. `since` defaults to 72 hours; `since=0` means no age limit. `id` returns one message in full with its acknowledgements. |
| `coord_ack(id, status, note)` | Record the outcome. `status` is `acked`, `done`, or `blocked`. `done` needs a note that locates the result: an existing file path, a message id, or a conclusion key. Without one the ack is downgraded to `acked`, the reason is returned, and the message stays unread. Appends an event; the original message is never edited. |
| `coord_claim(role, task, leaseHours, name, topics, handoff, release)` | Claim a role and publish its task. Save a handoff card during work, or send the card with `release=true` to make the role immediately available to a successor. |

### Two checks that keep acknowledgements honest

- **False negatives** (claiming work that was not done): `done` without a locatable result is
  downgraded, never silently accepted.
- **False positives** (work that was done but never recorded): a multicast `ask` or `decision`
  reports progress per recipient, `2/4 已回执`, so three answers out of four cannot read as
  delivered. `ask` and `decision` accept at most four named sessions; wider fan-out goes
  through `@role` or `#topic`.

## What every session sees

- A fixed charter in the system prompt: how to receive, send, acknowledge, address, and
  declare its job.
- A roster once per session (and again when the session set changes): the sessions that are
  around, the roles they hold, and the task each declared.
- The unread digest, at most once per step: five messages from the last 72 hours under a
  fixed character budget. Older unread is reported as a count, never as content, so a large
  history cannot push recent messages out of view.

## Data

Set `DSH_COORD_DIR` to choose a shared data directory. Fresh installs default to `coord-bus` under the DSH profile directory, or `~/.dsh/coord-bus` when no profile directory is available. On Windows, an existing board at `D:\DSH\coord` is reused.

```
log/YYYY-MM.jsonl      append-only events; this is the source of truth
archive/YYYY-MM.jsonl  months older than the retention window, out of the read path
archive/legacy-coord.jsonl  one-off import of the old COORD.md board (see below)
archive/legacy-COORD.md.gz  read-only snapshot of that original, sha256 recorded per record
state/<sid>.json       delivery cursor and the last roster this session saw
sessions.json          id → working directory, current title, last seen
names.json             optional display-name override, wins over the DSH title
```

Writes take an exclusive lock (recorded pid plus a TTL; an expired lock is taken over only
when its owner is gone), then `fsync`, then read the tail back. Every write result carries the
byte growth and whether the echoed bytes matched, so "it was written" is never taken on trust.

## Limits and things it does not do

- No background process and no timers: delivery happens inside the agent step that is already
  running, and overdue asks are recomputed when a digest is rendered.
- Nothing is written into the session log; coordination data never affects replay, fork, or
  compaction.
- Broadcasts are one event, folded per reader, not one copy per recipient.
- A month file is archived once it is older than the retention window **and** holds no
  unanswered `ask` or `decision`, so archiving cannot hide something still owed an answer.
- There is no encryption: a private message is private in routing only, since every session can
  read the JSONL files on disk.

Turning the bundle off stops injection and removes the four tools; messages already on disk
stay there.
