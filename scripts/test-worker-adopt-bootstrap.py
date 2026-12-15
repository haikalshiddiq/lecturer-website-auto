#!/usr/bin/env python3
"""Fail-closed adoption tests; fixture bytes never authorize a real deployment."""
import copy
import importlib.util
import hashlib
from pathlib import Path
from typing import Any
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('adopt',Path(__file__).with_name('worker-adopt-bootstrap.py'))
assert spec is not None and spec.loader is not None
a=importlib.util.module_from_spec(spec);spec.loader.exec_module(a)


class Adoption(unittest.TestCase):
    def setUp(self):
        self.service={'default_environment':{'script':{'tag':a.TAG,'etag':a.ETAG,'last_deployed_from':'api'}}}
        self.settings: dict[str,Any]={'compatibility_date':'2026-04-27','bindings':copy.deepcopy(a.BINDINGS)}
        self.secrets=[]
        self.route={'enabled':True,'previews_enabled':False}
        self.kind='multipart/form-data; boundary=test-boundary'
        source=b'const JSON_HEADERS = {}; // synthetic unit-test fixture\n'
        digest=patch.object(a,'SOURCE',hashlib.sha256(source).hexdigest())
        digest.start();self.addCleanup(digest.stop)
        self.content=b'--test-boundary\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'+source+b'\r\n--test-boundary--\r\n'
    def check(self):
        return a.validate(self.service,self.settings,self.secrets,self.kind,self.content,self.route)
    def test_exact_bootstrap_passes(self):
        self.assertTrue(self.check()['verified'])
    def test_wrong_worker_or_mutated_etag_or_already_adopted_fails(self):
        for key,value in [('tag','another'),('etag','changed'),('last_deployed_from','wrangler')]:
            with self.subTest(key=key):
                old=self.service['default_environment']['script'][key]
                self.service['default_environment']['script'][key]=value
                with self.assertRaises(ValueError):self.check()
                self.service['default_environment']['script'][key]=old
    def test_changed_runtime_fails(self):
        self.settings['compatibility_flags']=['nodejs_compat']
        with self.assertRaises(ValueError):self.check()
    def test_changed_or_additional_binding_fails(self):
        self.settings['bindings'].append({'type':'plain_text','name':'UNREVIEWED','text':'value'})
        with self.assertRaises(ValueError):self.check()
    def test_new_secret_fails_without_reading_its_value(self):
        self.secrets=[{'name':'NEW_SECRET','type':'secret_text'}]
        with self.assertRaises(ValueError):self.check()
    def test_changed_source_or_module_name_fails(self):
        for before,after in [(b'const JSON_HEADERS',b'const WRONG_HEADERS'),(b'name="index.js"',b'name="other.js"')]:
            with self.subTest(before=before):
                original=self.content;self.content=original.replace(before,after)
                with self.assertRaises(ValueError):self.check()
                self.content=original
    def test_unreviewed_settings_and_routes_fail(self):
        self.settings['limits']={'cpu_ms':100}
        with self.assertRaises(ValueError):self.check()
        del self.settings['limits'];self.route['previews_enabled']=True
        with self.assertRaises(ValueError):self.check()
    def test_non_multipart_response_fails(self):
        self.kind='text/html'
        with self.assertRaises(ValueError):self.check()


if __name__=='__main__':unittest.main()
