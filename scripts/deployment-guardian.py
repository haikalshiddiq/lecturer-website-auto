#!/usr/bin/env python3
"""Bounded GitHub pipeline recovery; never execute failed revision code or print logs."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess

WORKFLOWS = {
    'ci.yml': 'CI',
    'deploy-pages.yml': 'Deploy Cloudflare Pages',
    'deploy-worker.yml': 'Deploy Cloudflare Worker',
    'deploy-indonesia-intelligence-dashboard.yml': 'Deploy Indonesia Intelligence Dashboard',
    'weekly-indonesia-intelligence.yml': 'Publish Weekly Indonesia Intelligence',
}
AUTH = re.compile(r'permission denied|access is blocked|no access to the specified resource|unauthorized|invalid.{0,20}token|secrets are missing|credentials are missing|authentication error|http\s*[:=]?\s*(?:401|403)|TEAM_ACCESS_REQUIRED', re.I)
TRANSIENT = re.compile(r'ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|socket hang up|TLS handshake timeout|temporary failure in name resolution|HTTP\s*(?:502|503|504)|service unavailable|runner lost communication', re.I)
DEPLOY_STEP = re.compile(r'deploy|promot|publish|push|commit|sync optional contact|secret put', re.I)


def gh(*args):
    result = subprocess.run(['gh', *args], text=True, capture_output=True, timeout=60)
    if result.returncode:
        # CLI errors may include URLs/credentials. Do not copy raw output into artifacts/issues.
        raise RuntimeError('GitHub operation failed: ' + args[0])
    return result.stdout


def api(path):
    return json.loads(gh('api', path))


def failed_logs(repo, jobs):
    records = []
    for job in jobs:
        if job.get('conclusion') == 'failure':
            try:
                records.append(gh('api', f'repos/{repo}/actions/jobs/{job["id"]}/logs'))
            except RuntimeError:
                # GitHub can finish a run before its job logs become downloadable.
                # Missing evidence never authorizes a retry or a healthy conclusion.
                return None
    return '\n'.join(records)


def decision(run, head, jobs, logs):
    if run.get('status') != 'completed':
        return 'busy', 'A pipeline is still active.'
    if run.get('conclusion') in ('success', 'skipped', 'neutral'):
        return 'healthy', 'Latest pipeline completed without failure.'
    if run.get('conclusion') not in ('failure', 'timed_out', 'action_required'):
        return 'ignored', 'Cancelled or unknown outcomes are not replayed.'
    if run.get('head_sha') != head or run.get('head_branch') != 'main':
        return 'superseded', 'Only the current main revision may be recovered.'
    if any(step.get('name') == 'Diagnose Cloudflare Worker access before recovery' and step.get('conclusion') == 'failure'
           for job in jobs for step in job.get('steps', [])):
        return 'blocked', 'Cloudflare account/Worker access diagnostic failed; operator reconciliation is required, not a blind deployment retry.'
    if logs is None:
        return 'evidence_pending', 'Failed-job logs are not yet accessible; no retry authorized. Recheck next tick.'
    if AUTH.search(logs):
        return 'blocked', 'Authorization/configuration requires an operator; no blind authentication retry.'
    if any(job.get('status') != 'completed' for job in jobs):
        return 'busy', 'A job is still active.'
    steps = [step for job in jobs for step in job.get('steps', [])]
    # Rerunning a failed job also repeats its earlier successful side effects.
    if any(DEPLOY_STEP.search(step.get('name', '')) and step.get('conclusion') not in ('skipped', None)
           for step in steps):
        return 'blocked', 'Deployment or secret operation was attempted; reconcile live state before replay.'
    if int(run.get('run_attempt', 1)) >= 3:
        return 'exhausted', 'Two recovery attempts already consumed for this run.'
    if not TRANSIENT.search(logs):
        return 'blocked', 'Failure is not a recognized pre-deployment network/runner fault; causal repair required.'
    stamp = run.get('updated_at')
    if stamp and (datetime.now(timezone.utc) - datetime.fromisoformat(stamp.replace('Z', '+00:00'))).total_seconds() < 120:
        return 'cooldown', 'Allow two minutes before retrying a transient failure.'
    return 'retry', 'Recognized transient fault before any deployment operation.'


def notify(repo, workflow, run, action, reason, issues):
    marker = '<!-- deployment-guardian:' + workflow + ' -->'
    fingerprint = f'Run {run["id"]}, attempt {run.get("run_attempt", 1)}'
    match = next((issue for issue in issues if marker in (issue.get('body') or '')), None)
    if match and fingerprint in (match.get('body') or ''):
        return match['html_url']
    body = (f'{marker}\n{fingerprint}\n\nStatus: **{action}**\n\n{reason}\n\n'
            f'Workflow: {WORKFLOWS[workflow]}\nSource revision: `{run["head_sha"]}`\n'
            f'Run: {run["html_url"]}\n\n'
            'No force-push, gate bypass, token disclosure, or replay of uncertain deployment writes is allowed. '
            'Inspect the failed job and repair its actual cause before dispatching the original workflow. '
            + ('For the Worker permission blocker, repair the intended Cloudflare account access and set the dedicated '
               '`CLOUDFLARE_WORKER_API_TOKEN` repository secret; keep the working Pages credential intact. '
               'The Worker also rechecks every six hours. ' if workflow == 'deploy-worker.yml' else '') +
            'Pipeline success alone does not certify application/content correctness.')
    if match:
        gh('api', '--method', 'PATCH', f'repos/{repo}/issues/{match["number"]}', '-f', 'body=' + body)
        return match['html_url']
    created = json.loads(gh('api', '--method', 'POST', f'repos/{repo}/issues',
                           '-f', 'title=Deployment recovery needs attention: ' + WORKFLOWS[workflow], '-f', 'body=' + body))
    issues.append(created)
    return created['html_url']


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo', default=os.environ.get('GITHUB_REPOSITORY', 'haikalshiddiq/lecturer-website-auto'))
    parser.add_argument('--apply', action='store_true', help='Rerun eligible failed jobs or create/update a deduplicated blocker issue')
    parser.add_argument('--output', type=Path, default=Path('artifacts/deployment-guardian.json'))
    args = parser.parse_args(argv)
    if args.repo != 'haikalshiddiq/lecturer-website-auto':
        parser.error('Only the user-authorized repository is supported')
    head = api(f'repos/{args.repo}/git/ref/heads/main')['object']['sha']
    inventory = api(f'repos/{args.repo}/actions/workflows?per_page=100')
    workflows = inventory['workflows']
    if inventory.get('total_count', len(workflows)) > len(workflows):
        raise RuntimeError('Incomplete workflow inventory; refusing recovery decisions')
    # --jq emits one JSON object per line on both older VPS gh and hosted runners.
    issues = [json.loads(line) for line in gh('api', '--paginate',
              f'repos/{args.repo}/issues?state=open&per_page=100', '--jq', '.[] | @json').splitlines()
              if line.strip()] if args.apply else []
    records = []
    for name, title in WORKFLOWS.items():
        configured = next((w for w in workflows if w['path'] == '.github/workflows/' + name), None)
        if not configured or configured.get('state') != 'active':
            records.append({'workflow': title, 'action': 'paused_or_absent'})
            continue
        runs = api(f'repos/{args.repo}/actions/workflows/{configured["id"]}/runs?branch=main&per_page=1')['workflow_runs']
        if not runs:
            records.append({'workflow': title, 'action': 'no_runs'})
            continue
        run = runs[0]
        jobs, logs = [], ''
        if run.get('status') == 'completed' and run.get('conclusion') in ('failure', 'timed_out', 'action_required') and run.get('head_sha') == head:
            job_inventory = api(f'repos/{args.repo}/actions/runs/{run["id"]}/jobs?per_page=100')
            jobs = job_inventory['jobs']
            if job_inventory.get('total_count', len(jobs)) > len(jobs):
                raise RuntimeError('Incomplete job inventory; refusing recovery decisions')
            logs = failed_logs(args.repo, jobs)
        action, reason = decision(run, head, jobs, logs)
        record = {'workflow': title, 'runId': run['id'], 'runUrl': run['html_url'],
                  'headSha': run['head_sha'], 'action': action, 'reason': reason}
        if args.apply and action == 'retry':
            # Recheck the branch/workflow/pause state after diagnosis, immediately before mutation.
            current = api(f'repos/{args.repo}/actions/workflows/{configured["id"]}')
            fresh = api(f'repos/{args.repo}/actions/runs/{run["id"]}')
            current_head = api(f'repos/{args.repo}/git/ref/heads/main')['object']['sha']
            if current.get('state') == 'active' and current_head == head and fresh.get('run_attempt') == run.get('run_attempt') and fresh.get('status') == 'completed':
                gh('api', '--method', 'POST', f'repos/{args.repo}/actions/runs/{run["id"]}/rerun-failed-jobs')
                observed = api(f'repos/{args.repo}/actions/runs/{run["id"]}')
                record['requested'] = True
                record['observedStatus'] = observed['status']
                record['reason'] += ' Recovery requested, not claimed completed.'
        if args.apply and action in ('blocked', 'exhausted'):
            record['issueUrl'] = notify(args.repo, name, run, action, reason, issues)
            # Exact read-back of the issue is required before claiming persistence.
            issue_number = record['issueUrl'].rstrip('/').split('/')[-1]
            observed_issue = api(f'repos/{args.repo}/issues/{issue_number}')
            if f'Run {run["id"]}, attempt {run.get("run_attempt", 1)}' not in observed_issue['body']:
                raise RuntimeError('Blocker issue read-back did not match the failed run')
        records.append(record)
    report = {'repo': args.repo, 'checkedHead': head, 'apply': args.apply, 'workflows': records,
              'limits': 'Pipeline status only; domain source/build/browser/live gates remain authoritative.'}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + '\n')
    print(json.dumps(report))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
