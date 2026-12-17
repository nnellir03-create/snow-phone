"""Exercise the real lab bootstrap, stopping before any Docker operation."""
import json
import os
from pathlib import Path
import runpy
import shutil
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
PIN = "sha256:5fa90e99166ce14bef866d43915d86e74bbc9234d28c29ee4c900922c6d5d930"


class InspectReached(Exception):
    pass


class LabBootstrap(unittest.TestCase):
    def launch(self, script, cwd):
        old = Path.cwd()
        try:
            os.chdir(cwd)
            runpy.run_path(str(script), run_name="__main__")
        finally:
            os.chdir(old)

    def test_launch_directories(self):
        for cwd in (ROOT.parents[1], ROOT, ROOT / "tz"):
            with self.subTest(cwd=cwd), patch("subprocess.run", side_effect=InspectReached) as call:
                with self.assertRaises(InspectReached):
                    self.launch(ROOT / "tz/lab.py", cwd)
                self.assertEqual(call.call_count, 1)
                self.assertEqual(call.call_args.args[0],
                                 ["docker", "inspect", "-f", "{{.Id}}", "snowphone@" + PIN])

    def test_wrong_parent_pin_rejected_before_docker(self):
        with tempfile.TemporaryDirectory() as temp, patch("subprocess.run") as call:
            base = Path(temp)
            (base / "tz").mkdir()
            script = base / "tz/lab.py"
            shutil.copyfile(ROOT / "tz/lab.py", script)
            (base / "meta.json").write_text(json.dumps({"containerimage.digest": "sha256:" + "0"*64}))
            (base / "tz/meta.json").write_text(json.dumps({"containerimage.digest": PIN}))
            with self.assertRaisesRegex(SystemExit, "R3 image"):
                self.launch(script, base)
            call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
