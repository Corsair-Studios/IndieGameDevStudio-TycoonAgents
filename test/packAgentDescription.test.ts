/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  buildAgentMarkdown,
  healPackAgentDescription,
  REGULAR_AGENTS,
  type PackAgent,
} from "../src/host/vscode/packCatalog";
import { isReviewerClassAgent } from "../src/core/agentSettingsRoute";

const catalog = JSON.parse(fs.readFileSync(path.join(process.cwd(), "media", "packs", "catalog.json"), "utf8")) as Array<{ id: string; agents?: PackAgent[]; agent?: PackAgent }>;
const packAgent = (packId: string, id: string): PackAgent => {
  const pack = catalog.find((p) => p.id === packId);
  const found = (pack?.agents ?? (pack?.agent ? [pack.agent] : [])).find((a) => a.id === id);
  assert.ok(found, `${packId}/${id} in catalog`);
  return found;
};

function frontmatterDescription(md: string): string {
  const m = /^description: (.*)$/m.exec(md);
  assert.ok(m, "description line present");
  return JSON.parse(m[1]) as string;
}

for (const [id, short] of [
  ["verse-expert", "Writes and refactors UEFN Verse device scripts and island gameplay."],
  ["uefn-auditor", "Reviews and validates UEFN Verse for correctness, deprecations, and API compliance."],
] as const) {
  test(`${id} generates a short description and keeps the full role in the body`, () => {
    const a = packAgent("uefn", id);
    const md = buildAgentMarkdown(a, "uefn");
    assert.equal(frontmatterDescription(md), short);
    assert.ok(a.role.length > 1000, "role stays the long rulebook text");
    assert.ok(md.includes(`## Role\n${a.role}\n\n## Keywords`), "body Role section holds the exact catalog role");
  });
}

test("agents without a description keep the previous output", () => {
  const web = packAgent("playwright", "web-qa");
  assert.equal(web.description, undefined);
  assert.equal(frontmatterDescription(buildAgentMarkdown(web, "playwright")), web.role);
  const coding = REGULAR_AGENTS.find((a) => a.id === "coding-specialist")!;
  const md = buildAgentMarkdown(coding);
  assert.ok(md.startsWith(`---\nname: coding-specialist\ndescription: ${JSON.stringify(coding.role)}\nmodel: sonnet\ndisallowedTools: Agent\n---\n`));
});

test("uefn-auditor stays reviewer-class with the short description", () => {
  const md = buildAgentMarkdown(packAgent("uefn", "uefn-auditor"), "uefn");
  assert.equal(isReviewerClassAgent("uefn-auditor"), true);
  assert.equal(isReviewerClassAgent("uefn-auditor", { description: frontmatterDescription(md) }), true);
});

test("healPackAgentDescription shortens an exact full-role description only", () => {
  const a = packAgent("uefn", "verse-expert");
  const old = buildAgentMarkdown({ ...a, description: undefined }, "uefn");
  assert.equal(frontmatterDescription(old), a.role);
  const healed = healPackAgentDescription(old, a);
  assert.ok(healed !== null);
  assert.equal(healed, buildAgentMarkdown(a, "uefn"));
  assert.equal(healPackAgentDescription(healed!, a), null, "idempotent");
  const crlf = old.replace(/\n/g, "\r\n");
  assert.equal(healPackAgentDescription(crlf, a), buildAgentMarkdown(a, "uefn").replace(/\n/g, "\r\n"));
});

test("healPackAgentDescription leaves user-edited, relay-managed and description-less agents alone", () => {
  const a = packAgent("uefn", "uefn-auditor");
  const old = buildAgentMarkdown({ ...a, description: undefined }, "uefn");
  const edited = old.replace(/^description: .*$/m, `description: ${JSON.stringify("My own wording")}`);
  assert.equal(healPackAgentDescription(edited, a), null);
  assert.equal(healPackAgentDescription(old.replace("tycoon_pack: uefn\n", "tycoon_pack: uefn\ntycoon_relay: true\n"), a), null);
  const web = packAgent("playwright", "web-qa");
  assert.equal(healPackAgentDescription(buildAgentMarkdown(web, "playwright"), web), null);
});

test("healPackAgentDescription heals an older shipped role found in both description and body", () => {
  const a = packAgent("uefn", "verse-expert");
  const oldRole = "Older shipped role text.\nWith a second line and: colons.";
  const old = buildAgentMarkdown({ ...a, role: oldRole, description: undefined }, "uefn");
  const healed = healPackAgentDescription(old, a);
  assert.ok(healed !== null);
  assert.equal(frontmatterDescription(healed!), a.description);
  assert.ok(healed!.includes(`## Role\n${oldRole}\n`), "body untouched");
  const crlf = old.replace(/\n/g, "\r\n");
  const healedCrlf = healPackAgentDescription(crlf, a);
  assert.equal(healedCrlf, healed!.replace(/\n/g, "\r\n"));
});

test("healPackAgentDescription leaves a description that differs from the body role, or a relay file, alone", () => {
  const a = packAgent("uefn", "verse-expert");
  const old = buildAgentMarkdown({ ...a, role: "Older shipped role text.", description: undefined }, "uefn");
  assert.equal(healPackAgentDescription(old.replace(/^description: .*$/m, `description: ${JSON.stringify("Edited by user")}`), a), null);
  assert.equal(healPackAgentDescription(old.replace("tycoon_pack: uefn\n", "tycoon_pack: uefn\ntycoon_relay: true\n"), a), null);
});
