/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

// Every shipped MCP catalog entry declares `requires` for the preflight.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

interface Req {
  kind: string;
  label?: string;
  fix?: string;
  name?: string;
  host?: string;
  port?: number;
  path?: string;
  platforms?: Record<string, string>;
  command?: string;
  args?: string[];
  overrideEnv?: string[];
}
interface Entry {
  id: string;
  requiresEnv?: string[];
  requires?: Req[];
  config?: { command?: string; args?: string[] };
}

const catalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "media", "mcp", "catalog.json"), "utf8")
) as Entry[];
const KINDS = ["command", "login", "port", "file", "prebuild", "env", "manual"];
const byId = (id: string): Entry => {
  const e = catalog.find((x) => x.id === id);
  assert.ok(e, `entry ${id} present`);
  return e!;
};

test("catalog has 21 entries and each has a requires array", () => {
  assert.equal(catalog.length, 21);
  for (const e of catalog) assert.ok(Array.isArray(e.requires), `${e.id} requires is an array`);
});

test("every requirement has a known kind and non-empty label and fix", () => {
  for (const e of catalog) {
    for (const r of e.requires!) {
      assert.ok(KINDS.includes(r.kind), `${e.id}: kind ${r.kind}`);
      assert.ok(typeof r.label === "string" && r.label.trim() !== "", `${e.id}: label`);
      assert.ok(typeof r.fix === "string" && r.fix.trim() !== "", `${e.id}: fix`);
    }
  }
});

test("port requirements use 127.0.0.1, never localhost", () => {
  let seen = 0;
  for (const e of catalog) for (const r of e.requires!) if (r.kind === "port") {
    seen++;
    assert.equal(r.host, "127.0.0.1", e.id);
    assert.equal(typeof r.port, "number", e.id);
  }
  assert.ok(seen >= 2);
});

test("blender requires uvx, port 9876 and a prebuild matching its own --from", () => {
  const e = byId("blender");
  assert.ok(e.requires!.some((r) => r.kind === "command" && r.name === "uvx"));
  assert.ok(e.requires!.some((r) => r.kind === "port" && r.port === 9876));
  const pre = e.requires!.find((r) => r.kind === "prebuild");
  assert.ok(pre);
  const from = (a: string[] | undefined): string => a![a!.indexOf("--from") + 1];
  assert.ok(e.config!.args!.includes("--from"));
  assert.ok(pre!.args!.includes("--from"));
  assert.equal(from(pre!.args), from(e.config!.args));
  assert.ok(pre!.fix!.includes(from(e.config!.args)), "fix command carries the same --from value");
});

test("codex and codex-write share the codex requirements", () => {
  for (const id of ["codex", "codex-write"]) {
    const rs = byId(id).requires!;
    const cmd = rs.find((r) => r.kind === "command" && r.name === "codex");
    assert.ok(cmd, `${id} command`);
    assert.ok(cmd!.overrideEnv!.includes("CODEX_BINARY_PATH"), `${id} overrideEnv`);
    assert.ok(rs.some((r) => r.kind === "login"), `${id} login`);
    const manual = rs.find((r) => r.kind === "manual" && /once/i.test(`${r.label} ${r.fix}`) && /interactive/i.test(`${r.label} ${r.fix}`));
    assert.ok(manual, `${id} manual first-run`);
  }
});

test("requiresEnv is preserved where it existed", () => {
  assert.deepEqual(byId("gemini").requiresEnv, ["GEMINI_API_KEY"]);
  assert.deepEqual(byId("openai-compatible").requiresEnv, ["OPENAI_COMPAT_BASE_URL", "OPENAI_COMPAT_API_KEY"]);
  assert.deepEqual(byId("uefn-bridge").requiresEnv, ["UEFN_BRIDGE_DIR", "UEFN_VERSE_PROJECT_DIR", "VERSE_LSP_PATH", "VERSE_LSP_CHECK_SCRIPT"]);
});

test("no requirement fix or path embeds a user-specific absolute path", () => {
  const bad = /[A-Za-z]:\\Users\\|\/Users\/[^/]+\/|\/home\/[^/]+\//;
  for (const e of catalog) for (const r of e.requires!) {
    const texts = [r.fix, r.path, ...Object.values(r.platforms ?? {})];
    for (const t of texts) if (t) assert.ok(!bad.test(t), `${e.id}: ${t}`);
  }
});

test("file requirement paths are well-formed (no control characters, Windows paths keep separators)", () => {
  for (const e of catalog) for (const r of e.requires!) if (r.kind === "file") {
    const all = [r.path, ...Object.values(r.platforms ?? {})].filter((x): x is string => !!x);
    for (const p of all) {
      assert.ok(![...p].some((c) => c.charCodeAt(0) < 32), `${e.id}: control character in ${JSON.stringify(p)}`);
    }
    const win = r.platforms?.win32;
    if (win) {
      assert.match(win, /^(%[A-Z]+%|\$\{[A-Z]+\})[\\/]/, `${e.id}: win32 path needs a separator after the env var: ${JSON.stringify(win)}`);
      assert.match(win, /[\\/].+[\\/]/, `${e.id}: win32 path lost its separators: ${JSON.stringify(win)}`);
    }
  }
});
