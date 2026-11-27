# MCP server prerequisites

Installing an MCP server from TycoonAgents registers it, but several servers also need steps outside TycoonAgents: a CLI to install, a sign-in, a one-time first run, or an app that must already be running. Until those are done the server fails at session start, and Claude Code shows only a generic error such as "Connection closed" or "connection timed out".

To see what is missing on your machine, run **TycoonAgents: Check MCP Server Setup** from the VS Code command palette (`tycoonagents.checkMcpSetup`). It checks every catalog server registered in the project, prints a report to the "TycoonAgents MCP Setup" output channel, and writes `.claude/tycoon/mcp-preflight.json` in the project. Installing a server from the catalog also runs the same check and warns about the first missing step, with a "Copy fix command" action. The standalone host does not run this check.

## What each server needs

"Auto" means the check can detect it (command on PATH, login status, open port, file present). "Manual" means the check cannot tell, so it lists the step as a reminder.

| Server | Needs outside TycoonAgents | Command or step | Check |
| --- | --- | --- | --- |
| github | Browser sign-in to GitHub | Complete the sign-in on first use, or run `/mcp` in Claude Code and authenticate | Manual |
| filesystem | Node.js 18+ (provides `npx`) | Install from https://nodejs.org. Edit the path arg in `.mcp.json` to the directory to expose | Auto (`npx`) |
| playwright | Node.js 18+ (provides `npx`) | Install from https://nodejs.org | Auto (`npx`) |
| context7 | Nothing | An API key is optional; if you add one, set it from an environment variable in your own `.mcp.json` and never commit it | None needed |
| sequential-thinking | Node.js 18+ (provides `npx`) | Install from https://nodejs.org | Auto (`npx`) |
| roblox-studio | Roblox Studio with its MCP launcher, and the Studio MCP server turned on | Install or update Roblox Studio, then in Studio open Assistant > Manage MCP Servers, turn on "Enable Studio as MCP server", and restart Studio | Launcher file: auto. Server enabled: manual |
| unity-ai-assistant | Unity 6000.0+ with the `com.unity.ai.assistant` package, and its MCP server running | Install the package, open the Editor once so it installs the relay. Then open Edit > Project Settings > AI > Unity MCP Server, confirm it shows Running, and accept the first connection | Relay file: auto. Server running: manual |
| uefn-bridge | Node.js 18+, and Trashbyrd's Power Tools (which TycoonAgents never installs) | Install Power Tools (see its INSTALL.md), then click Enable MCP and confirm the command shown | Node: auto. Power Tools: manual |
| unreal-engine-mcp | Unreal Editor 5.8+ with its MCP server running | Open the project in the editor, enable the "Unreal MCP" and "All Toolsets" plugins, and turn on Auto Start Server in Editor Preferences | Auto (port 127.0.0.1:8000) |
| blender | `uv`, the Blender MCP package pre-built, and Blender 5.1+ with the official MCP add-on server started | See the Fresh Windows machine checklist below | `uvx`, port 9876 and pre-build: auto |
| codex | Node.js 18+, the Codex CLI, a Codex sign-in, and one interactive run in the project folder | `npm install -g @openai/codex`, then `codex login`, then run `codex` once in the project folder and accept the folder-trust prompt and the Windows sandbox setup | CLI and sign-in: auto. First run: manual |
| codex-write | Same as codex | Same as codex | CLI and sign-in: auto. First run: manual |
| claude-cli | Node.js 18+, the Claude CLI, and a Claude CLI sign-in | `npm install -g @anthropic-ai/claude-code`, then run `claude` once in a terminal and sign in with `/login` | CLI: auto. Sign-in: manual |
| tycoon | Node.js 18+ | Install from https://nodejs.org. The dispatcher uses the other bridge servers configured in the project, so those must stay configured | Auto (`node`) |
| dart | Dart SDK 3.9+ on PATH | Install the Dart SDK or Flutter: https://dart.dev/get-dart | Auto (`dart`) |
| gemini | Node.js 18+ and the Antigravity CLI (`agy`) | Install the Antigravity CLI, set `TYCOON_AGY_PATH` to it, or set `GEMINI_MCP_BACKEND=gemini` to use the Gemini CLI instead | Auto (`node`, `npx`, `agy`) |
| openai-compatible | Node.js 18+ | Install from https://nodejs.org. Point the server at an endpoint that exposes `/v1/chat/completions` | Auto (`node`) |
| supabase | Browser OAuth sign-in | Sign in on first use, or run `/mcp` in Claude Code and authenticate | Manual |
| sentry | Browser sign-in to Sentry | Complete the sign-in on first connection, or run `/mcp` and authenticate | Manual |
| stripe | Stripe authentication | Run `/mcp` in Claude Code and authenticate Stripe | Manual |
| figma | Figma authentication | Run `/mcp` in Claude Code, select figma, and choose Authenticate | Manual |

Servers that are started from the Agents screen (codex, codex-write, claude-cli, tycoon, gemini, openai-compatible) are set up there; the prerequisites above still apply.

## Fresh Windows machine: Codex and Blender

Do these in order. This is the sequence that worked on a clean Windows 10 profile.

1. Install Node/npm and `uv` if they are not already installed.
2. `npm install -g @openai/codex`
3. `codex login` (opens a browser sign-in).
4. Run `codex` once in the project folder. Accept "trust this folder" and the Windows sandbox setup (it may raise a UAC prompt), then exit.
5. Pre-build the Blender MCP package:
   ```
   uvx --from "git+https://projects.blender.org/lab/blender_mcp.git@v1.0.3#subdirectory=mcp" python -c "print('ok')"
   ```
6. Open Blender and start the add-on server on port 9876. Opening Blender alone is not enough.
7. Reconnect both servers with `/mcp`, or start a new session.

## Troubleshooting

"Connection closed" on `codex` or `codex-write`: the Codex CLI is not installed or not found. If the CLI is missing, the server now connects and every call returns the setup steps (install, `codex login`, run `codex` once in the project folder, reconnect with `/mcp`). If you still see "Connection closed", run the check command and follow the missing step, then reconnect with `/mcp`.

"MCP server blender connection timed out after 30000ms": the first start of the Blender server downloads and builds the package, which takes longer than Claude Code's 30-second connect timeout. Run the pre-build command from step 5 above once, then reconnect with `/mcp`. If it still times out, confirm Blender is open and the add-on server is started on port 9876.

Codex writes fail with "rejected: blocked by policy": Codex connected but runs as if read-only. On a fresh Windows profile the project folder is not trusted and the Windows sandbox is not set up until `codex` has been run interactively. Run `codex` once in the project folder, accept the trust and sandbox prompts, exit, and reconnect with `/mcp`.

Background: `docs/MCP-SETUP-GAPS-BLENDER-CODEX-2026-11-27.md`.
