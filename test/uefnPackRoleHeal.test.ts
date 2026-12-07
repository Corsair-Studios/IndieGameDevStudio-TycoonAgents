/*
 * TycoonAgents - https://x.com/thetrashbyrd
 * Releases: https://github.com/Corsair-Studios/TycoonAgents/releases
 * Attribution header - optional; end users may remove it.
 */

// UEFN pack role refresh (UEFN 44.00): an installed verse-expert / uefn-auditor
// file still holding the previously shipped Role is moved to the current catalog
// role through the same calls the pack-refresh path makes
// (panel.ts _ensureInstalledPacksFresh); an edited Role and user extras survive.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildAgentMarkdown,
  healPackAgentDescription,
  regenerateAgentMarkdownKeepingExtras,
  resyncAgentFrontmatterFields,
  resyncAgentRoleSection,
  REGULAR_AGENTS,
  SUPERSEDED_ROLES,
} from "../src/host/vscode/packCatalog";

type PackAgent = { id: string; name: string; model: string; role: string; description?: string; keywords: string };
const catalog = JSON.parse(readFileSync(join(process.cwd(), "media", "packs", "catalog.json"), "utf8")) as Array<{ id: string; agents?: PackAgent[]; agent?: PackAgent }>;
const uefn = catalog.find((p) => p.id === "uefn")!;
const packAgent = (id: string): PackAgent => {
  const found = (uefn.agents ?? []).find((a) => a.id === id);
  assert.ok(found, `uefn/${id} in catalog`);
  return found;
};

const DESCRIPTIONS: Record<string, string> = {
  "verse-expert": "Writes and refactors UEFN Verse device scripts and island gameplay.",
  "uefn-auditor": "Reviews and validates UEFN Verse for correctness, deprecations, and API compliance.",
};
const EXTRA = "## Report Format\n\nReturn: outcome, file:line.\n";

// Mirrors panel.ts _ensureInstalledPacksFresh for one installed pack agent.
// `silent` is what the automatic refresh uses; the non-silent form is the explicit re-install.
function refresh(existing: string, a: PackAgent, silent = true): string {
  const merged = regenerateAgentMarkdownKeepingExtras(existing, buildAgentMarkdown(a, "uefn"), { silent });
  const shortened = healPackAgentDescription(merged, a) ?? merged;
  return resyncAgentFrontmatterFields(shortened, a) ?? shortened;
}

for (const id of ["verse-expert", "uefn-auditor"]) {
  const a = packAgent(id);

  test(`${id}: explicit re-install moves every superseded role to the current catalog role, keeping description and extras`, () => {
    const olds = SUPERSEDED_ROLES[id];
    assert.ok(olds && olds.length > 0, "has superseded roles");
    const current = buildAgentMarkdown(a, "uefn");
    for (const oldRole of olds) {
      assert.notEqual(oldRole, a.role);
      // Frontmatter extras: a fallback line the user added, plus a trailing section.
      const oldMd = buildAgentMarkdown({ ...a, role: oldRole }, "uefn").replace("tycoon_pack: uefn\n", "tycoon_pack: uefn\nfallback: codex\n") + "\n" + EXTRA;
      const healed = refresh(oldMd, a, false);
      assert.ok(healed.includes(`## Role\n${a.role}\n`), "role is current");
      assert.ok(!healed.includes(oldRole), "old role gone");
      assert.ok(healed.includes("\ndescription: " + JSON.stringify(a.description) + "\n"), "description kept");
      assert.ok(healed.endsWith("\n" + EXTRA));
      assert.equal(healed, current + "\n" + EXTRA); // explicit re-install regenerates the frontmatter head
    }
  });

  test(`${id}: a user-edited Role is not rewritten`, () => {
    for (const oldRole of SUPERSEDED_ROLES[id]) {
      const edited = buildAgentMarkdown({ ...a, role: oldRole + " Also always use tabs." }, "uefn").replace("tycoon_pack: uefn\n", "tycoon_pack: uefn\nfallback: codex\n") + "\n" + EXTRA;
      assert.equal(refresh(edited, a), edited);
    }
  });

  test(`${id}: a file already holding the current role is unchanged`, () => {
    const current = buildAgentMarkdown(a, "uefn");
    assert.equal(refresh(current, a), current);
    const withExtra = current + "\n" + EXTRA;
    assert.equal(refresh(withExtra, a), withExtra);
    const once = refresh(buildAgentMarkdown({ ...a, role: SUPERSEDED_ROLES[id][0] }, "uefn"), a);
    assert.equal(refresh(once, a), once);
  });

  test(`${id}: current role names 44.00, superseded roles do not, and the catalog holds none of them`, () => {
    assert.match(a.role, /44\.00/);
    for (const oldRole of SUPERSEDED_ROLES[id]) {
      assert.doesNotMatch(oldRole, /44\.00/);
      assert.ok(!JSON.stringify(catalog).includes(JSON.stringify(oldRole).slice(1, -1)), "old role absent from catalog");
    }
  });

  test(`${id}: catalog description is the pinned short text`, () => {
    assert.equal(a.description, DESCRIPTIONS[id]);
  });
}

// ---- silent pack-refresh path (the role embeds a "## MCP server routing" section) ----

const headings = (md: string): string[] => md.split("\n").filter((l) => /^## /.test(l));
const silent = (existing: string, a: PackAgent): string =>
  regenerateAgentMarkdownKeepingExtras(existing, buildAgentMarkdown(a, "uefn"), { silent: true });
const withExtras = (md: string): string => md.replace("tycoon_pack: uefn\n", "tycoon_pack: uefn\nfallback: codex\n") + "\n" + EXTRA;

for (const id of ["verse-expert", "uefn-auditor"]) {
  const a = packAgent(id);
  const current = buildAgentMarkdown(a, "uefn");
  const wantHeadings = headings(current);

  test(`${id}: silent refresh rewrites every superseded role in full, with no leftover or duplicate section`, () => {
    for (const oldRole of SUPERSEDED_ROLES[id]) {
      assert.match(oldRole, /\n## /, "fixture has an embedded heading");
      const old = withExtras(buildAgentMarkdown({ ...a, role: oldRole }, "uefn"));
      const healed = refresh(old, a);
      assert.equal(healed, withExtras(current));
      assert.deepEqual(headings(healed), [...wantHeadings, "## Report Format"]);
      assert.equal(headings(healed).filter((h) => h === "## MCP server routing").length, 1);
      assert.ok(healed.includes(`description: ${JSON.stringify(a.description)}\n`));
      assert.match(healed, /^fallback: codex$/m);
      assert.match(healed, new RegExp(`^model: ${a.model}$`, "m"));
      assert.ok(healed.endsWith("\n" + EXTRA));
    }
  });

  test(`${id}: silent refresh leaves an edited Role body, embedded section, or span tail byte-identical`, () => {
    for (const oldRole of SUPERSEDED_ROLES[id]) {
      const base = withExtras(buildAgentMarkdown({ ...a, role: oldRole }, "uefn"));
      const embedded = oldRole.indexOf("\n## ");
      const edits = [
        base.replace("## Role\n" + oldRole.slice(0, 20), "## Role\nEdited opening wording"),
        base.replace(oldRole.slice(embedded + 6, embedded + 30), "Edited embedded body xx"),
        base.replace(oldRole, oldRole + " Trailing user sentence."),
      ];
      for (const e of edits) {
        assert.notEqual(e, base);
        assert.equal(refresh(e, a), e);
      }
    }
  });

  test(`${id}: silent refresh is idempotent and CRLF files stay CRLF`, () => {
    const oldRole = SUPERSEDED_ROLES[id][0];
    const old = withExtras(buildAgentMarkdown({ ...a, role: oldRole }, "uefn"));
    const once = refresh(old, a);
    assert.equal(refresh(once, a), once);
    assert.equal(refresh(current, a), current);
    const crlf = old.replace(/\n/g, "\r\n");
    const healed = refresh(crlf, a);
    assert.equal(healed, once.replace(/\n/g, "\r\n"));
    assert.ok(!/(?<!\r)\n/.test(healed), "no bare LF");
    assert.equal(refresh(healed, a), healed);
  });

  test(`${id}: resyncAgentRoleSection rewrites the old role, is idempotent, and leaves an edited one alone`, () => {
    for (const oldRole of SUPERSEDED_ROLES[id]) {
      const old = buildAgentMarkdown({ ...a, role: oldRole }, "uefn");
      const healed = resyncAgentRoleSection(old, a.role, id);
      assert.equal(healed, current);
      assert.equal(resyncAgentRoleSection(current, a.role, id), current);
      const edited = buildAgentMarkdown({ ...a, role: oldRole + " Mine." }, "uefn");
      assert.equal(resyncAgentRoleSection(edited, a.role, id), edited);
    }
  });
}

test("regression: a regular agent's superseded role still heals, and another pack's agent is untouched", () => {
  const agent = REGULAR_AGENTS.find((x) => x.id === "ux-ui-designer")!;
  const gen = buildAgentMarkdown(agent, "worker");
  const old = buildAgentMarkdown({ ...agent, role: SUPERSEDED_ROLES["ux-ui-designer"][0] }, "worker") + "\n" + EXTRA;
  // Role body heals in the silent pass; the frontmatter description is moved by the separate frontmatter heal.
  assert.equal(resyncAgentFrontmatterFields(regenerateAgentMarkdownKeepingExtras(old, gen, { silent: true }), agent), gen + "\n" + EXTRA);
  const pw = catalog.find((p) => p.id === "playwright")!;
  const web = (pw.agents ?? (pw.agent ? [pw.agent] : []))[0];
  const webMd = buildAgentMarkdown(web, "playwright") + "\n" + EXTRA;
  assert.equal(regenerateAgentMarkdownKeepingExtras(webMd, buildAgentMarkdown(web, "playwright"), { silent: true }), webMd);
  const otherEdited = webMd.replace(web.role, "Custom.");
  assert.equal(regenerateAgentMarkdownKeepingExtras(otherEdited, buildAgentMarkdown(web, "playwright"), { silent: true }), otherEdited);
});
