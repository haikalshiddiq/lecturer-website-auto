# Lecturer Worker recovery

## Target and observed failure

- Repository: `haikalshiddiq/lecturer-website-auto`.
- Deployable: `worker/contact-form`, configured Worker name `lecturer-materials`, public base `https://lecturer-materials.hicall.workers.dev`.
- The reported content-only commit `24b1900b7e170a4caee8ea25b251440f99ceb2ce` passed CI and Pages. Worker run `46331105283` failed its unchanged-Worker health check: real lab endpoint HTTP404, not a failed site build.
- Explicit recovery run `46332456689` then failed Cloudflare's per-Worker secrets API with `No access to the specified resource`.
- Read-only diagnostic run `46332809116` observed script-list HTTP200 with no target visible to that token, but target-settings HTTP403. Listing permission does not prove access to this Worker or deploy permission. Do not claim it proves deletion or treat a token-verification endpoint as sufficient authorization.

## Required operator action if 403 persists

Prefer a separate GitHub repository secret `CLOUDFLARE_WORKER_API_TOKEN`, scoped to the intended Cloudflare account with Account-level Workers Scripts Edit/Write and the necessary account metadata access. The workflow falls back to the existing `CLOUDFLARE_API_TOKEN` only if the dedicated secret is absent.

Alternatively repair the existing token's account-level Worker permissions, preserving its working Pages permissions. Do not replace a shared Pages token with a Worker-only token. Confirm `CLOUDFLARE_ACCOUNT_ID` refers to the account intended for this Worker. Do not paste token values in chat or logs and do not revoke a shared token blindly.

After permissions are corrected, use Actions → Deploy Cloudflare Worker → Run workflow on main. Force deployment is optional; an absent/outdated Worker is detected automatically. A subsequent successful API probe, deployment and exact live read-back are required before calling the service restored.

## Automatic behavior

- Triggers after successful trusted-main CI, manual dispatch, and every six hours at minute17 UTC. Serialized production concurrency prevents simultaneous deployments. Superseded queued commits cannot overwrite newer code.
- `scripts/worker-health.py` fingerprints only Worker source/config/locked dependency inputs, excluding course content and node_modules. Real GETs must validate ism/protocol/ai lab ID, ok=true, runtime=cloudflare-worker and the expected `buildId`.
- A current healthy exact Worker skips installation/deployment. A missing, unhealthy or stale source build requests one deployment, even when the triggering commit only changed teaching content. This fixes the old permanent unchanged-source/404 failure loop.
- Cloudflare access is checked before deployment. 401/403 is an actionable hard stop, not retried, ignored or marked healthy. Secrets and binding values are never printed by diagnostics.
- Use locked dependencies, dry-run the full Worker, deploy at most once, synchronize only existing nonempty optional contact secrets, then perform bounded semantic/source read-back. Stale HTTP200 is retried as a read, not mistaken for the new deployment.
- Optional contact secrets are synchronized after a real Worker exists, avoiding a secret-put bootstrap race. Existing contact handlers/destinations and email routing remain unchanged. No test sends valid production mail.
- Sanitized preflight/read-back JSON is retained as an Actions artifact for14 days, with an explicit job summary. A successful probe step in decision mode is not whole-workflow success; final health verification must pass.

## Tests and scope

- `python3 scripts/test-worker-health.py`: isolated healthy/missing/stale/wrong-service/network/permission/build-target fixtures. No Cloudflare writes or real mail.
- `python3 scripts/worker-health.py`: real health decision; `--verify` returns nonzero unless all three exact-build APIs are healthy.
- `npx --no-install wrangler deploy --dry-run` from the Worker directory validates the actual full bundle. The Worker has its own tsconfig, not the frontend's missing Astro config.
- Real local Wrangler/workerd verified all three labs return200 with the expected build; empty contact POST400 and unknown lab404 were checked without forwarding an email.
- Course RPS, learning data, learner progress, teaching rotation, Hermes cron schedules and frontend hosting are outside this repair and remain unchanged.

Do not report the Worker healed while production still returns404 or Cloudflare denies access. Authorization cannot be automatically self-granted by the deployment agent.
