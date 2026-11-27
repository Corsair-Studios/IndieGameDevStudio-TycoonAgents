# Field report: the `blender` and `codex-write` MCP servers needed manual setup outside TycoonAgents

**Source:** a user of TycoonAgents (game project, Windows 10 Pro, Claude Code VS Code extension), 2026-11-26/27
**Environment:** Blender 5.3 with the Blender MCP add-on listening on 127.0.0.1:9876; the project had just been moved to this machine, so the tools ran under a fresh user profile
**Severity:** Medium; both servers failed at session start, nothing was lost
**Status:** Manual fixes found and verified by the user. Installer behavior on these paths is unknown from the session.

---

## Summary

TycoonAgents' tooling gave the impression that its own install was all that was needed. In practice both servers failed at session start, and each needed manual steps outside TycoonAgents. `codex-write` needed an npm global install of the Codex CLI, a login, and a one-time interactive `codex` run. `blender` needed a manual `uvx` pre-build so the first connection would not time out. Nothing visible told the user which step was missing; Claude Code reported only a generic connection error.

Relation to the earlier note: `ARTIST-RELAY-CODEX-INSTALL-GAP-2026-11-17.md` covers launcher and registration faults on another project. The Codex CLI being absent was a different cause. This report is a second, separate way the artist relay failed to start: on a fresh machine on 2026-11-26/27 the launcher and registration were in place but the Codex CLI was missing. Whether the installer checks for or installs the Codex CLI on this path is unknown from this session.

## 1. codex-write (used by the `artist` relay agent)

### 1a. Codex CLI not installed

Symptom at session start:

```
codex-write (CONNECTION_CLOSED): "Connection closed"
```

Registered entry in `~/.claude.json`, as found: command `node`, args `C:/Users/User/.tycoonagents/bin/codex-mcp-launcher.cjs`, then `-c model="gpt-6.1-sol"`, `-c model_reasoning_effort="low"`, `-c approval_policy="never"`, `-c sandbox_mode="workspace-write"`.

Cause: the launcher was installed and registered, but the Codex CLI was not on the machine. In a shell, `codex` gave `codex: command not found`. The launcher looks on PATH, in `AppData\Roaming\npm`, `~/.codex/bin`, `~/.local/bin`, and in a VS Code ChatGPT/Codex extension. It found none and exited. Claude Code shows that only as "Connection closed", with no reason.

Manual fix, outside TycoonAgents:

```
npm install -g @openai/codex
codex login
```

`codex login` opens a browser sign-in. Then reconnect with `/mcp`. Installing the VS Code ChatGPT/Codex extension would also satisfy the launcher's lookup.

### 1b. Connected, but could not write files

After connecting, the first image-generation task could not write files. Codex reported its command/patch as `rejected: blocked by policy`, effectively a read-only sandbox.

Cause: on a fresh Windows profile Codex had never been run interactively, so the project folder was not trusted and the Windows sandbox was not set up. The launcher's `sandbox_mode="workspace-write"` override did not take effect by itself.

Manual fix: run `codex` once in a terminal in the project folder, accept "trust this folder", accept the Windows sandbox setup prompt (it may raise a UAC prompt), exit, then reconnect with `/mcp`.

Afterwards `~/.codex/config.toml` held the project as trusted and a `[windows]` section with `sandbox = "elevated"`. The exact lines were not captured, so treat this as approximate.

## 2. blender

Symptom at session start:

```
blender (CONNECT_TIMEOUT): MCP server blender connection timed out after 30000ms
```

Blender itself was healthy: `blender.exe` was listening on 127.0.0.1:9876. A probe of `::1:9876` (IPv6) was refused and IPv4 worked.

Registered entry (no env block found):

```
uvx --from git+https://projects.blender.org/lab/blender_mcp.git@v1.0.3#subdirectory=mcp blender-mcp
```

Cause (inferred from behavior, not confirmed by a log): on first start `uvx` clones and builds the package from git. That took longer than Claude Code's 30-second MCP connect timeout, so the first connection always times out on a cold cache.

Manual fix, outside TycoonAgents: warm the uv cache once by hand, then reconnect with `/mcp` or restart the session.

```
uvx --from "git+https://projects.blender.org/lab/blender_mcp.git@v1.0.3#subdirectory=mcp" python -c "print('ok')"
```

The assistant could not run this itself. Claude Code's auto-mode permission classifier blocked the command, so the user ran it.

Also easy to miss: Blender must be open and the add-on's server must be started. Opening Blender alone is not enough.

## 3. Smaller relay observations (artist agent relaying to Codex)

- The Codex call has a 600-second limit (`timed out after 600000ms`). A request for 8 images in one call timed out; 4 to 7 images per call completed. Briefs had to be split.
- The relay must pass the project root as cwd. When the session's working directory had drifted into a subfolder, output landed in the wrong place.
- The relay agent's own instructions and the orchestrator's brief disagree about the `sandbox` argument. Across about a dozen relay runs, some agents reported "the relay rules say not to pass sandbox" and omitted it, and others passed `workspace-write` as briefed. Both worked once the trust and sandbox setup in 1b was done, but the inconsistency shows up in every report.
- If relay wording ("use the codex MCP tool...") is included in the text sent to Codex, Codex tries to run `codex-write` as a shell command. Only the inner brief should be forwarded.
- Relay agents cannot run shell commands, so they cannot confirm files on disk. Several reports said "not verified on disk".
- The roster listed the `blender` specialist's model differently from what ran. The owner expected Opus; the agent showed as running Sonnet until the orchestrator overrode the model per launch. This is an observation to check, not a confirmed defect.

## Suggested fixes (suggestions from the user's side)

- Add a preflight check to the installer or "ready test" for each registered MCP server's real dependency. For Codex: is `codex` resolvable and logged in. For Blender: is `uvx` present and the blender_mcp package already built, and is the add-on server reachable on 127.0.0.1:9876. Report the exact missing step and its command.
- Have the Codex launcher write a clear message to stderr, or return an MCP error, that names the missing CLI and the install command, instead of exiting silently.
- Document or automate the one-time interactive `codex` run for folder trust and Windows sandbox setup, since `sandbox_mode="workspace-write"` alone did not grant writes on a fresh Windows profile.
- Pre-build the Blender MCP package at install time (the `uvx` command above), or raise the connect timeout for that server, so the first connection does not time out.
- State plainly in onboarding which steps happen outside TycoonAgents: the npm global install, `codex login`, the `uvx` pre-build, and starting the Blender add-on server.
- Reconcile the relay agent's rule about the `sandbox` argument with what orchestrators are told to pass.

## Checklist that worked

Ordered steps for a fresh Windows machine:

1. Install Node/npm and `uv` if absent.
2. `npm install -g @openai/codex`
3. `codex login`
4. Run `codex` once in the project folder; accept "trust this folder" and the Windows sandbox setup, then exit.
5. Run the `uvx` pre-build:
   ```
   uvx --from "git+https://projects.blender.org/lab/blender_mcp.git@v1.0.3#subdirectory=mcp" python -c "print('ok')"
   ```
6. Open Blender and start the add-on server on port 9876.
7. Reconnect both servers with `/mcp`.
