#!/usr/bin/env python3
"""Regression tests for diagnostic-only reads and the safe deployment boundary."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

PATH = Path(__file__).with_name('worker-cloudflare-access.py')
spec = importlib.util.spec_from_file_location('access', PATH)
assert spec is not None and spec.loader is not None
access = importlib.util.module_from_spec(spec)
spec.loader.exec_module(access)
ACCOUNT = 'a' * 32
TOKEN = 'not-a-real-token'


def responses(settings_status=403, subdomain='hicall'):
    def fetch(url, token):
        if url.endswith('/subdomain'):
            return 200, {'success': True, 'result': {'subdomain': subdomain}}
        if url.endswith('/scripts'):
            return 200, {'success': True, 'result': []}
        return settings_status, {'success': settings_status == 200, 'errors': [{'message': TOKEN, 'code': 10000}], 'result': {'bindings': [{'text': TOKEN}]}}
    return fetch


class AccessTests(unittest.TestCase):
    def test_original_200_list_403_settings_does_not_claim_write_denial(self):
        result = access.diagnose(TOKEN, ACCOUNT, responses())
        self.assertTrue(result['readyForWrangler'])
        self.assertEqual(result['writeAuthorization'], 'not_tested')
        self.assertFalse(result['checks'][1]['targetVisibleInResponse'])
        self.assertEqual(result['reason'], 'defer_to_wrangler')

    def test_all_read_statuses_defer_to_normal_wrangler_checks(self):
        for status in (200, 401, 403, 404, 429, 500):
            with self.subTest(status=status):
                self.assertTrue(access.diagnose(TOKEN, ACCOUNT, responses(status))['readyForWrangler'])

    def test_confirmed_wrong_account_blocks(self):
        result = access.diagnose(TOKEN, ACCOUNT, responses(subdomain='another-project'))
        self.assertFalse(result['readyForWrangler'])
        self.assertEqual(result['reason'], 'wrong_account_subdomain')

    def test_unavailable_reads_are_not_invented_evidence(self):
        def fetch(url, token):
            raise urllib.error.URLError(TOKEN)
        result = access.diagnose(TOKEN, ACCOUNT, fetch)
        self.assertTrue(result['readyForWrangler'])
        self.assertTrue(all(check['error'] == 'network_unavailable' for check in result['checks']))
        self.assertNotIn(TOKEN, json.dumps(result))

    def test_missing_credentials_do_not_make_requests(self):
        for token, account in (('', ACCOUNT), (TOKEN, '')):
            with self.subTest(token=bool(token), account=bool(account)):
                def fetch(*args):
                    self.fail('request without credentials')
                self.assertFalse(access.diagnose(token, account, fetch)['readyForWrangler'])

    def test_malformed_account_is_not_normalized_or_looked_up(self):
        for account in (' ' + ACCOUNT, ACCOUNT + '/', 'bad', ACCOUNT + '\n'):
            def fetch(*args):
                self.fail('request with malformed account')
            self.assertEqual(access.diagnose(TOKEN, account, fetch)['reason'], 'invalid_account_id')

    def test_binding_values_and_error_messages_never_leave_diagnostics(self):
        result = access.diagnose(TOKEN, ACCOUNT, responses())
        self.assertNotIn(TOKEN, json.dumps(result))
        self.assertNotIn(ACCOUNT, json.dumps(result))
        self.assertEqual(result['checks'][-1]['errorCodes'], [10000])

    def test_malformed_responses_are_safe(self):
        for data in (None, [], 'bad', {'errors': None}, {'errors': [None, {'code': TOKEN}]}):
            with self.subTest(data=data):
                result = access.diagnose(TOKEN, ACCOUNT, lambda *args: (403, data))
                self.assertTrue(result['readyForWrangler'])
                self.assertNotIn(TOKEN, json.dumps(result))

    def test_only_fixed_intended_resources_are_read(self):
        urls = []
        def fetch(url, token):
            urls.append(url)
            self.assertEqual(token, TOKEN)
            return 404, {'success': False}
        access.diagnose(TOKEN, ACCOUNT, fetch)
        root = f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/workers'
        self.assertEqual(urls, [root + path for path in ('/subdomain', '/scripts', '/services/lecturer-materials', '/scripts/lecturer-materials/settings')])

    def test_cli_writes_sanitized_artifact_and_returns_failure_for_wrong_account(self):
        report = access.diagnose(TOKEN, ACCOUNT, responses(subdomain='wrong'))
        with tempfile.TemporaryDirectory() as directory, patch.object(access, 'diagnose', return_value=report), contextlib.redirect_stdout(io.StringIO()) as stdout:
            output = Path(directory) / 'worker-access.json'
            self.assertEqual(access.main(['--output', str(output)]), 1)
            self.assertEqual(json.loads(output.read_text()), report)
        self.assertNotIn(TOKEN, stdout.getvalue())

    def test_transport_is_get_and_handles_non_json_403(self):
        class Response(io.BytesIO):
            status = 403
        def open_request(request, timeout):
            self.assertEqual(request.get_method(), 'GET')
            self.assertEqual(timeout, 20)
            return Response(b'<html>forbidden</html>')
        with patch.object(access.urllib.request, 'urlopen', side_effect=open_request):
            self.assertEqual(access.get_json('https://example.test', TOKEN), (403, None))

    def test_workflow_keeps_health_and_strict_wrangler_not_blind_upload(self):
        workflow = PATH.parents[1] / '.github/workflows/deploy-worker.yml'
        text = workflow.read_text()
        self.assertIn('wrangler deploy --strict --var', text)
        self.assertIn('python3 scripts/test-worker-cloudflare-access.py', text)
        self.assertIn('always() && steps.freshness.outputs.current', text)
        self.assertIn('worker-health.py --verify --attempts 10', text)
        self.assertNotIn('continue-on-error', text)
        self.assertIn('CONTACT_WEBHOOK_URL', text)
        self.assertIn('RESEND_API_KEY', text)


if __name__ == '__main__':
    unittest.main()
