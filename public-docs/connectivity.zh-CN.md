---
title: 连接
description: 通过 SSH、家庭网络或你自己的 VPN 把 Ganger 客户端连接到你的 daemon。
nav: 连接
---

# 连接 {#connectivity}

你的 Ganger 应用连接的是运行在你电脑或服务器上的 daemon。Ganger 桌面端和 CLI 可以通过 SSH 隧道连接。手机和其他电脑与 daemon 配对后直接连接它，可以在家庭网络中，也可以通过你自己的 VPN。

来自其他设备的每个连接都使用加密通道：端到端加密，并固定到配对链接中的 daemon 密钥。普通 WebSocket 会话、HTTP API、MCP 和服务预览只响应本机，因此跳过配对的其他设备会被拒绝。

- [SSH](#ssh)
- [家庭网络](#home-network)
- [Tailscale 或其他 VPN](#tailscale-or-another-vpn)

## SSH {#ssh}

SSH 传输通过你本地的 OpenSSH 客户端连接到一个已有的 daemon。它不会在远程主机上安装、启动或配置 Ganger。

连接之前：

1. 在远程主机上启动 Ganger daemon。
2. 确认 `ssh user@host` 可以通过密钥或 SSH agent 登录。Ganger 使用非交互式 SSH，并遵循你的 OpenSSH 配置。

CLI 接受 SSH URI 作为主机：

```bash
ganger --host ssh://user@host ls -a
```

daemon 应位于远程主机的 `127.0.0.1:6767`。SSH URL 中的端口是 SSH 服务器的端口：

```bash
ganger --host ssh://user@host:2222 ls -a
```

用 `daemonPort` 设置不同的远程 daemon 端口：

```bash
ganger --host 'ssh://user@host?daemonPort=7777' ls -a
```

请把 `--host` 放在命令之前。`ganger daemon status` 查看的是默认的本地 home；要查询远程 daemon，请使用 `ganger --host ssh://user@host daemon status`。`ganger --host ssh://user@host run --cwd /path/on/remote ...` 需要一个在远程主机上存在的工作目录。

在 Ganger 桌面端中，打开 **设置 → 添加主机 → 远程 SSH**，输入同样的 `ssh://` 目标地址；如果端口与默认值不同，请带上 `:port` 或 `?daemonPort=`。

如果远程 daemon 设置了密码，请在 **守护进程密码** 中输入；它会随主机一起保存，并在每次连接时发送，与直连的密码一样。SSH 登录本身仍然基于密钥，Ganger 从不提示输入 SSH 密码。

## 家庭网络 {#home-network}

在你把 daemon 开放到家庭网络之前，它只在本机监听。不会有任何流量离开你的网络：手机直接连接到 daemon。

### 把 daemon 开放到家庭网络 {#open-the-daemon-to-your-home-network}

运行：

```bash
ganger daemon pair --home-network
```

这会把 `daemon.listen` 设置为 `0.0.0.0:<port>`，并保留你的端口。重启 daemon 使其生效：

```bash
ganger daemon restart
```

如果 daemon 由 Ganger 桌面端管理，请使用 **设置 → 你的主机 → 概览 → 重启 Daemon**。

### 配对你的手机 {#pair-your-phone}

1. 在 Ganger 桌面端打开 **设置 → 你的主机 → 配对设备**，或运行 `ganger daemon pair`。
2. 用手机上的 Ganger 扫描二维码，或复制配对链接（`http://<this PC>:<port>/#offer=...`），然后在手机应用中选择 **粘贴配对链接**。

请像对待密码一样对待配对链接。任何能访问本机并持有该链接的人都可以使用这个 daemon。

## Tailscale 或其他 VPN {#tailscale-or-another-vpn}

以下步骤使用 Tailscale；你自己运行的任何 VPN（例如 WireGuard）都可以用同样的方式配置，只是使用它自己的地址。在 daemon 所在的机器和你的手机上安装 [Tailscale](https://tailscale.com/download)，并在两台设备上登录同一个 tailnet。

### 1. 找到 daemon 机器的 Tailscale IP {#1-find-the-daemon-machines-tailscale-ip}

在 daemon 机器上运行：

```bash
tailscale ip -4
```

复制它打印出的地址。下面的示例使用 `100.101.102.103`。

### 2. 配置 daemon {#2-configure-the-daemon}

打开 `~/.ganger/config.json`，把 `daemon.listen` 设置为 Tailscale IP：

```json
{
  "version": 1,
  "daemon": {
    "listen": "100.101.102.103:6767"
  }
}
```

保留文件中已有的其他设置。如果文件中已有 `daemon` 对象，请把 `listen` 加到该对象中。

如需用密码限制访问，请参见[密码认证](configuration.zh-CN.md#password-authentication)。

重启 daemon：

```bash
ganger daemon restart
```

如果 daemon 由 Ganger 桌面端管理，请使用 **设置 → 你的主机 → 概览 → 重启 Daemon**。

### 3. 配对手机应用 {#3-pair-the-phone-app}

1. 在手机上连接 Tailscale。
2. 在 daemon 机器上运行 `ganger daemon pair`，或在 Ganger 桌面端打开 **设置 → 你的主机 → 配对设备**。配对链接现在带有 Tailscale 地址。
3. 用手机上的 Ganger 扫描二维码，或选择 **粘贴配对链接** 并粘贴该链接。

## 故障排查 {#troubleshooting}

- **SSH 认证失败**：在终端中运行 `ssh user@host`，在那里修复密钥、agent、主机密钥或 `~/.ssh/config` 条目。Ganger 不会提示输入 SSH 密码。
- **SSH 能连上但 Ganger 被拒绝**：在远程主机上运行 `ganger daemon status`。SSH 传输不会启动 daemon。
- **SSH 能连上但 Ganger 报告 “Password required”**：远程 daemon 受密码保护。从主机中移除这个 SSH 连接并重新添加，这次在 **守护进程密码** 中输入 daemon 密码。
- **连接超时**：检查两台设备是否在同一个家庭网络中，或两台设备上的 Tailscale 是否都已连接，以及 daemon 是否在该网络的地址上监听。
- **“Only this PC can use this address”**：该设备没有配对就直接连接了。请改用配对链接配对它。
- **没有可配对的内容**：daemon 只在本机监听。运行 `ganger daemon pair --home-network`，或把 `daemon.listen` 设置为你的 VPN 地址，然后重启 daemon。
- **连接被拒绝**：运行 `ganger daemon status`，确认 daemon 正在配置的 IP 和端口上运行。
- **配置修改没有生效**：运行 `ganger reload`。`daemon.listen` 是启动时生效的设置，所以当命令提示时请重启。
