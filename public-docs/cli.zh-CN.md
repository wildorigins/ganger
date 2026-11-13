---
title: CLI 参考
description: "Ganger CLI 参考：在终端中管理项目、工作区、Agent、插件、脚本、定时任务、daemon 和权限。"
nav: CLI 参考
---

# CLI 参考 {#cli-reference}

Ganger CLI 让你在终端中管理 Agent。它与 daemon 的 API 提供的接口相同，因此能在应用中做的事，都可以在命令行中完成。

> **Agent 编排**：你可以让编程 Agent 使用 Ganger CLI 启动和管理其他 Agent。Ganger 会识别发起调用的 Agent，因此通过 CLI 创建的执行者与通过 MCP 创建的执行者获得相同的工作区和父级默认值。

## 速查 {#quick-reference}

```bash
ganger run "fix the tests"            # Start an agent
ganger ls                             # List running agents
ganger attach <id>                    # Stream agent output
ganger send <id> "also fix linting"   # Send follow-up task
ganger logs <id>                      # View agent timeline
ganger stop <id>                      # Stop an agent
ganger usage                          # Show account quotas and balances
```

## 账号用量 {#account-usage}

显示主机用量来源中的账号配额和余额。用量来源默认关闭，因为它们会联系你的 Provider 账号；用 `ganger daemon config set daemon.usage.enabled true` 打开它们。

```bash
ganger usage
ganger usage ls --refresh
ganger usage ls --agent <agent-id>
ganger usage inspect <report-id>
ganger usage inspect <report-id> --refresh
```

`ganger usage` 等同于 `ganger usage ls`。摘要按账号对时间窗口和余额分组，并显示报告 ID、来源和账号标签、状态以及获取时间戳。缺失的值显示为 `-`；不可用和失败的报告会附带原因。

把列表中的完整报告 ID 复制到 `inspect` 中，可以查看重置时间、余额和单位、套餐详情、提供的预测，以及附带恢复说明的登录失败信息。报告 ID 需要完全匹配。

`--agent` 选择与某个 Agent 关联的账号配额。它不会统计该 Agent 的 token 消耗或费用。请使用完整的 Agent ID，并且不要把 `--agent` 与 `inspect` 一起使用。

查询会在可用时使用主机的五分钟缓存。添加 `--refresh` 可以绕过缓存。使用 `--host` 或 `--home` [选择一个 daemon](#select-one-daemon)。不支持用量来源的主机会返回一条更新提示。

### 在脚本中使用用量 {#usage-in-scripts}

```bash
ganger usage ls --json
ganger usage inspect <report-id> --json
ganger usage ls --quiet
```

列表的 JSON 始终是一个数组，没有返回报告时为 `[]`。inspect 的 JSON 是一个报告条目。每个条目包含 `id`、`sourceId`、`sourceLabel`、`account`、`fetchedAt` 和一个嵌套的 `report`。访问其数据之前，请先读取 `report.status`：

| 状态          | 字段                                                       |
| ------------- | ---------------------------------------------------------- |
| `available`   | `windows`，以及可选的 `planLabel`、`balances` 和 `details` |
| `unavailable` | `problem`，说明凭据过期、被拒绝或缺少配额                  |
| `error`       | `error`，失败信息                                          |

条目还可能包含 `loginErrors`。结构化输出会保留数值和可选字段。支持标准的 `--format yaml`、`--no-headers` 和 `--no-color` 选项；`--quiet` 输出完整的报告 ID。

查询完成时以状态 `0` 退出，即使个别报告不可用或失败也是如此。连接或请求失败、不支持的主机、未知的报告 ID 以及相互冲突的选择器会以状态 `1` 退出，并把错误写到 stderr。结果为空时，人类可读的输出会显示 **No usage reports returned**；这并不能说明每个来源的账号发现是否都成功了。

## 已连接的主机 {#connected-hosts}

`--host` 选择要管理其已保存连接的 daemon。请用注册项的 `registrationId`，不要用标签。

```sh
ganger --host localhost:6767 host add 'ssh://deploy@build-box' --label build-box --meta team=infra
ganger --host localhost:6767 host ls --json
ganger --host localhost:6767 host inspect hst_123
ganger --host localhost:6767 host update hst_123 --meta team=tools --remove-meta obsolete
ganger --host localhost:6767 host update hst_123 --connection 'ssh://deploy@new-address'
ganger --host localhost:6767 host disable hst_123
ganger --host localhost:6767 host enable hst_123
ganger --host localhost:6767 host rm hst_123
```

`add` 接受 TCP/主机和端口、`ws://`/`wss://`、本地 socket/管道、SSH，以及配对链接。
SSH 连接到已经运行的 daemon。如果该 daemon 需要密码，在 SSH URI 中添加 `?password=...`（已有 `daemonPort` 时使用 `&password=...`）。无法访问的目标仍会保存，并自动重试。
`ls` 包括已禁用和连接失败的主机。`inspect` 包括不含凭据的连接详情和恢复说明。
JSON 输出不会包含连接凭据。

`update --meta` 替换指定的键；`--remove-meta` 删除键。替换连接会保留已固定的 daemon 身份。
只有确认目标已改变后，才应同时使用 `--replace-identity` 和 `--connection`。
`rm` 删除已保存的连接；该主机上的 Agent 和工作区会继续运行。

## Provider 诊断 {#provider-diagnostics}

让 daemon 检查它实际使用的 Provider 环境：

```bash
ganger provider diagnostic claude
ganger provider diagnostic codex --json
ganger --host devbox:6767 provider diagnostic opencode
```

诊断信息包括配置的命令、daemon 的 `PATH` 和 shell、匹配到的二进制文件、解析出的路径、版本、模型数量和 Provider 状态。对于远程 daemon，请使用全局的 `--host` 选项。这与 **设置 → 你的主机 → Providers → 对应 Provider → 诊断** 下显示的诊断相同。

## 运行 Agent {#running-agents}

使用 `ganger run` 启动一个带任务的新 Agent：

```bash
ganger run "implement user authentication"
ganger run --provider codex "refactor the API layer"
ganger run --no-wait "run the focused test suite"
ganger run --output-schema schema.json "name this branch"
ganger run --new-workspace worktree --worktree-mode branch-off --new-branch feature/x --base origin/main "implement feature X"
ganger run --workspace <workspace-id> "review the current diff"
ganger run --output-schema schema.json "extract release notes"
ganger run --output-schema '{"type":"object","properties":{"summary":{"type":"string"}},"required":["summary"]}' "summarize release notes"
```

在人工操作的 shell 中，不带参数的 `ganger run` 会为当前目录创建一个新的本地工作区。使用 `--workspace <id>` 把 Agent 加入一个已有的工作区，或者使用 `--new-workspace local|worktree` 为这次运行显式创建一个单独的工作区。

创建 worktree 时接受 `--worktree-mode branch-off|checkout-branch|checkout-pr`，以及相应的 `--new-branch`/`--base`、`--branch` 或 `--pr-number`/`--forge` 选项。使用 `--worktree-slug` 选择托管目录的 slug。

当一个已有的 Ganger Agent 运行同样的命令时，Ganger 会通过 `GANGER_AGENT_ID` 识别它。如果没有显式指定位置，新的 Agent 会成为它在同一工作区中的子 Agent。`--workspace` 可以把这个子 Agent 放到其他地方，而不改变它的父 Agent。

使用 `--output-schema` 只返回符合 schema 的 JSON 输出。你可以传入 schema 文件路径，或内联的 JSON schema 对象。此模式不能与 `--no-wait` 一起使用。

`ganger run` 默认等待完成。使用 `--no-wait` 可以立即返回，同时让 Agent 继续运行，`ganger send` 也使用同一个参数。

旧的 `run --background` 和 `-d` 别名仍然表示 `--no-wait`。它们已被弃用，不会出现在帮助中，并会向 stderr 输出警告。请在脚本中使用 `--no-wait`。工作区的可见性通过 `workspace create --background` 单独选择；本版本不会改变 `run --background` 的含义。

## 项目 {#projects}

把当前目录注册为项目，然后列出 daemon 知道的项目：

```bash
cd ~/dev/my-app
ganger project create
ganger project ls
```

使用 `ganger project ls` 中的项目 ID 重命名、重置或删除项目：

```bash
ganger project rename <project-id> "My app"
ganger project rename <project-id> --reset
ganger project delete <project-id>
```

`--reset` 恢复由项目目录推导出的名称。删除项目会归档它的活动工作区，并把项目从 Ganger 中移除。它不会删除项目目录。

对于本地 daemon，`ganger project create [path]` 默认使用当前目录，并在 CLI 所在机器上解析相对路径。当你使用全局的 `--host` 选项或 `GANGER_HOST` 时，请提供目标 daemon 能访问的路径：

```bash
ganger --host devbox:6767 project create /srv/repos/api
```

远程 daemon 会在它自己的机器上解释这个路径。项目如何对工作目录和会话分组，见[工作区](workspaces.zh-CN.md)。

## 工作区 {#workspaces}

如果你想在启动 Agent 之前先准备好文件，可以单独创建工作区：

```bash
ganger workspace create --isolation local --path ~/dev/my-app --title main

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode branch-off \
  --new-branch feature/auth \
  --worktree-slug feature-auth \
  --base origin/main

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-branch \
  --branch feature/existing \
  --worktree-slug existing-copy

ganger workspace create \
  --isolation worktree \
  --path ~/dev/my-app \
  --mode checkout-pr \
  --pr-number 2186
```

添加 `--background` 可以把工作区从默认的发现结果中隐藏。它的 Agent 和终端保留普通的历史记录、持久化、钩子和重启恢复。`--no-background` 显式覆盖从调用方工作区继承的设置；省略时，由 Ganger Agent 运行则继承，在人工操作的 shell 中默认为 false。可见性只能在创建时设置。

```bash
ganger workspace create --isolation local --background --path /path/to/repo
ganger run --workspace <workspace-id> --no-wait "review the checkout flow"
```

无论在列表中是否可见，都可以通过确切的工作区 ID 和 Agent ID 访问它们。

然后列出、使用、重命名或归档它：

```bash
ganger workspace ls
ganger workspace ls --background               # Also include background workspaces
ganger run --workspace <workspace-id> "implement authentication"
ganger workspace rename <workspace-id> "Auth rework"
ganger workspace rename <workspace-id> --reset   # back to the branch or directory name
ganger workspace archive <workspace-id>
```

在 Agent 会话中，`GANGER_WORKSPACE_ID` 保存该 Agent 自己的工作区 ID。即使其他工作区共享同一个目录，Agent 也可以运行 `ganger workspace rename "$GANGER_WORKSPACE_ID" "Auth rework"` 或 `ganger workspace archive "$GANGER_WORKSPACE_ID"`。

当 Ganger 无法从源检出推断代码托管平台时，为 PR 检出添加 `--forge <name>`。setup 钩子和服务见 [Git worktree](worktrees/index.zh-CN.md)。

## 终端 {#terminals}

当多个工作区共享同一个目录时，请使用工作区 ID：

```bash
ganger terminal create --workspace <workspace-id> --name Development
ganger terminal ls --workspace <workspace-id> --json
ganger terminal send-keys <terminal-id> -l "echo ready"
ganger terminal send-keys <terminal-id> Enter
ganger terminal capture <terminal-id>
ganger terminal kill <terminal-id>
```

创建时默认使用工作区目录。添加 `--cwd <absolute-path>` 可以修改进程目录，同时仍由该工作区拥有。未知或已归档的工作区 ID 会失败。

不带 `--workspace` 时，创建会打开 `--cwd` 或当前目录对应的项目，并复用其中最早的活动工作区。不带 `--workspace` 的列表会按 `--cwd` 或当前目录过滤，可能包含多个工作区。`ls --all` 列出主机上的所有终端，不能与目录或工作区过滤条件一起使用。

创建和列表的结果包含 `id`、`name`、`cwd` 和 `workspaceId`。使用 `--json` 获得结构化输出，使用全局的 `--host` 选项指定另一个 daemon。这些命令需要一个支持[工作区终端 API](sdk/reference.zh-CN.md#clientterminals) 的主机；较旧的主机会返回一条更新提示。

## 工作区脚本 {#workspace-scripts}

列出、启动和停止在工作区的 `ganger.json` 中配置的脚本：

```bash
ganger script ls
ganger script start web
ganger script stop web
```

Ganger 默认选择目录为当前目录的工作区。传入 `--cwd <path>` 选择另一个目录，当一个目录有多个工作区时传入 `--workspace <workspace-id>`。使用全局的 `--host` 选项指定另一个 daemon。这些命令也接受 `--json` 等标准输出选项。

输出包含每个脚本的生命周期和受监管的终端 ID。服务还包含它们分配到的端口、代理 URL 和健康状态。`ganger.json` 的配置见 [Git worktree](worktrees/index.zh-CN.md#scripts-and-services)。

## 插件 {#plugins}

> **信任你添加的每一个插件**。`ganger plugin add` 和 `ganger plugin install` 的含义是“我信任这个代码库”。插件的服务端代码和 Git 准备命令在 daemon 主机上以 daemon 用户的权限运行，没有沙盒；客户端贡献在 Ganger 内部运行。依赖和将来的更新也是这个决定的一部分。使用全局的 `--host` 选项时，命令在远程 daemon 主机上运行。

在 daemon 上创建和管理受信任的插件：

```bash
ganger plugin init ./plugin
ganger plugin install ./plugin
ganger plugin add owner/slug
ganger plugin add git:owner/repository
ganger plugin add https://gitlab.com/group/repository.git --ref main
ganger plugin add git:owner/monorepo:plugins/review
ganger plugin ls [id]
ganger plugin update my-plugin
ganger plugin update --all
ganger plugin reload my-plugin
ganger plugin logs my-plugin
ganger plugin disable my-plugin
ganger plugin enable my-plugin
ganger plugin remove my-plugin
```

`ganger plugin reload <id>` 报告重新加载本身的结果：在 daemon 停止并启动插件期间，无论耗时多久，它都会等待，并且会排在 daemon 的其他插件工作之后。取消命令或丢失连接不会停止 daemon 的工作，也没有任何列表或日志条目能确定被取消的重新加载做了什么——这些中间状态见[插件参考](plugins/reference.zh-CN.md)。再次运行重新加载才能得到结果：它会等待尚未完成的那一次，然后再停止并启动插件一次。

不带前缀的 `owner/slug` 会从你通过 `GANGER_PLUGIN_REGISTRY` 配置的注册表安装经过审查的展示项；未设置注册表时会被拒绝。GitHub 源码使用 `git:owner/repository`，本地目录使用 `./plugin`。对于 monorepo 中的插件，追加 `:<directory>`。

`ganger plugin ls [id]` 不会联系远程。`ganger plugin logs <id>` 返回插件最近的 daemon 端 stdout 和 stderr。添加 `--json` 获得结构化条目，或运行 `ganger --host <target> plugin logs <id>` 查看另一个 daemon。安装、信任、生命周期和日志保留行为见[插件参考](plugins/reference.zh-CN.md)。

## 列出 Agent {#listing-agents}

```bash
ganger ls                    # Non-archived agents in active workspaces
ganger ls -a                 # Also include archived and background agents, with a BACKGROUND column
ganger ls -g                 # Non-archived agents across all workspaces
ganger ls -a -g --json       # All agents, including archived, as JSON
ganger ls --background       # Also include background agents and agents in background workspaces
```

## 流式输出 {#streaming-output}

使用 `ganger attach` 实时查看 Agent 的输出流：

```bash
ganger attach abc123   # Attach to agent (Ctrl+C to detach)
```

Agent ID 可以缩写，只要 `abc` 没有歧义就可以使用。

## 发送消息 {#sending-messages}

向正在运行或空闲的 Agent 发送后续任务：

使用 `ganger ls` 中接收方的 Agent ID，或者[从 Agent 的标签页复制](orchestration-workflows.zh-CN.md#send-a-prompt-to-another-agent)。

```bash
ganger send <id> "now run the tests"
ganger send <id> --image screenshot.png "what's wrong here?"
ganger send <id> --no-wait "run this task"
ganger send <id> --behavior interrupt "stop and do this instead"
```

由 Agent 发起的发送（设置了 `GANGER_AGENT_ID`）默认引导正在进行的轮次。其他发送默认中断它。使用 `--behavior steer` 或 `--behavior interrupt` 覆盖默认行为。引导使用与客户端相同的后备方式：如果无法引导，正在进行的轮次会被中断并替换。

## 查看日志 {#viewing-logs}

```bash
ganger logs <id>                  # Full timeline
ganger logs <id> -f               # Follow (streaming)
ganger logs <id> --tail 10        # Last 10 entries
ganger logs <id> --filter tools   # Only tool calls
```

## 等待 Agent {#waiting-for-agents}

阻塞直到 Agent 完成当前任务：

```bash
ganger wait <id>
ganger wait <id> --timeout 60   # 60 second timeout
```

适用于脚本中，或一个 Agent 需要等待另一个 Agent 的情况。

## 定时任务 {#schedules}

按 cron 定时任务运行 Agent。CLI 也接受简单的节奏预设，并把它们编译为 cron。完整参考见[在 CLI 中使用定时任务](schedules-cli.zh-CN.md)。

```bash
ganger schedule create --every 30m --cwd ~/dev/my-app "Continue the refactor and leave a note."
ganger schedule ls
ganger schedule pause <id>
```

## 权限 {#permissions}

Agent 在执行某些操作时可能会请求权限。在 CLI 中管理这些请求：

```bash
ganger permit ls                # List pending requests
ganger permit allow <id>        # Allow all pending for agent
ganger permit deny <id> --all   # Deny all pending
```

## Agent 模式 {#agent-modes}

修改 Agent 的运行模式（因 Provider 而异）：

```bash
ganger agent mode <id> --list   # Show available modes
ganger agent mode <id> bypass   # Set bypass mode
ganger agent mode <id> plan     # Set plan mode
ganger agent detach <id>        # Make a subagent top-level
```

解除父子关系是一个显式的生命周期操作，而不是创建时的参数。Agent 会继续运行；只有它与父 Agent 的关系发生变化。

## 管理 daemon {#daemon-management}

定义一次实例，然后启动它保存的配置：

```bash
ganger daemon config set daemon.listen 127.0.0.1:6799 --home ~/ganger-test
ganger daemon start --home ~/ganger-test
ganger project ls --home ~/ganger-test
ganger daemon restart --home ~/ganger-test
ganger daemon stop --home ~/ganger-test
```

`start` 在后台运行，并报告实际的监听地址和进程管理器的 PID。它只接受主目录选择和 `--timeout <seconds>`（默认 600）。如果等待超时，进程管理器仍会继续运行：请使用输出的状态、日志和停止说明。worker 在就绪之前退出会导致启动失败。

`restart` 请求现有的进程管理器替换 worker。它会重新读取文件，并保留进程管理器原始的环境变量和参数。成功表示已有另一个 worker 就绪，对于主目录目标还会跟随已变更的地址。它从不启动已停止的 daemon，也不会刷新进程管理器的二进制文件。超时时会报告请求是否已被确认；它无法证明重连失败的原因。

`stop --home` 会等待该本地进程管理器退出。在 POSIX 上，它向进程管理器发送信号，不联系任何 TCP 端点。在 Windows 上，它使用已就绪 daemon 的关闭 RPC；未绑定的实例需要显式的 `--force`。`--force` 允许在正常关闭超时（默认 15 秒）后强制清理进程树。`stop --host` 只报告 **shutdown requested**；不会验证远程进程是否退出。在捕获的进程管理器退出后，服务管理器可能会启动另一个实例。

`status` 分别显示本地进程管理器的状态、它发布的端点、配置的地址和 RPC 可达性。已停止的主目录从不会在其配置的地址上被探测。未绑定但仍在运行的进程管理器显示为 **not ready**。如果经过身份验证的本地连接仍然打开，但状态详情超时，结果仍为 `reachable`，并附带一条说明详情不可用的备注。worker 和 Provider 字段会被省略。显式的 `--host` 查询在其状态请求失败时仍然会失败。

`reload` 校验文件、应用运行时安全的更改，并报告 `appliedPaths`、`restartRequiredPaths` 和 `overrideControlledPaths`。它从不会隐式重启。使用 `--json` 或 `--format yaml` 获得结构化结果。缺少这项能力的较旧主机会报告需要更新。

根级别名 `start`、`status`、`restart`、`reload` 和 `pair` 与 `daemon` 下的命令相同。根级的 `run` 和 `stop` 仍然是 Agent 操作。

### 前台部署与迁移 {#foreground-deployments-and-migration}

在前台部署命令中使用环境变量覆盖：

```bash
GANGER_LISTEN=127.0.0.1:6799 ganger daemon run --home ~/ganger-test
```

它会一直保持附着，直到进程管理器退出或你取消，没有就绪超时。worker 重启会保留这些启动输入。要修改它们，请停止并重新启动部署。如果主目录中已经有一个运行中的进程管理器，`run` 会返回 `already_running`，而不会接管或启动前台进程。

托管的 `start` 会忽略继承来的 daemon 设置覆盖项，包括 `PORT`、`GANGER_LISTEN`、语音和 Web UI 设置。它会保留 Provider 凭据以及可执行文件/运行时控制项。`start --foreground` 已被移除；请使用 `daemon run`。以前的 start/restart 配置参数，例如 `--port` 和 `--web-ui`，会在产生任何副作用之前失败，并给出相应的 `config set` 迁移方式。见[配置编辑](configuration.zh-CN.md#apply-changes)。

### 选择一个 daemon {#select-one-daemon}

每个连接 daemon 的 CLI 命令都接受全局的 `--home` 或 `--host`，放在命令之前或之后均可。主目录选择本地进程管理器发布的端点；主机选择一个显式的端点。不存在退回到配置地址或默认端口的行为。

| 选择器                                   | 结果                                 |
| ---------------------------------------- | ------------------------------------ |
| `--home`                                 | 该本地主目录，覆盖两个环境变量选择器 |
| `--host`                                 | 该端点，覆盖两个环境变量选择器       |
| 同时提供两个参数，或重复且相互冲突的参数 | `TARGET_AMBIGUOUS`                   |
| 只有 `GANGER_HOME` 或只有 `GANGER_HOST`    | 对应的目标                           |
| 两个环境变量选择器都存在，且没有参数     | `TARGET_AMBIGUOUS`                   |
| 都没有                                   | 默认的本地主目录 `~/.ganger`          |

仅限本地的 `start`、`daemon run`、`config`、`onboard` 和 `set-password` 会拒绝显式的 `--host`，并忽略 `GANGER_HOST`。端点操作保留 TCP、Unix 套接字、Windows 管道、SSH 和配对信息等传输方式。在宿主机上控制容器的 CLI 需要 `--host` 或 `GANGER_HOST`。

## 连接远程 daemon {#connecting-to-a-remote-daemon}

全局的 `--host` 选项接受本地目标（`host:port`、Unix 套接字或 Windows 管道）、SSH URI，或配对链接，即移动应用在扫码配对时使用的同一个 `http://<this PC>:<port>/#offer=...` 链接。使用配对链接时，CLI 会通过加密通道直接连接到该 daemon，并固定到链接中的 daemon 密钥。daemon 只通过这条通道响应其他机器。

从你要控制的 daemon 获取配对链接：

```bash
ganger daemon pair                 # prints the QR and link
ganger daemon pair --home-network  # listen on the home network first (restart to apply)
ganger daemon pair --json          # structured output; never prompts
```

当 daemon 只在本机监听时，没有可配对的内容，`pair` 会返回 `THIS_PC_ONLY` 错误。运行 `ganger daemon pair --home-network`，或把 `daemon.listen` 设置为你的 VPN 地址，然后重启 daemon。对于已停止的主目录，配对会被标记为离线，输出中会包含一条启动说明。见[连接](connectivity.zh-CN.md)和[安全](security.zh-CN.md)。

在同一网络或 VPN 中的另一台机器上使用它：

```bash
ganger --host 'http://192.168.1.10:6767/#offer=eyJ2IjozLC...' ls
ganger --host "$OFFER_URL" run "fix the failing tests"
```

你也可以通过 `GANGER_HOST` 设置一次，而不必在每条命令中传入 `--host`。显式的参数会覆盖环境变量。

## 多 Agent 工作流 {#multi-agent-workflows}

CLI 的设计初衷之一就是供 Agent 自己使用。你可以让一个 Agent 启动子 Agent 来并行工作：

```bash
# Agent A spawns Agent B and waits for it
agent_id=$(ganger run --no-wait --quiet --title api-agent "implement the API")
ganger wait "$agent_id"
ganger logs "$agent_id" --tail 5
```

由于 Agent A 的 ID 存在于环境变量中，除非指定了 `--workspace`，Agent B 会作为它的子 Agent 创建在同一个工作区中。

简单的实现加验证循环：

```bash
# Requires jq
while true; do
  ganger run --provider codex "make the tests pass" >/dev/null

  verdict=$(ganger run --provider claude --output-schema '{"type":"object","properties":{"criteria_met":{"type":"boolean"}},"required":["criteria_met"],"additionalProperties":false}' "ensure tests all pass")
  if echo "$verdict" | jq -e '.criteria_met == true' >/dev/null; then
    echo "criteria met"
    break
  fi
done
```

这种模式支持分层的任务分解：一个主导 Agent 可以拆分工作、委派给专门的 Agent，并汇总结果。

## 输出格式 {#output-formats}

大多数命令都支持多种输出格式，便于编写脚本：

```bash
ganger ls --json                # JSON output
ganger ls --format yaml         # YAML output
ganger ls -q                    # IDs only (quiet)
```

## 全局选项 {#global-options}

- `--host <target>`，连接另一个 daemon（`host:port`、Unix 套接字、SSH URI，或 `http://<this PC>:<port>/#offer=...` 配对链接）。见[连接远程 daemon](#connecting-to-a-remote-daemon)。
- `--json`，JSON 输出
- `-q, --quiet`，最少的输出
- `--no-color`，禁用颜色
