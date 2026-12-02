/*
 * A relay agent (agent file with tycoon_relay) whose final report says
 * provider-unavailable must leave a ProviderError record after SubagentStop
 * (hooks/tycoon-claude-hook.cjs recordRelayProviderUnavailable), so the panel
 * shows "error" instead of a normal completion. Drives the real hook as a child process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeStateFromRecords } from "../src/core/state";
import type { HookRecord } from "../src/providers/claude-code/hookRecord";

const HOOK_PATH = join(process.cwd(), "hooks", "tycoon-claude-hook.cjs");
const PU_REPORT = "verdict: provider-unavailable\nprovider_error: tool mcp__codex-write__codex is not available in this session";

function setup(): string {
  const root = mkdtempSync(join(tmpdir(), "tycoon-relay-pu-"));
  mkdirSync(join(root, ".claude", "tycoon"), { recursive: true });
  mkdirSync(join(root, ".claude", "agents"), { recursive: true });
  writeFileSync(join(root, ".claude", "agents", "relay-coder.md"),
    "---\nname: relay-coder\ndescription: relay\ntycoon_relay: codex-write\n---\nbody\n", "utf8");
  writeFileSync(join(root, ".claude", "agents", "plain-coder.md"),
    "---\nname: plain-coder\ndescription: plain\n---\nbody\n", "utf8");
  return root;
}

function stop(root: string, agent: string, report: string, attempted = true): Array<Record<string, any>> {
  const transcript = join(root, "t-" + agent + ".jsonl");
  writeFileSync(transcript, [
    { role: "user", message: { role: "user", content: "task" } },
    { role: "assistant", message: { role: "assistant", content: report } },
  ].map((l) => JSON.stringify(l)).join("\n") + "\n", "utf8");
  if (attempted) {
    mkdirSync(join(root, ".claude", "tycoon", "relay-runs"), { recursive: true });
    writeFileSync(join(root, ".claude", "tycoon", "relay-runs", "s1-inst-1.attempted"), "{}", "utf8");
  }
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({
      hook_event_name: "SubagentStop", agent_type: agent, agent_id: "inst-1",
      agent_transcript_path: transcript, session_id: "s1",
    }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(r.status, 0, r.stderr);
  const f = join(root, ".claude", "tycoon", "activity.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

test("relay agent ending provider-unavailable: SubagentStop then one ProviderError naming agent and server", () => {
  const root = setup();
  try {
    const recs = stop(root, "relay-coder", PU_REPORT);
    const stopIdx = recs.findIndex((r) => r.event === "SubagentStop");
    const errs = recs.filter((r) => r.event === "ProviderError" && r.kind === "provider-unavailable");
    assert.ok(stopIdx >= 0);
    assert.equal(errs.length, 1);
    const e = errs[0];
    assert.ok(recs.indexOf(e) > stopIdx, "ProviderError must come after SubagentStop");
    assert.equal(e.reason, "provider-unavailable");
    assert.equal(e.workerId, "relay-coder");
    assert.equal(e.sessionId, "s1");
    assert.equal(e.message, "provider-unavailable: relay-coder could not reach its provider (codex-write)");
    assert.equal(typeof e.at, "number");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("relay agent with an ordinary successful report: no provider-unavailable ProviderError", () => {
  const root = setup();
  try {
    const recs = stop(root, "relay-coder", "Done. Updated parser.ts:12 and verified with tsc.");
    assert.ok(recs.some((r) => r.event === "SubagentStop"));
    assert.equal(recs.filter((r) => r.kind === "provider-unavailable").length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("non-relay agent whose report mentions provider-unavailable: no provider-unavailable ProviderError", () => {
  const root = setup();
  try {
    const recs = stop(root, "plain-coder", PU_REPORT);
    assert.ok(recs.some((r) => r.event === "SubagentStop"));
    assert.equal(recs.filter((r) => r.kind === "provider-unavailable").length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("successful relay report that mentions the phrase mid-sentence records no ProviderError", () => {
  const root = setup();
  try {
    const recs = stop(root, "relay-coder", "Renamed the provider-unavailable constant in fallbackChain.ts:68; tests pass.");
    assert.equal(recs.filter((r) => r.event === "ProviderError").length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("relay that never attempted its provider and reports provider-unavailable: exactly one ProviderError (relay_no_provider_call)", () => {
  const root = setup();
  try {
    const recs = stop(root, "relay-coder", PU_REPORT, false);
    const errs = recs.filter((r) => r.event === "ProviderError");
    assert.equal(errs.length, 1);
    assert.equal(errs[0].kind, "relay_no_provider_call");
    assert.equal(errs[0].workerId, "relay-coder");
    assert.match(errs[0].message, /codex-write/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const MATCH: Array<[string, string, boolean]> = [
  ["verdict line later in report", "summary: could not run\nVerdict: provider-unavailable\nprovider_error: x", true],
  ["first line backticked with colon", "`provider-unavailable`: connection closed", true],
  ["first line markdown status label", "**Status:** provider-unavailable", true],
  ["phrase only on a later non-verdict line", "Did the work.\nNote: the provider-unavailable path is untouched.", false],
  ["first line provider-unavailable-handling (prefix)", "provider-unavailable-handling was refactored", true],
];
for (const [name, report, expected] of MATCH) {
  test("matcher: " + name + " -> " + (expected ? "records" : "no record"), () => {
    const root = setup();
    try {
      const recs = stop(root, "relay-coder", report);
      assert.equal(recs.filter((r) => r.kind === "provider-unavailable").length, expected ? 1 : 0);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test("hook records drive state to error, and a later spawn/activity clears it", () => {
  const root = setup();
  try {
    const hook = stop(root, "relay-coder", PU_REPORT) as unknown as HookRecord[];
    const t0 = 1_700_000_000_000;
    const base: HookRecord[] = [
      { event: "PreToolUse", tool: "Task", workerId: "relay-coder", sessionId: "s1", at: t0 } as HookRecord,
      ...hook.map((r, i) => ({ ...r, sessionId: "s1", at: t0 + 10 + i }) as HookRecord),
    ];
    const m1 = computeStateFromRecords(base, undefined).agentMetrics.find((m) => m.id === "relay-coder");
    assert.equal(m1?.status, "error");
    const next: HookRecord[] = [
      ...base,
      { event: "PreToolUse", tool: "Task", workerId: "relay-coder", sessionId: "s1", at: t0 + 1000 } as HookRecord,
      { event: "PreToolUse", tool: "Edit", workerId: "relay-coder", sessionId: "s1", at: t0 + 1010 } as HookRecord,
    ];
    const m2 = computeStateFromRecords(next, undefined).agentMetrics.find((m) => m.id === "relay-coder");
    assert.notEqual(m2?.status, "error");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
