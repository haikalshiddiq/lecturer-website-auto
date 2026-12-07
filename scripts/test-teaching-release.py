"""Rotation/scope regressions. Uses isolated fixtures, never publishes or edits live state."""
import importlib.util
import json
import subprocess
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('teaching_release', Path(__file__).with_name('teaching-release.py'))
assert spec and spec.loader
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)


class RotationContract(unittest.TestCase):
    def test_sequence_follows_verified_releases_not_dates(self):
        state = {'nextCourse': 'IASD'}
        first = r.advance_state(state, 'IASD', 'revision-a', True)
        self.assertEqual(r.next_course(first), 'AiFn')
        second = r.advance_state(first, 'AiFn', 'revision-b', True)
        self.assertEqual(r.next_course(second), 'IASD')
        self.assertEqual(second['successfulRefinements'], 2)

    def test_no_change_does_not_skip_course(self):
        state = {'nextCourse': 'AiFn', 'successfulRefinements': 5}
        self.assertEqual(r.advance_state(state, 'AiFn', 'same', False), state)

    def test_wrong_turn_and_corrupt_record_block(self):
        with self.assertRaises(RuntimeError):
            r.advance_state({'nextCourse': 'IASD'}, 'AiFn', 'x', True)
        with self.assertRaises(RuntimeError):
            r.next_course({'nextCourse': 'another'})

    def test_selected_course_cannot_edit_sibling_or_generic_material(self):
        for path in ['src/scripts/iasd-studio.js', 'src/data/iasd-course.json', 'src/pages/iasd/studio.astro', 'src/content/blog/new.md', 'src/data/site.ts', 'public/sw.js', 'apps/indonesia-intelligence-dashboard/src/main.jsx']:
            with self.assertRaises(RuntimeError, msg=path):
                r.assert_scope([path], 'AiFn')
        r.assert_scope(['src/pages/aifn/studio.astro', 'public/aifn/labs.ipynb', 'src/data/aifn-course.json', 'public/course-release.json'], 'AiFn')

    def test_explicit_bootstrap_allows_only_authorized_integration(self):
        r.assert_scope(['src/data/site.ts', 'src/pages/index.astro', 'public/sw.js', 'src/scripts/iasd-studio.js', 'src/pages/aifn/index.astro'], 'AiFn', True)
        with self.assertRaises(RuntimeError):
            r.assert_scope(['src/content/resources/general-ai.md'], 'AiFn', True)

    def test_confirmed_grading_and_rps_mapping_are_immutable(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'automation').mkdir()
            (root / 'automation/lecturer-focus.json').write_text(json.dumps({'activeCourses': ['IASD','AiFn'], 'genericDailyPublishing': False}))
            data = json.loads((r.REPO / 'automation/aifn-rps-baseline.json').read_text())
            (root / 'automation/aifn-rps-baseline.json').write_text(json.dumps(data))
            with patch.object(r, 'REPO', root):
                r.verify_governance()
                data['activeGrading']['UTS'] = 15
                (root / 'automation/aifn-rps-baseline.json').write_text(json.dumps(data))
                with self.assertRaises(RuntimeError):
                    r.verify_governance()

    def test_build_failure_does_not_advance_or_publish(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); (root / 'public').mkdir()
            state = root / 'state.json'; original = '{"nextCourse":"IASD"}'; state.write_text(original)
            fake = type('Result', (), {'stdout':'same-head\n'})()
            payload = {'revision':'x','courses':{'IASD':{'revision':'a','sessions':16},'AiFn':{'revision':'b','sessions':16}}}
            with patch.object(r,'REPO',root), patch.object(r,'STATE',state), patch.object(r,'verify_governance'), patch.object(r,'changed_paths',return_value=[]), patch.object(r,'live_json',return_value=None), patch.object(r,'release_payload',return_value=payload), patch.object(r.shared,'run',return_value=fake), patch.object(r.shared,'run_release_gates',side_effect=RuntimeError('real gate failed')), patch.object(r,'deploy') as deploy:
                with self.assertRaises(RuntimeError):
                    r.release('IASD')
                deploy.assert_not_called()
            self.assertEqual(state.read_text(),original)

    def test_manual_refinement_preserves_rotation_and_frozen_scope(self):
        r.assert_scope(['src/layouts/BaseLayout.astro', 'src/components/layout/SEOHead.astro', 'public/sw.js', 'public/aifn/manifest.webmanifest', 'scripts/aifn-data-build.py'], 'AiFn', manual=True)
        for path in ['src/data/iasd-course.json', 'src/content/blog/new.md', 'src/data/site.ts']:
            with self.assertRaises(RuntimeError, msg=path):
                r.assert_scope([path], 'AiFn', manual=True)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'public').mkdir()
            state = root / 'state.json'
            original = '{"nextCourse":"IASD","successfulRefinements":7,"futureField":"preserved"}'
            state.write_text(original)
            fake = type('Result', (), {'stdout': 'same-head\n'})()
            payload = {'revision':'new', 'courses': {'IASD': {'revision':'unchanged','sessions':16}, 'AiFn': {'revision':'changed','sessions':16}}}
            with patch.object(r, 'REPO', root), patch.object(r, 'STATE', state), patch.object(r, 'verify_governance'), patch.object(r, 'changed_paths', return_value=[]), patch.object(r, 'live_json', return_value={'courses': {'AiFn': {'revision':'old'}}}), patch.object(r, 'release_payload', return_value=payload), patch.object(r.shared, 'run', return_value=fake), patch.object(r.shared, 'run_release_gates', return_value=['fixture']), patch.object(r.shared, 'run_impeccable_pwa_gate'), patch.object(r.shared, 'ensure_git_identity'), patch.object(r, 'ensure_source_published', return_value='fixture-sha'), patch.object(r, 'deploy', return_value='fixture'), patch.object(r, 'verify_live') as verify:
                self.assertEqual(r.release('AiFn', manual=True), 0)
                verify.assert_called_once_with(payload)
            self.assertEqual(state.read_text(), original)

    def test_clean_local_commit_after_push_interruption_is_not_skipped(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder) / 'source'; root.mkdir()
            remote = Path(folder) / 'origin.git'
            def git(*args, cwd=root):
                return subprocess.run(['git', *args], cwd=cwd, check=True, capture_output=True, text=True).stdout.strip()
            git('init', '--bare', str(remote))
            git('init', '-b', 'main'); git('remote', 'add', 'origin', str(remote))
            git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid')
            (root / 'public').mkdir(); (root / 'src/pages/iasd').mkdir(parents=True)
            payload = {'version':1,'revision':'x','courses':{'IASD':{'revision':'a','sessions':16},'AiFn':{'revision':'b','sessions':16}}}
            (root / r.MANIFEST).write_text(json.dumps(payload, indent=2) + '\n')
            (root / 'public/iasd-release.json').write_text(json.dumps({'focus':'IASD',**payload['courses']['IASD'],'courseVersion':'2026.10.17.1'},indent=2)+'\n')
            lesson = root / 'src/pages/iasd/fixture.astro'; lesson.write_text('baseline')
            git('add', '.'); git('commit', '-m', 'base'); git('push', 'origin', 'main')
            lesson.write_text('retained verified draft'); git('add', '.'); git('commit', '-m', 'interrupted before push')
            expected = git('rev-parse', 'HEAD')
            state = Path(folder) / 'state.json'; state.write_text('{"nextCourse":"IASD"}')
            original_run = r.shared.run
            def run(command, **kwargs):
                if command.startswith(('python3 scripts/test-', 'node scripts/test-')):
                    return subprocess.CompletedProcess(command, 0, 'fixture-only gate boundary')
                return original_run(command, cwd=root, **kwargs)
            with patch.object(r,'REPO',root), patch.object(r,'STATE',state), patch.object(r,'verify_governance'), patch.object(r.shared,'run',side_effect=run), patch.object(r,'release_payload',return_value=payload), patch.object(r,'live_json',return_value=payload), patch.object(r.shared,'run_release_gates',return_value=['isolated fixture']), patch.object(r.shared,'run_impeccable_pwa_gate'), patch.object(r,'verify_live'), patch.object(r,'deploy') as deploy:
                self.assertEqual(r.release('IASD'), 0)
                deploy.assert_not_called()
            self.assertEqual(git('ls-remote', 'origin', 'refs/heads/main').split()[0], expected)
            self.assertEqual(state.read_text(), '{"nextCourse":"IASD"}')

    def test_manual_requires_an_explicit_selected_course(self):
        for args in [['--manual'], ['--manual', '--next-course']]:
            with self.assertRaises(SystemExit):
                r.main(args)
        with self.assertRaises(RuntimeError):
            r.release('AiFn', bootstrap=True, manual=True)


class PublicationRecovery(unittest.TestCase):
    def exercise_push(self, observations, outcomes):
        calls = []
        def run(command, **kwargs):
            calls.append(command)
            if command == 'git rev-parse HEAD':
                return subprocess.CompletedProcess(command, 0, 'a'*40 + '\n')
            if command == 'git ls-remote origin refs/heads/main':
                return subprocess.CompletedProcess(command, 0, observations.pop(0) + '\trefs/heads/main\n')
            if command == 'git push origin HEAD:main':
                code, text = outcomes.pop(0)
                return subprocess.CompletedProcess(command, code, text)
            raise AssertionError(command)
        with patch.object(r.shared, 'run', side_effect=run):
            try:
                result = r.ensure_source_published()
            except RuntimeError:
                result = 'blocked'
        return result, calls.count('git push origin HEAD:main')

    def test_already_published_never_pushes(self):
        self.assertEqual(self.exercise_push(['a'*40], []), ('a'*40, 0))

    def test_lost_ack_is_read_back_without_duplicate_push(self):
        self.assertEqual(self.exercise_push(['b'*40, 'a'*40], [(1,'connection reset')]), ('a'*40, 1))

    def test_transient_push_has_one_verified_retry(self):
        self.assertEqual(self.exercise_push(['b'*40, 'b'*40, 'a'*40], [(1,'connection reset'),(0,'ok')]), ('a'*40, 2))

    def test_permanent_errors_and_remote_race_are_not_retried(self):
        for text in ['Permission denied; connection closed', 'non-fast-forward', 'unexpected failure']:
            self.assertEqual(self.exercise_push(['b'*40, 'b'*40], [(1,text)]), ('blocked', 1))
        self.assertEqual(self.exercise_push(['b'*40, 'c'*40], [(1,'connection reset')]), ('blocked', 1))

    def test_repeated_transient_failure_exhausts_budget(self):
        self.assertEqual(self.exercise_push(['b'*40]*3, [(1,'timeout')]*2), ('blocked', 2))

    def test_unverifiable_remote_is_not_success(self):
        result = subprocess.CompletedProcess('fixture', 0, 'malformed output')
        with patch.object(r.shared, 'run', return_value=result):
            with self.assertRaises(RuntimeError):
                r.remote_head()

    def test_process_timeout_still_reads_back_lost_push_ack(self):
        observations = ['b'*40, 'a'*40]
        def run(command, **kwargs):
            if command == 'git rev-parse HEAD':
                return subprocess.CompletedProcess(command, 0, 'a'*40)
            if command.startswith('git ls-remote'):
                return subprocess.CompletedProcess(command, 0, observations.pop(0)+'\trefs/heads/main\n')
            if command.startswith('git push'):
                raise RuntimeError('Command timed out after 240s: git push origin HEAD:main')
            raise AssertionError(command)
        with patch.object(r.shared, 'run', side_effect=run):
            self.assertEqual(r.ensure_source_published(), 'a'*40)

    def test_exhausted_transient_push_has_safe_recovery_marker(self):
        def run(command, **kwargs):
            if command == 'git rev-parse HEAD':
                return subprocess.CompletedProcess(command, 0, 'a'*40)
            if command.startswith('git ls-remote'):
                return subprocess.CompletedProcess(command, 0, 'b'*40+'\trefs/heads/main\n')
            return subprocess.CompletedProcess(command, 1, 'connection reset')
        with patch.object(r.shared, 'run', side_effect=run):
            with self.assertRaisesRegex(RuntimeError, r'\[teaching-publication:transient\]'):
                r.ensure_source_published()

    def test_ahead_commits_cannot_ship_unrelated_or_sibling_changes(self):
        def run(command, **kwargs):
            output = {'git rev-parse HEAD':'a'*40, 'git rev-parse origin/main':'b'*40,
                      'git diff --no-renames --name-only -z origin/main HEAD':'src/pages/aifn/index.astro\0'}
            return subprocess.CompletedProcess(command, 0, output.get(command,''))
        with patch.object(r.shared,'run',side_effect=run), patch.object(r,'changed_paths',return_value=[]):
            with self.assertRaisesRegex(RuntimeError, 'out-of-turn'):
                r.reconcile_source('IASD')

    def test_divergence_never_merges_resets_or_publishes(self):
        calls=[]
        def run(command, **kwargs):
            calls.append(command)
            value = 'a'*40 if command == 'git rev-parse HEAD' else 'b'*40
            return subprocess.CompletedProcess(command, 1 if 'merge-base' in command else 0, value)
        with patch.object(r.shared,'run',side_effect=run), patch.object(r,'changed_paths',return_value=[]):
            with self.assertRaisesRegex(RuntimeError, 'diverged'):
                r.reconcile_source('IASD')
        self.assertFalse(any(c.startswith(('git merge ', 'git reset ', 'git push ')) for c in calls))


if __name__ == '__main__':
    unittest.main()
