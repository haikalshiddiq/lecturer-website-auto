"""Isolated Worker recovery fixtures: no Cloudflare writes, mail, or credential changes."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.error

ROOT = Path(__file__).resolve().parents[1]
def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT/'scripts'/filename)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
h = load('worker_health', 'worker-health.py')
a = load('worker_access', 'worker-cloudflare-access.py')
BUILD='a'*64


def healthy(url):
    lab=url.split('/')[-2]
    return 200, {'ok':True,'runtime':'cloudflare-worker','lab':lab,'buildId':BUILD}


class WorkerRecoveryContract(unittest.TestCase):
    def test_all_three_labs_must_be_healthy(self):
        r=h.probe(h.BASE,BUILD,healthy)
        self.assertTrue(r['healthy']);self.assertEqual([x['lab'] for x in r['checks']],['ism','protocol','ai'])
    def test_one_missing_lab_is_unhealthy(self):
        self.assertFalse(h.probe(h.BASE,BUILD,lambda u:(404,None) if '/protocol/' in u else healthy(u))['healthy'])
    def test_html_404_and_unrelated_200_are_not_health(self):
        for status,body in [(404,None),(200,None),(200,{'ok':True}),(200,{'ok':True,'runtime':'cloudflare-worker','lab':'wrong','buildId':BUILD})]:
            self.assertFalse(h.probe(h.BASE,BUILD,lambda u:(status,body))['healthy'])
    def test_stale_successful_200_does_not_pass_source_check(self):
        self.assertFalse(h.probe(h.BASE,'b'*64,healthy)['healthy'])
    def test_network_failure_is_unknown_health_not_fake_success(self):
        def unavailable(url): raise urllib.error.URLError('fixture timeout')
        r=h.probe(h.BASE,BUILD,unavailable)
        self.assertFalse(r['healthy']);self.assertEqual(len(r['checks']),3)
    def test_post_deploy_reads_retry_stale_200_with_a_bound(self):
        calls=[]
        def fetch(url):
            calls.append(url)
            status,body=healthy(url)
            if len(calls)<=3:body['buildId']='b'*64
            return status,body
        pauses=[];r=h.wait_for_health(h.BASE,BUILD,3,2,fetch,pauses.append)
        self.assertTrue(r['healthy']);self.assertEqual(r['attempts'],2);self.assertEqual(len(calls),6);self.assertEqual(pauses,[2])
    def test_permanent_failure_exhausts_only_configured_reads(self):
        calls=[]
        r=h.wait_for_health(h.BASE,BUILD,2,0,lambda u:(calls.append(u) or (404,None)),lambda _:None)
        self.assertFalse(r['healthy']);self.assertEqual(len(calls),6)
    def test_invalid_build_or_budget_fails_closed(self):
        for value in ['abc','not-a-revision']:
            with self.assertRaises(ValueError):h.probe(h.BASE,value,healthy)
        for attempts in [0,11]:
            with self.assertRaises(ValueError):h.wait_for_health(h.BASE,BUILD,attempts,0,healthy)
    def test_source_fingerprint_not_changed_by_course_or_node_modules(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);w=root/'worker/contact-form';(w/'src').mkdir(parents=True)
            (w/'wrangler.toml').write_text('name="lecturer-materials"\nmain="src/index.js"\nworkers_dev=true\n')
            (w/'src/index.js').write_text('export default {};')
            first=h.source_build(root)
            (w/'node_modules').mkdir();(w/'node_modules/irrelevant.js').write_text('ignored')
            (root/'course.json').write_text('content-only')
            self.assertEqual(first,h.source_build(root))
            (w/'src/index.js').write_text('export default {fetch(){}};')
            self.assertNotEqual(first,h.source_build(root))
            (w/'wrangler.toml').write_text('name="another-project"\nworkers_dev=true\n')
            with self.assertRaises(ValueError):h.source_build(root)
    def test_missing_entrypoint_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            w=Path(d)/'worker/contact-form';w.mkdir(parents=True)
            (w/'wrangler.toml').write_text('name="lecturer-materials"\nworkers_dev=true\nmain="missing.js"\n')
            with self.assertRaises(ValueError):h.source_build(Path(d))
    def test_current_cloudflare_403_is_a_hard_stop_even_if_listing_works(self):
        class Reply:
            def __init__(self,status,data):self.status=status;self.data=data
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self):return json.dumps(self.data).encode()
        replies=[Reply(200,{'success':True,'result':[]}),Reply(403,{'success':False,'errors':[{'code':10000}]})]
        output=io.StringIO()
        with patch.dict(os.environ,{'CLOUDFLARE_API_TOKEN':'SECRET-FIXTURE','CLOUDFLARE_ACCOUNT_ID':'ACCOUNT-FIXTURE'}),patch.object(a.urllib.request,'urlopen',side_effect=replies),contextlib.redirect_stdout(output):
            self.assertEqual(a.main(),1)
        self.assertNotIn('SECRET-FIXTURE',output.getvalue());self.assertNotIn('ACCOUNT-FIXTURE',output.getvalue())
    def test_missing_credentials_never_make_api_request(self):
        with patch.dict(os.environ,{},clear=True),patch.object(a.urllib.request,'urlopen') as request,contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(a.main(),1);request.assert_not_called()


if __name__=='__main__':unittest.main()
