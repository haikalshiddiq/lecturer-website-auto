#!/usr/bin/env python3
"""Read-only Cloudflare target diagnostics; never print credentials or binding values."""
import json
import os
import urllib.error
import urllib.request


def main():
    token = os.environ.get('CLOUDFLARE_API_TOKEN', '')
    account = os.environ.get('CLOUDFLARE_ACCOUNT_ID', '')
    if not token or not account:
        print('Cloudflare deployment credentials are missing; no deployment attempted.')
        return 1
    root = f'https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts'
    permitted = False
    target_access = False
    for operation, url in [('list-workers', root), ('target-settings', root + '/lecturer-materials/settings')]:
        request = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + token, 'User-Agent': 'lecturer-worker-recovery'})
        try:
            response = urllib.request.urlopen(request, timeout=20)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            status = response.status
            data = json.loads(response.read())
        result = data.get('result')
        summary = {'operation': operation, 'http': status, 'success': data.get('success'), 'errorCodes': [item.get('code') for item in data.get('errors', [])]}
        if operation == 'list-workers':
            permitted = status == 200 and data.get('success') is True
            summary['targetPresent'] = any(item.get('id') == 'lecturer-materials' for item in result) if isinstance(result, list) else None
        if operation == 'target-settings':
            target_access = status in (200, 404)
        print(json.dumps(summary))
    if not permitted or not target_access:
        print('Cloudflare Worker access is blocked. Check the intended account and Account-level Workers Scripts Edit/Write permissions. Do not retry authentication blindly or remove the health gate.')
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
