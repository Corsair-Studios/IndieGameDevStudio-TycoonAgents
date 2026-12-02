import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Never let a test reach the real Claude config (~/.claude.json) or the real `claude` binary.
const BASE_CFG = fs.mkdtempSync(path.join(os.tmpdir(), "tycoon-claude-cfg-"));
process.env.CLAUDE_CONFIG_DIR = BASE_CFG;
process.env.TYCOON_CLAUDE_BIN = "none";

import { bridgeServerReadinessForProfile, bridgeServersForRoutingProfile } from "../src/core/bridgeSetup";

/*
 * bridgeServerReadinessForProfile(root, harness, profile): state of EVERY registrable bridge server
 * the saved profile's slots reference (changed or not), with the agent ids using each.
 */

const codex = () => ({ vendor: "openai", transport: "mcp", model: "openai/gpt-x" });
const codexWrite = () => ({ vendor: "openai", transport: "mcp", model: "openai/gpt-x", mcpServer: "codex-write" });
const gemini = () => ({ vendor: "google", transport: "mcp", model: "google/gemini-x" });
const native = () => ({ vendor: "anthropic", transport: "claude-native", model: "sonnet" });

interface Fx { dir: string; root: string }

/** Temp project + temp Claude config dir (the only place local scope is read from). */
function fx(localServers: string[] = [], mcpJsonServers: string[] = []): Fx {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-ready-"));
  const root = path.join(dir, "proj");
  const cfg = path.join(dir, "cfg");
  fs.mkdirSync(root);
  fs.mkdirSync(cfg);
  process.env.CLAUDE_CONFIG_DIR = cfg;
  const mcp: Record<string, unknown> = {};
  for (const s of localServers) mcp[s] = { command: "node", args: ["x.cjs"] };
  fs.writeFileSync(path.join(cfg, ".claude.json"), JSON.stringify({ projects: { [root]: { mcpServers: mcp } } }), "utf8");
  if (mcpJsonServers.length > 0) {
    const m: Record<string, unknown> = {};
    for (const s of mcpJsonServers) m[s] = { command: "node", args: ["x.cjs"] };
    fs.writeFileSync(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: m }), "utf8");
  }
  return { dir, root };
}

function done(f: Fx): void {
  process.env.CLAUDE_CONFIG_DIR = BASE_CFG;
  fs.rmSync(f.dir, { recursive: true, force: true });
}

test("absent / pending / installed come from local scope and .mcp.json", () => {
  const f = fx(["gemini"], ["codex"]);
  try {
    const profile = { version: 1, agents: { a: codex(), b: gemini(), c: codexWrite() } };
    assert.deepEqual(bridgeServerReadinessForProfile(f.root, "claude-code", profile), [
      { server: "codex", state: "pending", agents: ["a"] },
      { server: "gemini", state: "installed", agents: ["b"] },
      { server: "codex-write", state: "absent", agents: ["c"] },
    ]);
  } finally { done(f); }
});

test("a server in both .mcp.json and local scope is installed", () => {
  const f = fx(["codex"], ["codex"]);
  try {
    assert.deepEqual(bridgeServerReadinessForProfile(f.root, "claude-code", { agents: { a: codex() } }), [{ server: "codex", state: "installed", agents: ["a"] }]);
  } finally { done(f); }
});

test("two agents on one server share one entry, in profile order; unchanged slots are included", () => {
  const f = fx();
  try {
    const profile = { agents: { z: codex(), n: native(), m: codex(), g: gemini() } };
    assert.deepEqual(bridgeServerReadinessForProfile(f.root, "claude-code", profile), [
      { server: "codex", state: "absent", agents: ["z", "m"] },
      { server: "gemini", state: "absent", agents: ["g"] },
    ]);
    // bridgeServersForRoutingProfile skips unchanged slots; readiness does not.
    assert.deepEqual(bridgeServersForRoutingProfile(profile, profile), []);
  } finally { done(f); }
});

test("anthropic slots and slots with no registrable server produce no entry", () => {
  const f = fx();
  try {
    const profile = {
      agents: {
        a: native(),
        b: { vendor: "anthropic", mcpServer: "codex" },
        c: { vendor: "openai", mcpServer: "not-registrable" },
        d: { vendor: "unknownvendor", transport: "mcp" },
        e: {},
        f: null,
        g: "str",
        h: { vendor: "xai", transport: "openai-compatible" },
      },
    };
    assert.deepEqual(bridgeServerReadinessForProfile(f.root, "claude-code", profile).map((r) => [r.server, r.agents]), [["openai-compatible", ["h"]]]);
  } finally { done(f); }
});

test("returns [] for non-.mcp.json harnesses and for malformed profiles; never throws", () => {
  const f = fx();
  try {
    const profile = { agents: { a: codex() } };
    for (const h of ["codex", "opencode", "gemini"]) assert.deepEqual(bridgeServerReadinessForProfile(f.root, h, profile), []);
    for (const p of [null, undefined, 5, "x", [], {}, { agents: null }, { agents: 3 }]) {
      assert.deepEqual(bridgeServerReadinessForProfile(f.root, "claude-code", p), []);
    }
    assert.doesNotThrow(() => bridgeServerReadinessForProfile(undefined as any, undefined as any, { agents: { a: codex() } }));
    // Unreadable .mcp.json (a directory) fails open.
    fs.mkdirSync(path.join(f.root, ".mcp.json"));
    assert.doesNotThrow(() => bridgeServerReadinessForProfile(f.root, "claude-code", profile));
  } finally { done(f); }
});

test("empty harness string is treated as claude-code", () => {
  const f = fx();
  try {
    assert.equal(bridgeServerReadinessForProfile(f.root, "", { agents: { a: codex() } }).length, 1);
  } finally { done(f); }
});
