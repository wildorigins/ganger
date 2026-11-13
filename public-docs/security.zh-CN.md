---
title: 安全
description: "Ganger 的安全模型：架构概览、连接方式、加密通道和最佳实践。"
nav: 安全
---

# 安全 {#security}

Ganger 采用客户端-服务器架构，与 Docker 类似。daemon 运行在你的机器上，管理你的编程 Agent。客户端（移动应用、CLI 或 Web 界面）连接到 daemon，用来监控和控制这些 Agent。

你的代码从不离开你的机器。Ganger 自身不发起任何网络请求：唯一的流量是你的 Agent 所需的流量，设备直接连接到 daemon，从不经过 Ganger 的服务器。

## 架构 {#architecture}

Ganger daemon 可以运行在任何你想运行 Agent 的地方：你的笔记本电脑、Mac Mini、VPS 或 Docker 容器。daemon 监听连接并管理 Agent 的生命周期。

客户端通过 WebSocket 以两种方式之一连接到 daemon：

- **本机**：同一台机器上的 CLI、Ganger 桌面端和 Web UI 通过回环地址、Unix 套接字或命名管道连接。
- **已配对的设备**：手机和其他电脑通过家庭网络或你自己的 VPN 直接连接，并且始终经过加密通道。

普通 WebSocket 会话、HTTP API、MCP 和服务预览只响应本机。来自其他地址的请求会收到 403，除非它打开加密通道。

## 加密通道 {#the-encrypted-channel}

手机和其他电脑与 daemon 配对后连接到 `/ws?channel=secure`。daemon 不接受它们的任何其他请求。

### 工作原理 {#how-it-works}

1. daemon 生成一个持久的密钥对，并保存在 `$GANGER_HOME/daemon-keypair.json` 中
2. 当你扫描二维码或打开配对链接（`http://<this PC>:<port>/#offer=...`）时，你的设备会收到 daemon 的公钥和它的地址
3. 设备发起一次固定到该密钥的 Noise `NK` 握手。握手完成之前，daemon 不会接受任何命令
4. 握手之后的每条记录都经过加密和认证，并带有逐条记录的计数器。只接受受保护模式

位于你的设备和 daemon 之间的任何人只能看到 IP 地址、时间和消息大小。没有 daemon 的私钥，他们无法读取流量、伪造或篡改消息，也无法重放旧消息；设备也不会被诱骗去连接一个密钥与配对链接中不同的 daemon。

### 信任模型 {#trust-model}

二维码或配对链接是信任的锚点。它包含 daemon 的公钥，而建立加密连接需要这个公钥。请像对待密码一样对待它，不要公开分享。

## 监听地址 {#listening-addresses}

默认情况下，daemon 监听 `127.0.0.1:6767`（仅限本机）。其他任何设备都无法访问它，也没有可配对的内容。

家庭网络和 VPN 的设置说明见[连接方式](connectivity.zh-CN.md)。

### 套接字文件（仅限 CLI） {#socket-file-cli-only}

为了获得最大程度的隔离，你可以把 daemon 配置为监听 Unix 套接字文件而不是 TCP 端口。这会完全阻止任何网络访问，只有同一台机器上的进程才能连接。CLI 支持这种模式，但移动应用和 Web 界面需要网络连接。

### 家庭网络 {#home-network}

`ganger daemon pair --home-network` 会把 `daemon.listen` 设置为 `0.0.0.0:<port>`，让你网络中的设备可以配对。重启 daemon 使其生效。其他设备仍然只能使用加密通道，但这个端口在本机加入的每个网络上都可被访问，包括公共 Wi-Fi。请检查你的防火墙规则和 `hostnames` 配置，并考虑改为只绑定一个地址。

### 通过 VPN 访问 {#vpn-access}

当你想在家庭网络之外访问 daemon 时，请使用你自己运行的 VPN，例如 [Tailscale](https://tailscale.com) 或 WireGuard。把 `daemon.listen` 设置为 VPN 地址，重启 daemon，然后用配对链接配对设备。

## DNS 重绑定防护 {#dns-rebinding-protection}

**CORS 并不是完整的安全边界**。它控制哪些浏览器来源可以发起请求，但无法阻止恶意网站把它的域名解析到你的本地机器（DNS 重绑定）。

Ganger 使用主机白名单校验传入请求的 `Host` 请求头。主机无法识别的请求会被拒绝。

通过 `config.json` 中的 `daemon.hostnames` 配置：

- 默认（`[]`）：允许 `localhost`、`*.localhost` 以及所有 IP 地址
- `['.example.com']`：允许 `example.com` 及其任何子域名，外加默认值
- `true`：允许任何主机（不推荐）

## 密码验证 {#password-authentication}

默认情况下，任何能访问 daemon 监听地址的人都可以连接。在 localhost 上这没有问题，只有本地进程能访问。但如果你绑定到某个网络接口（例如你的局域网 IP 或 `0.0.0.0`），或者你不完全信任本地网络，可以要求提供密码。

配置密码后，所有 HTTP 请求都必须包含 `Authorization: Bearer <password>` 请求头，所有 WebSocket 客户端都必须在连接时发送密码。已配对的设备在加密通道内发送密码。未经验证的 HTTP 请求会收到 `401 Unauthorized` 响应。只有 `/api/health` 存活检查端点例外，以便进程管理器和负载均衡器无需凭据即可探测。

如果你启用了[内置的 Web UI](web-ui.zh-CN.md)，它的静态文件同样无需密码即可提供，以便显示登录界面。这是有意设计的：API 和 WebSocket 在返回任何 Agent 数据或执行任何命令之前仍然需要验证。Web UI 及其 API 只响应本机。

密码以 bcrypt 哈希的形式保存在 `config.json` 中，daemon 从不以明文保存它。设置说明见[配置](configuration.zh-CN.md#password-authentication)。

### 密码验证能做什么、不能做什么 {#what-password-auth-does-and-does-not-do}

- **能**：阻止未经授权的客户端控制你的 Agent，即使它们能通过网络访问 daemon。
- **不能**：加密流量。密码验证保护的是访问，而不是机密性。已配对的设备已经通过加密通道获得端到端加密。

### 何时使用 {#when-to-use-it}

- 你想把 daemon 绑定到局域网或 Tailscale 地址，并限制谁可以连接。
- 你不完全信任本地网络（共享办公室、通过 VPN 使用的公共 Wi-Fi 等）。
- 你通过反向代理暴露 daemon，并且想要额外一层身份验证。

## 用 Docker 自托管 {#docker-self-hosting}

Docker 镜像在一个容器中运行 daemon 和内置的 Web UI。它在容器内绑定 `0.0.0.0:6767`。通过已发布端口到达的请求来自 Docker 的网络而不是回环地址，因此 daemon 把它们当作其他设备：只有加密通道会响应它们。

对于 Docker 部署：

- 在把端口发布到局域网、VPN 或公网地址之前，设置 `GANGER_PASSWORD`。
- 在 localhost 之外通过浏览器访问时，在反向代理上使用 HTTPS。
- 为你用来访问容器的所有 DNS 名称设置 `GANGER_HOSTNAMES`。
- 让 `/workspace` 挂载只包含 Agent 应该能读写的仓库。
- 把 `/home/ganger` 视为敏感目录，它可能包含 daemon 状态和 Provider 凭据。

镜像以非 root 的 `ganger` 用户运行 daemon 和它启动的 Agent，但容器用户隔离不能替代谨慎的挂载。Agent 仍然可以访问你挂载到容器中的任何代码和凭据。

Compose 和反向代理的示例见 [Docker](docker.zh-CN.md)。

## Linux 桌面沙盒 {#linux-desktop-sandbox}

每次在 Linux 上启动桌面应用时，Ganger 都会检查 Chromium 沙盒是否可用。当用户命名空间可用，或已安装的沙盒辅助程序可用时，它会保持沙盒启用。`.deb` 和 `.rpm` 安装包会配置这个辅助程序。

当两者都不可用时，AppImage 和解压后的 tar 包会在禁用 Chromium 沙盒的情况下启动。如果你需要 Chromium 进程隔离，请使用 `.deb` 或 `.rpm` 软件包。显式传入 `--no-sandbox` 会禁用沙盒。

打开 **设置 → 诊断 → App diagnostic** 查看沙盒状态及原因。[桌面日志](troubleshooting.zh-CN.md#reading-the-logs)也会记录同样的决定。

## Agent 身份验证 {#agent-authentication}

Ganger 封装了 Agent CLI（Claude Code、Codex、OpenCode、Muse Code），但不管理它们的身份验证。每个 Agent Provider 自行处理凭据：

- **Claude Code**：通过 Anthropic 的 OAuth 流程验证，保存在 `~/.claude/` 中
- **Codex**：使用你的 OpenAI API 密钥或 OAuth 会话
- **OpenCode**：通过各 Provider 专用的 API 密钥配置

Ganger 从不保存或传输 Provider API 密钥。Agent 在你的用户上下文中运行，使用你现有的凭据。

## 建议 {#recommendations}

- **配对设备**，而不是暴露普通连接；加密通道是端到端加密的，并固定到你的 daemon 密钥
- **像对待密码一样对待二维码**，除非你同时设置了密码，否则任何拿到配对信息的人都可以连接你的 daemon
- **设置密码**，如果你绑定到网络地址，它可以阻止未经授权的客户端控制你的 Agent
- **尽可能只绑定一个地址**，`0.0.0.0` 会让 daemon 的端口在本机加入的每个网络上都可被访问
- **严格限定 Docker 挂载范围**，Agent 可以访问挂载的工作区和 Provider 凭据
- **保持 daemon 为最新版本**，安全改进会定期发布
