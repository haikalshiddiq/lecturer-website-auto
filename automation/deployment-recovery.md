# Deployment recovery guardian

Targets are the existing `haikalshiddiq/lecturer-website-auto` main-branch CI, Pages, Worker, news dashboard and weekly news publishing workflows. The frozen general course pipeline is excluded. Deposit Reward Radar uses an independent existing direct-Vercel runner and is not falsely represented as a GitHub-backed project.

## Executable policy

- Run after trusted-main pipeline completion, hourly at minute 43 UTC, or manual dispatch. No LLM call or model quota is required.
- Check out guardian code from current main, never execute code/artifacts from an untrusted failed run. Permissions are limited to reading source, rerunning Actions and maintaining blocker issues. The guardian never handles deployment secrets.
- Reconcile the latest run per configured workflow. Disabled/absent workflows, active runs, cancelled outcomes and superseded source revisions are not replayed.
- Retry only recognized pre-publication transient network/runner failures. Wait at least two minutes. Permit at most two recovery attempts after the initial run, recorded by GitHub's persistent `run_attempt` count.
- Recheck enabled workflow state, branch SHA, run status and attempt immediately before requesting retry. Production concurrency serializes guardian ticks. Recovery requested is not recovery complete.
- Never replay an attempted deploy, secret synchronization, publish, commit or push based only on a failed acknowledgement. Preserve existing exact live/read-back checks and reconcile uncertain external state first.
- Authentication, scope, source/test, unknown failure and budget exhaustion produce one deduplicated issue per workflow with a run/attempt fingerprint. Do not print raw logs or credential values. The issue is deliberately not automatically closed merely because a different run succeeded: verify the originally blocked business contract before closing it.
- Reports/artifacts describe pipeline state only. CI or receipt success does not certify content freshness, seller data, course progress, browser accessibility or a working deployed API.

## Current credential blocker

The Worker health workflow observed three public lab API HTTP404s and a Cloudflare target-settings HTTP403. The working Pages credential must not be replaced with a Worker-only token. An account owner must authorize Worker access on the intended account and store a dedicated `CLOUDFLARE_WORKER_API_TOKEN` in repository Actions secrets. No agent can self-grant that permission. After correction, manually dispatch the existing Worker workflow or allow its six-hour health schedule to detect and deploy the missing/outdated source build. Its final three API/source-fingerprint checks must pass before reporting restoration.

## Local verification

`python3 scripts/test-deployment-guardian.py` runs isolated synthetic decision tests, not production releases. `python3 scripts/deployment-guardian.py --output <path>` is read-only. Add `--apply` only for authorized bounded recovery/issue updates. CI, domain build/browser/PWA gates and exact remote/live revision checks remain in their original workflows. Never force-push, reset drafts, change the teaching rotation or resume a paused Hermes job to repair deployment automation.
