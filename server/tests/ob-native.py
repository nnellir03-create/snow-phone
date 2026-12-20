"""Run with the locked OB interpreter, -B and the path to OB src/server.py."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SERVER = Path(sys.argv.pop(1)).resolve(strict=True)
HELPER = Path(__file__).resolve().parents[1] / "src/memory/native.py"


class NativeDashboard(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.vault = self.root / "vault"
        self.vault.mkdir()
        config = self.root / "config.yaml"
        config.write_text(json.dumps({
            "transport": "stdio", "buckets_dir": str(self.vault), "embedding": {"enabled": False}
        }), encoding="utf-8")
        self.env = {k: os.environ[k] for k in ("PATH", "SystemRoot") if k in os.environ}
        self.env.update(dict.fromkeys(("HOME", "USERPROFILE", "TEMP", "TMP", "TMPDIR",
                                      "APPDATA", "LOCALAPPDATA", "XDG_CACHE_HOME"), str(self.root)))
        self.env.update(OMBRE_CONFIG_PATH=str(config), OMBRE_BUCKETS_DIR=str(self.vault),
                        OMBRE_TRANSPORT="stdio", PYTHONIOENCODING="utf-8", PYTHONUTF8="1")

    def bucket(self, key, text, folder="dynamic", **metadata):
        target = self.vault / folder / f"2026-01-01 10-00-00 note_{key}.md"
        target.parent.mkdir(exist_ok=True)
        fields = dict(id=key, type="letter" if folder == "letters" else folder,
                      name="unexposed title", created="2026-01-01T00:00:00+00:00", **metadata)
        front = "".join(f"{k}: {json.dumps(v, ensure_ascii=False)}\n" for k, v in fields.items())
        target.write_text(f"---\n{front}---\n{text}\n", encoding="utf-8")
        return target

    def call(self, action, expected=0, **args):
        result = subprocess.run(
            [sys.executable, "-B", str(HELPER), str(SERVER)], cwd=self.root, env=self.env,
            input=json.dumps(dict(action=action, **args)), capture_output=True, encoding="utf-8", timeout=30)
        self.assertEqual(result.returncode, expected, (action, result.stderr[:160]))
        if expected:
            self.assertEqual(result.stdout, "")
            return
        return json.loads(result.stdout)

    def test_only_approved_active_memories_are_scored_or_linked(self):
        path = self.bucket("100000000001", "unexposed body [[潮汐]] [[TIDE]]",
                           tags=["#Tide", "n0123456789abcdef", "date:2026-10-10"], anchor=True)
        self.bucket("100000000002", "[[Tide]] 京", folder="permanent", tags=["潮汐"])
        self.bucket("100000000003", "[[private]]")
        self.bucket("100000000004", "[[hidden]]", dont_surface=True)
        self.bucket("100000000005", "[[archived]]", folder="archive")
        self.bucket("100000000006", "[[letter]]", folder="letters", author="user")
        ids = ["10000000000" + i for i in "12456"]
        before = path.read_bytes()
        graph = self.call("network", ids=ids)
        self.assertEqual(graph["mode"], "concept")
        self.assertEqual({n["id"] for n in graph["nodes"]}, {"潮汐", "tide"})
        self.assertTrue(all(n["anchor"] and set(n["buckets"]) == set(ids[:2]) for n in graph["nodes"]))
        self.assertEqual([e["weight"] for e in graph["edges"]], [2])
        preview = self.call("breath", ids=ids, query="潮汐", valence=0.3, arousal=0.8)
        self.assertEqual(preview["total_candidates"], 2)
        self.assertEqual({r["id"] for r in preview["results"]}, set(ids[:2]))
        for row in preview["results"]:
            self.assertEqual(set(row["scores"]), {"topic", "emotion", "time", "importance"})
            self.assertIsInstance(row["normalized"], (int, float))
            self.assertIsInstance(row["passed_threshold"], bool)
        self.assertNotIn("unexposed", json.dumps([graph, preview]))
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse((self.vault / ".dashboard_sessions.json").exists())
        self.assertEqual(self.call("network", ids=[])["nodes"], [])
        self.call("breath", expected=2, ids=ids, query="test", arousal=1.5)

    def test_human_letters_keep_native_ownership_and_expiry(self):
        future = "2099-01-01T12:00:00+08:00"
        self.bucket("200000000001", "sealed body", "letters", title="sealed title",
                    author="AI", locked_by="ai", lock_type="timed", unlock_date=future)
        self.bucket("200000000002", "old body", "letters", title="old title",
                    author="AI", locked_by="ai", lock_type="timed", unlock_date="2000-01-01T00:00:00Z")
        saved = self.call("letter", title="明年", text="纸上的画", writer="小白",
                          lockType="timed", unlockDate=future)
        self.assertTrue(saved["ok"])
        data = self.call("letters")
        records = {row["id"]: row for row in data["letters"]}
        self.assertEqual(len(records), 3)
        self.assertNotIn("sealed", str(data))
        self.assertTrue(records["200000000001"]["locked"])
        self.assertEqual(records["200000000002"]["content"], "old body")
        letter = records[saved["id"]]
        self.assertTrue(letter["lock_owner"])
        self.assertEqual(letter["author"], "user")
        self.assertEqual(letter["content"], "纸上的画")
        self.assertEqual(letter["lock_type"], "timed")
        self.call("letterLock", expected=2, id="200000000001", lockType="none")
        self.call("letterLock", id=saved["id"], lockType="permanent")
        records = {row["id"]: row for row in self.call("letters")["letters"]}
        self.assertEqual(records[saved["id"]]["lock_type"], "permanent")
        self.call("letterLock", id=saved["id"], lockType="none")
        self.call("letter", expected=2, title="x", text="x", writer="小白",
                  lockType="timed", unlockDate="2000-01-01T00:00:00Z")
        self.call("letter", expected=2, title="x", text="x", writer="user", lockType="permanent")
        self.assertFalse((self.vault / ".dashboard_sessions.json").exists())

    def test_business_tags_do_not_collide_with_date_metadata(self):
        self.bucket("100000000007", "no link here", tags=["date:observatory", "date:2027-08-31"])
        graph = self.call("network", ids=["100000000007"])
        self.assertEqual([node["label"] for node in graph["nodes"]], ["date:observatory"])


if __name__ == "__main__":
    unittest.main()
