"""Regression contract for the no-agent daily publisher (no network/push)."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch

RUNNER = Path(os.environ.get("DASHBOARD_RUNNER_UNDER_TEST", Path(__file__).with_name("publish-daily.py")))
spec = importlib.util.spec_from_file_location("publisher", RUNNER)
assert spec is not None and spec.loader is not None
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


def rss(items):
    from xml.sax.saxutils import escape
    return ("<rss><channel>" + "".join(
        "<item><title>" + escape(title) + "</title><pubDate>" + date + "</pubDate>"
        "<link>https://news.google.com/rss/articles/" + str(i) + "</link>"
        '<source url="https://example.org">Publisher</source><description>' + escape(desc) + "</description></item>"
        for i, (title, date, desc) in enumerate(items)
    ) + "</channel></rss>").encode()


class NewsContract(unittest.TestCase):
    def test_single_fx_quote_cannot_win_a_negative_momentum_screen(self):
        full = [("2026-11-03", float(510 - i)) for i in range(270)]
        with patch.object(p, "FX", [("USD", "USD", "Dollar", "test"), ("CNY", "CNY", "Yuan", "test")]), patch.object(p, "yahoo_chart", side_effect=lambda symbol: full if symbol == "USD" else [("2026-11-03", 2720.8)]), patch.object(p, "us_stock_insights", return_value=[]):
            result = p.market_insights([])
        self.assertEqual(result["bestForex"]["pair"], "USD")
        self.assertEqual(len(result["forexComparison"]), 1)
        self.assertIn("CNY", " ".join(result["dataWarnings"]))

    def test_snippet_and_headline_are_distinct_evidence(self):
        headline = "Pabrik baru dibuka"
        summary, evidence = p.rss_summary(f"<a>{headline}</a><font>Publisher</font>", headline, "Publisher")
        self.assertEqual(evidence, "rss-headline")
        self.assertEqual(summary, "Judul RSS Publisher: Pabrik baru dibuka")
        excerpt = "Pabrik tersebut memiliki rincian kapasitas dan jadwal operasi dalam cuplikan berita yang diterbitkan oleh sumber RSS."
        self.assertEqual(p.rss_summary(excerpt, headline, "Publisher")[1], "rss-excerpt")

    def test_forex_one_year_does_not_reuse_140_day_chart(self):
        rows = [("2026-11-03", float(i + 100)) for i in range(270)]
        with patch.object(p, "FX", [("TEST", "TST", "Test", "Test")]), patch.object(p, "yahoo_chart", return_value=rows), patch.object(p, "us_stock_insights", return_value=[]):
            result = p.market_insights([])["forexComparison"][0]
        self.assertEqual(result["return1y"], round(p.pct_return(rows, 264), 2))
        self.assertNotEqual(result["return1y"], round(p.pct_return(rows[-140:], 264), 2))

    def collect(self, rows):
        with patch.object(p, "TOPIC_QUERIES", [("Tech / AI", "test")]), patch.object(p, "fetch", return_value=rss(rows)):
            return p.collect_news()

    def test_invalid_date_is_not_fresh(self):
        self.assertIsNone(p.parse_date("not-a-date"))

    def test_expired_future_and_invalid_news_are_rejected(self):
        now = datetime.now(p.JAKARTA)
        date = lambda d: d.strftime("%a, %d %b %Y %H:%M:%S %z")
        items = self.collect([
            ("Fresh data center", date(now), "Fresh data center Publisher"),
            ("Old", date(now - timedelta(days=4)), "Old"),
            ("Future", date(now + timedelta(days=2)), "Future"),
            ("No date", "bad", "No date"),
        ])
        self.assertEqual([x["title"] for x in items], ["Fresh data center"])
        self.assertEqual(items[0]["source"], "Publisher")
        self.assertEqual(items[0]["evidenceLevel"], "rss-headline")
        self.assertIn("publishedAt", items[0])
        self.assertNotIn("surfaced this fresh item", items[0]["summary"])
        self.assertNotIn("Positive for AI adoption", items[0]["impact"])

    def test_sentiment_has_no_positive_prior_or_substring_hits(self):
        self.assertEqual(p.sentiment_for("Bilateral agenda resmi investasi", "Markets"), ("Neutral", 0.0))
        self.assertEqual(p.sentiment_for("Ongkos perawatan motor dibahas", "Tech / AI"), ("Neutral", 0.0))
        self.assertLess(p.sentiment_for("Rupiah melemah", "Markets")[1], 0)


class ReleaseContract(unittest.TestCase):
    def test_missing_expected_timestamp_blocks_before_any_request(self):
        with patch.object(p, "fetch") as fetch:
            with self.assertRaisesRegex(RuntimeError, "generation timestamp"):
                p.verify_live({}, attempts=1, delay=0)
        fetch.assert_not_called()

    def test_weekly_same_period_different_content_is_not_a_verified_release(self):
        payload = {"generatedAt": "2026-12-06T11:21:46+07:00", "period": {"end": "2026-12-06"}, "headline": "new"}
        old = {**payload, "headline": "old"}
        with patch.object(p, "fetch", return_value=json.dumps(old).encode()) as fetch:
            with self.assertRaises(RuntimeError):
                p.verify_live(payload, filename="weekly.json", attempts=1, delay=0)
        self.assertEqual(fetch.call_args.args[0], "https://indonesia-intelligence-dashboard.pages.dev/data/weekly.json")

    def test_ci_verifies_both_complete_payloads_and_weekly_page(self):
        scratch = Path(tempfile.gettempdir())
        with tempfile.TemporaryDirectory(dir=scratch) as directory:
            root = Path(directory)
            payload = {"generatedAt": "2026-12-06T11:21:46+07:00", "items": []}
            for filename in ("news.json", "weekly.json"):
                (root / filename).write_text(json.dumps(payload))
            with patch.object(p, "fetch", side_effect=[json.dumps(payload).encode(), json.dumps(payload).encode(), b"Weekly Indonesia Intelligence"]) as fetch, contextlib.redirect_stdout(io.StringIO()):
                p.verify_live_release_files(root)
            self.assertEqual([call.args[0] for call in fetch.call_args_list], [
                "https://indonesia-intelligence-dashboard.pages.dev/data/news.json",
                "https://indonesia-intelligence-dashboard.pages.dev/data/weekly.json",
                "https://indonesia-intelligence-dashboard.pages.dev/weekly/",
            ])

    def test_git_push_retry_budget_is_hard_and_does_not_merge_after_last_failure(self):
        def command(cmd, **kwargs):
            code = 1 if cmd[:2] == ["git", "push"] else 0
            output = "a" * 40 if cmd[1] == "rev-parse" else ""
            return subprocess.CompletedProcess(cmd, code, output, "network failure" if code else "")
        with patch.object(p, "run", side_effect=command) as run, patch.object(p, "build_app"):
            with self.assertRaisesRegex(RuntimeError, "3 bounded"):
                p.bounded_reconcile_push(verify_after_restore=None)
        self.assertEqual(sum(call.args[0][:2] == ["git", "push"] for call in run.call_args_list), 3)
        self.assertEqual(sum(call.args[0][:2] == ["git", "merge"] for call in run.call_args_list), 2)
        self.assertFalse(any("reset" in call.args[0] for call in run.call_args_list))

    def test_failed_source_gate_does_not_create_retry_commit(self):
        with patch.object(p, "run", return_value=subprocess.CompletedProcess([], 0, "a" * 40, "")), patch.object(p, "wait_github_release", return_value=(False, "completed/failure Validate dashboard data contract")), patch.object(p, "trigger_cicd_retry") as retry:
            ok, detail = p.ensure_github_release()
        self.assertFalse(ok)
        retry.assert_not_called()
        self.assertIn("retry skipped", detail)

    def test_transient_failure_gets_only_one_retry(self):
        with patch.object(p, "run", return_value=subprocess.CompletedProcess([], 0, "a" * 40, "")), patch.object(p, "wait_github_release", side_effect=[(False, "completed/failure network timeout"), (False, "completed/failure network timeout")]) as wait, patch.object(p, "trigger_cicd_retry", return_value="b" * 40) as retry:
            ok, detail = p.ensure_github_release()
        self.assertFalse(ok)
        self.assertEqual(wait.call_count, 2)
        retry.assert_called_once()
        self.assertIn("one bounded", detail)

    def test_pending_workflow_cannot_start_competing_direct_deploy(self):
        with patch.object(p, "ensure_github_release", return_value=(False, "GitHub Actions not confirmed: in_progress")), patch.object(p, "verify_live", side_effect=RuntimeError("stale")), patch.object(p, "direct_deploy_if_possible") as direct:
            with self.assertRaisesRegex(RuntimeError, "competing deployment"):
                p.finish_release({})
        direct.assert_not_called()

    def test_pending_workflow_never_creates_retry_commit(self):
        with patch.object(p, "run", return_value=subprocess.CompletedProcess([], 0, "a" * 40, "")), patch.object(p, "wait_github_release", return_value=(False, "run 123 in_progress/None")), patch.object(p, "trigger_cicd_retry") as retry:
            ok, detail = p.ensure_github_release()
        self.assertFalse(ok)
        retry.assert_not_called()
        self.assertIn("no duplicate", detail)

    def test_revoked_credential_does_not_create_retry_commit(self):
        with patch.object(p, "run", return_value=subprocess.CompletedProcess([], 0, "a" * 40, "")), patch.object(p, "wait_github_release", return_value=(False, "completed/failure invalid token")), patch.object(p, "trigger_cicd_retry") as retry:
            ok, _ = p.ensure_github_release()
        self.assertFalse(ok)
        retry.assert_not_called()

    def test_live_content_must_match_not_only_timestamp_and_count(self):
        payload = {"generatedAt": "2026-11-04T07:00:00+07:00", "items": [{"title": "correct"}]}
        bad = {**payload, "items": [{"title": "wrong"}]}
        with patch.object(p, "fetch", return_value=json.dumps(bad).encode()):
            with self.assertRaises(RuntimeError):
                p.verify_live(payload, attempts=1, delay=0)

    def test_live_exact_content_passes(self):
        payload = {"generatedAt": "2026-11-04T07:00:00+07:00", "items": [{"title": "correct"}]}
        with patch.object(p, "fetch", return_value=json.dumps(payload).encode()):
            self.assertIn("SHA-256", p.verify_live(payload, attempts=1, delay=0))

    def test_live_verification_checks_normal_origin_not_cache_busted_variant(self):
        payload = {"generatedAt": "2026-12-06T07:00:20+07:00", "items": []}
        canonical = "https://indonesia-intelligence-dashboard.pages.dev/data/news.json"
        def edge(url, **kwargs):
            # A fresh query-key response must not hide stale normal-origin data.
            value = payload if "?" in url else {**payload, "generatedAt": "old"}
            return json.dumps(value).encode()
        with patch.object(p, "fetch", side_effect=edge) as fetch:
            with self.assertRaises(RuntimeError):
                p.verify_live(payload, attempts=1, delay=0)
        self.assertEqual(fetch.call_args.args[0], canonical)

    def test_normal_origin_convergence_is_bounded(self):
        payload = {"generatedAt": "2026-12-06T07:00:20+07:00", "items": []}
        old = json.dumps({**payload, "generatedAt": "old"}).encode()
        fresh = json.dumps(payload).encode()
        with patch.object(p, "fetch", side_effect=[old, fresh]) as fetch:
            self.assertIn("Live verified", p.verify_live(payload, attempts=2, delay=0))
        self.assertEqual(fetch.call_count, 2)
        self.assertTrue(all("?" not in call.args[0] for call in fetch.call_args_list))

    def test_transient_live_read_failure_can_converge(self):
        payload = {"generatedAt": "2026-12-06T07:00:20+07:00", "items": []}
        with patch.object(p, "fetch", side_effect=[TimeoutError("transient"), json.dumps(payload).encode()]):
            self.assertIn("Live verified", p.verify_live(payload, attempts=2, delay=0))

    def test_live_read_requires_http_200_on_the_exact_url(self):
        from unittest.mock import MagicMock
        url = "https://indonesia-intelligence-dashboard.pages.dev/data/news.json"
        for status, final in [(200, "https://login.example.org/"), (200, url + "?fresh=1"), (503, url)]:
            with self.subTest(status=status, final=final):
                response = MagicMock()
                response.__enter__.return_value = response
                response.status = status
                response.geturl.return_value = final
                with patch.object(p.urllib.request, "urlopen", return_value=response):
                    with self.assertRaises(RuntimeError):
                        p.fetch(url, revalidate=True)

    def test_live_read_requests_revalidation_without_changing_url(self):
        from unittest.mock import MagicMock
        url = "https://indonesia-intelligence-dashboard.pages.dev/data/news.json"
        response = MagicMock()
        response.__enter__.return_value = response
        response.status = 200
        response.geturl.return_value = url
        response.read.return_value = b"{}"
        with patch.object(p.urllib.request, "urlopen", return_value=response) as opened:
            self.assertEqual(p.fetch(url, revalidate=True), b"{}")
        request = opened.call_args.args[0]
        self.assertEqual(request.full_url, url)
        self.assertEqual(request.get_header("Cache-control"), "no-cache")

    def test_success_never_calls_direct_deploy(self):
        with patch.object(p, "ensure_github_release", return_value=(True, "Actions success")), patch.object(p, "verify_live", return_value="Live exact"), patch.object(p, "direct_deploy_if_possible") as direct:
            result = p.finish_release({})
        direct.assert_not_called()
        self.assertIn("Actions success", result)

    def test_unavailable_fallback_does_not_claim_token_revocation(self):
        with patch.object(p, "ensure_github_release", return_value=(False, "workflow timed out")), patch.object(p, "verify_live", side_effect=RuntimeError("stale")), patch.object(p, "direct_deploy_if_possible", return_value=(False, "fallback unavailable")):
            with self.assertRaises(RuntimeError) as err:
                p.finish_release({})
        self.assertNotIn("rotated", str(err.exception))
        self.assertIn("workflow timed out", str(err.exception))

    def test_workflow_lookup_checks_exact_sha(self):
        wrong = {"name": "Deploy Indonesia Intelligence Dashboard", "head_sha": "other", "status": "completed", "conclusion": "success"}
        with patch.object(p, "github_api_json", return_value={"workflow_runs": [wrong]}):
            ok, _ = p.wait_github_release("expected", attempts=1, delay=0)
        self.assertFalse(ok)

    def test_gate_failure_never_restores_source(self):
        failed = subprocess.CompletedProcess([], 1, "bad source", "")
        with patch.object(p, "dependency_health", return_value=True), patch.object(p, "refresh_weekly_if_stale", return_value=("", False)), patch.object(p, "dashboard_check", return_value=failed), patch.object(p, "npm_ci_self_heal", return_value="restored"), patch.object(p, "run") as run:
            with self.assertRaises(RuntimeError):
                p.build_app()
        self.assertFalse(any("checkout" in str(call) for call in run.call_args_list))

    def test_install_in_empty_worktree_is_not_drift(self):
        passed = subprocess.CompletedProcess([], 0, "pass", "")
        with patch.object(p, "dependency_health", return_value=False), patch.object(p, "refresh_weekly_if_stale", return_value=("", False)), patch.object(p, "dashboard_check", return_value=passed), patch.object(p, "npm_ci_self_heal", return_value="npm dependencies restored"), patch.object(p, "run_impeccable_pwa_gate"):
            detail = p.build_app()
        self.assertIn("isolated worktree", detail)
        self.assertNotIn("drift", detail)

    def test_report_fits_one_message_and_has_no_provisional_warnings(self):
        item = {"title": "A" * 180, "topic": "Tech / AI", "sentiment": "Neutral", "source": "Publisher", "sourceUrl": "https://news.google.com/" + "x" * 1800}
        payload = {"items": [item] * 24, "generatedAt": "2026-11-04T07:00:00+07:00", "marketInsights": {}}
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            p.telegram_report(payload, ["Local gates pass", "Actions verified", "Live verified"])
        text = output.getvalue()
        self.assertLessEqual(len(text.encode("utf-16-le")) // 2, 3500)
        self.assertIn("Publisher", text)
        self.assertNotIn("news.google.com", text)
        self.assertNotIn("should deploy", text)


if __name__ == "__main__":
    unittest.main()