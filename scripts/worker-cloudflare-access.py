#!/usr/bin/env python3
"""Sanitized read-only diagnostics, not a substitute for Wrangler's upload authorization."""
import argparse
import json
import os
from pathlib import Path
import re
import urllib.error
import urllib.request

TARGET = 'lecturer-materials'
SUBDOMAIN = 'hicall'


def get_json(url, token):
    request = urllib.request.Request(url, headers={
        'Authorization': 'Bearer ' + token,
        'User-Agent': 'lecturer-worker-recovery',
    })
    try:
        response = urllib.request.urlopen(request, timeout=20)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        status = response.status
        body = response.read(1048576)
    try:
        data = json.loads(body)
    except ValueError:
        data = None
    return status, data


def diagnose(token, account, fetch=get_json):
    if not token or not account:
        return {'readyForWrangler': False, 'reason': 'missing_credentials', 'checks': []}
    if not re.fullmatch(r'[a-fA-F0-9]{32}', account):
        return {'readyForWrangler': False, 'reason': 'invalid_account_id', 'checks': []}
    root = f'https://api.cloudflare.com/client/v4/accounts/{account}/workers'
    checks = []
    wrong_account = False
    for operation, path in (
        ('account-subdomain', '/subdomain'),
        ('list-workers', '/scripts'),
        ('target-service', '/services/' + TARGET),
        ('target-settings', '/scripts/' + TARGET + '/settings'),
    ):
        try:
            status, data = fetch(root + path, token)
        except (OSError, TimeoutError, urllib.error.URLError):
            checks.append({'operation': operation, 'error': 'network_unavailable'})
            continue
        data = data if isinstance(data, dict) else {}
        errors = data.get('errors')
        errors = errors if isinstance(errors, list) else []
        summary = {
            'operation': operation, 'http': status, 'success': data.get('success') is True,
            'errorCodes': [item['code'] for item in errors if isinstance(item, dict) and isinstance(item.get('code'), int)],
        }
        result = data.get('result')
        if operation == 'account-subdomain' and status == 200 and data.get('success') is True and isinstance(result, dict) and isinstance(result.get('subdomain'), str):
            summary['targetAccountMatches'] = result.get('subdomain') == SUBDOMAIN
            wrong_account = not summary['targetAccountMatches']
        if operation == 'list-workers' and status == 200 and data.get('success') is True and isinstance(result, list):
            # Absence may be token-filtered or paginated; it never authorizes a blind PUT.
            summary['targetVisibleInResponse'] = any(isinstance(item, dict) and item.get('id') == TARGET for item in result)
        checks.append(summary)
    return {
        'readyForWrangler': not wrong_account,
        'reason': 'wrong_account_subdomain' if wrong_account else 'defer_to_wrangler',
        'writeAuthorization': 'not_tested',
        'checks': checks,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args(argv)
    report = diagnose(os.environ.get('CLOUDFLARE_API_TOKEN', ''), os.environ.get('CLOUDFLARE_ACCOUNT_ID', ''))
    print(json.dumps(report))
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + '\n')
    if report['readyForWrangler']:
        print('Read diagnostics do not prove write permission or Worker absence. Run the normal strict Wrangler deployment once; do not bypass its remote checks with a direct API upload.')
    else:
        print('Deployment stopped: missing/invalid credentials or confirmed wrong account. No upload attempted.')
    return int(not report['readyForWrangler'])


if __name__ == '__main__':
    raise SystemExit(main())
