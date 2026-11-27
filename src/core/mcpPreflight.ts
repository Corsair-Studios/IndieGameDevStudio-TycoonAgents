/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { execFile } from "child_process";
import { discoverCodexBinary } from "../providers/codex/codexDiscovery";
import { findOnPosixLadder } from "../providers/codex/posixBinDiscovery";

/**
 * MCP dependency preflight (docs/MCP-SETUP-GAPS-BLENDER-CODEX-2026-11-27.md).
 * Each catalog entry declares `requires`; this module evaluates the
 * declarations and reports the exact missing step plus its fix. Pure: every
 * side effect goes through McpPreflightDeps. Fail-open per docs/PATH-DISCOVERY.md:
 * a check that throws or times out is "unknown", never "missing".
 */

export type McpPlatformKey = "win32" | "darwin" | "linux";

interface McpRequirementBase {
  /** Short human name. */
  label: string;
  /** Exact command or one-sentence step that resolves the requirement. */
  fix: string;
}

export interface McpCommandRequirement extends McpRequirementBase {
  kind: "command";
  name: string;
  /** Env vars holding a full path to the binary (checked before PATH). */
  overrideEnv?: string[];
}

export interface McpLoginRequirement extends McpRequirementBase {
  kind: "login";
  command: string;
  /** Exit code 0 means signed in. */
  args: string[];
  overrideEnv?: string[];
}

export interface McpPortRequirement extends McpRequirementBase {
  kind: "port";
  host: string;
  port: number;
}

export interface McpFileRequirement extends McpRequirementBase {
  kind: "file";
  /** %ENVVAR% / ${ENVVAR} / ~ are expanded. Used when no `platforms` variant matches. */
  path?: string;
  platforms?: Partial<Record<McpPlatformKey, string>>;
}

export interface McpPrebuildRequirement extends McpRequirementBase {
  kind: "prebuild";
  command: string;
  args: string[];
}

export interface McpEnvRequirement extends McpRequirementBase {
  kind: "env";
  name: string;
}

export interface McpManualRequirement extends McpRequirementBase {
  kind: "manual";
}

export type McpRequirement =
  | McpCommandRequirement
  | McpLoginRequirement
  | McpPortRequirement
  | McpFileRequirement
  | McpPrebuildRequirement
  | McpEnvRequirement
  | McpManualRequirement;

export type McpPreflightStatus = "ok" | "missing" | "unknown" | "manual";

export interface McpRequirementResult {
  requirement: McpRequirement;
  status: McpPreflightStatus;
  detail: string;
  fix: string;
}

export interface McpPreflightResult {
  serverId: string;
  serverName: string;
  results: McpRequirementResult[];
  /** False only when some result is "missing". */
  ok: boolean;
}

export interface McpExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface McpPreflightDeps {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  homedir: string;
  resolveCommand(name: string, overrideEnv?: string[]): string | null;
  exec(command: string, args: string[], opts: { timeoutMs: number }): Promise<McpExecResult>;
  tcpProbe(host: string, port: number, timeoutMs: number): Promise<boolean>;
  fileExists(p: string): boolean;
}

export interface McpPreflightEntry {
  id: string;
  name: string;
  requires?: unknown;
}

export interface McpPreflightOptions {
  /** Per-check timeout (default 5000). */
  timeoutMs?: number;
  /** Cheap cached-check for a prebuild: true = already warm, false/undefined = unknown. Never run by default. */
  offlineProbe?: (req: McpPrebuildRequirement, deps: McpPreflightDeps) => Promise<boolean | undefined>;
}

const DEFAULT_CHECK_TIMEOUT_MS = 5000;
const DEFAULT_PREBUILD_TIMEOUT_MS = 300_000;

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function expandPath(raw: string, deps: McpPreflightDeps): string {
  let out = raw.replace(/%([^%]+)%/g, (m, n: string) => deps.env[n] ?? m);
  out = out.replace(/\$\{([^}]+)\}/g, (m, n: string) => deps.env[n] ?? m);
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\")) out = deps.homedir + out.slice(1);
  return out;
}

function unresolved(p: string): boolean {
  return /%[^%]+%|\$\{[^}]+\}/.test(p);
}

function result(requirement: McpRequirement, status: McpPreflightStatus, detail: string): McpRequirementResult {
  return { requirement, status, detail, fix: requirement.fix };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<{ timedOut: true } | { timedOut: false; value: T }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
    work.then(
      (value) => { clearTimeout(timer); resolve({ timedOut: false, value }); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

async function runCheck(req: McpRequirement, deps: McpPreflightDeps, timeoutMs: number): Promise<McpRequirementResult> {
  switch (req.kind) {
    case "command": {
      const found = deps.resolveCommand(req.name, req.overrideEnv);
      if (found) return result(req, "ok", `found ${req.name}`);
      const over = req.overrideEnv && req.overrideEnv.length > 0 ? `; override with ${req.overrideEnv.join(" or ")}` : "";
      return result(req, "missing", `${req.name} was not found on PATH or the known install locations${over}`);
    }
    case "login": {
      const bin = deps.resolveCommand(req.command, req.overrideEnv);
      if (!bin) return result(req, "unknown", `${req.command} not found, sign-in not checked`);
      const r = await deps.exec(bin, req.args, { timeoutMs });
      if (r.code === 0) return result(req, "ok", "signed in");
      if (r.code === null) return result(req, "unknown", "sign-in check did not complete");
      return result(req, "missing", `${req.command} ${req.args.join(" ")} exited with code ${r.code}`);
    }
    case "port": {
      const open = await deps.tcpProbe(req.host, req.port, timeoutMs);
      return open
        ? result(req, "ok", `${req.host}:${req.port} is accepting connections`)
        : result(req, "missing", `nothing is listening on ${req.host}:${req.port}`);
    }
    case "file": {
      const raw = (req.platforms && req.platforms[deps.platform as McpPlatformKey]) ?? req.path;
      if (!raw) return result(req, "unknown", `no path declared for platform ${deps.platform}`);
      const expanded = expandPath(raw, deps);
      if (unresolved(expanded)) return result(req, "unknown", `could not expand environment variables in ${raw}`);
      return deps.fileExists(expanded)
        ? result(req, "ok", `found ${expanded}`)
        : result(req, "missing", `${expanded} does not exist`);
    }
    case "env": {
      const v = deps.env[req.name];
      return v !== undefined && v !== ""
        ? result(req, "ok", `${req.name} is set`)
        : result(req, "missing", `${req.name} is not set`);
    }
    case "prebuild":
      return result(req, "unknown", "first-run download not verified; run the fix command once to warm it");
    case "manual":
      return result(req, "manual", "cannot be checked automatically");
    default:
      return result(req as McpRequirement, "unknown", `unrecognized requirement kind "${String((req as { kind?: unknown }).kind)}"`);
  }
}

/** Evaluates one requirement. Never rejects; throws and timeouts become "unknown". */
export async function checkRequirement(
  req: McpRequirement,
  deps: McpPreflightDeps,
  opts: McpPreflightOptions = {},
): Promise<McpRequirementResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS;
  const safeReq: McpRequirement = isRecord(req) ? req : ({ kind: "manual", label: "invalid requirement", fix: "" } as McpRequirement);
  try {
    if (safeReq.kind === "prebuild" && opts.offlineProbe) {
      const probed = await withTimeout(opts.offlineProbe(safeReq, deps), timeoutMs);
      if (!probed.timedOut && probed.value === true) return result(safeReq, "ok", "already warmed");
      return await runCheck(safeReq, deps, timeoutMs);
    }
    const outcome = await withTimeout(runCheck(safeReq, deps, timeoutMs), timeoutMs + 500);
    if (outcome.timedOut) return result(safeReq, "unknown", `check timed out after ${timeoutMs} ms`);
    return outcome.value;
  } catch (err) {
    return result(safeReq, "unknown", `check failed: ${errText(err)}`);
  }
}

/** Runs the first-run warm command for the installer. Never rejects; a timeout is "unknown", not "missing". */
export async function runPrebuild(
  req: McpPrebuildRequirement,
  deps: McpPreflightDeps,
  opts: { timeoutMs?: number } = {},
): Promise<McpRequirementResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PREBUILD_TIMEOUT_MS;
  try {
    const bin = deps.resolveCommand(req.command);
    if (!bin) return result(req, "missing", `${req.command} was not found on PATH or the known install locations`);
    const r = await deps.exec(bin, req.args, { timeoutMs });
    if (r.code === 0) return result(req, "ok", "warmed");
    if (r.code === null) return result(req, "unknown", `warm-up did not finish within ${timeoutMs} ms`);
    return result(req, "unknown", `warm-up exited with code ${r.code}`);
  } catch (err) {
    return result(req, "unknown", `warm-up failed: ${errText(err)}`);
  }
}

/** Preflights each server: checks within a server run sequentially, servers run in parallel. */
export async function runMcpPreflight(
  entries: McpPreflightEntry[],
  deps: McpPreflightDeps,
  opts: McpPreflightOptions = {},
): Promise<McpPreflightResult[]> {
  return Promise.all(
    entries.map(async (entry): Promise<McpPreflightResult> => {
      const results: McpRequirementResult[] = [];
      const list = Array.isArray(entry.requires) ? entry.requires : [];
      for (const req of list) {
        results.push(await checkRequirement(req as McpRequirement, deps, opts));
      }
      return {
        serverId: entry.id,
        serverName: entry.name,
        results,
        ok: !results.some((r) => r.status === "missing"),
      };
    }),
  );
}

/** Plain-text report: one block per server that is not fully ok, then a one-line count. */
export function formatPreflightReport(results: McpPreflightResult[]): string {
  const lines: string[] = [];
  let blocked = 0;
  let attention = 0;
  for (const server of results) {
    const notOk = server.results.filter((r) => r.status !== "ok");
    if (notOk.length === 0) continue;
    if (!server.ok) blocked++;
    else attention++;
    lines.push(`${server.serverName} (${server.serverId})`);
    for (const r of notOk) {
      lines.push(`  ${r.requirement.label}: ${r.status} — ${r.fix || r.detail}`);
    }
    lines.push("");
  }
  const clean = results.length - blocked - attention;
  lines.push(`${results.length} servers checked: ${clean} ready, ${blocked} missing a dependency, ${attention} need a manual or unverified step.`);
  return lines.join("\n");
}

// ---- default (real) dependencies ----

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function resolveOverride(name: string, vars: string[], env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null | undefined {
  let sawOverride = false;
  for (const v of vars) {
    const val = (env[v] || "").trim();
    if (!val) continue;
    sawOverride = true;
    if (isFile(val)) return val;
    // The override may name the containing folder.
    const exts = platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
    for (const ext of exts) {
      const candidate = path.join(val, name + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return sawOverride ? null : undefined;
}

function resolveOnPath(name: string, env: Record<string, string | undefined>, platform: NodeJS.Platform): string | null {
  const sep = platform === "win32" ? ";" : ":";
  const exts = platform === "win32"
    ? (env["PATHEXT"] || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).concat([""])
    : [""];
  const cwd = process.cwd().toLowerCase();
  for (const dir of (env["PATH"] || env["Path"] || "").split(sep)) {
    // Relative entries and (on Windows) the cwd are skipped so a project folder cannot plant a binary.
    if (!dir || !path.isAbsolute(dir)) continue;
    if (platform === "win32" && path.resolve(dir).toLowerCase() === cwd) continue;
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

function defaultResolveCommand(name: string, overrideEnv?: string[]): string | null {
  const env = process.env;
  const platform = process.platform;
  try {
    const over = resolveOverride(name, overrideEnv ?? [], env, platform);
    if (over !== undefined) return over;
    const onPath = resolveOnPath(name, env, platform);
    if (onPath) return onPath;
    if (name === "codex") {
      // Slow (spawns probes), so only after the cheap PATH walk; reuses the repo ladder (npm prefix, Homebrew, VS Code extension).
      try {
        return discoverCodexBinary();
      } catch {
        return null;
      }
    }
    if (platform !== "win32") {
      return findOnPosixLadder(name, { platform, env, isFile }).bin ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

function defaultExec(command: string, args: string[], opts: { timeoutMs: number }): Promise<McpExecResult> {
  return new Promise((resolve, reject) => {
    // Node refuses to spawn .cmd/.bat without a shell on Windows; args come from the catalog, not user input.
    const needsShell = process.platform === "win32" && (/\.(cmd|bat)$/i.test(command) || !/[\\/.]/.test(command));
    const file = needsShell && /\s/.test(command) ? `"${command}"` : command;
    try {
      execFile(
        file,
        args,
        { cwd: os.tmpdir(), timeout: opts.timeoutMs, windowsHide: true, shell: needsShell, encoding: "utf8", maxBuffer: 1024 * 1024 },
        (err, stdout, stderr) => {
          if (!err) return resolve({ code: 0, stdout, stderr });
          const e = err as NodeJS.ErrnoException & { killed?: boolean; code?: number | string };
          if (e.killed) return resolve({ code: null, stdout, stderr });
          if (typeof e.code === "number") return resolve({ code: e.code, stdout, stderr });
          reject(err);
        },
      );
    } catch (err) {
      reject(err);
    }
  });
}

function defaultTcpProbe(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const done = (ok: boolean): void => {
      socket.destroy();
      resolve(ok);
    };
    // A timeout is inconclusive (not a refusal), so it rejects and the caller reports "unknown".
    socket.setTimeout(timeoutMs, () => { socket.destroy(); reject(new Error(`connect to ${host}:${port} timed out after ${timeoutMs} ms`)); });
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

export function createDefaultPreflightDeps(): McpPreflightDeps {
  return {
    env: process.env,
    platform: process.platform,
    homedir: os.homedir(),
    resolveCommand: defaultResolveCommand,
    exec: defaultExec,
    tcpProbe: defaultTcpProbe,
    fileExists: isFile,
  };
}
