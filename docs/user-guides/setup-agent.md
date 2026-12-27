# Set Up Your Coding Agent

`e2ectl setup agent` teaches your coding agent to work with E2E, so that you can ask for things in plain
words: "serve this model on a GPU", or "what am I paying for?".

```bash
e2ectl setup agent
```

It lists the agents it finds, shows what it will change, and asks before it changes anything. Start a new
session in your agent afterwards. `e2ectl configure` offers the same thing at the end, the first time. Run it again after you update `e2ectl`, to update the skill too.

## What it adds

- **The `use-e2e-cloud` skill**: instructions for using `e2ectl` on TIR and MyAccount. It comes with this
  version of `e2ectl`, so its commands match.
- **Two MCP servers**: `e2e-docs` searches the E2E docs, and `e2e-pricing` looks up list prices. They need no
  sign-in and cannot see your account.

It never reads or shares your E2E key, and it does not change what your agent may do without asking you.

| Agent              | `--agent`     | Skill goes to                    | MCP servers go to                       |
| ------------------ | ------------- | -------------------------------- | --------------------------------------- |
| Claude Code        | `claude-code` | `~/.claude/skills/use-e2e-cloud` | `claude mcp add`, for all your projects |
| Codex              | `codex`       | `~/.agents/skills/use-e2e-cloud` | `codex mcp add`                         |
| Cursor             | `cursor`      | `~/.agents/skills/use-e2e-cloud` | `~/.cursor/mcp.json`                    |
| OpenCode           | `opencode`    | `~/.agents/skills/use-e2e-cloud` | `opencode mcp add`                      |
| GitHub Copilot CLI | `copilot`     | `~/.agents/skills/use-e2e-cloud` | `copilot mcp add`                       |
| Antigravity        | `antigravity` | `~/.agents/skills/use-e2e-cloud` | `~/.gemini/config/mcp_config.json`      |

`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `COPILOT_HOME` and `XDG_CONFIG_HOME` are followed when they are set.

## Options

| To                                | Run                                                  |
| --------------------------------- | ---------------------------------------------------- |
| See what would change             | `e2ectl setup agent --dry-run`                       |
| See what is installed             | `e2ectl setup agent --status`                        |
| Choose the agents, without asking | `e2ectl setup agent --agent claude-code codex --yes` |
| Add only the skill                | `e2ectl setup agent --no-mcp`                        |
| Take everything out               | `e2ectl setup agent --remove`                        |

In a script, or with `--json`, add `--yes`: nobody is there to answer.

## Good to know

- Copies of the skill that are replaced or removed go to `~/.e2e/backups`, with a dated folder for each
  run. So do the settings files it edits itself. Delete them when you like.
- Older installers put the skill in other folders. Those copies are moved to the backups as well, because
  agents would keep reading them.
- If you already have an MCP server named `e2e-docs` or `e2e-pricing` at another address, it is left alone.
- If one agent fails, the others are still set up. The command then exits 1 and names what failed.
