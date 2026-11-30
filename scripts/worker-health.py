#!/usr/bin/env python3
"""Probe the actual Worker contract; choose one recovery deploy, never hide failed health."""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import re
import time
import tomllib
import urllib.error
import urllib.request

BASE = 'https://lecturer-materials.hicall.workers.dev'
LABS = ('ism', 'protocol', 'ai')
ROOT = Path(__file__).resolve().parents[1]


def source_build(root=ROOT):
    worker = root / 'worker/contact-form'
    config = tomllib.loads((worker / 'wrangler.toml').read_text())
    if config.get('name') != 'lecturer-materials' or config.get('workers_dev') is not True:
        raise ValueError('Worker target changed; refusing an automatic deployment to another target')
    entry = (worker / config.get('main', '')).resolve()
    if not entry.is_relative_to(worker.resolve()) or not entry.is_file():
        raise ValueError('Worker entrypoint is missing or escapes the verified target')
    files = [worker / name for name in ('package.json', 'package-lock.json', 'wrangler.toml', 'tsconfig.json') if (worker / name).exists()]
    files += [p for p in (worker / 'src').rglob('*') if p.is_file()]
    for p in files:
        if p.is_symlink() or not p.resolve().is_relative_to(worker.resolve()):
            raise ValueError('Worker source points outside the verified target')
    records = [(p.relative_to(worker).as_posix(), hashlib.sha256(p.read_bytes()).hexdigest()) for p in sorted(files)]
    return hashlib.sha256(json.dumps(records, separators=(',', ':')).encode()).hexdigest()


def get_json(url):
    request = urllib.request.Request(url, headers={'User-Agent':'lecturer-worker-health', 'Cache-Control':'no-cache', 'Accept':'application/json'})
    try:
        response = urllib.request.urlopen(request, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        status = response.status
        content_type = response.headers.get('Content-Type', '')
        body = response.read(131072)
    data = None
    if 'application/json' in content_type.lower():
        try: data = json.loads(body)
        except ValueError: pass
    return status, data


def probe(base, build, fetch=get_json):
    if not re.fullmatch(r'[a-f0-9]{64}', build):
        raise ValueError('Expected build must be a source SHA256, not a guessed revision')
    cases = []
    for lab in LABS:
        path = f'/api/labs/{lab}/start'
        try:
            status, body = fetch(base.rstrip('/') + path)
            valid = status == 200 and isinstance(body, dict) and body.get('ok') is True and body.get('runtime') == 'cloudflare-worker' and body.get('lab') == lab and body.get('buildId') == build
            case = {'lab':lab, 'path':path, 'http':status, 'healthy':valid, 'buildMatches':isinstance(body,dict) and body.get('buildId') == build}
        except (OSError, TimeoutError, urllib.error.URLError):
            case = {'lab':lab, 'path':path, 'healthy':False, 'error':'network_unavailable'}
        cases.append(case)
    return {'baseUrl':base, 'expectedBuild':build, 'healthy':all(case['healthy'] for case in cases), 'checks':cases}


def wait_for_health(base, build, attempts, delay, fetch=get_json, sleep=time.sleep):
    if not 1 <= attempts <= 10 or not 0 <= delay <= 5:
        raise ValueError('Health read-back budget exceeded')
    result = None
    for i in range(attempts):
        result = probe(base, build, fetch)
        result['attempts'] = i + 1
        if result['healthy']: break
        if i + 1 < attempts: sleep(delay)
    assert result is not None
    return result


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default=BASE)
    parser.add_argument('--build-only', action='store_true')
    parser.add_argument('--verify', action='store_true', help='Nonzero on unhealthy after bounded read-back; probe mode emits a recovery decision')
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--attempts', type=int, default=1)
    parser.add_argument('--delay', type=float, default=2)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--github-output', type=Path)
    args = parser.parse_args(argv)
    build = source_build()
    if args.build_only:
        print(build); return 0
    result = wait_for_health(args.base_url, build, args.attempts, args.delay)
    result['needsDeploy'] = args.force or not result['healthy']
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(result, indent=2) + '\n')
    if args.github_output:
        with args.github_output.open('a') as stream:
            stream.write(f'build={build}\nhealthy={str(result["healthy"]).lower()}\nneeds_deploy={str(result["needsDeploy"]).lower()}\n')
    print(json.dumps(result))
    return int(args.verify and not result['healthy'])


if __name__ == '__main__':
    raise SystemExit(main())
