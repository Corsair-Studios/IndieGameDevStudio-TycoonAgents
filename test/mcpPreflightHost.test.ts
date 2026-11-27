import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/* mcpPreflightHost imports "vscode"; stub it (injected seam) before requiring the module. */
// eslint-disable-next-line @typescript-eslint/no-var-requires
const NodeModule = require("module");
const originalLoad = NodeModule._load;

type Any = any;
const st = {
  folders: [] as string[],
  warnings: [] as Any[][],
  infos: [] as string[],
  errors: [] as string[],
  lines: [] as string[],
  clip: [] as string[],
  commands: new Map<string, () => Promise<void>>(),
  warnImpl: (..._a: Any[]): Any => undefined,
};
const channelStub = {
  appendLine: (l: string) => { st.lines.push(l); },
  show: () => undefined,
  dispose: () => undefined,
};
const vscodeStub = {
  __esModule: true,
  ProgressLocation: { Notification: 15 },
  workspace: {
    get workspaceFolders() {
      return st.folders.length ? st.folders.map((f) => ({ uri: { fsPath: f } })) : undefined;
    },
  },
  window: {
    showWarningMessage: (...a: Any[]) => { st.warnings.push(a); return st.warnImpl(...a); },
    showInformationMessage: (m: string) => { st.infos.push(m); return Promise.resolve(undefined); },
    showErrorMessage: (m: string) => { st.errors.push(m); return Promise.resolve(undefined); },
    createOutputChannel: () => channelStub,
    withProgress: async (_o: Any, fn: Any) => fn({}, { onCancellationRequested: () => undefined }),
  },
  env: { clipboard: { writeText: async (t: string) => { st.clip.push(t); } } },
  commands: {
    registerCommand: (id: string, fn: () => Promise<void>) => { st.commands.set(id, fn); return { dispose: () => undefined }; },
  },
};
NodeModule._load = function patched(request: string, parent: unknown, isMain: boolean) {
  if (request === "vscode") return vscodeStub;
  return originalLoad.call(this, request, parent, isMain);
};
// eslint-disable-next-line @typescript-eslint/no-var-requires
const host = require("../src/host/vscode/mcpPreflightHost") as typeof import("../src/host/vscode/mcpPreflightHost");

const VAR = "TYCOON_PFHOST_TEST_VAR";
let root = "";

function flush(): Promise<void> {
  return new Promise((r) => setImmediate(() => setImmediate(r)));
}
function jsonPath(r = root): string {
  return path.join(r, ".claude", "tycoon", "mcp-preflight.json");
}
function readJson(): Any {
  return JSON.parse(fs.readFileSync(jsonPath(), "utf8"));
}
const envReq = { kind: "env", label: "Test token", fix: `set ${VAR}=1`, name: VAR };
const manualReq = { kind: "manual", label: "Enable the add-on", fix: "Turn on the add-on in settings" };
function entry(id: string, requires: unknown): Any {
  return { id, name: `Name-${id}`, requires };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pfhost-"));
  delete process.env[VAR];
  st.folders = [];
  st.warnings = []; st.infos = []; st.errors = []; st.lines = []; st.clip = [];
  st.commands.clear();
  st.warnImpl = () => Promise.resolve(undefined);
});
afterEach(() => {
  delete process.env[VAR];
  fs.rmSync(root, { recursive: true, force: true });
});

test("missing requirement: one warning naming server, label, fix; actions offered", async () => {
  await host.runPreflightForInstalledEntry(entry("srv", [envReq]), { root });
  assert.equal(st.warnings.length, 1);
  const [msg, ...actions] = st.warnings[0];
  assert.match(msg, /Name-srv/);
  assert.match(msg, /Test token/);
  assert.ok(msg.includes(envReq.fix));
  assert.deepEqual(actions, ["Copy fix command", "Show all"]);
  assert.equal(st.infos.length, 0);
});

test("Copy fix command writes the fix to the clipboard", async () => {
  st.warnImpl = () => Promise.resolve("Copy fix command");
  await host.runPreflightForInstalledEntry(entry("srv", [envReq]), { root });
  await flush();
  assert.deepEqual(st.clip, [envReq.fix]);
});

test("Show all appends the report to the channel", async () => {
  st.warnImpl = () => Promise.resolve("Show all");
  await host.runPreflightForInstalledEntry(entry("srv", [envReq]), { root });
  await flush();
  assert.deepEqual(st.clip, []);
  assert.ok(st.lines.filter((l) => l.includes("Name-srv")).length >= 2);
});

test("ok + manual only: no warning, one information message listing manual step", async () => {
  process.env[VAR] = "x";
  await host.runPreflightForInstalledEntry(entry("srv", [envReq, manualReq]), { root });
  assert.equal(st.warnings.length, 0);
  assert.equal(st.infos.length, 1);
  assert.ok(st.infos[0].includes(manualReq.fix));
});

test("fully ok: no warning and no information message", async () => {
  process.env[VAR] = "x";
  const f = path.join(root, "present.txt");
  fs.writeFileSync(f, "x");
  await host.runPreflightForInstalledEntry(
    entry("srv", [envReq, { kind: "file", label: "File", fix: "make it", path: f }]),
    { root },
  );
  assert.equal(st.warnings.length, 0);
  assert.equal(st.infos.length, 0);
});

test("file requirement in temp dir: missing then present", async () => {
  const f = path.join(root, "later.txt");
  const e = entry("srv", [{ kind: "file", label: "Later file", fix: "create it", path: f }]);
  await host.runPreflightForInstalledEntry(e, { root });
  assert.equal(st.warnings.length, 1);
  fs.writeFileSync(f, "x");
  await host.runPreflightForInstalledEntry(e, { root });
  assert.equal(st.warnings.length, 1);
});

test("JSON hand-off: shape, no detail key, merge across servers, replace same server", async () => {
  await host.runPreflightForInstalledEntry(entry("a", [envReq, manualReq]), { root });
  let j = readJson();
  assert.equal(typeof j.generatedAt, "string");
  assert.equal(j.results.length, 1);
  assert.deepEqual(Object.keys(j.results[0]).sort(), ["ok", "results", "serverId", "serverName"]);
  assert.equal(j.results[0].ok, false);
  assert.deepEqual(Object.keys(j.results[0].results[0]).sort(), ["fix", "kind", "label", "status"]);
  assert.equal(j.results[0].results[0].status, "missing");
  assert.equal(j.results[0].results[1].status, "manual");
  assert.ok(!fs.readFileSync(jsonPath(), "utf8").includes('"detail"'));

  await host.runPreflightForInstalledEntry(entry("b", [manualReq]), { root });
  j = readJson();
  assert.deepEqual(j.results.map((r: Any) => r.serverId).sort(), ["a", "b"]);

  process.env[VAR] = "x";
  await host.runPreflightForInstalledEntry(entry("a", [envReq]), { root });
  j = readJson();
  assert.equal(j.results.length, 2);
  const a = j.results.filter((r: Any) => r.serverId === "a");
  assert.equal(a.length, 1);
  assert.equal(a[0].ok, true);
  assert.equal(a[0].results.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(jsonPath())), ["mcp-preflight.json"]);
});

test("root empty string writes nothing", async () => {
  await host.runPreflightForInstalledEntry(entry("a", [envReq]), { root: "" });
  assert.equal(fs.existsSync(path.join(root, ".claude")), false);
  assert.equal(st.warnings.length, 1);
});

test("never rejects on malformed requires", async () => {
  await host.runPreflightForInstalledEntry(entry("a", "not-an-array"), { root });
  await host.runPreflightForInstalledEntry(entry("b", [{ kind: "bogus", label: "x", fix: "y" }, null, 5, "s"]), { root });
  await host.runPreflightForInstalledEntry(entry("c", undefined), { root });
  await host.runPreflightForInstalledEntry({ id: "d", name: "D" } as Any, { root });
  assert.equal(st.warnings.length, 0);
});

test("never rejects when vscode UI throws", async () => {
  st.warnImpl = () => { throw new Error("ui down"); };
  await host.runPreflightForInstalledEntry(entry("a", [envReq]), { root });
});

test("REGRESSION: does not wait on a never-settling warning notification", async () => {
  st.warnImpl = () => new Promise(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const outcome = await Promise.race([
    host.runPreflightForInstalledEntry(entry("a", [envReq]), { root }).then(() => "resolved"),
    new Promise<string>((r) => { timer = setTimeout(() => r("hung"), 3000); }),
  ]);
  if (timer) clearTimeout(timer);
  assert.equal(outcome, "resolved");
  assert.equal(st.warnings.length, 1);
});

test("schedulePreflightForInstalledEntry ignores undefined entry and does not throw", async () => {
  host.schedulePreflightForInstalledEntry(undefined, { root });
  host.schedulePreflightForInstalledEntry(entry("a", [envReq]), { root });
  await flush();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(st.warnings.length, 1);
});

test("checkMcpSetup: registers the command once", () => {
  const subs: Any[] = [];
  host.registerCheckMcpSetupCommand({ subscriptions: subs } as Any, () => []);
  assert.ok(st.commands.has("tycoonagents.checkMcpSetup"));
  assert.equal(st.commands.size, 1);
});

test("checkMcpSetup: no workspace shows open-a-workspace message", async () => {
  let called = false;
  host.registerCheckMcpSetupCommand({ subscriptions: [] } as Any, () => { called = true; return []; });
  await st.commands.get("tycoonagents.checkMcpSetup")!();
  assert.equal(called, false);
  assert.equal(st.infos.length, 1);
  assert.match(st.infos[0], /open a workspace folder/i);
});

test("checkMcpSetup: replace-all JSON, stale serverId dropped, report appended", async () => {
  fs.mkdirSync(path.dirname(jsonPath()), { recursive: true });
  fs.writeFileSync(jsonPath(), JSON.stringify({ generatedAt: "old", results: [{ serverId: "stale", serverName: "S", ok: true, results: [] }] }));
  st.folders = [root];
  let seen = "";
  host.registerCheckMcpSetupCommand({ subscriptions: [] } as Any, (r) => { seen = r; return [entry("fresh", [envReq])]; });
  await st.commands.get("tycoonagents.checkMcpSetup")!();
  assert.equal(seen, root);
  const j = readJson();
  assert.deepEqual(j.results.map((r: Any) => r.serverId), ["fresh"]);
  assert.ok(st.lines.some((l) => l.includes("Name-fresh")));
  assert.ok(st.lines.some((l) => l.includes("MCP setup check")));
});

test("checkMcpSetup: empty enumerate yields the no-servers line", async () => {
  st.folders = [root];
  host.registerCheckMcpSetupCommand({ subscriptions: [] } as Any, () => []);
  await st.commands.get("tycoonagents.checkMcpSetup")!();
  assert.ok(st.lines.some((l) => l === "No catalog MCP servers are registered for this workspace."));
  assert.deepEqual(readJson().results, []);
});

test("checkMcpSetup: enumerate throwing shows an error, does not reject", async () => {
  st.folders = [root];
  host.registerCheckMcpSetupCommand({ subscriptions: [] } as Any, () => { throw new Error("boom"); });
  await st.commands.get("tycoonagents.checkMcpSetup")!();
  assert.equal(st.errors.length, 1);
  assert.match(st.errors[0], /boom/);
});
