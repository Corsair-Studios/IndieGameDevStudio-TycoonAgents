/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import {
  runMcpPreflight,
  runPrebuild,
  formatPreflightReport,
  createDefaultPreflightDeps,
  type McpPreflightResult,
  type McpPrebuildRequirement,
  type McpRequirement,
} from "../../core/mcpPreflight";

/**
 * Thin VS Code wrapper over src/core/mcpPreflight.ts: surfaces missing MCP
 * dependencies at install time, offers the first-run prebuild, and keeps a
 * machine-readable copy at <root>/.claude/tycoon/mcp-preflight.json.
 * Everything here is fail-open: a preflight problem never blocks an install.
 */

export interface PreflightCatalogEntry {
  id: string;
  name: string;
  requires?: unknown;
}

export interface PreflightHostContext {
  /** Workspace root the entry was installed for; "" skips the JSON hand-off file. */
  root: string;
}

const CHANNEL_NAME = "TycoonAgents MCP Setup";
const PREFLIGHT_FILE = path.join(".claude", "tycoon", "mcp-preflight.json");
const COPY_FIX = "Copy fix command";
const SHOW_ALL = "Show all";

let channel: vscode.OutputChannel | undefined;

function getChannel(): vscode.OutputChannel {
  if (channel === undefined) channel = vscode.window.createOutputChannel(CHANNEL_NAME);
  return channel;
}

function log(message: string): void {
  try { getChannel().appendLine(message); } catch { /* output channel unavailable */ }
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function quoteArg(a: string): string {
  return /\s/.test(a) ? `"${a}"` : a;
}

/** Writes the preflight JSON (merged by serverId). Never throws. No detail strings, env values or secrets. */
function writePreflightFile(root: string, results: McpPreflightResult[], replaceAll: boolean): void {
  if (root === "") return;
  try {
    const file = path.join(root, PREFLIGHT_FILE);
    let previous: Array<Record<string, unknown>> = [];
    if (!replaceAll) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { results?: unknown };
        if (Array.isArray(parsed.results)) previous = parsed.results as Array<Record<string, unknown>>;
      } catch { /* absent or unreadable: start fresh */ }
    }
    const fresh = results.map((r) => ({
      serverId: r.serverId,
      serverName: r.serverName,
      ok: r.ok,
      results: r.results.map((x) => ({
        kind: x.requirement.kind,
        label: x.requirement.label,
        status: x.status,
        fix: x.fix,
      })),
    }));
    const freshIds = new Set(fresh.map((f) => f.serverId));
    const merged = [...previous.filter((p) => !freshIds.has(String(p.serverId))), ...fresh];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ generatedAt: new Date().toISOString(), results: merged }, null, 2));
    fs.renameSync(tmp, file);
  } catch (e) {
    log(`Could not write ${PREFLIGHT_FILE}: ${errText(e)}`);
  }
}

async function offerPrebuild(entry: PreflightCatalogEntry, result: McpPreflightResult): Promise<void> {
  const reqs = Array.isArray(entry.requires) ? (entry.requires as McpRequirement[]) : [];
  const prebuild = reqs.find((r): r is McpPrebuildRequirement => !!r && r.kind === "prebuild");
  if (prebuild === undefined) return;
  const commandResults = result.results.filter((r) => r.requirement.kind === "command");
  const forThisCommand = commandResults.filter((r) => (r.requirement as { name?: string }).name === prebuild.command);
  // A command requirement for the prebuild binary must have resolved ok; without one, runPrebuild resolves it itself.
  if (forThisCommand.some((r) => r.status !== "ok")) return;
  if (forThisCommand.length === 0 && commandResults.some((r) => r.status !== "ok")) return;

  const manual = `${prebuild.command} ${prebuild.args.map(quoteArg).join(" ")}`.trim();
  const outcome = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `Preparing ${entry.name} (first-run download)…`,
      cancellable: true,
    },
    async (_progress, token) => {
      const cancelled = new Promise<"cancelled">((resolve) => { token.onCancellationRequested(() => resolve("cancelled")); });
      return Promise.race([runPrebuild(prebuild, createDefaultPreflightDeps(), {}), cancelled]);
    },
  );
  if (outcome === "cancelled") {
    log(`${entry.name}: first-run download cancelled. Run by hand: ${manual}`);
    return;
  }
  if (outcome.status === "ok") {
    log(`${entry.name}: first-run download finished.`);
    return;
  }
  log(`${entry.name}: first-run download ${outcome.status}: ${outcome.detail}`);
  void vscode.window.showWarningMessage(
    `${entry.name}: the first-run download did not finish. Claude Code may time out connecting until it is done. Run this once in a terminal: ${manual}`,
  );
}

/**
 * Preflight one just-installed catalog entry and surface the outcome. Call after a
 * successful registration; does not throw. The prebuild (if any) runs without
 * blocking the caller beyond the quick checks.
 */
export async function runPreflightForInstalledEntry(entry: PreflightCatalogEntry, ctx: PreflightHostContext): Promise<void> {
  try {
    const [result] = await runMcpPreflight([entry], createDefaultPreflightDeps());
    if (result === undefined) return;
    writePreflightFile(ctx.root, [result], false);

    const missing = result.results.find((r) => r.status === "missing");
    if (missing !== undefined) {
      log(formatPreflightReport([result]));
      // Detached: the notification promise only settles on user action, so the
      // prebuild below must not wait on it.
      void Promise.resolve(
        vscode.window.showWarningMessage(
          `${result.serverName} is installed but not ready: ${missing.requirement.label} is missing. ${missing.fix}`,
          COPY_FIX,
          SHOW_ALL,
        ),
      )
        .then(async (pick) => {
          if (pick === COPY_FIX) await vscode.env.clipboard.writeText(missing.fix);
          else if (pick === SHOW_ALL) {
            getChannel().appendLine(formatPreflightReport([result]));
            getChannel().show(true);
          }
        })
        .catch((e) => {
          log(`Preflight warning handling for ${entry.id} failed: ${errText(e)}`);
        });
    } else {
      const manual = result.results.filter((r) => r.status === "manual");
      if (manual.length > 0) {
        void vscode.window.showInformationMessage(
          `${result.serverName} needs a manual step before it works: ${manual.map((m) => m.fix || m.requirement.label).join("; ")}`,
        );
      }
    }
    await offerPrebuild(entry, result);
  } catch (e) {
    log(`Preflight for ${entry.id} failed (install not affected): ${errText(e)}`);
  }
}

/** Fire-and-forget wrapper for install paths: the install UI never waits on the preflight. */
export function schedulePreflightForInstalledEntry(entry: PreflightCatalogEntry | undefined, ctx: PreflightHostContext): void {
  if (entry === undefined) return;
  void runPreflightForInstalledEntry(entry, ctx);
}

/**
 * Registers `tycoonagents.checkMcpSetup`. `enumerate` returns the catalog entries
 * currently registered for the workspace (host-supplied so this file stays free of panel state).
 */
export function registerCheckMcpSetupCommand(
  context: vscode.ExtensionContext,
  enumerate: (root: string) => PreflightCatalogEntry[],
): void {
  const out = getChannel();
  context.subscriptions.push({ dispose: () => { out.dispose(); if (channel === out) channel = undefined; } });
  context.subscriptions.push(
    vscode.commands.registerCommand("tycoonagents.checkMcpSetup", async () => {
      try {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
        if (root === "") {
          void vscode.window.showInformationMessage("TycoonAgents: open a workspace folder to check MCP server setup.");
          return;
        }
        const entries = enumerate(root);
        const results = await runMcpPreflight(entries, createDefaultPreflightDeps());
        const report = results.length === 0 ? "No catalog MCP servers are registered for this workspace." : formatPreflightReport(results);
        const o = getChannel();
        o.appendLine(`--- MCP setup check ${new Date().toISOString()} ---`);
        o.appendLine(report);
        o.show(true);
        writePreflightFile(root, results, true);
      } catch (e) {
        log(`MCP setup check failed: ${errText(e)}`);
        void vscode.window.showErrorMessage(`TycoonAgents: MCP setup check failed: ${errText(e)}`);
      }
    }),
  );
}
