"""Isolated guardian fixtures; never trigger real jobs, send messages, or publish."""
import copy
from contextlib import contextmanager, redirect_stdout
from datetime import datetime, timedelta, timezone
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('guardian', Path(__file__).with_name('teaching-guardian.py'))
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
NOW = datetime(2026, 11, 24, 2, 0, tzinfo=timezone.utc)
ROTATION = {'nextCourse':'IASD', 'lastRelease':{'verifiedAt':'2026-11-23T00:50:00+00:00','revision':'a'*64},'successfulRefinements':8}
JOB = {'id':g.JOB,'enabled':True,'state':'scheduled','last_status':'error','last_run_at':'2026-11-24T00:50:00+00:00','last_error':'HTTP 400: Bad Request','schedule':{'kind':'cron','expr':'30 0 * * *'},'deliver':'telegram:test:2142','next_run_at':'2026-11-25T00:30:00+00:00'}

class FakeAPI:
    def __init__(self, job, pause_at_lock=False):
        self.job=copy.deepcopy(job);self.calls=[];self.pause_at_lock=pause_at_lock
    def get_job(self, jobid):
        return copy.deepcopy(self.job)
    @contextmanager
    def _jobs_lock(self):
        if self.pause_at_lock:self.job['enabled']=False;self.job['state']='paused'
        yield
    def trigger_job(self, jobid, extra_prompt=None):
        self.calls.append((jobid,extra_prompt));self.job['manual_run_at']=NOW.isoformat();self.job['manual_run_prompt']=extra_prompt
        return copy.deepcopy(self.job)

class GuardianContract(unittest.TestCase):
    def decide(self, job=None, rotation=None, state=None, now=NOW):
        return g.decide(JOB if job is None else job,ROTATION if rotation is None else rotation,{} if state is None else state,now)[0]
    def test_healthy_run_does_not_generate_second_lesson(self):
        self.assertEqual(self.decide({**JOB,'last_status':'ok'}),'healthy')
    def test_human_pause_and_active_claim_never_rearmed(self):
        for change in [{'enabled':False},{'state':'paused'},{'run_claim':{'owner':1}},{'fire_claim':{'owner':1}},{'manual_run_at':NOW.isoformat()}]:
            self.assertIn(self.decide({**JOB,**change}),('paused','busy'))
    def test_delivery_failure_is_not_republication(self):
        self.assertEqual(self.decide({**JOB,'last_status':'delivery_failed'}),'delivery')
    def test_recoverable_failures_classified(self):
        for error in ['HTTP 400 Bad Request','IASD S05 keyboard/tap target','preview timed out','worker died','IASD S05 focus failed; baseline unchanged']:
            self.assertEqual(self.decide({**JOB,'last_error':error}),'recover')
    def test_only_verified_transient_publication_failures_are_recoverable(self):
        self.assertEqual(self.decide({**JOB,'last_error':'[teaching-publication:transient] GitHub push not verified; retained commit'}),'recover')
        for kind in ('blocked', 'uncertain'):
            self.assertEqual(self.decide({**JOB,'last_error':f'[teaching-publication:{kind}] GitHub connection failed'}),'blocked')
    def test_unclassified_publication_errors_never_use_generic_network_recovery(self):
        for error in ['GitHub connection reset', 'git push origin HEAD:main timed out', 'Vercel deployment timeout']:
            with self.subTest(error=error):
                self.assertEqual(self.decide({**JOB, 'last_error': error}), 'blocked')
    def test_http429_never_uses_incidental_transient_text(self):
        for error in ['HTTP 429: upstream timeout', 'HTTP 429: connection reset']:
            self.assertEqual(self.decide({**JOB, 'last_error': error}), 'blocked')
    def test_native_quota_hold_is_respected_until_its_parsed_boundary(self):
        job = {**JOB, 'quota_hold_until': (NOW + timedelta(minutes=5)).isoformat()}
        self.assertEqual(self.decide(job), 'quota_wait')
        self.assertEqual(self.decide(job, now=NOW + timedelta(minutes=5)), 'recover')
        self.assertEqual(self.decide(job, now=NOW + timedelta(hours=5)), 'exhausted')
        self.assertEqual(self.decide({**job, 'last_error': 'HTTP 429: usage limit'}, now=NOW + timedelta(minutes=5)), 'blocked')
    def test_quota_wait_never_spends_recovery_budget_or_fetches_live(self):
        api = FakeAPI({**JOB, 'quota_hold_until': (NOW + timedelta(hours=1)).isoformat()})
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); rotation = root / 'rotation.json'; rotation.write_text(json.dumps(ROTATION))
            before = rotation.read_bytes()
            def forbidden():
                raise AssertionError('quota wait must not probe or enqueue')
            with redirect_stdout(io.StringIO()):
                result = g.supervise(api, NOW, root / 'state.json', rotation, fetch=forbidden)
            self.assertEqual(result['action'], 'quota_wait')
            self.assertEqual(json.loads((root / 'state.json').read_text())['slots'], {})
            self.assertEqual(rotation.read_bytes(), before)
            self.assertEqual(api.calls, [])
    def test_native_busy_markers_prevent_live_fetch_and_enqueue(self):
        for change in ({'running': True}, {'pending_slot': NOW.isoformat()}, {'state': 'running'}):
            with self.subTest(change=change):
                self.assertEqual(self.decide({**JOB, **change}), 'busy')
                self.assertEqual(self.run_fixture(FakeAPI({**JOB, **change}))[0]['action'], 'busy')
    def test_quota_hold_and_busy_races_are_rechecked_under_native_lock(self):
        for change, expected in [({'quota_hold_until': (NOW + timedelta(hours=1)).isoformat()}, 'quota_wait'), ({'running': True}, 'busy'), ({'pending_slot': NOW.isoformat()}, 'busy')]:
            class RacingAPI(FakeAPI):
                @contextmanager
                def _jobs_lock(self):
                    self.job.update(change)
                    yield
            api = RacingAPI(JOB)
            result, state = self.run_fixture(api)
            self.assertEqual(result['action'], expected)
            self.assertEqual(api.calls, [])
            assert state is not None
            self.assertEqual(state['slots'], {})
    def test_invalid_quota_reset_cannot_admit_recovery(self):
        for value in ['not-a-timestamp', '2026-11-24T03:00:00']:
            with self.assertRaises(ValueError):
                self.decide({**JOB, 'quota_hold_until': value})
    def test_transient_publication_marker_still_requires_live_checkpoint(self):
        job = {**JOB, 'last_error': '[teaching-publication:transient] GitHub push timeout'}
        api = FakeAPI(job)
        result, state = self.run_fixture(api, revision='b'*64)
        self.assertEqual(result['action'], 'publication_review')
        self.assertEqual(api.calls, [])
        assert state is not None
        self.assertEqual(state['slots'], {})
    def test_recovery_prompt_prohibits_new_authoring_for_retained_publication(self):
        prompt = g.recovery_prompt('IASD', g.slot_start(NOW), 'a'*64)
        self.assertIn('Do not author or select another lesson', prompt)
        self.assertIn('retained commit', prompt)
    def test_auth_quota_scope_or_baseline_are_not_blindly_retried(self):
        for error in ['HTTP 401 invalidated token','quota usage limit','baseline hash changed','out-of-turn unrelated edits']:
            self.assertEqual(self.decide({**JOB,'last_error':error}),'blocked')
    def test_missed_scheduled_slot_detected_even_with_yesterday_ok(self):
        self.assertEqual(self.decide({**JOB,'last_status':'ok','last_run_at':'2026-11-23T00:50:00+00:00'}),'recover')
    def test_live_release_same_slot_protects_duplicate(self):
        rotation=copy.deepcopy(ROTATION);rotation['lastRelease']['verifiedAt']='2026-11-24T00:44:00+00:00'
        self.assertEqual(self.decide(rotation=rotation),'published')
    def test_budget_cooldown_and_window_are_bounded(self):
        key=g.slot_start(NOW).isoformat()
        self.assertEqual(self.decide(state={'slots':{key:{'attempts':2}}}),'exhausted')
        self.assertEqual(self.decide(state={'slots':{key:{'attempts':1,'lastQueuedAt':(NOW-timedelta(minutes=20)).isoformat()}}}),'cooldown')
        self.assertEqual(self.decide(now=NOW+timedelta(hours=5)),'exhausted')
    def run_fixture(self, api, check=False, revision='a'*64):
        with tempfile.TemporaryDirectory() as folder:
            folder=Path(folder);state=folder/'state.json';rotation=folder/'rotation.json';rotation.write_text(json.dumps(ROTATION));before=rotation.read_bytes()
            with redirect_stdout(io.StringIO()): result=g.supervise(api,NOW,state,rotation,fetch=lambda:{'revision':revision},check=check)
            self.assertEqual(before,rotation.read_bytes())
            return result,json.loads(state.read_text()) if state.exists() else None
    def test_enqueue_retains_schedule_destination_and_rotation(self):
        api=FakeAPI(JOB);result,state=self.run_fixture(api)
        self.assertEqual(result['action'],'queued');self.assertEqual(len(api.calls),1)
        self.assertIn('Expected next course: IASD',api.calls[0][1]);self.assertIn('HTTP400 has an UNKNOWN cause',api.calls[0][1])
        self.assertEqual(api.job['schedule'],JOB['schedule']);self.assertEqual(api.job['deliver'],JOB['deliver'])
        self.assertEqual(state['slots'][g.slot_start(NOW).isoformat()]['attempts'],1)
    def test_pause_race_is_rechecked_inside_native_lock(self):
        api=FakeAPI(JOB,pause_at_lock=True);result,_=self.run_fixture(api)
        self.assertEqual(result['action'],'paused');self.assertEqual(api.calls,[])
    def test_check_mode_never_writes_budget_or_enqueues(self):
        api=FakeAPI(JOB);result,state=self.run_fixture(api,check=True)
        self.assertEqual(result['action'],'recover');self.assertIsNone(state);self.assertEqual(api.calls,[])
    def test_ambiguous_remote_write_stops_instead_of_replaying(self):
        api=FakeAPI(JOB);result,_=self.run_fixture(api,revision='b'*64)
        self.assertEqual(result['action'],'publication_review');self.assertEqual(api.calls,[])
    def test_scheduler_ok_still_checks_live_checkpoint(self):
        api=FakeAPI({**JOB,'last_status':'ok'})
        result,state=self.run_fixture(api,revision='b'*64)
        self.assertEqual(result['action'],'publication_review')
        self.assertEqual(result['liveRevision'],'b'*64)
        self.assertEqual(api.calls,[])
        self.assertEqual(state['slots'],{})
    def test_scheduler_ok_records_actual_live_evidence(self):
        result,_=self.run_fixture(FakeAPI({**JOB,'last_status':'ok'}))
        self.assertEqual(result['action'],'healthy')
        self.assertEqual(result['liveRevision'],'a'*64)
    def test_paused_and_busy_never_fetch_or_queue(self):
        for job in [{**JOB,'enabled':False},{**JOB,'run_claim':{'owner':1}}, {**JOB,'running':True}, {**JOB,'pending_slot':NOW.isoformat()}, {**JOB,'state':'running'}]:
            api=FakeAPI(job)
            with tempfile.TemporaryDirectory() as folder:
                root=Path(folder);rotation=root/'rotation.json';rotation.write_text(json.dumps(ROTATION))
                def forbidden():
                    raise AssertionError('paused/busy must not fetch')
                result=g.supervise(api,NOW,root/'state.json',rotation,fetch=forbidden,check=True)
                self.assertIn(result['action'],('paused','busy'))
                self.assertEqual(api.calls,[])
    def test_live_outage_never_becomes_health_or_recovery(self):
        api=FakeAPI({**JOB,'last_status':'ok'})
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);rotation=root/'rotation.json';rotation.write_text(json.dumps(ROTATION))
            def unavailable():
                raise RuntimeError('live unavailable')
            with self.assertRaises(RuntimeError):
                g.supervise(api,NOW,root/'state.json',rotation,fetch=unavailable)
            self.assertEqual(api.calls,[])
            self.assertFalse((root/'state.json').exists())
    def test_unknown_failure_and_corrupt_rotation_stop(self):
        self.assertEqual(self.decide({**JOB,'last_error':'unclassified'}),'blocked')
        self.assertEqual(self.decide(rotation={'nextCourse':'guess'}),'invalid')
    def test_timezone_slot_uses_actual_jakarta_boundary(self):
        self.assertEqual(g.slot_start(NOW).astimezone(timezone.utc).hour,0)
        self.assertEqual(g.slot_start(NOW).minute,30)

if __name__=='__main__': unittest.main()
