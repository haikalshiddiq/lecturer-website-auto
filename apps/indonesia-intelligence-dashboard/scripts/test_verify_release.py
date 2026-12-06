"""Synthetic regression fixtures; no network, Git writes, or deployment."""
import importlib.util
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("release", Path(__file__).with_name("verify-release.py"))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
SHA = "a" * 40
TIP = "b" * 40


class ExactRelease(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.app = Path(self.temp.name)
        data = self.app / "public/data"
        data.mkdir(parents=True)
        self.payloads = {"news": {"generatedAt": datetime.now(timezone.utc).isoformat(), "items": [{"title": "fixture"}]}, "weekly": {"generatedAt": "2026-12-06T07:00:00+07:00", "period": {"end": "2026-12-06"}, "items": [{"title": "fixture"}]}}
        for name, payload in self.payloads.items():
            (data / f"{name}.json").write_text(json.dumps(payload))
        self.marker = r.release_marker(SHA, self.payloads)

    def responses(self, path):
        if path.startswith("/data/release.json"):
            return self.marker
        return self.payloads["weekly" if "/weekly.json" in path else "news"]

    def test_stamp_has_exact_commit_and_both_digests(self):
        self.assertEqual(r.stamp(self.app, SHA), self.marker)
        self.assertEqual(json.loads((self.app / "public/data/release.json").read_text()), self.marker)

    def test_wrong_sha_rejected_without_normalization(self):
        for bad in ("a" * 7, "A" * 40, " " + SHA, None):
            with self.assertRaises(ValueError):
                r.exact_sha(bad)

    def test_exact_payloads_and_revision_pass(self):
        with patch.object(r, "get_json", side_effect=self.responses):
            self.assertTrue(r.verify(self.app, SHA, attempts=1)["ok"])

    def test_same_week_period_different_content_is_rejected(self):
        def fetch(path):
            payload = self.responses(path)
            return {**payload, "items": [{"title": "stale fixture"}]} if "/weekly.json" in path else payload
        with patch.object(r, "get_json", side_effect=fetch), self.assertRaises(RuntimeError):
            r.verify(self.app, SHA, attempts=1)

    def test_correct_data_wrong_revision_is_rejected(self):
        with patch.object(r, "get_json", side_effect=self.responses), self.assertRaises(RuntimeError):
            r.verify(self.app, TIP, attempts=1)

    def test_stale_http_200_is_retried(self):
        requests = []
        def fetch(path):
            requests.append(path)
            if path.startswith("/data/release.json") and len(requests) == 1:
                return {**self.marker, "commit": TIP}
            return self.responses(path)
        with patch.object(r, "get_json", side_effect=fetch), patch.object(r.time, "sleep"):
            self.assertTrue(r.verify(self.app, SHA, attempts=2)["ok"])
        self.assertEqual(len(requests), 6)

    def checkpoint(self, files=None, pending=False, conclusion="success"):
        run = {"id": 1, "head_sha": SHA, "head_branch": "main", "status": "in_progress" if pending else "completed", "conclusion": None if pending else conclusion, "html_url": "https://example.invalid/run"}
        def api(path):
            if "/commits/main" in path:
                return {"sha": TIP}
            if "/compare/" in path:
                return {"status": "ahead", "files": files or []}
            return {"workflow_runs": [run]}
        with patch.object(r, "gh_json", side_effect=api), patch.object(r, "remote_json", side_effect=lambda sha, name: self.payloads[name]), patch.object(r, "get_json", side_effect=self.responses):
            return r.checkpoint()

    def test_unrelated_course_tip_is_not_dashboard_failure(self):
        result = self.checkpoint(files=[{"filename": "src/content/course.md"}])
        self.assertTrue(result["ok"])
        self.assertEqual(result["recoveryAction"], "none")
        self.assertEqual(result["deployedCommit"], SHA)
        self.assertEqual(result["remoteMain"], TIP)

    def test_changed_dashboard_source_requires_handoff(self):
        result = self.checkpoint(files=[{"filename": r.APP_PATH + "/src/main.jsx"}])
        self.assertFalse(result["ok"])
        self.assertEqual(result["recoveryAction"], "dispatch_dashboard_workflow")

    def test_pending_workflow_prevents_duplicate_recovery(self):
        result = self.checkpoint(pending=True)
        self.assertFalse(result["ok"])
        self.assertEqual(result["recoveryAction"], "wait_for_existing_workflow")

    def test_failed_workflow_cannot_be_called_success(self):
        self.assertFalse(self.checkpoint(conclusion="failure")["ok"])

    def test_stale_daily_data_requires_publisher_not_old_artifact(self):
        self.payloads["news"]["generatedAt"] = "2020-01-01T00:00:00+00:00"
        self.marker = r.release_marker(SHA, self.payloads)
        result = self.checkpoint()
        self.assertFalse(result["ok"])
        self.assertEqual(result["recoveryAction"], "run_daily_publisher")

    def test_workflow_contract_dispatches_bot_commit_and_compares_exact_data(self):
        repo = Path(__file__).resolve().parents[3]
        weekly = (repo / ".github/workflows/weekly-indonesia-intelligence.yml").read_text()
        deploy = (repo / ".github/workflows/deploy-indonesia-intelligence-dashboard.yml").read_text()
        self.assertIn("actions: write", weekly)
        self.assertIn("gh workflow run deploy-indonesia-intelligence-dashboard.yml --ref main", weekly)
        self.assertLess(weekly.index("git push origin HEAD:main"), weekly.index("gh workflow run"))
        self.assertIn('python3 scripts/verify-release.py stamp --sha "$RELEASE_SHA"', deploy)
        self.assertIn('python3 scripts/verify-release.py verify --sha "$EXPECTED_SHA"', deploy)


if __name__ == "__main__":
    unittest.main()
