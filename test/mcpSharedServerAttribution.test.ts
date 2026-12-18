/*
 * p114-t5: several agents sharing one MCP server (codex-write). The PostToolUseFailure hook must attribute
 * a failure to the calling agent (payload.agent_type), and never name a guessed agent when the caller is unknown.
 * Drives the real hook as a child process. TYCOON_TEST_HOOK_PATH may point at another copy of the hook
 * (used to prove these tests fail against the pre-change hook).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = process.cwd();
const HOOK = process.env.TYCOON_TEST_HOOK_PATH || join(REPO, "hooks", "tycoon-claude-hook.cjs");

function agentMd(model: string): string {
  return `---\nmodel: sonnet\nbackend:\n  vendor: openai\n  transport: mcp\n  mcpServer: codex-write\n  model: ${model}\n  costModelClass: subscription\n---\n`;
}

function run(agents: Record<string, { model: string; fallback: unknown[] }>, agentType: string | null): string {
  const root = mkdtempSync(join(tmpdir(), "tycoon-shared-mcp-"));
  const hd = mkdtempSync(join(tmpdir(), "tycoon-shared-mcp-hook-"));
  try {
    mkdirSync(join(root, ".claude", "tycoon"), { recursive: true });
    mkdirSync(join(root, ".claude", "agents"), { recursive: true });
    const resolved: Record<string, unknown> = {};
    for (const [id, a] of Object.entries(agents)) {
      writeFileSync(join(root, ".claude", "agents", `${id}.md`), agentMd(a.model), "utf8");
      resolved[id] = { fallback: a.fallback, useDefaultFallback: false };
    }
    writeFileSync(join(root, ".claude", "tycoon", "routing.resolved.json"), JSON.stringify({ agents: resolved }), "utf8");
    copyFileSync(HOOK, join(hd, "tycoon-claude-hook.cjs"));
    copyFileSync(join(REPO, "hooks", "fallbackChain.js"), join(hd, "fallbackChain.js"));
    for (const m of ["agentBackend", "modelAliases"]) copyFileSync(join(REPO, "out", "src", "core", `${m}.js`), join(hd, `${m}.js`));
    const payload: Record<string, unknown> = {
      hook_event_name: "PostToolUseFailure", session_id: "s1", tool_name: "mcp__codex-write__codex",
      tool_input: { prompt: "x" }, tool_response: "You've hit your usage limit. 429 rate_limit", error: "429 usage limit exceeded",
    };
    if (agentType !== null) { payload.agent_type = agentType; payload.agent_id = "inst-1"; }
    const r = spawnSync(process.execPath, [join(hd, "tycoon-claude-hook.cjs")], {
      input: JSON.stringify(payload), encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: root },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout || "";
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(hd, { recursive: true, force: true });
  }
}

const TWO = {
  artist: { model: "openai/gpt-6.1-terra", fallback: [{ vendor: "openai", model: "openai/gpt-6.1-sol" }] },
  blender: { model: "openai/gpt-6-astra", fallback: [] },
};
const REDISPATCH = /orchestrator will re-dispatch/;

test("two agents on one server: agent_type blender names blender's model and gives no re-dispatch advice", () => {
  const out = run(TWO, "blender");
  assert.match(out, /gpt-6-astra/);
  assert.doesNotMatch(out, /terra/);
  assert.doesNotMatch(out, REDISPATCH);
  assert.match(out, /no fallback provider is configured for this agent/);
});

test("two agents on one server: agent_type artist keeps the re-dispatch advice", () => {
  const out = run(TWO, "artist");
  assert.match(out, /gpt-6\.1-terra/);
  assert.doesNotMatch(out, /astra/);
  assert.match(out, REDISPATCH);
});

test("two agents on one server: missing agent_type names neither agent and gives no re-dispatch advice", () => {
  const out = run(TWO, null);
  assert.match(out, /could not be identified/);
  assert.doesNotMatch(out, /terra|astra|artist|blender/);
  assert.doesNotMatch(out, REDISPATCH);
});

test("two agents on one server: unknown agent_type names neither agent", () => {
  const out = run(TWO, "someone-else");
  assert.match(out, /could not be identified/);
  assert.doesNotMatch(out, /terra|astra|artist|blender/);
  assert.doesNotMatch(out, REDISPATCH);
});

test("single agent on the server with no agent_type behaves as before (names it, re-dispatch advice)", () => {
  const out = run({ artist: TWO.artist }, null);
  assert.match(out, /agent artist failed on provider\/model openai\/gpt-6\.1-terra/);
  assert.match(out, /Re-dispatch the same task to artist; the next provider in its fallback chain is openai\/gpt-6\.1-sol/);
  assert.doesNotMatch(out, /could not be identified/);
});

test("single agent with an exhausted chain and no agent_type reports exhaustion (orchestrator-side wording)", () => {
  const out = run({ blender: TWO.blender }, null);
  assert.match(out, /agent blender failed on provider\/model openai\/gpt-6-astra/);
  assert.match(out, /All fallback options for this slot are exhausted/);
  assert.doesNotMatch(out, /Re-dispatch the same task/);
});
