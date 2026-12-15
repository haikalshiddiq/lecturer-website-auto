#!/usr/bin/env python3
"""Regress Worker trigger and deployment safety contracts without credentials."""
from fnmatch import fnmatchcase
from pathlib import Path
import re
import json
import unittest

WORKFLOW = Path(__file__).resolve().parents[1] / '.github/workflows/deploy-worker.yml'


class WorkerWorkflowContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = WORKFLOW.read_text()
        # Contract for this explicit paths list, not a general YAML parser.
        block = re.search(r'(?m)^    paths:\n((?:      - .*\n)+)', cls.text)
        if not block:
            raise AssertionError('Explicit Worker push paths are missing')
        cls.paths = re.findall(r"(?m)^      - '([^']+)'$", block.group(1))

    def triggers(self, path):
        return any(fnmatchcase(path, pattern) for pattern in self.paths)

    def test_backend_changes_trigger(self):
        for path in ('worker/contact-form/src/index.js', 'worker/contact-form/package-lock.json',
                     'worker/contact-form/wrangler.toml', 'scripts/worker-health.py',
                     'scripts/worker-cloudflare-access.py', 'scripts/test-worker-health.py',
                     'scripts/test-worker-workflow.py', '.github/workflows/deploy-worker.yml'):
            with self.subTest(path=path):
                self.assertTrue(self.triggers(path))

    def test_lessons_and_news_do_not_trigger_backend_redeployment(self):
        for path in ('src/data/iasd-course.json', 'src/data/aifn-course.json',
                     'public/course-release.json', 'automation/teaching-maintenance.md',
                     'apps/indonesia-intelligence-dashboard/public/data/news.json', 'src/pages/index.astro'):
            with self.subTest(path=path):
                self.assertFalse(self.triggers(path))
        self.assertNotIn('workflow_run:', self.text)

    def test_trusted_main_and_exact_checkout(self):
        self.assertIn('branches: [main]', self.text)
        self.assertIn("if: ${{ github.ref == 'refs/heads/main' }}", self.text)
        self.assertIn('ref: ${{ github.sha }}', self.text)
        self.assertIn('git rev-parse origin/main', self.text)

    def test_manual_and_six_hour_health_preserved(self):
        self.assertIn('workflow_dispatch:', self.text)
        self.assertIn("cron: '17 */6 * * *'", self.text)

    def test_all_worker_credential_steps_allow_account_isolation(self):
        accounts = re.findall(r'(?m)^\s+CLOUDFLARE_ACCOUNT_ID: (.+)$', self.text)
        self.assertEqual(len(accounts), 3)
        self.assertTrue(all(value == '${{ secrets.CLOUDFLARE_WORKER_ACCOUNT_ID || secrets.CLOUDFLARE_ACCOUNT_ID }}' for value in accounts))

    def test_existing_worker_config_is_self_contained(self):
        config = json.loads((WORKFLOW.parents[2] / 'worker/contact-form/tsconfig.json').read_text())
        self.assertNotIn('extends', config)
        self.assertTrue(config['compilerOptions']['allowJs'])

    def test_health_and_strict_write_are_not_bypassed(self):
        self.assertIn('wrangler deploy --strict', self.text)
        self.assertIn('wrangler deploy --dry-run', self.text)
        self.assertIn('worker-health.py --verify --attempts 10', self.text)
        self.assertNotIn('continue-on-error:', self.text)
        self.assertIn('concurrency:', self.text)
        self.assertIn('cancel-in-progress: false', self.text)

    def test_bootstrap_adoption_is_explicit_manual_and_guarded(self):
        self.assertIn('adopt_verified_bootstrap:', self.text)
        self.assertIn("ADOPT_BOOTSTRAP: ${{ github.event_name == 'workflow_dispatch' && inputs.adopt_verified_bootstrap || false }}", self.text)
        self.assertIn('python3 ../../scripts/worker-adopt-bootstrap.py --output', self.text)
        self.assertLess(self.text.index('python3 ../../scripts/worker-adopt-bootstrap.py --output'),self.text.index('npx --no-install wrangler deploy --var'))
        self.assertIn('else\n            npx --no-install wrangler deploy --strict', self.text)


if __name__ == '__main__':
    unittest.main()
