"""Tests for verse_lint.py: the deterministic check for unguarded
`set Map[Key] = Value` subscript writes (missing the Verse 'decides'
failure context).

Ground truth for every trap below is the REAL 1,204-line file that
originally failed to compile with:

    "This invocation calls a function that has the 'decides' effect,
    which is not allowed by its context"

(illest_global_ui_manager.verse, 11 map-write sites, all now correct).
Each trap test reproduces one exact shape from that file.

verse_lint.py lives in media/skills/uefn/ (installs next to
verse-common-errors.md), NOT in media/uefn-bridge/, so it is loaded via
its own sys.path insert rather than _bridge_helpers' bridge-dir helpers.
"""
import os
import sys
import unittest

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.normpath(os.path.join(_THIS_DIR, "..", ".."))
SKILL_DIR = os.path.join(REPO_ROOT, "media", "skills", "uefn")

sys.path.insert(0, SKILL_DIR)
import verse_lint  # noqa: E402


def _lines(*lines):
    return "\n".join(lines)


class TruePositiveTests(unittest.TestCase):
    def test_bare_unguarded_write_is_flagged(self):
        src = _lines(
            "Foo<public>(Player:player):void=",
            "    set PlayerInitialized[Player] = true",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["line"], 2)
        self.assertEqual(findings[0]["target"], "PlayerInitialized")

    def test_non_vacuity_disabling_detection_makes_this_fail(self):
        """Proves the true-positive test above actually exercises the
        write-detection regex, not a vacuously-passing assertion: swap in
        a pattern that can never match, confirm zero findings result
        (i.e. the test WOULD fail), then restore the real detector."""
        src = _lines(
            "Foo<public>(Player:player):void=",
            "    set PlayerInitialized[Player] = true",
        )
        original = verse_lint._WRITE_RE
        try:
            verse_lint._WRITE_RE = verse_lint.re.compile(r"THIS_CAN_NEVER_MATCH_ANYTHING")
            neutered_findings = verse_lint.lint_verse_source(src, "x.verse")
            self.assertEqual(
                len(neutered_findings), 0,
                "sanity check itself is broken: neutering detection should "
                "silence the true positive",
            )
        finally:
            verse_lint._WRITE_RE = original
        # Detection restored -- the real true-positive test must pass again.
        restored_findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(restored_findings), 1)


class CorrectIdiomTests(unittest.TestCase):
    def test_bare_if_colon_idiom_is_not_flagged(self):
        """The universal correct idiom from the real file."""
        src = _lines(
            "Foo<public>(Player:player):void=",
            "    if:",
            "        set PlayerInitialized[Player] = true",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_multiple_writes_under_one_if_block_all_pass(self):
        src = _lines(
            "Foo<public>(Player:player):void=",
            "    if:",
            "        set PlayerCurrencyWidgets[Player] = WidgetMap",
            "        set PlayerCanvases[Player] = CurrencyCanvas",
            "        set PlayerInitialized[Player] = true",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_decides_function_permits_bare_write(self):
        src = _lines(
            "Foo<public><decides>(Player:player):void=",
            "    set PlayerInitialized[Player] = true",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])


class OptionBraceTests(unittest.TestCase):
    """Review-gate finding 1: `option{}` only permitted when the line
    LITERALLY starts with `option`, missing the documented assignment
    form (verse-common-errors.md:466,493) and flagging a correctly-guarded
    write as unguarded."""

    def test_option_assignment_form_from_docs_is_not_flagged(self):
        """The reviewer's exact repro shape."""
        src = _lines(
            "Foo<public>():void=",
            "    Result : ?logic = option{",
            "        set Map[Key] = true",
            "        true",
            "    }",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_option_bare_form_is_not_flagged(self):
        src = _lines(
            "Foo<public>():void=",
            "    option{",
            "        set Map[Key] = true",
            "    }",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_option_nested_inside_non_permitting_else_still_permits(self):
        src = _lines(
            "Foo<public>():void=",
            "    if (Cond):",
            "        DoA()",
            "    else:",
            "        Result : ?logic = option{",
            "            set Map[Key] = true",
            "            true",
            "        }",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_option_single_line_closed_form_is_not_flagged(self):
        """Review-gate finding 3: `option{ ... }` opened AND closed on one
        physical line was still flagged, because `_is_inline_guarded` only
        recognized same-line `if(`/`for(`, never `option{`."""
        src = _lines(
            "Foo<public>():void=",
            "    option{ set Map[Key] = true }",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_option_single_line_identifier_suffix_negatives_do_not_permit(self):
        for prefix in ("my_option{", "options{"):
            with self.subTest(prefix=prefix):
                src = _lines(
                    "Foo<public>():void=",
                    f"    {prefix} set Map[Key] = true }}",
                )
                findings = verse_lint.lint_verse_source(src, "x.verse")
                self.assertEqual(len(findings), 1)

    def test_option_identifier_suffix_negatives_do_not_permit(self):
        """`my_option{` and `options{` must NOT be treated as the `option`
        keyword -- only the bare keyword counts."""
        for prefix in ("my_option{", "options{"):
            with self.subTest(prefix=prefix):
                src = _lines(
                    "Foo<public>():void=",
                    f"    Result := {prefix}",
                    "        set Map[Key] = true",
                    "    }",
                )
                findings = verse_lint.lint_verse_source(src, "x.verse")
                self.assertEqual(len(findings), 1)


class TrapTests(unittest.TestCase):
    """Every trap is a real shape from illest_global_ui_manager.verse.
    Each MUST NOT be flagged."""

    def test_trap1_write_inlined_in_if_condition(self):
        src = _lines(
            "SetUIHidden<public>(Player:player,Hidden:logic):void=",
            "    if (set UIHidden[Player] = Hidden) {}",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap2_method_call_brackets_not_a_subscript_write(self):
        src = _lines(
            "CleanupRoomRewardCounterWidget<private>(TargetPlayer:player):void=",
            "    if:",
            "        PlayerCurrencyWidgets = PlayerCurrencyWidgets.RemoveByKey[TargetPlayer]",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap3_commented_out_map_write(self):
        src = _lines(
            "Foo<public>():void=",
            "    # if:",
            "    #     set PlayerDebugCanvases[Player] = DebugCanvas",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap4_read_via_walrus_looks_similar_but_is_not_a_write(self):
        src = _lines(
            "Foo<public>():void=",
            "    if (CurrencyWidget := WidgetMap[Currency]):",
            "        DoSomething()",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap5_find_returning_int_outside_failure_context(self):
        src = _lines(
            "Foo<public>():void=",
            "    Index := SomeArray.Find[TargetValue]",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap6_multiline_wrapped_subscript_is_a_documented_blind_spot(self):
        """Single-line-only detector: a write whose subscript/'=' wraps to
        the next physical line is silently NOT flagged. This is a known,
        documented limitation (see module docstring), not a bug -- the
        test locks in the current (silent) behavior so a future change
        that starts flagging it is a deliberate, visible decision."""
        src = _lines(
            "Foo<public>():void=",
            "    set SomeReallyLongMapNameHere[",
            "        Key",
            "    ] = Value",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])


class MixedGuardedUnguardedTests(unittest.TestCase):
    def test_only_unguarded_writes_in_a_mixed_file_are_flagged(self):
        src = _lines(
            "Foo<public>(Player:player):void=",              # 1
            "    if:",                                        # 2
            "        set Guarded1[Player] = true",             # 3 (guarded)
            "    set Unguarded1[Player] = true",                # 4 (unguarded)
            "    if (Cond := Guarded1[Player]):",               # 5
            "        set Guarded2[Player] = Cond",              # 6 (guarded)
            "    set Unguarded2[Player] = false",                # 7 (unguarded)
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        flagged_lines = sorted(f["line"] for f in findings)
        self.assertEqual(flagged_lines, [4, 7])
        flagged_targets = sorted(f["target"] for f in findings)
        self.assertEqual(flagged_targets, ["Unguarded1", "Unguarded2"])


class WalrusComparisonTests(unittest.TestCase):
    """Category A: a bare comparison bound with `:=` outside a failure
    context (error 3512). Ground truth is
    docs/VERSE-AGENT-COMPILE-FAILURES.md, category 2."""

    def test_bare_ge_comparison_bound_with_walrus_is_flagged(self):
        src = _lines(
            "Foo<public>():void=",
            "    HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["category"], "unguarded-comparison-walrus")
        self.assertEqual(findings[0]["target"], "HasCooledDown")
        self.assertEqual(findings[0]["line"], 2)

    def test_bare_eq_comparison_bound_with_walrus_is_flagged(self):
        src = _lines(
            "Foo<public>():void=",
            "    IsFirstTrigger := LastPlayedTime = 0.0",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["target"], "IsFirstTrigger")

    def test_documented_right_idiom_is_not_flagged(self):
        """The exact RIGHT rewrite from the incident report."""
        src = _lines(
            "Foo<public>():void=",
            "    var MayPlay : logic = false",
            "    if (LastPlayedTime <= 0.0):",
            "        set MayPlay = true",
            "    else if ((Now - LastPlayedTime) >= CooldownSeconds):",
            "        set MayPlay = true",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_decides_function_permits_walrus_comparison(self):
        src = _lines(
            "Foo<public><decides>():void=",
            "    HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_if_colon_block_permits_walrus_comparison(self):
        src = _lines(
            "Foo<public>():void=",
            "    if:",
            "        HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_walrus_inside_if_condition_is_not_flagged(self):
        """Trap: `:=` inside an `if (...)` condition is already a failure
        context and must NOT fire."""
        src = _lines(
            "Foo<public>():void=",
            "    if (HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds):",
            "        DoSomething()",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_effect_specifiers_not_mistaken_for_comparisons(self):
        """Trap: `<suspends>`/`<decides>` effect specifiers must not be
        mistaken for `<`/`>` comparisons, and must not corrupt a genuine,
        comparison-free walrus binding on the next line."""
        src = _lines(
            "Foo<public><suspends><decides>(X:int):void=",
            "    Y := X",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_generic_angle_brackets_not_mistaken_for_comparisons(self):
        """Trap: tight, unspaced `<T>` generic instantiation must not be
        mistaken for a comparison."""
        src = _lines(
            "Foo<public>():void=",
            "    X := Array<int>{}",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_comparison_in_comment_is_not_flagged(self):
        src = _lines(
            "Foo<public>():void=",
            "    X := 5  # was: X := A >= B",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_comparison_in_string_is_not_flagged(self):
        src = _lines(
            "Foo<public>():void=",
            '    X := "A >= B"',
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_trap_named_call_argument_walrus_is_not_flagged(self):
        """A `:=` nested inside a call's parens (a named argument, e.g. the
        `?Name := ...` call-site syntax) is a different question than a
        top-level variable binding -- skipped, not guessed at."""
        src = _lines(
            "Foo<public>():void=",
            "    Bar(X := A > B)",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_non_vacuity_disabling_comparison_regex_makes_this_fail(self):
        """Proves the true-positive test above actually exercises
        `_COMPARISON_RE`, not a vacuously-passing assertion."""
        src = _lines(
            "Foo<public>():void=",
            "    HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds",
        )
        original = verse_lint._COMPARISON_RE
        try:
            verse_lint._COMPARISON_RE = verse_lint.re.compile(r"THIS_CAN_NEVER_MATCH_ANYTHING")
            neutered_findings = verse_lint.lint_verse_source(src, "x.verse")
            self.assertEqual(
                len(neutered_findings), 0,
                "sanity check itself is broken: neutering detection should "
                "silence the true positive",
            )
        finally:
            verse_lint._COMPARISON_RE = original
        restored_findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(restored_findings), 1)


class WalrusComparisonNestingSymmetryTests(unittest.TestCase):
    """Review-gate finding: `_nesting_depth_before` (walrus LHS) tracked
    parens AND braces, but `_has_top_level_comparison` (walrus RHS) only
    tracked parens -- so a comparison nested inside `{}` on the
    right-hand side (a struct/array/map literal) was misattributed to the
    OUTER binding instead of being skipped as ambiguous/nested, same as
    the LHS side already does. Fixed by making both depth checks
    brace-aware. Repro is the reviewer's exact `my_struct{...}` shape."""

    def test_comparison_nested_in_struct_literal_is_not_attributed_to_outer_binding(self):
        src = _lines(
            "Foo<public>():void=",
            "    S := my_struct{Field := 5, Other := X >= 3}",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_comparison_nested_in_map_literal_is_not_attributed_to_outer_binding(self):
        src = _lines(
            "Foo<public>():void=",
            '    Counts := map{"a" => X > 5, "b" => 2}',
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_comparison_nested_in_array_literal_is_not_attributed_to_outer_binding(self):
        src = _lines(
            "Foo<public>():void=",
            "    Values := array{A > B, 3}",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_genuine_top_level_comparison_still_flags_after_brace_fix(self):
        """Confirms the brace-awareness fix narrows, not removes,
        detection: a comparison with no brace nesting at all must still
        be flagged."""
        src = _lines(
            "Foo<public>():void=",
            "    HasCooledDown := (Now - LastPlayedTime) >= CooldownSeconds",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(findings), 1)
        self.assertEqual(findings[0]["target"], "HasCooledDown")


class RealWorldFalsePositiveRegressionTests(unittest.TestCase):
    """Found by running the new categories against the real, currently-
    compiling StarWars project tree (the acceptance test that matters
    most per the task brief) -- both are PRE-EXISTING gaps in category 1's
    block-stack, newly exposed by scanning a much wider real tree than the
    single ground-truth file the original rule was validated against."""

    def test_else_if_colon_is_recognized_as_permitting(self):
        """illest_safe_zone_tracking.verse:191-197 -- `else if:` was only
        matched as keyword 'else' (non-permitting) because keyword
        extraction stopped at the first token; 'if' was never seen."""
        src = _lines(
            "SetStoredOverlapCount<private>(Player : player, Count : int) : void =",
            "    if (Count <= 0):",
            "        ClearStoredOverlapCount(Player)",
            "    else if:",
            "        set SafeZoneOverlapCountByPlayer[Player] = Count",
            "    then:",
            "        false",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_brace_bodied_decides_function_header_is_recognized(self):
        """illest_player_persistence_manager.verse:281-297 -- a
        `<decides>` function using brace-body style (`...:void = {`
        instead of bare-`=`/colon-indented style) was pushed as a
        non-permitting frame because only the bare-`=`-ending header shape
        was recognized as a function header."""
        src = _lines(
            "PersistCurrency<public>(CurrencyKey:string, Amount:int)<transacts><decides>:void = {",
            "    if:",
            "        OldStats := GetStats()",
            "    then:",
            "        var NewCurrencies : [string]int = OldStats",
            "        set NewCurrencies[CurrencyKey] = Amount",
            "}",
        )
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse"), [])

    def test_brace_bodied_non_decides_function_still_flags(self):
        """Same brace-body header shape WITHOUT <decides> must still flag
        an unguarded write -- the fix only widens which headers are
        recognized, it does not blanket-permit every brace-bodied
        function."""
        src = _lines(
            "Foo<public>(X:int):void = {",
            "    set Bad[X] = true",
            "}",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        self.assertEqual(len(findings), 1)


class GroundTruthFileTests(unittest.TestCase):
    """If the real ground-truth file is present on this machine (it is a
    creator project outside the repo, so CI/other machines won't have it),
    prove it produces zero findings -- all 11 sites there are correct."""

    GROUND_TRUTH_PATH = os.path.join(
        os.path.expanduser("~"), "OneDrive", "Documents", "Fortnite Projects",
        "StarWars", "Content", "Gorillas", "Framework", "GameSystems",
        "illest_global_ui_manager.verse",
    )

    def test_real_file_has_zero_findings_if_present(self):
        if not os.path.isfile(self.GROUND_TRUTH_PATH):
            self.skipTest("ground-truth file not present on this machine")
        findings, scanned, skipped = verse_lint.lint_path(self.GROUND_TRUTH_PATH)
        self.assertEqual(
            findings, [],
            f"expected 0 findings against known-correct file, got: {findings}",
        )
        self.assertEqual(scanned, 1)
        self.assertEqual(skipped, [])


class CliTests(unittest.TestCase):
    def test_main_returns_nonzero_when_findings_exist(self, ):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "bad.verse")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("Foo<public>():void=\n    set Bad[Key] = 1\n")
            self.assertEqual(verse_lint.main([path]), 1)

    def test_main_returns_zero_when_clean(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "good.verse")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("Foo<public>():void=\n    if:\n        set Ok[Key] = 1\n")
            self.assertEqual(verse_lint.main([path]), 0)

    def test_main_no_args_exits_2(self):
        self.assertEqual(verse_lint.main([]), 2)


class IncompleteScanTests(unittest.TestCase):
    """Review-gate finding 2: an unreadable file (or a target that matched
    zero .verse files) must never present as a clean exit-0 result."""

    def test_unreadable_file_yields_incomplete_exit_and_visible_message(self):
        import builtins
        import contextlib
        import io
        import tempfile
        from unittest import mock

        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "broken.verse")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write("Foo<public>():void=\n    if:\n        set Ok[Key] = 1\n")

            real_open = builtins.open

            def failing_open(file, *args, **kwargs):
                if os.fspath(file) == path:
                    raise OSError("simulated unreadable file")
                return real_open(file, *args, **kwargs)

            buf = io.StringIO()
            with mock.patch("builtins.open", side_effect=failing_open):
                with contextlib.redirect_stdout(buf):
                    exit_code = verse_lint.main([path])

        self.assertEqual(exit_code, verse_lint.EXIT_INCOMPLETE_SCAN)
        self.assertNotEqual(exit_code, verse_lint.EXIT_FINDINGS)
        output = buf.getvalue()
        self.assertIn("SKIPPED", output)
        self.assertIn("simulated unreadable file", output)
        self.assertIn("INCOMPLETE SCAN", output)

    def test_directory_with_no_verse_files_is_incomplete_not_clean(self):
        import contextlib
        import io
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                exit_code = verse_lint.main([tmp])

        self.assertEqual(exit_code, verse_lint.EXIT_INCOMPLETE_SCAN)
        self.assertIn("INCOMPLETE SCAN", buf.getvalue())

    def test_exit_codes_are_all_distinct(self):
        codes = {
            verse_lint.EXIT_OK,
            verse_lint.EXIT_FINDINGS,
            verse_lint.EXIT_USAGE_ERROR,
            verse_lint.EXIT_INCOMPLETE_SCAN,
        }
        self.assertEqual(len(codes), 4)


def _advisories(src, path="x.verse", **kwargs):
    return [
        f for f in verse_lint.lint_verse_source(src, path, **kwargs)
        if f["severity"] == "advisory"
    ]


def _run_main(argv):
    import contextlib
    import io

    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = verse_lint.main(argv)
    return code, buf.getvalue()


class AdvisoryPositiveTests(unittest.TestCase):
    DEPRECATED = {
        "GetTags": "has_tags",
        "tag_view": "has_tags",
        "tag_search_criteria": "FindCreativeObjectsWithTag",
        "navigatable": "npc_actions_component",
        "focus_interface": "npc_actions_component",
        "fort_leashable": "guard_actions_component",
        "movement_types": "movement_type",
        "self_ability_target_query": "fort_self_ability_target_query",
    }
    REMOVED = {
        "fort_fixed_angle_camera_modifier": "PreCameraModifiers",
        "fort_orbit_camera_modifier": "PreCameraModifiers",
        "fort_fixed_point_camera_modifier": "PreCameraModifiers",
        "has_camera_modifier": "PreCameraModifiers",
        "FirstPosition": "PreCameraModifiers",
        "LastPosition": "No replacement",
        "FieldOfViewDegrees": "FieldOfView",
        "FarClippingPlaneDistance": "No replacement",
    }
    EXPERIMENTAL = ("FindPath", "navigation_path", "fort_field_of_view_camera_modifier")

    def _check(self, name, category, replacement):
        src = _lines("Foo():void=", f"    Use := {name}")
        found = _advisories(src)
        self.assertEqual(len(found), 1, name)
        f = found[0]
        self.assertEqual(f["category"], category)
        self.assertEqual(f["line"], 2)
        self.assertEqual(f["severity"], "advisory")
        self.assertEqual(f["target"], name)
        self.assertIn(f"[advisory:{category}]", f["message"])
        self.assertIn(name, f["message"])
        if replacement:
            self.assertIn(replacement, f["message"])

    def test_deprecated_identifiers(self):
        for name, repl in self.DEPRECATED.items():
            with self.subTest(name=name):
                self._check(name, "deprecated-api", repl)

    def test_removed_identifiers(self):
        for name, repl in self.REMOVED.items():
            with self.subTest(name=name):
                self._check(name, "removed-api", repl)

    def test_experimental_identifiers(self):
        for name in self.EXPERIMENTAL:
            with self.subTest(name=name):
                self._check(name, "experimental-feature", None)

    def test_deprecated_spatialmath_import_and_whitespace_variants(self):
        variants = [
            "using { /UnrealEngine.com/Temporary/SpatialMath }",
            "using{/UnrealEngine.com/Temporary/SpatialMath}",
            "using   {   /UnrealEngine.com/Temporary/SpatialMath   }",
            "    using { /UnrealEngine.com/Temporary/SpatialMath }",
        ]
        for variant in variants:
            with self.subTest(variant=variant):
                found = _advisories(_lines("using { /Verse.org/Verse }", variant))
                self.assertEqual(len(found), 1)
                self.assertEqual(found[0]["category"], "deprecated-spatialmath-import")
                self.assertEqual(found[0]["line"], 2)
                self.assertIn("/Verse.org/SpatialMath", found[0]["message"])

    def test_experimental_imports(self):
        for mod in ("/Fortnite.com/LootPools", "/Verse.org/Input/InputPriorities"):
            with self.subTest(mod=mod):
                found = _advisories("using { %s }" % mod)
                self.assertEqual(len(found), 1)
                self.assertEqual(found[0]["category"], "experimental-feature")
                self.assertEqual(found[0]["line"], 1)
                self.assertIn(mod, found[0]["message"])


class AdvisoryNegativeTests(unittest.TestCase):
    ALL_NAMES = (
        list(AdvisoryPositiveTests.DEPRECATED)
        + list(AdvisoryPositiveTests.REMOVED)
        + list(AdvisoryPositiveTests.EXPERIMENTAL)
    )

    def test_symbols_in_string_literal_are_silent(self):
        for name in self.ALL_NAMES:
            with self.subTest(name=name):
                self.assertEqual(_advisories(f'    Print("{name} is old")'), [])

    def test_symbols_after_hash_comment_are_silent(self):
        for name in self.ALL_NAMES:
            with self.subTest(name=name):
                self.assertEqual(_advisories(f"    Foo() # uses {name}"), [])
                self.assertEqual(_advisories(f"# {name}"), [])

    def test_import_in_string_or_comment_is_silent(self):
        self.assertEqual(
            _advisories('X := "using { /UnrealEngine.com/Temporary/SpatialMath }"'), []
        )
        self.assertEqual(
            _advisories("# using { /UnrealEngine.com/Temporary/SpatialMath }"), []
        )

    def test_whole_identifier_matching(self):
        for text in (
            "    X := movement_type",
            "    X := fort_self_ability_target_query",
            "    X := MyGetTagsHelper()",
            "    X := tag_viewer",
            "    X := GetTagsFor()",
            "    X := FindPaths",
            "    X := my_navigation_path",
        ):
            with self.subTest(text=text):
                self.assertEqual(_advisories(text), [])

    def test_own_definition_line_is_skipped(self):
        for text in (
            "GetTags<public>(Obj:agent):[]tag=",
            "GetTags(Obj:agent):[]tag=",
            "tag_view<public> := class:",
            "FindPath<public>(A:vector3):void=",
        ):
            with self.subTest(text=text):
                self.assertEqual(_advisories(text), [])

    def test_use_of_name_on_non_definition_line_is_still_flagged(self):
        self.assertEqual(len(_advisories("    X := GetTags(Obj)")), 1)

    def test_current_spatialmath_import_is_silent(self):
        self.assertEqual(_advisories("using { /Verse.org/SpatialMath }"), [])

    def test_unrelated_import_is_silent(self):
        self.assertEqual(_advisories("using { /Fortnite.com/Devices }"), [])


class AdvisoryEdgeCaseTests(unittest.TestCase):
    def test_crlf_input(self):
        src = "using { /UnrealEngine.com/Temporary/SpatialMath }\r\nFoo():void=\r\n    X := GetTags\r\n"
        found = _advisories(src)
        self.assertEqual([f["line"] for f in found], [1, 3])
        self.assertEqual(
            [f["category"] for f in found],
            ["deprecated-spatialmath-import", "deprecated-api"],
        )

    def test_symbol_at_eof_without_newline(self):
        found = _advisories("Foo():void=\n    X := FindPath")
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["line"], 2)

    def test_two_symbols_on_one_line(self):
        found = _advisories("    X := GetTags(tag_view)")
        self.assertEqual(sorted(f["target"] for f in found), ["GetTags", "tag_view"])
        self.assertTrue(all(f["line"] == 1 for f in found))
        self.assertNotEqual(found[0]["column"], found[1]["column"])

    def test_same_symbol_twice_on_one_line_reports_twice(self):
        self.assertEqual(len(_advisories("    X := FindPath + FindPath")), 2)

    def test_column_is_one_based(self):
        found = _advisories("    X := FindPath")
        self.assertEqual(found[0]["column"], 10)

    def test_symbol_after_closed_string_on_same_line_is_flagged(self):
        found = _advisories('    Print("hi"); X := FindPath')
        self.assertEqual(len(found), 1)

    def test_include_advisories_false_suppresses(self):
        src = "using { /UnrealEngine.com/Temporary/SpatialMath }\n    X := GetTags"
        self.assertEqual(verse_lint.lint_verse_source(src, "x.verse", include_advisories=False), [])
        self.assertEqual(len(verse_lint.lint_verse_source(src, "x.verse")), 2)

    def test_advisory_does_not_disturb_scope_tracking(self):
        src = _lines(
            "Foo<public>():void=",
            "    X := GetTags",
            "    set Bad[Key] = 1",
        )
        all_f = verse_lint.lint_verse_source(src, "x.verse")
        errors = [f for f in all_f if f["severity"] == "error"]
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0]["line"], 3)


class BlockCommentTests(unittest.TestCase):
    def test_inline_block_hides_symbol(self):
        self.assertEqual(_advisories("    X := 1 <# GetTags #> + 2"), [])

    def test_multiline_block_hides_first_middle_last_lines(self):
        src = _lines(
            "Foo():void=",
            "    <# GetTags",
            "       tag_view",
            "       FindPath #>",
            "    Y := 1",
        )
        self.assertEqual(_advisories(src), [])

    def test_symbol_after_closed_block_same_line_flagged_with_column(self):
        src = _lines("Foo():void=", "    <# GetTags #> X := FindPath")
        found = _advisories(src)
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0]["target"], "FindPath")
        self.assertEqual(found[0]["line"], 2)
        self.assertEqual(found[0]["column"], len("    <# GetTags #> X := ") + 1)

    def test_unterminated_block_runs_to_eof(self):
        src = _lines("Foo():void=", "    <# note", "    X := GetTags", "    Y := FindPath")
        self.assertEqual(_advisories(src), [])

    def test_block_start_inside_string_is_not_a_comment(self):
        src = _lines('    S := "<# not a comment"', "    X := GetTags")
        found = _advisories(src)
        self.assertEqual([f["line"] for f in found], [2])

    def test_hash_line_comment_with_block_open_does_not_open_block(self):
        src = _lines("    Foo() # see <# here", "    X := GetTags")
        found = _advisories(src)
        self.assertEqual([f["line"] for f in found], [2])

    def test_line_numbers_after_multiline_block(self):
        src = _lines("<#", "a", "b", "#>", "    X := GetTags")
        self.assertEqual([f["line"] for f in _advisories(src)], [5])

    def test_adjacent_blocks_hide_between_and_flag_after(self):
        src = "    <# a #> X := 1 <# GetTags #> Y := FindPath"
        found = _advisories(src)
        self.assertEqual([f["target"] for f in found], ["FindPath"])

    def test_import_inside_block_is_silent(self):
        src = _lines("<#", "using { /UnrealEngine.com/Temporary/SpatialMath }", "#>")
        self.assertEqual(_advisories(src), [])

    def test_unguarded_map_write_suppressed_in_block_and_fires_outside(self):
        src = _lines(
            "Foo<public>():void=",
            "    <#",
            "    set Hidden[Key] = 1",
            "    #>",
            "    set Shown[Key] = 1",
        )
        errors = [f for f in verse_lint.lint_verse_source(src, "x.verse") if f["severity"] == "error"]
        self.assertEqual([(f["target"], f["line"]) for f in errors], [("Shown", 5)])


class SeverityRegressionTests(unittest.TestCase):
    def test_existing_categories_keep_keys_and_error_severity(self):
        src = _lines(
            "Foo<public>():void=",
            "    set Bad[Key] = 1",
            "    Flag := A > B",
        )
        findings = verse_lint.lint_verse_source(src, "x.verse")
        cats = {f["category"]: f for f in findings}
        self.assertEqual(set(cats), {"unguarded-map-write", "unguarded-comparison-walrus"})
        for f in findings:
            self.assertEqual(f["severity"], "error")
            for key in ("path", "line", "column", "target", "key", "message", "category"):
                self.assertIn(key, f)

    def test_file_without_advisories_has_only_old_findings(self):
        src = "Foo<public>():void=\n    set Bad[Key] = 1\n"
        with_adv = verse_lint.lint_verse_source(src, "x.verse")
        without = verse_lint.lint_verse_source(src, "x.verse", include_advisories=False)
        self.assertEqual(with_adv, without)
        self.assertEqual(len(with_adv), 1)

    def test_advisory_findings_have_all_dict_keys(self):
        f = _advisories("    X := GetTags")[0]
        for key in ("path", "line", "column", "target", "key", "message", "category", "severity"):
            self.assertIn(key, f)
        self.assertIsNone(f["key"])


class AdvisoryCliTests(unittest.TestCase):
    ADVISORY_SRC = "using { /Verse.org/Verse }\nFoo():void=\n    X := GetTags\n"
    ERROR_AND_ADVISORY_SRC = (
        "Foo<public>():void=\n    X := GetTags\n    set Bad[Key] = 1\n"
    )

    def _write(self, tmp, text, name="a.verse"):
        path = os.path.join(tmp, name)
        with open(path, "w", encoding="utf-8", newline="") as fh:
            fh.write(text)
        return path

    def test_advisory_only_exits_zero_with_formatted_line_and_summary(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ADVISORY_SRC)
            code, out = _run_main([path])
        self.assertEqual(code, 0)
        self.assertIn(f"{path}:3: [advisory:deprecated-api] ", out)
        self.assertIn("verse_lint: 0 findings.", out)
        self.assertIn("1 advisory finding(s)", out)
        self.assertIn("not counted as findings", out)

    def test_strict_advisories_exits_one(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ADVISORY_SRC)
            code, out = _run_main(["--strict-advisories", path])
        self.assertEqual(code, 1)
        self.assertIn("1 finding(s)", out)
        self.assertIn("counted as findings: --strict-advisories", out)

    def test_strict_flag_position_after_path(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ADVISORY_SRC)
            code, _ = _run_main([path, "--strict-advisories"])
        self.assertEqual(code, 1)

    def test_no_advisories_hides_output_and_exits_zero(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ADVISORY_SRC)
            code, out = _run_main(["--no-advisories", path])
        self.assertEqual(code, 0)
        self.assertNotIn("[advisory:", out)
        self.assertNotIn("advisory finding", out)

    def test_error_finding_exits_one_with_and_without_advisories(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ERROR_AND_ADVISORY_SRC)
            for argv in ([path], ["--no-advisories", path], ["--strict-advisories", path]):
                with self.subTest(argv=argv[:-1]):
                    code, out = _run_main(argv)
                    self.assertEqual(code, 1)
                    self.assertIn("[unguarded-map-write]", out)
            _, out_default = _run_main([path])
            _, out_none = _run_main(["--no-advisories", path])
        self.assertIn("[advisory:deprecated-api]", out_default)
        self.assertNotIn("[advisory:", out_none)
        self.assertIn("1 finding(s)", out_default)

    def test_clean_file_output_has_no_advisory_lines(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, "Foo<public>():void=\n    if:\n        set Ok[Key] = 1\n")
            code, out = _run_main([path])
        self.assertEqual(code, 0)
        self.assertIn("verse_lint: 0 findings.", out)
        self.assertNotIn("advisory", out.replace("advisory:", "").split("verse_lint: scanned")[0])

    def test_lint_path_include_advisories_flag(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            self._write(tmp, self.ADVISORY_SRC)
            on, _, _ = verse_lint.lint_path(tmp)
            off, _, _ = verse_lint.lint_path(tmp, include_advisories=False)
        self.assertEqual(len(on), 1)
        self.assertEqual(off, [])

    def test_subprocess_exit_codes(self):
        import subprocess
        import tempfile
        script = os.path.join(SKILL_DIR, "verse_lint.py")
        with tempfile.TemporaryDirectory() as tmp:
            path = self._write(tmp, self.ADVISORY_SRC)
            base = [sys.executable, script]
            plain = subprocess.run(base + [path], capture_output=True, text=True, timeout=60)
            strict = subprocess.run(base + ["--strict-advisories", path], capture_output=True, text=True, timeout=60)
        self.assertEqual(plain.returncode, 0)
        self.assertEqual(strict.returncode, 1)


if __name__ == "__main__":
    unittest.main()
