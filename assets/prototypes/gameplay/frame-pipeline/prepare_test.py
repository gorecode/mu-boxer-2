"""Tests for prepare.py: python3 -m unittest assets/prototypes/gameplay/frame-pipeline/prepare_test.py"""
from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageSequence

sys.path.insert(0, str(Path(__file__).resolve().parent))
import prepare  # noqa: E402


def make_png(path: Path, color, blob=(6, 8, 24, 30)) -> None:
    """A 30x40 RGBA drawing: solid blob, one soft edge pixel (alpha 100) and RGB under alpha 0."""
    image = Image.new("RGBA", (30, 40), (7, 7, 7, 0))
    ImageDraw.Draw(image).rectangle(blob, fill=(*color, 255))
    image.putpixel((blob[0] - 1, blob[1]), (*color, 100))
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path)


def tree(directory: Path) -> dict[str, str]:
    return {str(p.relative_to(directory)): prepare.sha256(p) for p in sorted(directory.rglob("*")) if p.is_file()}


def sheet_size(records: int) -> tuple[int, int]:
    columns, rows = min(prepare.COLUMNS, records), -(-records // prepare.COLUMNS)
    return columns * 41 + 1, prepare.TITLE + rows * (prepare.HEADER + 50 + 1) + 1


def base_profile() -> dict:
    return {
        "name": "synthetic", "character": "boxer", "variant": "test",
        "preview": {"width": 40, "height": 50, "origin": [20, 40]},
        "frames": [
            {"id": "a", "source": "src/a.png", "size": [30, 40], "anchor": [15, 35], "scale": 1.19},
            {"id": "b", "source": "src/b.png", "size": [30, 40], "anchor": [15, 35], "scale": 1.19},
        ],
        "timeline": [{"frame": "a", "ms": 40}, {"frame": "a", "ms": 40}, {"frame": "b", "ms": 80}, {"frame": "a", "ms": 20}],
    }


class Workspace(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        make_png(self.root / "src/a.png", (200, 30, 40))
        make_png(self.root / "src/b.png", (30, 200, 40), blob=(2, 20, 20, 38))
        self.out = self.root / "out" / "synthetic"
        self.profile_path = self.root / "profile.json"

    def tearDown(self):
        self._tmp.cleanup()

    def run_tool(self, profile, apply=False, out=None):
        profile = prepare.validate_profile(profile)
        self.profile_path.write_text(json.dumps(profile))
        return prepare.run(self.root, profile, out or self.out, apply, self.profile_path)

    def refused(self, profile, fragment: str, apply=False):
        with self.assertRaisesRegex(prepare.ProfileError, fragment):
            self.run_tool(profile, apply)


class Validation(Workspace):
    def test_rgba_roundtrip_keeps_every_channel_including_transparent_rgb(self):
        report = self.run_tool(base_profile())
        source = Image.open(self.root / "src/a.png").convert("RGBA")
        decoded = Image.open(self.out / "webp/a.webp").convert("RGBA")
        self.assertEqual(decoded.tobytes(), source.tobytes())
        self.assertEqual(decoded.getpixel((0, 0)), (7, 7, 7, 0))
        self.assertTrue(report["frames"][0]["webp"]["lossless_roundtrip"])
        self.assertEqual(report["frames"][0]["operations"], [])
        self.assertEqual(report["frames"][0]["alpha_bounds"], [5, 8, 25, 31])
        self.assertEqual(report["frames"][0]["opaque_bounds"], [6, 8, 25, 31])
        self.assertEqual(report["frames"][0]["source"]["sha256"], prepare.sha256(self.root / "src/a.png"))

    def test_crop_then_pad_shift_the_anchor_and_keep_all_pixels(self):
        profile = base_profile()
        profile["frames"][0].update(crop=[4, 6, 26, 34], pad=[2, 3, 0, 0])
        del profile["frames"][0]["size"]
        self.run_tool(profile)
        expected = Image.open(self.root / "src/a.png").convert("RGBA").crop((4, 6, 26, 34))
        output = Image.open(self.out / "webp/a.webp").convert("RGBA")
        self.assertEqual(output.size, (24, 31))
        self.assertEqual(output.crop((2, 3, 24, 31)).tobytes(), expected.tobytes())
        self.assertEqual(output.getchannel("A").crop((0, 0, 24, 3)).getbbox(), None)
        manifest = json.loads((self.out / "manifest.json").read_text())
        self.assertEqual({k: manifest["frames"][0][k] for k in ("width", "height", "anchorX", "anchorY", "scale")},
                         {"width": 24, "height": 31, "anchorX": 13, "anchorY": 32, "scale": 1.19})
        self.assertEqual([op["op"] for op in json.loads((self.out / "report.json").read_text())["frames"][0]["operations"]], ["crop", "pad"])

    def test_crop_that_discards_visible_pixels_is_refused(self):
        profile = base_profile()
        profile["frames"][0]["crop"] = [7, 0, 30, 40]
        self.refused(profile, r"crop \[7, 0, 30, 40\] would discard \d+ non-transparent pixels")

    def test_crop_outside_the_source_is_refused(self):
        profile = base_profile()
        profile["frames"][0]["crop"] = [0, 0, 31, 40]
        self.refused(profile, "does not fit")

    def test_refusals(self):
        cases = {
            "profile.frames must be a non-empty list": lambda p: p.update(frames=[]),
            "duplicate frame id 'a'": lambda p: p["frames"][1].update(id="a"),
            "unknown drawing 'zzz'": lambda p: p["timeline"][2].update(frame="zzz"),
            "exactly one of 'frame' or 'asset'": lambda p: p["timeline"][2].update(asset="a"),
            "exactly one of 'frame' or 'asset'": lambda p: p["timeline"][0].pop("frame"),
            "is missing": lambda p: p["frames"][0].update(source="src/missing.png"),
            "profile declares size": lambda p: p["frames"][0].update(size=[31, 40]),
            "ms must be a multiple of 10": lambda p: p["timeline"][0].update(ms=15),
            "ms must be >= 10": lambda p: p["timeline"][0].update(ms=0),
            "unknown output 'spritesheet'": lambda p: p.update(outputs=["webp", "spritesheet"]),
            "'report' is always required": lambda p: p.update(outputs=["webp"]),
            "anchor must be a list of 2 integers": lambda p: p["frames"][0].update(anchor=[15]),
            "scale must be a positive number": lambda p: p["frames"][0].update(scale=0),
            "name must match": lambda p: p.update(name="Bad Name"),
            "repository-relative path": lambda p: p["frames"][0].update(source="../a.png"),
            "profile.preview is required": lambda p: p.pop("preview"),
            "does not fit the preview canvas": lambda p: p["frames"][0].update(anchor=[30, 40]),
            "does not fit the preview canvas": lambda p: p["frames"][0].update(anchor=[1, 1]),
            "mixes runtime scales": lambda p: p["frames"][1].update(scale=1.22),
            "profile.timeline must be a non-empty list": lambda p: p.update(timeline=[]),
        }
        for fragment, mutate in cases.items():
            with self.subTest(fragment):
                profile = base_profile()
                mutate(profile)
                self.refused(profile, fragment)
        with self.assertRaisesRegex(prepare.ProfileError, "profile must be a JSON object"):
            prepare.validate_profile([1])
        self.assertFalse(self.out.exists())

    def test_lfs_pointer_and_non_png_sources_are_refused(self):
        (self.root / "src/pointer.png").write_text("version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 123\n")
        Image.new("RGB", (30, 40), (1, 2, 3)).save(self.root / "src/rgb.jpg")
        for source, fragment in (("src/pointer.png", "unpulled LFS pointer"), ("src/rgb.jpg", "must be a PNG, got JPEG")):
            with self.subTest(source):
                profile = base_profile()
                profile["frames"][0]["source"] = source
                self.refused(profile, fragment)

    def test_empty_drawing_is_refused(self):
        Image.new("RGBA", (30, 40), (0, 0, 0, 0)).save(self.root / "src/empty.png")
        profile = base_profile()
        profile["frames"][0]["source"] = "src/empty.png"
        self.refused(profile, "no visible pixels")

    def test_assets_are_read_from_the_runtime_manifest_and_checked_against_it(self):
        manifest = {"boxer": [{"width": 30, "height": 40, "anchorX": 15, "anchorY": 35, "scale": 1.19}]}
        (self.root / "runtime").mkdir()
        Image.open(self.root / "src/b.png").save(self.root / "runtime/boxer-0.webp", lossless=True, exact=True)
        (self.root / "runtime/manifest.json").write_text(json.dumps(manifest))
        profile = base_profile()
        profile["runtimeManifest"] = "runtime/manifest.json"
        profile["assets"] = [{"id": "idle", "webp": "runtime/boxer-0.webp", "entry": ["boxer", 0]}]
        profile["timeline"] = [{"asset": "idle", "ms": 40}, {"frame": "a", "ms": 40}]
        report = self.run_tool(profile)
        self.assertEqual(report["assets"][0]["registration"], manifest["boxer"][0])
        self.assertTrue(report["assets"][0]["reused_unchanged"])
        self.assertEqual([r["frame"] for r in report["timeline"]["records"]], ["idle", "a"])
        self.assertFalse((self.out / "webp/idle.webp").exists())
        manifest["boxer"][0]["width"] = 29
        (self.root / "runtime/manifest.json").write_text(json.dumps(manifest))
        self.refused(profile, "is 30x40, manifest says 29x40")
        profile["assets"][0]["entry"] = ["boxer", 3]
        self.refused(profile, r"no entry \['boxer', 3\]")
        profile["assets"][0]["entry"] = ["boxer", 0]
        profile["frames"][0]["scale"] = 1.19
        (self.root / "runtime/manifest.json").write_text(json.dumps({"boxer": [{"width": 30, "height": 40, "anchorX": 15, "anchorY": 35, "scale": 1.22}]}))
        self.refused(profile, "mixes runtime scales")


class GifAndSheets(Workspace):
    def test_gif_records_merge_holds_and_keep_decoded_durations(self):
        report = self.run_tool(base_profile())
        self.assertEqual(report["timeline"]["unique_drawings"], 2)
        self.assertEqual(len(report["timeline"]["entries"]), 4)
        self.assertEqual([(r["frame"], r["start"], r["end"]) for r in report["timeline"]["records"]], [("a", 0, 80), ("b", 80, 160), ("a", 160, 180)])
        for name, durations in (("synthetic.gif", [80, 80, 20]), ("synthetic-slow.gif", [320, 320, 80])):
            with Image.open(self.out / name) as gif:
                self.assertEqual(gif.n_frames, 3)
                self.assertEqual(gif.info["loop"], 0)
                self.assertEqual([f.info["duration"] for f in ImageSequence.Iterator(gif)], durations)
            self.assertEqual(report["gifs"][name]["records"], 3)
        self.assertEqual(report["gifs"]["synthetic.gif"]["duration_ms"], 180)
        self.assertEqual(report["gifs"]["synthetic-slow.gif"]["speed"], "1/4x")

    def test_decoded_gif_shows_the_quantized_frames_in_order(self):
        self.run_tool(base_profile())
        with Image.open(self.out / "synthetic.gif") as gif:
            frames = [f.convert("RGB").copy() for f in ImageSequence.Iterator(gif)]
        self.assertEqual(frames[0].tobytes(), frames[2].tobytes())
        self.assertNotEqual(frames[0].tobytes(), frames[1].tobytes())
        self.assertEqual(frames[0].getpixel((12, 20)), (200, 30, 40))
        self.assertEqual(frames[1].getpixel((12, 30)), (30, 200, 40))
        self.assertEqual(frames[0].getpixel((39, 49)), prepare.DARK)

    def test_single_record_gif(self):
        profile = base_profile()
        profile["timeline"] = [{"frame": "a", "ms": 100}]
        report = self.run_tool(profile)
        with Image.open(self.out / "synthetic.gif") as gif:
            self.assertEqual(gif.n_frames, 1)
            self.assertEqual(gif.info["loop"], 0)
            self.assertEqual(next(ImageSequence.Iterator(gif)).info["duration"], 100)
        self.assertEqual(report["timeline"]["records"][0]["ms"], 100)

    def test_contact_sheets_list_every_record_on_both_backgrounds(self):
        report = self.run_tool(base_profile())
        for theme in ("dark", "light"):
            with Image.open(self.out / f"contact-sheet-{theme}.png") as sheet:
                self.assertEqual(sheet.size, sheet_size(3))
                self.assertEqual(sheet.getpixel((40, 141)), prepare.DARK if theme == "dark" else prepare.LIGHT)
                self.assertEqual(sheet.getpixel((12, 105))[:3], (200, 30, 40))
            self.assertGreater((self.out / f"contact-sheet-{theme}.png").stat().st_size, 0)
        self.assertEqual(set(report["contact_sheets"]), {"contact-sheet-dark.png", "contact-sheet-light.png"})

    def test_sheets_wrap_after_six_records(self):
        profile = base_profile()
        profile["timeline"] = [{"frame": "a" if i % 2 else "b", "ms": 20} for i in range(8)]
        self.run_tool(profile)
        with Image.open(self.out / "contact-sheet-dark.png") as sheet:
            self.assertEqual(sheet.size, sheet_size(8))

    def test_outputs_can_be_restricted(self):
        profile = base_profile()
        profile["outputs"] = ["webp", "report"]
        report = self.run_tool(profile)
        self.assertEqual(sorted(p.name for p in self.out.iterdir()), [".frame-pipeline-output", "report.json", "webp"])
        self.assertNotIn("gifs", report)

    def test_rerun_writes_identical_non_empty_files(self):
        self.run_tool(base_profile())
        first = tree(self.out)
        self.run_tool(base_profile())
        self.assertEqual(tree(self.out), first)
        self.assertEqual(sorted(first), [".frame-pipeline-output", "contact-sheet-dark.png", "contact-sheet-light.png", "manifest.json",
                                         "report.json", "synthetic-slow.gif", "synthetic.gif", "webp/a.webp", "webp/b.webp"])
        self.assertTrue(all((self.out / name).stat().st_size > 0 for name in first))


class Atomicity(Workspace):
    def test_refused_rerun_keeps_the_previous_output_and_no_staging(self):
        self.run_tool(base_profile())
        before = tree(self.out)
        profile = base_profile()
        profile["frames"][0]["crop"] = [7, 0, 30, 40]
        self.refused(profile, "would discard")
        self.assertEqual(tree(self.out), before)
        self.assertEqual([p.name for p in self.out.parent.iterdir()], ["synthetic"])

    def test_existing_directory_not_managed_by_the_tool_is_left_alone(self):
        self.out.mkdir(parents=True)
        (self.out / "notes.txt").write_text("keep")
        with self.assertRaisesRegex(prepare.ProfileError, "not managed by this tool"):
            self.run_tool(base_profile())
        self.assertEqual([p.name for p in self.out.iterdir()], ["notes.txt"])
        self.assertEqual([p.name for p in self.out.parent.iterdir()], ["synthetic"])

    def test_profile_file_hash_and_relative_path_are_reported(self):
        report = self.run_tool(base_profile())
        self.assertEqual(report["profile"], {"name": "synthetic", "path": "profile.json", "sha256": prepare.sha256(self.profile_path)})
        self.assertEqual(report["tool"]["version"], prepare.VERSION)
        self.assertNotIn(str(self.root), (self.out / "report.json").read_text())


class Apply(Workspace):
    def setUp(self):
        super().setUp()
        self.manifest_path = self.root / "art/manifest.json"
        self.manifest = {"boxer": [{"width": 1, "height": 1, "anchorX": 0, "anchorY": 0, "scale": 1.19, "extra": "keep"}] * 3,
                         "walk": [{"width": 5, "height": 5, "anchorX": 2, "anchorY": 4, "scale": 1.19}] * 2}
        self.manifest_path.parent.mkdir()
        self.original = json.dumps(self.manifest, indent=2) + "\n"
        self.manifest_path.write_text(self.original)

    def profile(self, **targets):
        profile = base_profile()
        profile["apply"] = {"manifest": "art/manifest.json", "frames": targets}
        return profile

    def test_apply_replaces_only_the_declared_entries_and_preserves_the_rest(self):
        (self.root / "art/walk").mkdir()
        (self.root / "art/walk/walk-1.webp").write_bytes(b"old")
        (self.root / "art/other.webp").write_bytes(b"untouched")
        report = self.run_tool(self.profile(a={"webp": "art/walk/walk-1.webp", "entry": ["walk", 1]}, b={"webp": "art/new/b.webp", "entry": ["new", 0]}), apply=True)
        manifest = json.loads(self.manifest_path.read_text())
        self.assertEqual(manifest["boxer"], self.manifest["boxer"])
        self.assertEqual(manifest["walk"][0], self.manifest["walk"][0])
        self.assertEqual(manifest["walk"][1], {"width": 30, "height": 40, "anchorX": 15, "anchorY": 35, "scale": 1.19})
        self.assertEqual(manifest["new"], [manifest["walk"][1]])
        self.assertEqual((self.root / "art/walk/walk-1.webp").read_bytes(), (self.out / "webp/a.webp").read_bytes())
        self.assertEqual((self.root / "art/new/b.webp").read_bytes(), (self.out / "webp/b.webp").read_bytes())
        self.assertEqual((self.root / "art/other.webp").read_bytes(), b"untouched")
        self.assertEqual(sorted(report["applied"]), ["art/manifest.json", "art/new/b.webp", "art/walk/walk-1.webp"])
        self.assertEqual(self.manifest_path.read_text(), json.dumps(manifest, indent=2) + "\n")
        self.assertEqual(sorted(p.name for p in (self.root / "art").rglob("*") if p.is_file()), ["b.webp", "manifest.json", "other.webp", "walk-1.webp"])

    def test_existing_entry_keeps_its_extra_fields(self):
        self.run_tool(self.profile(a={"webp": "art/boxer-1.webp", "entry": ["boxer", 1]}), apply=True)
        manifest = json.loads(self.manifest_path.read_text())
        self.assertEqual(manifest["boxer"][1], {"width": 30, "height": 40, "anchorX": 15, "anchorY": 35, "scale": 1.19, "extra": "keep"})
        self.assertEqual(manifest["boxer"][0], self.manifest["boxer"][0])
        self.assertEqual(manifest["walk"], self.manifest["walk"])

    def test_append_is_allowed_but_a_gap_is_refused(self):
        self.run_tool(self.profile(a={"webp": "art/boxer-3.webp", "entry": ["boxer", 3]}), apply=True)
        self.assertEqual(len(json.loads(self.manifest_path.read_text())["boxer"]), 4)
        before = self.manifest_path.read_bytes()
        self.refused(self.profile(a={"webp": "art/boxer-9.webp", "entry": ["boxer", 9]}), "would leave a gap", apply=True)
        self.assertEqual(self.manifest_path.read_bytes(), before)
        self.assertFalse((self.root / "art/boxer-9.webp").exists())

    def test_refused_apply_changes_nothing_and_leaves_no_temporary_files(self):
        bad = self.profile(a={"webp": "art/a.webp", "entry": ["boxer", 0]}, b={"webp": "art/b.webp", "entry": ["boxer", 9]})
        self.refused(bad, "would leave a gap", apply=True)
        self.assertEqual(self.manifest_path.read_text(), self.original)
        self.assertEqual(sorted(p.name for p in (self.root / "art").iterdir()), ["manifest.json"])
        bad = self.profile(a={"webp": "art/a.webp", "entry": ["boxer", 0]})
        bad["frames"][1]["crop"] = [7, 0, 30, 40]
        self.refused(bad, "would discard", apply=True)
        self.assertEqual(self.manifest_path.read_text(), self.original)
        self.refused(self.profile(a={"webp": "src/a.png", "entry": ["boxer", 0]}), "sources are never overwritten", apply=True)
        self.assertEqual(self.manifest_path.read_text(), self.original)

    def test_apply_target_must_be_a_profile_frame_and_inside_the_repository(self):
        self.refused(self.profile(zz={"webp": "art/a.webp", "entry": ["boxer", 0]}), "'zz' is not a profile frame")
        self.refused(self.profile(a={"webp": "/etc/a.webp", "entry": ["boxer", 0]}), "repository-relative")
        self.assertEqual(self.manifest_path.read_text(), self.original)

    def test_apply_flag_needs_an_apply_block(self):
        self.profile_path.write_text(json.dumps(base_profile()))
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = prepare.main(["--root", str(self.root), "--profile", str(self.profile_path), "--out", str(self.out), "--apply"])
        self.assertEqual(code, 1)
        self.assertIn("needs a profile with an 'apply' block", err.getvalue())
        self.assertFalse(self.out.exists())


class RuntimeComparison(Workspace):
    def publish_runtime(self, mutate_manifest=None, mutate_webp=None):
        """Make the tool's own output the runtime, then optionally damage it."""
        self.run_tool(base_profile())
        art = self.root / "art"
        (art / "webp").mkdir(parents=True, exist_ok=True)
        manifest = {"test": []}
        for frame in ("a", "b"):
            (art / f"webp/{frame}.webp").write_bytes((self.out / f"webp/{frame}.webp").read_bytes())
            manifest["test"].append({"width": 30, "height": 40, "anchorX": 15, "anchorY": 35, "scale": 1.19})
        if mutate_manifest:
            mutate_manifest(manifest)
        (art / "manifest.json").write_text(json.dumps(manifest))
        if mutate_webp:
            mutate_webp(art)
        profile = base_profile()
        profile["runtimeManifest"] = "art/manifest.json"
        for i, frame in enumerate(("a", "b")):
            profile["frames"][i]["runtime"] = {"webp": f"art/webp/{frame}.webp", "entry": ["test", i]}
        return profile

    def test_matching_runtime_is_reported_for_pixels_and_registration(self):
        report = self.run_tool(self.publish_runtime())
        for frame in report["frames"]:
            self.assertTrue(frame["runtime"]["rgba_equal"], frame["id"])
            self.assertTrue(frame["runtime"]["registration_equal"], frame["id"])
            self.assertEqual(frame["runtime"]["sha256"], frame["webp"]["sha256"])
        self.assertIn('"rgba_equal": true', (self.out / "report.json").read_text())

    def test_registration_and_pixel_mismatches_are_measured_not_hidden(self):
        def damage(art):
            image = Image.open(art / "webp/a.webp").convert("RGBA")
            image.putpixel((10, 10), (0, 0, 0, 255))
            image.save(art / "webp/a.webp", lossless=True, exact=True)
        report = self.run_tool(self.publish_runtime(lambda m: m["test"][1].update(anchorX=14, scale=1.22), damage))
        a, b = report["frames"]
        self.assertFalse(a["runtime"]["rgba_equal"])
        self.assertTrue(a["runtime"]["registration_equal"])
        self.assertEqual((a["runtime"]["differing_pixels"], a["runtime"]["max_channel_delta"]), (1, 200))
        self.assertTrue(b["runtime"]["rgba_equal"])
        self.assertFalse(b["runtime"]["registration_equal"])
        self.assertEqual(b["runtime"]["registration_differs_in"], ["anchorX", "scale"])

    def test_size_mismatch_and_missing_runtime_are_reported_without_failing_the_export(self):
        def resize(art):
            Image.open(art / "webp/a.webp").resize((31, 40)).save(art / "webp/a.webp", lossless=True, exact=True)
        report = self.run_tool(self.publish_runtime(mutate_webp=resize))
        self.assertEqual(report["frames"][0]["runtime"]["runtime_size"], [31, 40])
        self.assertFalse(report["frames"][0]["runtime"]["rgba_equal"])
        profile = self.publish_runtime()
        (self.root / "art/webp/a.webp").unlink()
        report = self.run_tool(profile)
        self.assertEqual(report["frames"][0]["runtime"], {"webp": "art/webp/a.webp", "entry": ["test", 0], "error": "runtime file is missing"})
        self.assertTrue((self.out / "webp/a.webp").is_file())


class Cli(Workspace):
    def test_exit_codes_and_summary(self):
        self.profile_path.write_text(json.dumps(base_profile()))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = prepare.main(["--root", str(self.root), "--profile", str(self.profile_path), "--out", str(self.out)])
        self.assertEqual(code, 0)
        self.assertIn("2 WebP in", out.getvalue())
        self.assertIn("2 drawings, 4 entries, 3 GIF records, 180 ms", out.getvalue())
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            code = prepare.main(["--root", str(self.root), "--profile", str(self.root / "nope.json"), "--out", str(self.out)])
        self.assertEqual(code, 1)
        self.assertIn("refused: cannot read profile", err.getvalue())


if __name__ == "__main__":
    unittest.main()
