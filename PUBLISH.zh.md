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

## 发布安装包

1. 在仓库打开 **Releases → Draft a new release**。
2. 在 **Choose a tag** 中创建 `v0.9.3`，目标分支选 `main`。标题可以写「协调板 v0.9.3」。
3. 在附件区上传另行提供的 `local-coord-bus-0.9.3.tgz`，然后点 **Publish release**。安装者可以从该页面下载 `.tgz`。

[GitHub 导入源码说明](https://docs.github.com/zh/migrations/importing-source-code/using-the-command-line-to-import-source-code/adding-locally-hosted-code-to-github) · [GitHub Release 说明](https://docs.github.com/zh/repositories/releasing-projects-on-github/managing-releases-in-a-repository)
