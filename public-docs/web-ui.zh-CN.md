---
title: 自托管 Web UI
description: 从你自己的 daemon 提供 Ganger Web 应用，并在本机的浏览器中使用它。
nav: Web UI
---

# 自托管 Web UI {#self-hosting-the-web-ui}

Ganger 的 daemon 可以自己提供浏览器 Web 应用，地址与它已用于 API 的地址相同。在本机的浏览器中打开你的 daemon，就能获得完整的界面，并连接到你自己的 Agent。

Web 应用随 daemon 包一起发布，因此你提供的 UI 总是与 daemon 版本一致。没有需要单独保持同步的构建，也不用处理 UI 与 daemon 之间的版本差异。

## 启用 {#enable-it}

内置的 Web UI 默认关闭。保存设置，然后启动 daemon：

```bash
ganger daemon config set features.webUi.enabled true
ganger daemon start
```

或者用环境变量运行一个前台部署：

```bash
GANGER_WEB_UI_ENABLED=true ganger daemon run
```

或者把它持久化到 `config.json` 中，使其在重启后依然生效：

```json
{
  "features": {
    "webUi": {
      "enabled": true
    }
  }
}
```

然后在浏览器中打开 daemon 的地址：

```
http://localhost:6767/
```

## 连接的工作方式 {#how-the-connection-works}

页面与 daemon 的 API 和 WebSocket 来自同一个源。打开页面时，应用会自动连接回同一个源，因此你通常可以完全跳过“添加主机”步骤：打开 `http://localhost:6767/`，就能看到你的 Agent。

同一个 HTTP 服务器继续提供 API（`/api/*`）、MCP（`/mcp/*`）、服务代理路由和 WebSocket 升级。新增的只有静态文件。要让提供的 UI 指向*另一个* daemon，请照常在 UI 中把那个 daemon 添加为主机。

## 仅限本机 {#this-pc-only}

daemon 只向本机提供 Web UI、它的 API 和普通 WebSocket 会话。即使 daemon 在家庭网络上监听，另一台设备上的浏览器也会收到 403：其他设备只能打开加密通道，手机应用和其他已配对的 Ganger 客户端使用的就是它。要在手机上工作，请改为配对手机（见[连接](connectivity.zh-CN.md)）。

## 安全 {#security}

- **设置密码**，如果本机上的其他本地用户或进程不应访问你的 Agent。见[密码认证](configuration.zh-CN.md#password-authentication)。
- **检查主机允许列表**，如果你用 `localhost` 以外的名称打开 UI。见 [DNS 重绑定防护](security.zh-CN.md#dns-rebinding-protection)。

完整的威胁模型和 DNS 重绑定细节见[安全](security.zh-CN.md)。

## 故障排查 {#troubleshooting}

- **`/` 处显示空白页或 404。** Web UI 没有启用。按上文启用它，并用 `ganger daemon status` 确认你访问的就是这个 daemon。
- **“Only this PC can use this address”。** 你是从另一台设备打开的 UI。请改用手机应用并配对。
- **`403 Invalid Host header`。** 你使用的名称不在允许列表中。用 `--hostnames` 或 `daemon.hostnames` 添加它，见 [DNS 重绑定防护](security.zh-CN.md#dns-rebinding-protection)。

## 另请参阅 {#see-also}

- [安全](security.zh-CN.md)：连接方式、加密通道、密码认证、主机允许列表。
- [配置](configuration.zh-CN.md)：`config.json`、环境变量和 CLI 覆盖项。
- [CLI](cli.zh-CN.md)：`ganger daemon` 命令。
