# Lecturer Worker access recovery

## Confirmed incident

Run [49303203764](https://github.com/haikalshiddiq/lecturer-website-auto/actions/runs/49303203764), source `6e86a230edfdf0d7edb708700519a0ba9df4450f`, passed installation, contract tests and bundle dry-run. Normal strict Wrangler deployment stopped while reading `/accounts/[ACCOUNT_ID]/workers/scripts/lecturer-materials/secrets`: **No access to the specified resource**. No successful upload was observed. The three public lab endpoints returned HTTP404.

This proves the credential/account combination cannot complete Wrangler's required remote-read path. It does not prove PUT was denied, that the Worker was deleted, or which account/role is correct. Retrying the unchanged token is not a code repair.

## Verified OAuth bootstrap and one-time CI adoption

Owner-approved OAuth established the correct account and restored the complete missing Worker. A dedicated account-owned token with **Individual Workers Editor** is scoped to the existing Worker tag only; it was transferred to GitHub using an encrypted, memory-only handoff. Working Pages secrets were not replaced. The service token has no scheduled expiry and remains revocable; it cannot create/delete Workers or manage API tokens.

Wrangler strict mode correctly rejects a Worker last updated through the script API even when its content matches. The manual-only `adopt_verified_bootstrap` input handles this one handoff, not arbitrary remote drift. Its guard requires the exact known account, Worker tag, bootstrap etag, remote and local source checksum, build ID, compatibility settings, complete binding set, empty secret inventory and public routing. It rejects changed code/configuration and already-adopted Workers. Only after those checks may that single invocation acknowledge the known provenance warning. Normal push, schedule and force-deploy runs still use `--strict`. Verify a subsequent forced strict deployment before closing the incident.

Tests cover the exact synthetic fixture and rejection of wrong identity/etag/provenance, modified code/modules, added bindings/secrets, changed runtime/routing and unexpected content type. Synthetic fixture results are not production deployment evidence.

## Owner action, once

1. Open the Cloudflare account intended to serve `lecturer-materials.hicall.workers.dev`. Verify the account and Workers subdomain `hicall`; do not infer account identity from a same-named Pages project.
2. In Workers access settings, inspect whether `lecturer-materials` exists. For an existing Worker, use **Editor** scoped to that Worker. Creating a genuinely absent Worker requires **Admin at the Workers product scope**, on this account only. Granting new privileges requires the account owner. Do not grant global/all-account access. If creation privileges are temporary, reduce to per-Worker Editor after successful bootstrap.
3. Create or correct a dedicated API token with those Workers permissions. Cloudflare's current role guide maps legacy `Workers Scripts Edit` to Editor, which cannot create new Workers. Do not assume the old label is sufficient for recreation.
4. Open [repository Actions secrets](https://github.com/haikalshiddiq/lecturer-website-auto/settings/secrets/actions). Store the token as `CLOUDFLARE_WORKER_API_TOKEN`. Store the verified Worker account ID as `CLOUDFLARE_WORKER_ACCOUNT_ID` to isolate it from the shared account. Never paste tokens into Telegram, issues, or logs.
5. Leave `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` intact: Pages uses them. The Worker prefers the dedicated pair, with backward-compatible fallback.
6. Run [Deploy Cloudflare Worker](https://github.com/haikalshiddiq/lecturer-website-auto/actions/workflows/deploy-worker.yml) on `main`, or tell Hermes access has been corrected so it can dispatch and verify. The existing six-hour schedule also performs recovery.

If Cloudflare-side policy was edited without replacing a token, GitHub's secret timestamp may not change. Confirm the edit explicitly and test the real workflow; metadata cannot prove authorization.

## What counts as restored

- The strict Worker deploy completes without bypassing remote configuration/secret checks.
- All three GET endpoints `/api/labs/ism/start`, `/api/labs/protocol/start`, `/api/labs/ai/start` return the expected parsed JSON, runtime, lab identity and exact source build ID.
- Only then is the Worker restored. CI/Pages success, a bundle dry-run, a skipped backend run or an open recovery issue is not runtime-health proof.
- Existing contact/email bindings remain intact. Lab health does not prove contact mail delivery; do not send unsolicited test mail.

## Recurrence controls

- Worker CI runs independently on trusted-main pushes affecting Worker code, locked/config inputs, health/diagnostic tests or its workflow. It runs contract tests, locked dependency installation and full-bundle dry-run before deployment. Lesson/news-only pushes do not trigger backend deployment.
- The existing Worker compiler config is retained. The local dry-run still reports an Astro preset lookup warning; compilation succeeds, and this warning is not the Cloudflare access denial.
- Manual dispatch and the existing six-hour health schedule remain enabled; concurrency and stale-revision protection remain in force.
- Exact healthy build skips redeployment. An unhealthy build gets one normal strict deployment attempt, then bounded real live readback. Authorization failure stays red, not converted into success.
- Existing recovery automation reports authorization blockers without bypassing gates. Token expiry, revocation, permission changes, account changes or platform outages can still fail; these controls do not promise zero future incidents.

Sources: [Workers authorization and role mapping](https://developers.cloudflare.com/workers/authorization/workers/), [Create API tokens](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/).
