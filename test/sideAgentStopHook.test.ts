/*
 * Foreign side-agent SubagentStop guard (feedback issue #45) and the opt-in
 * captureStopPayload diagnostic in hooks/tycoon-claude-hook.cjs. Drives the real
 * hook as a child process against a temp project dir.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOOK_PATH = join(process.cwd(), "hooks", "tycoon-claude-hook.cjs");
const WORKER = "codex-reviewer";

function setup(): string {
  const root = mkdtempSync(join(tmpdir(), "tycoon-side-stop-"));
  mkdirSync(join(root, ".claude", "agents"), { recursive: true });
  writeFileSync(join(root, ".claude", "agents", WORKER + ".md"),
    "---\ndescription: Foreign-model review.\nmodel: sonnet\n---\nBody.\n", "utf8");
  return root;
}

function run(root: string, payload: Record<string, unknown>): void {
  const r = spawnSync(process.execPath, [join(HOOK_PATH)], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, CLAUDE_PROJECT_DIR: root },
  });
  assert.equal(r.status, 0, r.stderr);
}

function activity(root: string): Array<Record<string, any>> {
  const f = join(root, ".claude", "tycoon", "activity.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

function stackOf(root: string): any[] {
  const f = join(root, ".claude", "tycoon", "active-agent.json");
  if (!existsSync(f)) return [];
  const raw = JSON.parse(readFileSync(f, "utf8"));
  return Array.isArray(raw.stack) ? raw.stack : [];
}

function stops(root: string): Array<Record<string, any>> {
  return activity(root).filter((r) => r.event === "SubagentStop");
}

/** Real sequence: orchestrator spawn, then the worker's first tool call binds agent_id. */
function spawnAndBind(root: string, instanceId = "inst-W"): void {
  run(root, {
    hook_event_name: "PreToolUse", tool_name: "Agent",
    tool_input: { name: WORKER, description: "review", prompt: "review" }, session_id: "s1",
  });
  run(root, {
    hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git diff" },
    agent_id: instanceId, agent_type: WORKER, session_id: "s1",
  });
}

function foreignStop(root: string, extra: Record<string, unknown>): void {
  run(root, { hook_event_name: "SubagentStop", agent_id: "inst-X", session_id: "s1", ...extra });
}

test("foreign stop (unknown id, empty agent_type) leaves stack and activity untouched; the worker's real stop is attributed to it", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    const stackBefore = stackOf(root);
    const countBefore = activity(root).length;
    assert.equal(stackBefore.length, 1);
    assert.equal(stackBefore[0].instanceId, "inst-W");

    foreignStop(root, { agent_type: "" });
    assert.deepEqual(stackOf(root), stackBefore);
    assert.equal(activity(root).length, countBefore);
    assert.equal(stops(root).length, 0);

    run(root, { hook_event_name: "SubagentStop", agent_id: "inst-W", agent_type: WORKER, session_id: "s1" });
    assert.equal(stackOf(root).length, 0);
    const s = stops(root);
    assert.equal(s.length, 1);
    assert.equal(s[0].workerId, WORKER);
    assert.notEqual(s[0].workerId, "orchestrator");
    assert.equal(s[0].instanceId, "inst-W");
    assert.equal(typeof s[0].spawnId, "string");
    assert.ok(s[0].spawnId.length > 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("foreign stop with agent_type missing is ignored", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    const stackBefore = stackOf(root);
    const countBefore = activity(root).length;
    foreignStop(root, {});
    assert.deepEqual(stackOf(root), stackBefore);
    assert.equal(activity(root).length, countBefore);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("foreign stop with whitespace-only agent_type is ignored", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    const stackBefore = stackOf(root);
    const countBefore = activity(root).length;
    foreignStop(root, { agent_type: "   " });
    assert.deepEqual(stackOf(root), stackBefore);
    assert.equal(activity(root).length, countBefore);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("unknown id but non-empty agent_type keeps existing behaviour (not ignored)", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    foreignStop(root, { agent_type: WORKER });
    const s = stops(root);
    assert.equal(s.length, 1, "a SubagentStop record must still be written");
    assert.equal(s[0].workerId, WORKER);
    assert.equal(stackOf(root).length, 0, "type match still pops the entry");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("empty agent_type but agent_id matching a bound entry is processed normally", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    run(root, { hook_event_name: "SubagentStop", agent_id: "inst-W", agent_type: "", session_id: "s1" });
    const s = stops(root);
    assert.equal(s.length, 1);
    assert.equal(s[0].workerId, WORKER);
    assert.equal(s[0].instanceId, "inst-W");
    assert.equal(stackOf(root).length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("no agent_id at all with empty agent_type keeps existing behaviour (record written)", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    run(root, { hook_event_name: "SubagentStop", agent_type: "", session_id: "s1" });
    assert.equal(stops(root).length, 1, "guard requires an agent_id, so this stop is processed");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("foreign stop with an empty stack writes no record and exits 0", () => {
  const root = setup();
  try {
    foreignStop(root, { agent_type: "" });
    assert.equal(stops(root).length, 0);
    assert.equal(activity(root).length, 0);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function samples(root: string): Array<Record<string, any>> {
  const f = join(root, ".claude", "tycoon", "hook-event-samples.jsonl");
  if (!existsSync(f)) return [];
  return readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

test("capture marker present: SubagentStop (even an ignored foreign one) and Stop each append one shortened sample", () => {
  const root = setup();
  try {
    mkdirSync(join(root, ".claude", "tycoon"), { recursive: true });
    writeFileSync(join(root, ".claude", "tycoon", "capture-stop-payloads"), "", "utf8");
    spawnAndBind(root);
    assert.equal(samples(root).length, 0, "non-stop events are not captured");

    const long = "z".repeat(1000);
    foreignStop(root, { agent_type: "", last_assistant_message: long });
    let s = samples(root);
    assert.equal(s.length, 1);
    assert.equal(s[0].rawEventName, "SubagentStop");
    assert.equal(typeof s[0].capturedAt, "string");
    assert.ok(!Number.isNaN(Date.parse(s[0].capturedAt)));
    assert.ok(s[0].keys.includes("agent_id") && s[0].keys.includes("last_assistant_message"));
    const shown: string = s[0].payload.last_assistant_message;
    assert.ok(shown.length < 400 && shown.startsWith("z".repeat(300)), "string over 300 chars is shortened");
    assert.match(shown, /\[\+700 chars\]$/);
    assert.equal(stops(root).length, 0, "the foreign stop was still ignored");

    run(root, { hook_event_name: "Stop", session_id: "s1" });
    s = samples(root);
    assert.equal(s.length, 2);
    assert.equal(s[1].rawEventName, "Stop");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("capture marker absent: no samples file is written for SubagentStop or Stop", () => {
  const root = setup();
  try {
    spawnAndBind(root);
    foreignStop(root, { agent_type: "" });
    run(root, { hook_event_name: "SubagentStop", agent_id: "inst-W", agent_type: WORKER, session_id: "s1" });
    run(root, { hook_event_name: "Stop", session_id: "s1" });
    assert.equal(existsSync(join(root, ".claude", "tycoon", "hook-event-samples.jsonl")), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
