# Daemon permissions

The daemon authorizes principals with semantic permissions. RPC names and protocol namespaces are not authority.

## Model

```text
principal -> grants
    |
    +-- authenticated by a device or service credential
    `-- opens a session with equal or narrower authority
```

A principal is the durable identity the daemon authorizes. A credential proves that a device or service represents it. Keep them separate so you can rotate credentials, attach more than one device, and revoke one device without inventing daemon user accounts.

A pairing invitation is neither. It is an expiring, single-use exchange that creates a principal and credential with the permissions selected by its issuer.

## Permissions

| Permission          | Authority                                                                  |
| ------------------- | -------------------------------------------------------------------------- |
| `daemon.read`       | Daemon status, diagnostics, configuration, and provider information        |
| `daemon.manage`     | Restart, update, configuration changes, providers, skills, and plugins     |
| `tunnel.manage`     | Connected hosts and service tunnel relationships                           |
| `access.manage`     | Pairing invitations, principals, credentials, grants, and revocation       |
| `workspace.read`    | Projects, workspaces, agents, timelines, files, diffs, and terminal output |
| `workspace.write`   | Prompts, agent control, files, terminals, git operations, and scripts      |
| `workspace.manage`  | Create, rename, archive, and remove projects and workspaces                |
| `automation.manage` | Schedules, heartbeats, and loops                                           |

Agents and terminals use workspace authority. Both can execute code and mutate the workspace, so separate write permissions would claim an isolation boundary the daemon cannot enforce.

Connected-host management uses `tunnel.manage`; source-owned connection and metadata replacement
requires the producer or `access.manage`. Routed operations retain both caller and link authority,
see [Connected hosts](connected-hosts.md#ownership-and-authority).

Owner, operator, and viewer are UI presets expanded into explicit permissions. Do not persist them as roles. Adding a permission must not silently widen an existing principal.

Permissions are additive allows. Missing authority denies the operation. Do not add deny precedence.

## Agents and the user

An agent in the sandbox reaches the daemon through its own Unix socket, `runtime/daemon-agents.sock`, and works with the owner's authority. Two things are held back on that connection, because they would let an agent widen its own network or decide for the user:

- The operations in `USER_ONLY` (`authorization/operation-permissions.ts`): changing the Network list or device access, planning, pausing or stopping jobs for the user, and opening a route to another host, which could not tell the agent from the user.
- Answering the daemon's own questions. When the proxy refuses an address that is on neither side of the list, `AgentManager.askUser` puts a permission request in the agent's chat. It never reaches the permission policy, and only a connection of the user's or a [linked phone](linked-phone.md) can answer it: agents, the MCP tools and plugins are refused.

The daemon knows an agent by the socket it comes in on, not by what it says, so the proxy never connects to the daemon's own port. Where there is no sandbox, agents use the same port as the user and can't be told apart, and the Network page says blocking is off.

Each agent's proxy credentials carry a proof made for it, so a request can't name another agent by its ID alone. Agents run as the same user and can read each other's environment, so the proof is not a boundary between them.

## Resources

Permissions are daemon-wide today. Future grants may select workspaces or agents, but operation classification remains inside the authorization module:

```ts
type Grant = {
  permission: Permission;
  resource: { kind: "daemon" } | { kind: "workspace"; ids: string[] };
};
```

A delegating principal can grant only authority it already possesses. A session may attenuate its principal's grants but cannot widen them.

Workspace-scoped grants require every resource-bearing operation and outbound observation to enforce the same workspace boundary. File preview currently accepts any daemon-readable regular file, so it must gain resource enforcement before workspace-specific access ships.
