# 发布DSH会话联合插件

把功能、测试与 `package.json` 的版本提升放在同一批变更，通过审核后合入 `main`。仅接受递增的正式版本 `X.Y.Z`。不要预先手工创建 Release、上传附件或覆盖已有标签。一次发一个版本，等上次流程结束再发下一版。

GitHub Actions 的 **Publish DSH Session Coordination Plugin** 将先运行回归测试，通过后才创建源码标签 `vX.Y.Z`，在草稿 Release 中上传并逐字节核验两个相同的安装包，然后正式发布并提交 DSH 的 `index.json`。现有索引中的历史版本保留。官网固定下载地址无需随版本修改：

- 最新稳定包：`https://github.com/Prime-Y01/coord-bus/releases/latest/download/local-coord-bus.tgz`
- 指定版本：`https://github.com/Prime-Y01/coord-bus/releases/download/vX.Y.Z/local-coord-bus-X.Y.Z.tgz`

流水线只监听 `main` 的 `package.json` 变更，机器人更新索引不触发递归。发布串行，同标签不会覆盖已有内容。若网络失败，可在 Actions 中 **Re-run failed jobs**；也可以在同一工作流选择 `main`，点击 **Run workflow**。若现有标签源码不同或附件摘要冲突，应检查失败原因并提升版本，不能覆盖已发布资产。

只需仓库临时 `GITHUB_TOKEN`：测试任务仅有 `contents: read`，发布任务仅有 `contents: write`。仓库需允许 Actions 运行、允许工作流写内容并推送索引到 `main`；不需要 PAT、npm 账号或部署密钥。分支保护若不允许机器人提交，请由维护者按仓库规则调整流程，不要提交私人凭证。
