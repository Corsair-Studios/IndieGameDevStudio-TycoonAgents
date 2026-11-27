/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

// MCP preflight: every dependency goes through injected fake deps.

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import {
  checkRequirement,
  runPrebuild,
  runMcpPreflight,
  formatPreflightReport,
  type McpPreflightDeps,
  type McpRequirement,
  type McpPreflightResult,
  type McpExecResult,
} from "../src/core/mcpPreflight";

interface Calls {
  resolve: Array<{ name: string; overrideEnv?: string[] }>;
  exec: Array<{ command: string; args: string[]; timeoutMs: number }>;
  probe: Array<{ host: string; port: number }>;
  files: string[];
}

function makeDeps(over: Partial<McpPreflightDeps> = {}): { deps: McpPreflightDeps; calls: Calls } {
  const calls: Calls = { resolve: [], exec: [], probe: [], files: [] };
  const deps: McpPreflightDeps = {
    env: {},
    platform: "win32",
    homedir: "C:\\home",
    resolveCommand: (name, overrideEnv) => { calls.resolve.push({ name, overrideEnv }); return `/bin/${name}`; },
    exec: async (command, args, opts) => { calls.exec.push({ command, args, timeoutMs: opts.timeoutMs }); return { code: 0, stdout: "", stderr: "" }; },
    tcpProbe: async (host, port) => { calls.probe.push({ host, port }); return true; },
    fileExists: (p) => { calls.files.push(p); return true; },
    ...over,
  };
  return { deps, calls };
}

const exec = (code: number | null): Promise<McpExecResult> => Promise.resolve({ code, stdout: "", stderr: "" });

test("command: ok when resolved, missing with fix when not, overrideEnv passed through", async () => {
  const { deps, calls } = makeDeps();
  const req: McpRequirement = { kind: "command", label: "Codex", name: "codex", overrideEnv: ["A", "B"], fix: "npm i -g codex" };
  const ok = await checkRequirement(req, deps);
  assert.equal(ok.status, "ok");
  assert.deepEqual(calls.resolve[0], { name: "codex", overrideEnv: ["A", "B"] });

  const { deps: d2 } = makeDeps({ resolveCommand: () => null });
  const miss = await checkRequirement(req, d2);
  assert.equal(miss.status, "missing");
  assert.equal(miss.fix, "npm i -g codex");
});

test("login: exit 0 ok, non-zero missing, throw and timeout unknown", async () => {
  const req: McpRequirement = { kind: "login", label: "Sign-in", command: "codex", args: ["login", "status"], fix: "codex login" };
  assert.equal((await checkRequirement(req, makeDeps({ exec: () => exec(0) }).deps)).status, "ok");
  const bad = await checkRequirement(req, makeDeps({ exec: () => exec(1) }).deps);
  assert.equal(bad.status, "missing");
  assert.equal(bad.fix, "codex login");
  const thrown = await checkRequirement(req, makeDeps({ exec: () => Promise.reject(new Error("boom")) }).deps);
  assert.equal(thrown.status, "unknown");
  assert.equal((await checkRequirement(req, makeDeps({ exec: () => exec(null) }).deps)).status, "unknown");
});

test("login: exec receives resolved binary and args; unresolved binary is unknown", async () => {
  const req: McpRequirement = { kind: "login", label: "s", command: "codex", args: ["login", "status"], overrideEnv: ["X"], fix: "f" };
  const { deps, calls } = makeDeps();
  await checkRequirement(req, deps);
  assert.deepEqual(calls.exec[0].args, ["login", "status"]);
  assert.equal(calls.exec[0].command, "/bin/codex");
  assert.deepEqual(calls.resolve[0].overrideEnv, ["X"]);
  const none = makeDeps({ resolveCommand: () => null });
  assert.equal((await checkRequirement(req, none.deps)).status, "unknown");
  assert.equal(none.calls.exec.length, 0);
});

test("a hung check becomes unknown via the timeout (fake timers)", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const req: McpRequirement = { kind: "login", label: "s", command: "c", args: [], fix: "f" };
    const { deps } = makeDeps({ exec: () => new Promise<McpExecResult>(() => { /* never settles */ }) });
    const p = checkRequirement(req, deps, { timeoutMs: 100 });
    await Promise.resolve();
    mock.timers.tick(1000);
    const r = await p;
    assert.equal(r.status, "unknown");
    assert.match(r.detail, /timed out/);
  } finally {
    mock.timers.reset();
  }
});

test("port: true ok, false missing, throw unknown; host and port passed", async () => {
  const req: McpRequirement = { kind: "port", label: "p", host: "127.0.0.1", port: 9876, fix: "start it" };
  const { deps, calls } = makeDeps();
  assert.equal((await checkRequirement(req, deps)).status, "ok");
  assert.deepEqual(calls.probe[0], { host: "127.0.0.1", port: 9876 });
  const miss = await checkRequirement(req, makeDeps({ tcpProbe: async () => false }).deps);
  assert.equal(miss.status, "missing");
  assert.equal(miss.fix, "start it");
  const thr = await checkRequirement(req, makeDeps({ tcpProbe: async () => { throw new Error("t/o"); } }).deps);
  assert.equal(thr.status, "unknown");
});

test("file: exists ok, absent missing", async () => {
  const req: McpRequirement = { kind: "file", label: "f", path: "/etc/x", fix: "make x" };
  assert.equal((await checkRequirement(req, makeDeps({ fileExists: () => true }).deps)).status, "ok");
  const miss = await checkRequirement(req, makeDeps({ fileExists: () => false }).deps);
  assert.equal(miss.status, "missing");
  assert.equal(miss.fix, "make x");
});

test("file: %VAR% and ~ expansion", async () => {
  const win = makeDeps({ env: { LOCALAPPDATA: "C:\\L" } });
  await checkRequirement({ kind: "file", label: "f", path: "%LOCALAPPDATA%\\Roblox\\mcp.bat", fix: "f" }, win.deps);
  assert.deepEqual(win.calls.files, ["C:\\L\\Roblox\\mcp.bat"]);
  const home = makeDeps({ homedir: "/home/u" });
  await checkRequirement({ kind: "file", label: "f", path: "~/.unity/relay", fix: "f" }, home.deps);
  assert.deepEqual(home.calls.files, ["/home/u/.unity/relay"]);
});

test("file: platforms map picks win32 vs darwin and falls back to path", async () => {
  const req: McpRequirement = {
    kind: "file", label: "f", path: "/fallback", fix: "f",
    platforms: { win32: "%LOCALAPPDATA%\\w.bat", darwin: "/Applications/mac" },
  };
  const w = makeDeps({ platform: "win32", env: { LOCALAPPDATA: "C:\\L" } });
  await checkRequirement(req, w.deps);
  assert.deepEqual(w.calls.files, ["C:\\L\\w.bat"]);
  const m = makeDeps({ platform: "darwin" });
  await checkRequirement(req, m.deps);
  assert.deepEqual(m.calls.files, ["/Applications/mac"]);
  const l = makeDeps({ platform: "linux" });
  await checkRequirement(req, l.deps);
  assert.deepEqual(l.calls.files, ["/fallback"]);
});

test("file: unexpandable variable or missing path is unknown, never a probe", async () => {
  const a = makeDeps();
  const r = await checkRequirement({ kind: "file", label: "f", path: "%NOPE%\\x", fix: "f" }, a.deps);
  assert.equal(r.status, "unknown");
  assert.equal(a.calls.files.length, 0);
  const b = await checkRequirement({ kind: "file", label: "f", platforms: { darwin: "/x" }, fix: "f" }, makeDeps({ platform: "win32" }).deps);
  assert.equal(b.status, "unknown");
});

test("env: set ok, unset or empty missing", async () => {
  const req: McpRequirement = { kind: "env", label: "k", name: "KEY", fix: "set KEY" };
  assert.equal((await checkRequirement(req, makeDeps({ env: { KEY: "v" } }).deps)).status, "ok");
  assert.equal((await checkRequirement(req, makeDeps({ env: {} }).deps)).status, "missing");
  const empty = await checkRequirement(req, makeDeps({ env: { KEY: "" } }).deps);
  assert.equal(empty.status, "missing");
  assert.equal(empty.fix, "set KEY");
});

test("manual is always manual", async () => {
  const r = await checkRequirement({ kind: "manual", label: "m", fix: "do it" }, makeDeps().deps);
  assert.equal(r.status, "manual");
  assert.equal(r.fix, "do it");
});

test("unknown kind and non-object requirement do not throw", async () => {
  const { deps } = makeDeps();
  const r = await checkRequirement({ kind: "bogus", label: "b", fix: "f" } as unknown as McpRequirement, deps);
  assert.equal(r.status, "unknown");
  const n = await checkRequirement(null as unknown as McpRequirement, deps);
  assert.notEqual(n.status, "missing");
});

test("prebuild: runMcpPreflight never execs and reports unknown with the fix", async () => {
  const { deps, calls } = makeDeps();
  const fix = "uvx --from \"git+x\" python -c \"print(1)\"";
  const out = await runMcpPreflight(
    [{ id: "b", name: "B", requires: [{ kind: "prebuild", label: "warm", command: "uvx", args: ["--from", "x"], fix }] }],
    deps,
  );
  assert.equal(calls.exec.length, 0);
  assert.equal(out[0].results[0].status, "unknown");
  assert.equal(out[0].results[0].fix, fix);
  assert.equal(out[0].ok, true);
});

test("prebuild: offlineProbe true gives ok, false or throw falls back to unknown", async () => {
  const req: McpRequirement = { kind: "prebuild", label: "w", command: "uvx", args: [], fix: "f" };
  const { deps } = makeDeps();
  assert.equal((await checkRequirement(req, deps, { offlineProbe: async () => true })).status, "ok");
  assert.equal((await checkRequirement(req, deps, { offlineProbe: async () => false })).status, "unknown");
  assert.equal((await checkRequirement(req, deps, { offlineProbe: async () => { throw new Error("x"); } })).status, "unknown");
});

test("runPrebuild: execs declared command and args, maps exit codes", async () => {
  const req = { kind: "prebuild" as const, label: "w", command: "uvx", args: ["--from", "x", "python"], fix: "f" };
  const ok = makeDeps();
  const r = await runPrebuild(req, ok.deps);
  assert.equal(r.status, "ok");
  assert.equal(ok.calls.exec[0].command, "/bin/uvx");
  assert.deepEqual(ok.calls.exec[0].args, ["--from", "x", "python"]);
  assert.equal(ok.calls.resolve[0].name, "uvx");
  // Implementation choice: a non-zero exit, a timeout (code null) and a throw are all "unknown", never "missing".
  assert.equal((await runPrebuild(req, makeDeps({ exec: () => exec(2) }).deps)).status, "unknown");
  assert.equal((await runPrebuild(req, makeDeps({ exec: () => exec(null) }).deps)).status, "unknown");
  assert.equal((await runPrebuild(req, makeDeps({ exec: () => Promise.reject(new Error("e")) }).deps)).status, "unknown");
  // An absent binary is "missing" and exec is not attempted.
  const none = makeDeps({ resolveCommand: () => null });
  assert.equal((await runPrebuild(req, none.deps)).status, "missing");
  assert.equal(none.calls.exec.length, 0);
});

test("runMcpPreflight: one result per entry, ok only false on missing", async () => {
  const { deps } = makeDeps({ resolveCommand: (n) => (n === "gone" ? null : "/x") });
  const entries = [
    { id: "a", name: "A", requires: [{ kind: "command", label: "g", name: "gone", fix: "install" }] },
    { id: "b", name: "B", requires: [{ kind: "manual", label: "m", fix: "f" }, { kind: "bogus", label: "u", fix: "f" }] },
    { id: "c", name: "C", requires: [] },
    { id: "d", name: "D" },
  ];
  const out = await runMcpPreflight(entries, deps);
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((o) => o.serverId), ["a", "b", "c", "d"]);
  assert.deepEqual(out.map((o) => o.ok), [false, true, true, true]);
  assert.deepEqual(out[2].results, []);
  assert.equal(out[0].serverName, "A");
});

test("runMcpPreflight: a throwing dep does not affect other servers", async () => {
  const { deps } = makeDeps({
    resolveCommand: (n) => { if (n === "boom") throw new Error("kaboom"); return "/x"; },
  });
  const out = await runMcpPreflight([
    { id: "a", name: "A", requires: [{ kind: "command", label: "x", name: "boom", fix: "f" }] },
    { id: "b", name: "B", requires: [{ kind: "command", label: "y", name: "fine", fix: "f" }] },
  ], deps);
  assert.equal(out[0].results[0].status, "unknown");
  assert.equal(out[0].ok, true);
  assert.equal(out[1].results[0].status, "ok");
});

test("runMcpPreflight: non-array requires is treated as none", async () => {
  const out = await runMcpPreflight([{ id: "a", name: "A", requires: "oops" }], makeDeps().deps);
  assert.equal(out[0].ok, true);
  assert.equal(out[0].results.length, 0);
});

test("formatPreflightReport lists only non-ok servers with label, status, fix and a count line", () => {
  const req = (label: string, fix: string): McpRequirement => ({ kind: "manual", label, fix });
  const results: McpPreflightResult[] = [
    { serverId: "good", serverName: "Good", ok: true, results: [{ requirement: req("fine", "nofix"), status: "ok", detail: "d", fix: "nofix" }] },
    { serverId: "bad", serverName: "Bad", ok: false, results: [{ requirement: req("Port 1", "start it"), status: "missing", detail: "d", fix: "start it" }] },
    { serverId: "man", serverName: "Man", ok: true, results: [{ requirement: req("Sign in", "log in"), status: "manual", detail: "d", fix: "log in" }] },
  ];
  const text = formatPreflightReport(results);
  assert.ok(!text.includes("Good"));
  assert.ok(!text.includes("nofix"));
  assert.match(text, /Bad \(bad\)/);
  assert.match(text, /Port 1: missing.*start it/);
  assert.match(text, /Sign in: manual.*log in/);
  const lines = text.split("\n");
  assert.match(lines[lines.length - 1], /3 servers checked: 1 ready, 1 missing a dependency, 1 need a manual/);
});

test("formatPreflightReport on all-ok input is a single short line", () => {
  const text = formatPreflightReport([
    { serverId: "a", serverName: "A", ok: true, results: [] },
    { serverId: "b", serverName: "B", ok: true, results: [{ requirement: { kind: "manual", label: "l", fix: "f" }, status: "ok", detail: "", fix: "f" }] },
  ]);
  assert.equal(text.split("\n").length, 1);
  assert.match(text, /2 servers checked: 2 ready/);
});
