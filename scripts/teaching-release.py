#!/usr/bin/env python3
"""Scoped IASD/AiFn release and success-based teaching-course rotation."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

import importlib.util

sys.path.insert(0, str(Path.home() / '.hermes/scripts'))
_shared_spec = importlib.util.spec_from_file_location('hicall_lecturer_auto_update', Path.home() / '.hermes/scripts/hicall_lecturer_auto_update.py')
if _shared_spec is None or _shared_spec.loader is None:
    raise RuntimeError('Canonical lecturer release helpers are unavailable')
shared = importlib.util.module_from_spec(_shared_spec)
_shared_spec.loader.exec_module(shared)

REPO = shared.REPO
STATE = Path.home() / '.hermes/cache/teaching-course-rotation.json'
MANIFEST = 'public/course-release.json'
COURSES = ('IASD', 'AiFn')
RPS_BASELINE_HASH = '0116595300a6787e8768e8a5c4b7009868addc93534ec75b53cf313330599d5c'
BOOTSTRAP_FILES = {
    '.gitignore',
    'src/data/site.ts', 'src/pages/index.astro', 'src/components/layout/Header.astro',
    'src/components/sections/Hero.astro', 'public/sw.js', 'package.json',
    'scripts/smoke-pwa.mjs', 'scripts/validate-course-visuals.mjs',
    'scripts/teaching-release.py', 'scripts/test-teaching-release.py',
    'automation/lecturer-focus.json', 'automation/teaching-maintenance.md',
}
MANUAL_APP_FILES = {
    'src/components/layout/SEOHead.astro', 'src/layouts/BaseLayout.astro',
    'public/sw.js', 'scripts/teaching-release.py', 'scripts/test-teaching-release.py',
    'automation/teaching-maintenance.md', 'package.json',
    'automation/teaching-reliability.md', 'scripts/teaching-guardian.py', 'scripts/test-teaching-guardian.py',
}


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()


def next_course(state: dict | None = None) -> str:
    if state is None:
        loaded = json.loads(STATE.read_text()) if STATE.exists() else {}
        if not isinstance(loaded, dict):
            raise RuntimeError('Invalid course rotation record')
        state = loaded
    value = state.get('nextCourse', 'IASD')
    if value not in COURSES:
        raise RuntimeError('Invalid saved course rotation; refusing to guess learner progress')
    return value


def advance_state(state: dict, course: str, revision: str, changed: bool) -> dict:
    if not changed:
        return state
    if next_course(state) != course:
        raise RuntimeError('Release does not match the saved course turn')
    return {**state, 'version': 1, 'nextCourse': 'AiFn' if course == 'IASD' else 'IASD',
            'lastRelease': {'course': course, 'revision': revision, 'verifiedAt': datetime.now(timezone.utc).isoformat()},
            'successfulRefinements': state.get('successfulRefinements', 0) + 1}


def allowed_path(path: str, course: str, bootstrap: bool = False, manual: bool = False) -> bool:
    if path == MANIFEST or path == 'public/iasd-release.json':
        return True
    if bootstrap and path in BOOTSTRAP_FILES:
        return True
    if manual and path in MANUAL_APP_FILES:
        return True
    targets = COURSES if bootstrap else (course,)
    for target in targets:
        key = target.lower()
        if path.startswith((f'src/pages/{key}/', f'src/components/{key}/', f'public/{key}/', f'automation/{key}-')):
            return True
        if path.startswith((f'src/data/{key}-', f'src/scripts/{key}-', f'src/styles/{key}-', f'scripts/test-{key}-', f'scripts/{key}-')):
            return True
        if path in (f'scripts/smoke-{key}.mjs', f'scripts/validate-{key}.mjs'):
            return True
    return False


def changed_paths() -> list[str]:
    tracked = shared.run('git diff HEAD --no-renames --name-only -z').stdout
    untracked = shared.run('git ls-files --others --exclude-standard -z').stdout
    return sorted(set(path for path in (tracked + untracked).split('\0') if path))


def assert_scope(paths: list[str], course: str, bootstrap: bool = False, manual: bool = False) -> None:
    bad = [path for path in paths if not allowed_path(path, course, bootstrap, manual)]
    if bad:
        raise RuntimeError('Teaching release refused out-of-turn/unrelated edits: ' + ', '.join(bad))


def course_payload(course: str) -> dict:
    key = course.lower()
    paths = []
    for base in (f'src/pages/{key}', f'src/components/{key}', f'public/{key}'):
        folder = REPO / base
        if folder.exists():
            paths.extend(path for path in folder.rglob('*') if path.is_file())
    for folder in ('src/data', 'src/scripts', 'src/styles'):
        paths.extend(path for path in (REPO / folder).glob(key + '-*') if path.is_file())
    records = [[str(p.relative_to(REPO)), hashlib.sha256(p.read_bytes()).hexdigest()] for p in sorted(set(paths))]
    if not records:
        raise RuntimeError('Missing course implementation: ' + course)
    return {'revision': digest(records), 'sessions': 16}


def release_payload() -> dict:
    courses = {name: course_payload(name) for name in COURSES}
    shell = [[name, hashlib.sha256((REPO / name).read_bytes()).hexdigest()] for name in ('src/data/site.ts', 'src/pages/index.astro', 'public/sw.js', 'src/components/layout/SEOHead.astro', 'src/layouts/BaseLayout.astro')]
    return {'version': 1, 'activeCourses': list(COURSES), 'revision': digest([courses, shell]), 'courses': courses}


def verify_governance() -> None:
    focus = json.loads((REPO / 'automation/lecturer-focus.json').read_text())
    if focus.get('activeCourses') != list(COURSES) or focus.get('genericDailyPublishing') is not False:
        raise RuntimeError('IASD/AiFn-only governance is not active')
    baseline = json.loads((REPO / 'automation/aifn-rps-baseline.json').read_text())
    if digest(baseline) != RPS_BASELINE_HASH:
        raise RuntimeError('AiFn RPS mapping or user-confirmed grading changed without authorization')


def deploy() -> str:
    secrets = shared.load_secret_env()
    shared.ensure_vercel_link(secrets)
    framework = shared.ensure_vercel_project_framework(secrets)
    env = {k: v for k, v in secrets.items() if k.startswith('VERCEL_')}
    if 'authenticated Vercel CLI fallback' in framework:
        env.pop('VERCEL_TOKEN', None)
    if framework.startswith('API token lacks team scope'):
        raise RuntimeError('Vercel team scope unavailable; no live publication claimed')
    binary = shutil.which('vercel')
    if not binary:
        raise RuntimeError('Vercel CLI missing')
    output = REPO / '.vercel/output'
    if output.exists():
        shutil.rmtree(output)
    shutil.copytree(REPO / 'dist', output / 'static')
    (output / 'config.json').write_text('{"version":3}\n')
    scope = secrets.get('VERCEL_SCOPE', 'hicall-projects')
    result = shared.run(f'{shlex.quote(binary)} deploy --prebuilt --prod --yes --force --scope {shlex.quote(scope)}', timeout=300, env=env)
    urls = re.findall(r'https://vc-lecturer-[a-z0-9-]+-hicall-projects\.vercel\.app', result.stdout)
    return urls[-1] if urls else 'production alias'


def live_json(path: str) -> object | None:
    code, body = shared.fetch_live('https://hicall.web.id/' + path, attempts=1)
    try:
        return json.loads(body) if code == 200 else None
    except ValueError:
        return None


def verify_live(payload: dict, *, fetch=None, exact_downloads: bool = False) -> None:
    fetch = fetch or shared.fetch_live
    code, body = fetch('https://hicall.web.id/course-release.json', required_markers=(payload['revision'],))
    if code != 200 or json.loads(body) != payload:
        raise RuntimeError('Production course manifest differs from the validated release')
    for course in COURSES:
        key = course.lower()
        code, body = fetch(f'https://hicall.web.id/{key}/studio', required_markers=(f'data-{key}-studio',))
        if code != 200 or f'data-{key}-studio' not in body:
            raise RuntimeError('Course studio is not live: ' + course)
        data_path = REPO / f'src/data/{key}-course.json'
        if not data_path.exists():
            raise RuntimeError('Expected embedded course data missing: ' + str(data_path))
        expected = json.loads(data_path.read_text())
        embedded = []
        for content in re.findall(r'<script\b[^>]*>([\s\S]*?)</script>', body):
            try:
                embedded.append(json.loads(content))
            except (ValueError, TypeError):
                continue
        if expected not in embedded:
            raise RuntimeError('Live embedded course data is not identical: ' + course)
        code, overview = fetch(f'https://hicall.web.id/{key}', required_markers=(f'data-{key}-overview',))
        if code != 200 or f'data-{key}-overview' not in overview:
            raise RuntimeError('Course overview is not live: ' + course)
    # The HTML manifest alone cannot establish that the downloadable dataset/notebook actually shipped.
    for path in ('aifn/manifest.webmanifest', 'aifn/data/credit.json', 'aifn/aifn-labs.ipynb'):
        expected = json.loads((REPO / 'public' / path).read_text())
        code, body = fetch('https://hicall.web.id/' + path, attempts=3, delay=3)
        if code != 200 or json.loads(body) != expected:
            raise RuntimeError('Live AiFn learning artifact differs: ' + path)
    for path in ('aifn/aifn-finance.csv', 'aifn/aifn-labs.py', 'aifn/README.txt'):
        code, body = fetch('https://hicall.web.id/' + path, attempts=3, delay=3)
        source = REPO / 'public' / path
        expected = source.read_bytes().decode('utf-8') if exact_downloads else source.read_text()
        if code != 200 or body != expected:
            raise RuntimeError('Live AiFn download bytes differ: ' + path)


def reconcile_source(course: str, bootstrap: bool = False, manual: bool = False) -> None:
    shared.run('git fetch origin main', timeout=120)
    paths = changed_paths()
    assert_scope(paths, course, bootstrap, manual)
    head = shared.run('git rev-parse HEAD').stdout.strip()
    remote = shared.run('git rev-parse origin/main').stdout.strip()
    if head == remote:
        return
    if paths:
        raise RuntimeError('Remote differs with pending edits; preserve and reconcile the draft before release')
    ahead = shared.run('git merge-base --is-ancestor origin/main HEAD', check=False)
    if ahead.returncode == 0:
        pending = shared.run('git diff --no-renames --name-only -z origin/main HEAD').stdout
        assert_scope([p for p in pending.split('\0') if p], course, bootstrap, manual)
        return
    behind = shared.run('git merge-base --is-ancestor HEAD origin/main', check=False)
    if behind.returncode != 0:
        raise RuntimeError('Teaching source diverged; retained commits need explicit reconciliation')
    shared.run('git merge --ff-only origin/main', timeout=180)


def remote_head() -> str:
    try:
        result = shared.run('git ls-remote origin refs/heads/main', timeout=120, check=False)
    except RuntimeError:
        raise RuntimeError('[teaching-publication:uncertain] GitHub main read-back unavailable; no deployment or rotation change') from None
    fields = result.stdout.split()
    if result.returncode != 0 or len(fields) != 2 or fields[1] != 'refs/heads/main' or not re.fullmatch(r'[0-9a-f]{40,64}', fields[0]):
        raise RuntimeError('[teaching-publication:uncertain] GitHub main could not be verified; no deployment or rotation change')
    return fields[0]


def ensure_source_published() -> str:
    head = shared.run('git rev-parse HEAD').stdout.strip()
    previous = remote_head()
    if previous == head:
        return head
    for attempt in range(2):
        try:
            result = shared.run('git push origin HEAD:main', timeout=240, check=False)
        except RuntimeError as error:
            # The helper raises on process deadlines even with check=False. Read back before deciding to retry.
            result = subprocess.CompletedProcess('git push', 1, str(error))
        observed = remote_head()
        if observed == head:
            return head
        # A push may reach GitHub even when its acknowledgement is lost. The exact read above owns success.
        transient = re.search(r'timed out|timeout|could not resolve|connection (?:reset|closed)|remote end hung up|HTTP 50[234]|TLS connection', result.stdout, re.I)
        fatal = re.search(r'permission denied|authentication failed|repository not found|non-fast-forward|fetch first|protected branch|GH0[0-9]+', result.stdout, re.I)
        if result.returncode == 0 or observed != previous or fatal or not transient or attempt:
            kind = 'transient' if transient and not fatal and observed == previous and result.returncode else 'blocked'
            raise RuntimeError(f'[teaching-publication:{kind}] GitHub push not verified; retained commit ' + head + '. No deployment or rotation change')
    raise RuntimeError('GitHub push recovery exhausted')


def release(course: str, bootstrap: bool = False, manual: bool = False) -> int:
    if bootstrap and manual:
        raise RuntimeError('Bootstrap and an explicit manual refinement are different release contracts')
    verify_governance()
    state = json.loads(STATE.read_text()) if STATE.exists() else {'version': 1, 'nextCourse': 'IASD', 'successfulRefinements': 0}
    original_state = state
    if not bootstrap and not manual and course != next_course(state):
        raise RuntimeError('Requested course differs from next successful-release turn')
    reconcile_source(course, bootstrap, manual)
    old = live_json('course-release.json')
    payload = release_payload()
    (REPO / MANIFEST).write_text(json.dumps(payload, indent=2) + '\n')
    # Keep the historical IASD revision endpoint usable by existing links and checks.
    legacy = {'focus': 'IASD', **payload['courses']['IASD'], 'courseVersion': '2026.10.17.1'}
    (REPO / 'public/iasd-release.json').write_text(json.dumps(legacy, indent=2) + '\n')
    paths = changed_paths()
    assert_scope(paths, course, bootstrap, manual)
    shared.run('python3 scripts/test-teaching-release.py', timeout=60)
    shared.run('python3 scripts/test-teaching-guardian.py', timeout=60)
    gates = shared.run_release_gates()
    shared.run('node scripts/test-iasd-focus.mjs', timeout=120)
    gates.append('bounded guardian and causal focus regressions')
    shared.run_impeccable_pwa_gate()
    if set(changed_paths()) != set(paths):
        raise RuntimeError('Release checks unexpectedly changed tracked content')
    shared.ensure_git_identity()
    if paths:
        shared.run('git add -- ' + ' '.join(shlex.quote(p) for p in paths))
        shared.run(f'git commit -m "feat(teaching): publish verified {course} course update"', timeout=120)
    published_sha = ensure_source_published()
    deployment = deploy() if old != payload else 'already matched validated revision'
    verify_live(payload)
    meaningful = isinstance(old, dict) and old.get('courses', {}).get(course) != payload['courses'][course]
    if bootstrap:
        state = {**state, 'nextCourse': 'IASD', 'bootstrapRevision': payload['revision']}
    elif not manual:
        state = advance_state(state, course, payload['revision'], meaningful)
    if not manual and state != original_state:
        STATE.parent.mkdir(parents=True, exist_ok=True)
        temp = STATE.with_suffix('.tmp')
        temp.write_text(json.dumps(state, indent=2) + '\n')
        temp.replace(STATE)
    print('## Teaching: IASD + AiFn')
    print('- Rilis terverifikasi: ' + payload['revision'])
    print('- Gate: ' + ', '.join(gates))
    print('- GitHub main exact SHA: ' + published_sha)
    print('- Deployment: ' + deployment)
    print('- Giliran berikutnya: ' + next_course(state) + '. Tidak menyatakan progres mahasiswa.')
    if manual:
        print('- Rilis permintaan langsung: urutan dan progres cron dipertahankan, bukan bootstrap.')
    print('- AiFn: https://hicall.web.id/aifn/studio#1')
    print('- IASD: https://hicall.web.id/iasd/studio#1')
    return 0


@contextmanager
def reconciliation_write_guard():
    # The native lock closes the pause/claim race; authorization never replaces the release lock.
    sys.path.insert(0, str(Path.home() / '.hermes/hermes-agent'))
    import hermes_bootstrap
    from cron import jobs
    with jobs._jobs_lock():
        subprocess.run([sys.executable, str(Path.home() / '.hermes/scripts/github_deploy_guardian.py'),
                        '--authorize'], check=True, timeout=60)
        yield


def canonical_fetch(url: str, **_options) -> tuple[int, str]:
    # Already-live reconciliation must prove the ordinary URL, not a cache-busted variant.
    request = Request(url, headers={'Cache-Control': 'no-cache', 'User-Agent': 'Hermes teaching recovery'})
    with urlopen(request, timeout=20) as response:
        actual = urlsplit(response.geturl())
        expected = urlsplit(url)
        if (actual.scheme, actual.netloc, actual.path.rstrip('/'), actual.query) != (
                expected.scheme, expected.netloc, expected.path.rstrip('/'), expected.query):
            raise RuntimeError('Canonical course probe redirected away from its intended endpoint')
        return response.status, response.read().decode('utf-8')


def reconciliation_plan(course: str, commit: str, expected_checkpoint: str) -> tuple[dict, dict, bool]:
    if not re.fullmatch(r'[0-9a-f]{40}', commit) or not re.fullmatch(r'[0-9a-f]{64}', expected_checkpoint):
        raise RuntimeError('Reconciliation requires the full original commit and checkpoint SHA-256')
    verify_governance()
    if changed_paths():
        raise RuntimeError('Reconciliation requires clean source; drafts remain untouched')
    head = shared.run('git rev-parse HEAD').stdout.strip()
    if remote_head() != head:
        raise RuntimeError('Reconciliation source must equal current GitHub main')
    if shared.run(f'git merge-base --is-ancestor {commit} HEAD', check=False).returncode:
        raise RuntimeError('Original publication is not an ancestor of current source')
    parents = shared.run(f'git rev-list --parents -n 1 {commit}').stdout.split()
    subject = shared.run(f'git show -s --format=%s {commit}').stdout.strip()
    if len(parents) != 2 or subject != f'feat(teaching): publish verified {course} course update':
        raise RuntimeError('Original commit is not a single-parent canonical selected-course release')
    paths = shared.run(f'git diff --no-renames --name-only -z {parents[1]} {commit}').stdout
    original_paths = [p for p in paths.split('\0') if p]
    assert_scope(original_paths, course)
    if set(original_paths) & {'src/data/iasd-course.json', 'automation/aifn-rps-baseline.json'}:
        raise RuntimeError('Original release touched a protected course baseline')
    before = json.loads(shared.run(f'git show {parents[1]}:{MANIFEST}').stdout)
    published = json.loads(shared.run(f'git show {commit}:{MANIFEST}').stdout)
    payload = release_payload()
    if published != payload or json.loads((REPO / MANIFEST).read_text()) != payload:
        raise RuntimeError('Current source/manifest superseded or differs from original published payload')
    sibling = 'IASD' if course == 'AiFn' else 'AiFn'
    if (before.get('courses', {}).get(course) == payload['courses'][course]
            or before.get('courses', {}).get(sibling) != payload['courses'][sibling]
            or {k: v for k, v in before.items() if k not in ('courses', 'revision')}
            != {k: v for k, v in payload.items() if k not in ('courses', 'revision')}):
        raise RuntimeError('Original release must change only the selected course, not its sibling or manifest contract')
    state_bytes = STATE.read_bytes()
    state = json.loads(state_bytes)
    last = state.get('lastRelease') or {}
    already = (last.get('reconciledCommit') == commit and last.get('revision') == payload['revision']
               and last.get('course') == course and next_course(state) == sibling
               and last.get('previousCheckpointSha256') == expected_checkpoint)
    if not already:
        if hashlib.sha256(state_bytes).hexdigest() != expected_checkpoint:
            raise RuntimeError('Checkpoint changed; refuse a stale recovery plan')
        if (next_course(state) != course or last.get('course') != sibling
                or last.get('revision') != before.get('revision')):
            raise RuntimeError('Checkpoint does not match the original pre-publication course turn')
    return state, payload, already


def reconcile_published(course: str, commit: str, expected_checkpoint: str, *, check_only: bool = False) -> int:
    state, payload, already = reconciliation_plan(course, commit, expected_checkpoint)
    verify_live(payload, fetch=canonical_fetch, exact_downloads=True)
    if check_only or already:
        print(json.dumps({'reconciliation': 'already-recorded' if already else 'verified-read-only',
                          'commit': commit, 'revision': payload['revision'], 'nextCourse': next_course(state),
                          'newPublication': False}, sort_keys=True))
        return 0
    # Reconciliation has no commit, push or deploy path; retain all original validation gates.
    shared.run('python3 scripts/test-teaching-release.py', timeout=60)
    shared.run('python3 scripts/test-teaching-guardian.py', timeout=60)
    gates = shared.run_release_gates()
    shared.run('node scripts/test-iasd-focus.mjs', timeout=120)
    shared.run_impeccable_pwa_gate()
    verify_live(payload, fetch=canonical_fetch, exact_downloads=True)
    with reconciliation_write_guard():
        current, observed, recorded = reconciliation_plan(course, commit, expected_checkpoint)
        if current != state or observed != payload or recorded:
            raise RuntimeError('Reconciliation inputs changed during validation; no checkpoint write')
        updated = advance_state(state, course, payload['revision'], True)
        updated['lastRelease'].update(reconciledCommit=commit, previousCheckpointSha256=expected_checkpoint)
        # Unique same-directory temporary files keep interrupted writes atomic without touching drafts.
        with tempfile.NamedTemporaryFile(mode='w', dir=STATE.parent, prefix=STATE.name + '.', delete=False) as stream:
            temporary = Path(stream.name)
            try:
                stream.write(json.dumps(updated, indent=2) + '\n')
                stream.flush()
                os.fsync(stream.fileno())
                temporary.replace(STATE)
            finally:
                temporary.unlink(missing_ok=True)
        if json.loads(STATE.read_text()) != updated:
            raise RuntimeError('Checkpoint write read-back failed; inspect before any retry')
    print(json.dumps({'reconciliation': 'recorded-once', 'commit': commit, 'revision': payload['revision'],
                      'nextCourse': next_course(updated), 'newPublication': False, 'gates': gates}, sort_keys=True))
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--next-course', action='store_true')
    parser.add_argument('--course', choices=COURSES)
    parser.add_argument('--bootstrap', action='store_true', help='Only for the explicitly authorized initial two-course integration')
    parser.add_argument('--manual', action='store_true', help='Explicit user-requested course refinement; preserve the scheduled rotation exactly. Never use in cron.')
    parser.add_argument('--reconcile-published', metavar='COMMIT', help='Authorized recovery only: account for an exact already-live release without publishing')
    parser.add_argument('--expected-checkpoint', metavar='SHA256', help='Original rotation file byte digest; required for reconciliation')
    parser.add_argument('--reconcile-check-only', action='store_true', help='Verify the reconciliation identities/live content without gates or state changes')
    args = parser.parse_args(argv)
    if args.reconcile_published:
        if not args.course or not args.expected_checkpoint or args.bootstrap or args.manual or args.next_course:
            parser.error('reconciliation requires --course and --expected-checkpoint, without other release modes')
    elif args.expected_checkpoint or args.reconcile_check_only:
        parser.error('reconciliation options require --reconcile-published')
    if args.manual and (not args.course or args.next_course):
        parser.error('--manual requires an explicit --course and cannot be used for scheduled selection')
    if args.next_course:
        print(next_course())
        return 0
    with (Path.home() / '.hermes/cache/hicall-teaching-release.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.reconcile_published:
            return reconcile_published(args.course, args.reconcile_published, args.expected_checkpoint,
                                       check_only=args.reconcile_check_only)
        return release(args.course or next_course(), args.bootstrap, args.manual)


if __name__ == '__main__':
    raise SystemExit(main())
