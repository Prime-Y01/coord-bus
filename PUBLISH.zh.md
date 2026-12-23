# 发布到 GitHub

## 创建仓库并上传源码

1. 登录 GitHub，打开 [新建仓库](https://github.com/new)。仓库名可填 `dsh-coord-bus`。按你的发布计划选 Public 或 Private，然后创建仓库。用下面的 Git 命令时，创建空仓库即可。
2. 解压源码 ZIP，把压缩包内的 `coord-bus` 文件夹作为仓库根目录。在这个目录打开 PowerShell。把命令里的 `你的用户名` 换成 GitHub 用户名。

```powershell
git init -b main
git add .
git status --short
git commit -m "Release coord-bus v0.9.3"
git remote add origin https://github.com/你的用户名/dsh-coord-bus.git
git push -u origin main
```

上传前看一眼 `git status --short`。源码 ZIP 里只有插件代码、文档和合成数据测试。协调日志、交接卡、历史归档、DSH 配置与 API 密钥应留在本机。

也可以在空仓库页面选择 **uploading an existing file**，上传解压后的源码文件及目录，然后提交到 `main`。

## 更新 DSH 插件索引

在发布仓库根目录更新 `package.json` 的版本，运行 `node --test test/*.test.mjs`，将源码提交并创建同版本标签。索引中的 Git 提交必须与对应标签一致。以 v0.12.1 为例：

```powershell
git tag v0.12.1
npm pack --ignore-scripts
node scripts/generate-market-index.mjs v0.12.1 v0.12.0 v0.9.3
git add index.json
git commit -m "Update plugin index for v0.12.1"
git push --atomic origin main v0.12.1
```

下次发布时将新标签放在生成命令的最前面，并保留已有版本。DSH 从默认分支读取 `index.json`，用户在「发现」中刷新即可看到新版。

## 发布安装包

1. 在仓库打开 **Releases → Draft a new release**。
2. 在 **Choose a tag** 中选择刚推送的版本标签。标题可以写「协调板 v0.12.1」。
3. 上传在该标签上用 `npm pack` 生成的 `.tgz`，点击 **Publish release**。从公开链接下载并核对 SHA-256。

[GitHub 导入源码说明](https://docs.github.com/zh/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github) · [GitHub Release 说明](https://docs.github.com/zh/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
