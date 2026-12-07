#!/usr/bin/env python3
"""Synthetic decisions only: no GitHub writes, network, or production deployment."""
import copy
from datetime import datetime, timedelta, timezone
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('guardian', Path(__file__).with_name('deployment-guardian.py'))
assert spec is not None and spec.loader is not None
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
HEAD = 'a' * 40


class GuardianTests(unittest.TestCase):
    def setUp(self):
        self.run_record = {'status': 'completed', 'conclusion': 'failure', 'head_sha': HEAD,
                    'head_branch': 'main', 'run_attempt': 1,
                    'updated_at': (datetime.now(timezone.utc) - timedelta(minutes=3)).isoformat()}
        self.jobs = [{'status': 'completed', 'steps': [{'name': 'Install dependencies', 'conclusion': 'failure'}]}]

    def decide(self, logs: str | None = 'ECONNRESET'):
        return g.decision(self.run_record, HEAD, self.jobs, logs)[0]

    def test_network_before_deploy_can_retry(self):
        self.assertEqual(self.decide(), 'retry')

    def test_delayed_job_logs_never_authorize_a_retry(self):
        with patch.object(g, 'gh', side_effect=RuntimeError('GitHub operation failed: api')):
            logs = g.failed_logs('fixture/repo', [{'id': 1, 'conclusion': 'failure'}])
        self.assertIsNone(logs)
        self.assertEqual(self.decide(logs), 'evidence_pending')

    def test_known_worker_access_failure_is_actionable_without_log_download(self):
        self.jobs[0]['steps'] = [{'name': 'Diagnose Cloudflare Worker access before recovery', 'conclusion': 'failure'}]
        self.assertEqual(self.decide(None), 'blocked')

    def test_failed_job_logs_are_preserved_without_external_writes(self):
        with patch.object(g, 'gh', return_value='ECONNRESET') as call:
            self.assertEqual(g.failed_logs('fixture/repo', [{'id': 1, 'conclusion': 'failure'},
                                                          {'id': 2, 'conclusion': 'success'}]), 'ECONNRESET')
        call.assert_called_once_with('api', 'repos/fixture/repo/actions/jobs/1/logs')

    def test_auth_blocks_even_with_network_error(self):
        self.assertEqual(self.decide('ECONNRESET Cloudflare Worker access is blocked'), 'blocked')

    def test_unknown_failure_no_blind_rerun(self):
        self.assertEqual(self.decide('unit assertion failed'), 'blocked')

    def test_attempt_cap(self):
        self.run_record['run_attempt'] = 3
        self.assertEqual(self.decide(), 'exhausted')

    def test_cooldown(self):
        self.run_record['updated_at'] = datetime.now(timezone.utc).isoformat()
        self.assertEqual(self.decide(), 'cooldown')

    def test_old_source_not_replayed(self):
        self.run_record['head_sha'] = 'b' * 40
        self.assertEqual(self.decide(), 'superseded')

    def test_cancel_is_not_failure(self):
        self.run_record['conclusion'] = 'cancelled'
        self.assertEqual(self.decide(), 'ignored')

    def test_live_job_never_replayed(self):
        self.run_record['status'] = 'in_progress'
        self.assertEqual(self.decide(), 'busy')

    def test_attempted_external_write_never_replayed(self):
        for conclusion in ['failure', 'success', 'cancelled']:
            with self.subTest(conclusion=conclusion):
                jobs = copy.deepcopy(self.jobs)
                jobs[0]['steps'].append({'name': 'Deploy to Cloudflare Pages', 'conclusion': conclusion})
                self.assertEqual(g.decision(self.run_record, HEAD, jobs, 'ECONNRESET')[0], 'blocked')

    def test_skipped_deploy_does_not_block_predeploy_recovery(self):
        self.jobs[0]['steps'].append({'name': 'Deploy to Cloudflare Pages', 'conclusion': 'skipped'})
        self.assertEqual(self.decide(), 'retry')

    def test_success_does_not_replay(self):
        self.run_record['conclusion'] = 'success'
        self.assertEqual(self.decide(), 'healthy')


if __name__ == '__main__':
    unittest.main()
