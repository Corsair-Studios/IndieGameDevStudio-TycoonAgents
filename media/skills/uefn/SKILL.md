---
name: uefn
description: Unreal Editor for Fortnite + Verse device scripting and live-edit workflows.
---

# UEFN

Guidance for building UEFN islands and Verse device scripts. Pairs with the
**UEFN Bridge (Trashbyrd's Power Tools)** MCP for live-editor control
(`uefn_*` tools: read/set actor properties, run audits, browse materials and
textures, inspect the level).

## Relationship to Power Tools

TycoonAgents does not install, stage, bundle, or download the UEFN live-editor
bridge. The bridge (the Power Tools MCP server, key `powertools` or `uefn-bridge`, and its in-editor Python
counterpart) is **Trashbyrd's Power Tools**, a separate third-party project
the user installs and configures themselves — see the `uefn-bridge` entry in
the MCP catalog (`media/mcp/catalog.json`) and `.mcp.json.example` at the repo
root for the exact `mcpServers` shape, or Power Tools' own INSTALL.md
(https://github.com/Corsair-Studios/trashbyrds-uefn-power-tools). This skill
covers Verse/device authoring conventions and how the agents use the bridge's
`uefn_*` tools once it's connected; it assumes Power Tools is already set up.

## Setup & prerequisites

Full bridge install steps, requirements, and troubleshooting live in the
**uefn-bridge** skill — see that skill's `Requirements` and `Installation`
sections. Without the bridge connected, this skill still covers Verse/device
authoring.

## Agents & digest auto-detection

Installing the UEFN pack creates two agents:

- **verse-expert** — authors and refactors Verse device scripts and island
  gameplay.
- **uefn-auditor** — reviews and validates Verse for correctness, deprecations,
  and API compliance (it does not author features).

Both agents **auto-detect the current API**. Before writing or auditing, they
recursively search the UEFN data root (`%LOCALAPPDATA%\UnrealEditorFortnite`)
and the open project for the digest files `Verse.digest.verse`,
`Fortnite.digest.verse`, and `UnrealEngine.digest.verse`. When multiple copies
exist, the **most recently modified** one wins — that reflects the latest
installed Verse/Fortnite/Unreal API — and the agents treat those digests as the
authoritative surface for available classes, devices, and APIs. UEFN project
presence is confirmed via `.verse` files, a `.uproject`, or a `Content/Verse/`
directory.

## UEFN 44.00 and 43.00

The digests win over this list. "Not publishable" below means an island using
the feature cannot be published; use it for prototyping only and say so.

Spatial math:

- Default to `/Verse.org/SpatialMath`. `/UnrealEngine.com/Temporary/SpatialMath`
  is deprecated (works in 44.00, warns per use from 45.00). Converting: X/Y/Z
  become Forward/Left/Up; negate Left for positions and directions, not scales.
- Exception: `/Verse.org/SpatialMath` has no `vector2`. The Temporary
  `vector2` and `vector2i` are aliases of the `/UnrealEngine.com/Temporary/UI`
  types; importing both Temporary modules was reported to make `vector2` calls
  ambiguous (the 44.00 analyzer did not reproduce it; qualify the type anyway).

New and publishable:

- Custom characters and cosmetics, module `/UnrealEngine.com/Characters/Cosmetics`
  (the Fortnite side is `fort_cosmetic_component`). Subclass `fort_outfit_cosmetic`
  and base its prefab on a body-type template: `masculine_medium_outfit_template`,
  `feminine_medium_outfit_template`, `masculine_large_outfit_template`,
  `feminine_large_outfit_template`. `creative_mannequin_outfit` is the built-in outfit.
- Business rule: permanently replacing players' outfits makes an island
  published on or after 2026-12-02 ineligible for engagement payouts;
  temporary rule-based swaps stay eligible.
- Map API, `/Fortnite.com/UI/Map`: `map_layer` with `AddMapLayer`,
  `RemoveMapLayer`, `GetMapLayers`. A layer shows a
  `map_capture_source`, `map_texture_source` or `map_material_source`. Layers
  clear at round end.
- Health pipeline, not experimental: `GetHealthPools`, `GetHealthPool`,
  `AddHealthPool`, `RemoveHealthPool` on `health_component`; pools are
  `health_pool_entry` classes (`fort_health`, `fort_shield`,
  `fort_overshield`) identified by the tags `fort_health_tag`, `fort_shield_tag`,
  `fort_overshield_tag`. Do not rely on it for vehicles, building props or wildlife.
- Scene Graph cameras and modifier stacks, not experimental. Stackable modifiers:
  `fort_attach_to_entity_camera_modifier`, `fort_boom_arm_camera_modifier`,
  `fort_offset_camera_modifier`; stacks are `PreCameraModifiers`,
  `PostCameraModifiers`, `PresentationCameraModifiers`. `AddModifier` takes no
  position and modifiers run in add order. The Fixed Angle, Orbit and Fixed
  Point camera modifiers and the Dampen modifiers are gone.
- `day_sequence_device` (not experimental): `Enable`, `Disable`, `FadeIn`, `FadeOut`.
- Skeletal meshes as mesh components (Project Settings, Verse): references need
  the `_asset` suffix (error 3509). Projects using Scene Graph Animation must
  turn the setting off before publishing.

Experimental, not publishable (check `@experimental` in the digest):

- Scene Graph input (`/Verse.org/Input/InputPriorities`), navigation (`FindPath`),
  loot pools (`/Fortnite.com/LootPools`), perception (sight, hearing, touch),
  `fort_field_of_view_camera_modifier`, and the guard and animal NPC templates
  (`guard_template`, `boar`, `chicken`, `raptor`, `wolf`), so custom NPC outfits
  (Guard Template) are not publishable. The player outfit types
  (`fort_outfit_cosmetic`, `fort_cosmetic_loadout_component`) carry no
  `@experimental` in the digest.

Other 44.00 changes:

- Scene Graph entity and prefab names must follow Verse identifier rules.
  A project `UI` module needs fully qualified references (error 3588).
- Reparenting a component to another entity now logs an error and will be blocked.
- `first` over only a generator can fail; use it in a failure context, e.g.
  `if (First := first{X : Candidates}): set Chosen = First`. A bare constant
  binding or `set Chosen = first{...}` is rejected (3512, 3502).
- Bit shifts: `BitShiftLeft[1, 3]` and `BitShiftRight[8, 1]` compile in the 44.00
  analyzer. They can fail (square brackets, failure context, `int` result);
  the `<<` and `>>` operators were not accepted as proven.
- `@editable` maps are allowed.

From 43.00:

- `tag_view` is deprecated; use the `has_tags` interface. `tag_search_criteria`
  is deprecated; use `FindCreativeObjectsWithTag`.
- Built-in entity classes, including the weapon templates, are no longer
  `<final>`, so they can be subclassed.
- On `perspective_camera_component`, `FieldOfViewDegrees` is now `FieldOfView`
  (radians). `GlobalModifierPosition`, `VisualModifierPosition` and
  `FarClippingPlaneDistance` are removed; `NearClippingPlaneDistance` is an option.
- The `weak_map` limit is 6 per project module.
- Qualified member access can report "unknown member" if the member moved to a
  parent class (drop the qualifier or name the parent). Material classes that
  now inherit from each other can have conflicting extension methods (remove an
  identical copy, rename differing ones).
- Verse respects asset redirectors: references through one produce a
  deprecation warning. Update the references.
- Teleporter devices support props; use `TeleportPropEvent`.

## Common-errors pre-flight reference

`verse-common-errors.md` in this skill folder is a last resort: consult it
only after the Verse LSP / bridge diagnostics have failed to resolve an
error, because reading it costs a large number of tokens. It documents the
non-existent APIs and idioms LLMs commonly hallucinate into Verse, the
highest-value compile-error rules (`set` for mutation, `<suspends>`, failure
contexts, effect specifiers, options), and a reminder that the digest files
always override memorized signatures.

Source: Trashbyrd's Power Tools (the Python bridge + `uefn-server.ts` wrapper).
