---
title: 快速上手
description: 安装 Ganger，在你自己的机器上运行编程 Agent。
nav: 快速上手
---

# 快速上手 {#getting-started}

Ganger 是一个 Agent 开发环境，用于运行编程 Agent、编辑文件、审查改动和测试你的工作。Agent 运行在你的机器上；桌面端、移动端、网页端和 CLI 客户端让你可以在本机、手机，或家庭网络或 VPN 中的另一台电脑上工作。在下面选择安装方式。

## 桌面应用（推荐） {#desktop-app-recommended}

从 Wild OS 商店安装 Ganger。打开即可使用。

桌面应用自带 daemon 并会自动启动它，无需单独安装。首次启动时你会看到一个简短的启动画面，在 daemon 开放到家庭网络后，在手机上通过 **设置 → 你的主机 → 配对设备** 连接（见[连接](connectivity.zh-CN.md)）。

## 服务器 / CLI {#server--cli}

适用于无界面的机器、开发机，或任何你想在没有桌面界面的情况下运行 daemon 的场景：

```bash
npm install -g @ganger/cli
ganger
```

Ganger 会在本地启动 daemon，并且只在本机监听。要配对手机，运行 `ganger onboard --home-network`（或运行 `ganger daemon pair --home-network` 并重启 daemon），然后扫描配对二维码。通过你自己的 VPN 时，改为把 `daemon.listen` 设置为 VPN 地址。

daemon 还可以自己提供浏览器网页应用，这样你可以在本机的浏览器中使用完整界面。参见[自托管网页界面](web-ui.zh-CN.md)。

配置和本地状态位于 `GANGER_HOME` 下（默认为 `~/.ganger`）。

## Docker {#docker}

在服务器、开发机、NAS 设备或家庭实验室主机上，从 `docker/` 构建镜像并运行它：

```bash
docker build -f docker/base/Dockerfile -t ganger:local .
docker run -d --name ganger \
  -p 6767:6767 \
  -e GANGER_PASSWORD=change-me \
  -v "$PWD/ganger-home:/home/ganger" \
  -v "$PWD:/workspace" \
  ganger:local
```

daemon 只响应来自回环地址的普通 HTTP 和 WebSocket 请求，而通过已发布端口到达的请求来自 Docker 的网络，因此在依赖该端口之前请先阅读 [Docker](docker.zh-CN.md)。

该镜像运行 daemon 并提供内置的网页界面。它不包含 Agent CLI，因此请用你使用的 Agent 扩展它。Compose、反向代理、Agent 安装和安全方面的示例见 [Docker](docker.zh-CN.md)。

## 接下来 {#where-next}

- [运行并行任务](parallel-development.zh-CN.md)：在桌面应用中使用独立的 worktree、审查 diff 并测试改动。
- [连接](connectivity.zh-CN.md)：在家庭网络中或通过你自己的 VPN 配对手机。
- [Docker](docker.zh-CN.md)：在容器中运行 daemon 和内置网页界面。
- [工作区](workspaces.zh-CN.md)：Ganger 所围绕的项目、工作区和会话模型。
- [Provider](providers.zh-CN.md)：什么是 Provider，以及 Ganger 如何封装现有 CLI。
- [编排](orchestration.zh-CN.md)：让一个 Agent 把工作委派给其他 Provider 和模型。
- [插件](plugins/index.zh-CN.md)：添加受信任的本地界面、侧边栏操作、daemon 行为和 Composer 附件。
- [CLI 参考](cli.zh-CN.md)：所有命令。
- [自托管网页界面](web-ui.zh-CN.md)：从你自己的 daemon 提供浏览器应用。

## 前置条件 {#prerequisites}

Ganger 管理其他 Agent，本身并不附带 Agent。要让它发挥作用，请先自行安装至少一个 Provider CLI，并确认它能使用你的凭据正常工作。完整列表见[支持的 Provider](supported-providers.zh-CN.md)。

你还需要安装并认证 [GitHub CLI](https://cli.github.com/)（`gh`）。Ganger 用它实现感知 PR 的 worktree 和一些编排功能。
