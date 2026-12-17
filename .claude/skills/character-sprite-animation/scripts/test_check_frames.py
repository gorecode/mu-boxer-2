import hashlib
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image

from check_frames import verify


class FrameChecksTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.manifest_path = Path(directory.name) / "preview.json"
        source = self.write_sprite("approved.png", "red")
        self.write_sprite("new.png", "blue")
        self.approved = {
            "file": source.name,
            "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "scale": 0.515,
            "anchor": [12, 40],
            "segments": {
                "mask": [[10, 10], [50, 10]],
                "shin": [[10, 40], [10, 80]],
            },
        }
        self.reused = {"file": source.name, "scale": 0.515, "anchor": [12, 40]}
        self.generated = {
            "file": "new.png",
            "scale": 1.03,
            "anchor": [5, 25],
            "segments": {
                "mask": [[2, 5], [22, 5]],
                "shin": [[12, 30], [12, 50]],
            },
        }
        self.manifest = {
            "approved": {"standing": self.approved},
            "frames": {"windup": self.reused, "contact": self.generated},
            "checks": {
                segment: {"references": ["standing"], "tolerance": 0.10}
                for segment in self.approved["segments"]
            },
        }

    def write_sprite(self, name, color):
        path = self.manifest_path.parent / name
        Image.new("RGBA", (100, 100), color).save(path)
        return path

    def errors(self):
        self.manifest_path.write_text(json.dumps(self.manifest))
        return verify(self.manifest_path)

    def test_exact_reuse_and_new_drawing_at_different_native_scale(self):
        self.assertEqual(self.errors(), [])

    def test_historical_reuse_scale_regression_even_without_reuse_label(self):
        self.reused.update(scale=0.420, reuse=None)
        self.assertRegex(self.errors()[0], r"windup:.*0\.42 \(-18\.4%\).*0\.515")

    def test_reuse_detects_anchor_drift_and_wrong_bytes(self):
        self.reused.update(file="new.png", reuse="standing", anchor=[13, 40])
        self.assertIn("does not match approved bytes", self.errors()[0])
        self.assertIn("approved scale 0.515, anchor (12, 40)", self.errors()[1])

    def test_stretched_shin_fails_with_head_at_correct_scale(self):
        self.generated["segments"]["shin"][1] = [12, 57]
        self.generated["shortened"] = {"shin": "Boot points toward camera"}
        self.assertRegex(self.errors()[0], r"contact: shin = 27\.81.*18\.54\.\.22\.66")

    def test_bent_pose_passes_with_shorter_overall_reach(self):
        self.generated["segments"]["shin"] = [[12, 30], [24, 46]]
        self.assertEqual(self.errors(), [])

    def test_foreshortened_shin_requires_a_reason_and_an_in_range_measurement(self):
        self.generated["segments"]["shin"][1] = [12, 43]
        self.assertIn("contact: shin", self.errors()[0])
        self.generated["shortened"] = {"shin": "Same shin points partly toward camera"}
        self.assertEqual(self.errors(), [])
        self.generated["segments"]["mask"][1] = [12, 5]
        self.generated["shortened"]["mask"] = "Mask in three-quarter view"
        self.assertIn("unexempted size measurement", self.errors()[0])

    def test_missing_or_out_of_bounds_measurements_cannot_pass(self):
        segments = self.generated["segments"]
        del segments["shin"]
        self.assertIn("annotate every configured segment", self.errors()[0])
        segments["shin"] = [[12, 30], [100, 50]]
        self.assertIn("outside the PNG", self.errors()[0])

    def test_blocks_empty_manifest_and_replaced_approved_source(self):
        frames = self.manifest["frames"]
        self.manifest["frames"] = {}
        with self.assertRaisesRegex(ValueError, "frames passed to the renderer"):
            self.errors()
        self.manifest["frames"] = frames
        self.write_sprite("approved.png", "green")
        with self.assertRaisesRegex(ValueError, "pinned SHA-256"):
            self.errors()


if __name__ == "__main__":
    unittest.main()
