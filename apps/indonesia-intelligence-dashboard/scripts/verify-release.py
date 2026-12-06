#!/usr/bin/env python3
"""Exact Pages release verification and read-only guardian checkpoint."""
import argparse
import hashlib
import json
import re
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

REPOSITORY = "haikalshiddiq/lecturer-website-auto"
APP_PATH = "apps/indonesia-intelligence-dashboard"
BASE_URL = "https://indonesia-intelligence-dashboard.pages.dev"
WORKFLOW = "deploy-indonesia-intelligence-dashboard.yml"
DEFAULT_APP = Path(__file__).resolve().parents[1]


def exact_sha(value):
    if not re.fullmatch(r"[0-9a-f]{40}", value or ""):
        raise ValueError("An exact lowercase 40-character commit SHA is required")
    return value


def digest(payload):
    return hashlib.sha256(json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def get_json(path):
    request = urllib.request.Request(BASE_URL + path, headers={"User-Agent": "Mozilla/5.0 Dashboard-Release-Verification", "Cache-Control": "no-cache"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response)


def gh_json(endpoint):
    result = subprocess.run(["gh", "api", endpoint], text=True, capture_output=True, timeout=40, check=True)
    return json.loads(result.stdout)


def remote_json(sha, name):
    # Git blob API returns base64 content, with no dependence on the local checkout.
    import base64
    data = gh_json(f"repos/{REPOSITORY}/contents/{APP_PATH}/public/data/{name}.json?ref={exact_sha(sha)}")
    return json.loads(base64.b64decode(data["content"]))


def load_payloads(app):
    return {name: json.loads((app / f"public/data/{name}.json").read_text()) for name in ("news", "weekly")}


def release_marker(sha, payloads):
    return {"schemaVersion": 1, "commit": exact_sha(sha), "payloadSha256": {name: digest(data) for name, data in payloads.items()}}


def stamp(app, sha):
    marker = release_marker(sha, load_payloads(app))
    (app / "public/data/release.json").write_text(json.dumps(marker, indent=2) + "\n")
    return marker


def compare_payloads(expected, live):
    return {name: {"expectedGeneratedAt": data.get("generatedAt"), "liveGeneratedAt": live[name].get("generatedAt"), "expectedSha256": digest(data), "liveSha256": digest(live[name]), "exact": digest(data) == digest(live[name])} for name, data in expected.items()}


def verify(app, sha, attempts=18, delay=10):
    expected = load_payloads(app)
    marker = release_marker(sha, expected)
    last = "unavailable"
    for attempt in range(1, attempts + 1):
        try:
            # Verify the canonical URL, not only a cache-busted variant.
            query = ""
            live_marker = get_json("/data/release.json" + query)
            live = {name: get_json(f"/data/{name}.json" + query) for name in expected}
            last = {"releaseCommit": live_marker.get("commit"), "payloads": compare_payloads(expected, live)}
            if live_marker == marker and all(row["exact"] for row in last["payloads"].values()):
                return {"ok": True, "commit": sha, "payloads": last["payloads"]}
        except Exception as exc:
            last = f"{type(exc).__name__}: {exc}"
        if attempt < attempts:
            time.sleep(delay)
    raise RuntimeError(f"Exact live release not verified after {attempts} attempts: {last}")


def checkpoint():
    """Never publish, reset, rebase, dispatch, or modify a checkout."""
    remote_sha = exact_sha(gh_json(f"repos/{REPOSITORY}/commits/main")["sha"])
    expected = {name: remote_json(remote_sha, name) for name in ("news", "weekly")}
    query = ""
    live = {name: get_json(f"/data/{name}.json" + query) for name in expected}
    payloads = compare_payloads(expected, live)
    generated = datetime.fromisoformat(live["news"]["generatedAt"].replace("Z", "+00:00"))
    if generated.tzinfo is None:
        raise ValueError("Live daily generatedAt must include a timezone")
    age_hours = (datetime.now(timezone.utc) - generated).total_seconds() / 3600
    marker = {}
    marker_error = None
    workflow = None
    source_current = False
    try:
        marker = get_json("/data/release.json" + query)
        deployed_sha = exact_sha(marker.get("commit"))
        runs = gh_json(f"repos/{REPOSITORY}/actions/workflows/{WORKFLOW}/runs?head_sha={deployed_sha}&per_page=10")["workflow_runs"]
        workflow = next((r for r in runs if r["head_sha"] == deployed_sha and r.get("head_branch") == "main" and r["status"] == "completed" and r["conclusion"] == "success"), None)
        comparison = gh_json(f"repos/{REPOSITORY}/compare/{deployed_sha}...{remote_sha}")
        files = comparison.get("files", [])
        relevant = lambda path: path.startswith(APP_PATH + "/") or path in (f".github/workflows/{WORKFLOW}", ".github/workflows/weekly-indonesia-intelligence.yml")
        # The compare API caps files at 300; ambiguity must not become success.
        source_current = comparison.get("status") in ("identical", "ahead") and len(files) < 300 and not any(relevant(f["filename"]) or relevant(f.get("previous_filename", "")) for f in files)
    except Exception as exc:
        marker_error = f"{type(exc).__name__}: {exc}"
    marker_matches = bool(marker) and marker.get("payloadSha256") == {name: digest(data) for name, data in live.items()}
    runs = gh_json(f"repos/{REPOSITORY}/actions/workflows/{WORKFLOW}/runs?branch=main&per_page=10")["workflow_runs"]
    pending = [{"id": r["id"], "sha": r["head_sha"], "status": r["status"], "url": r["html_url"]} for r in runs if r["status"] != "completed"]
    fresh = -0.1 <= age_hours <= 36
    ok = fresh and source_current and marker_matches and workflow is not None and all(row["exact"] for row in payloads.values())
    recovery = "none" if ok else "wait_for_existing_workflow" if pending else "run_daily_publisher" if not fresh else "dispatch_dashboard_workflow"
    return {"ok": ok, "checkedAt": datetime.now(timezone.utc).isoformat(), "repository": REPOSITORY, "url": BASE_URL, "remoteMain": remote_sha, "deployedCommit": marker.get("commit"), "sourceCurrent": source_current, "releaseMarkerMatches": marker_matches, "markerError": marker_error, "workflow": {k: workflow.get(k) for k in ("id", "head_sha", "conclusion", "html_url")} if workflow else None, "pending": pending, "dailyAgeHours": round(age_hours, 3), "dailyFresh": fresh, "payloads": payloads, "recoveryAction": recovery}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("stamp", "verify", "status"))
    parser.add_argument("--sha")
    parser.add_argument("--app", type=Path, default=DEFAULT_APP)
    parser.add_argument("--attempts", type=int, default=18)
    parser.add_argument("--delay", type=float, default=10)
    args = parser.parse_args()
    if not 1 <= args.attempts <= 30 or not 0 <= args.delay <= 60:
        parser.error("attempts must be 1..30 and delay 0..60")
    if args.action == "status":
        result = checkpoint()
    elif args.action == "stamp":
        result = stamp(args.app, exact_sha(args.sha))
    else:
        result = verify(args.app, exact_sha(args.sha), args.attempts, args.delay)
    print(json.dumps(result, indent=2))
    return 0 if result.get("ok", True) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {exc}"}))
        sys.exit(1)
