# Teaching reliability and recovery

## Operational contract

- Keep the original reasoning-heavy IASD/AiFn authoring job `2f1406e02689`, daily `30 0 * * *` (07:30 Asia/Jakarta), its delivery thread and successful-release rotation. A watchdog is not a substitute for fresh pedagogical authoring.
- Keep antislop DURING, REA evidence discipline and hicall-work-quality first. Load `hermes-agent` for scheduler/provider incidents, `superior-debugging`/`superior-testing` for a failing test and `superior-reliability` for recovery changes. Use actual supported CLI/tool schemas. Do not install or modify another client/profile.
- For ordinary Astro/source/notebook work, the job uses native file/terminal/web/browser/skills tools and `no_mcp`; this prevents unrelated MCP schemas from joining every model request. The REA evidence standard still applies. This reduces irrelevant tool payload, not proof of the historical HTTP400 cause.
- Keep genuine browser/PWA/numerical/baseline gates. An assertion failure must remain a failure. Split diagnostics into focused element, outline and 44px dimensions; identify the owning race/defect before changing code. A clean retry is not a fix.

## Bounded guardian

`./scripts/teaching-guardian.py` is a deterministic monitor (job `6a493a51fd1d`, `*/15 * * * *`, same Telegram thread). Its profile entry point is `~/.hermes/scripts/hicall_teaching_guardian.py`, protected by the standard cron-quality wrapper `quality_6a493a51fd1d.py`.

- Inspect only the teaching job, rotation checkpoint and live course manifest. Healthy ticks are silent; receipts establish execution only.
- Detect failed/current-slot or missed scheduled work, respect active claims/queued runs, and serialize final pause checks with Hermes' native reentrant job-store lock.
- At most two recovery requests per teaching slot, one-hour cooldown, within six hours after 07:30 WIB. Each queues the original agent with a transient recovery-only prompt, not a duplicate authoring job. Persist the reservation before enqueue to prefer a missed retry over double dispatch after a crash.
- Do not rearm a user pause, replay a delivery failure, change provider credentials, override quota/auth failures, bypass a baseline/scope error, or loop over unclassified errors.
- Never queue a second lesson when a verified release already exists in the slot. If live revision disagrees with the rotation checkpoint, stop for publication review: a failed response may follow a successful external write.
- A queued recovery is not a successful repair or publication. Only the scoped maintainer plus exact production read-back establish a release. The guardian never edits source lessons, advances rotation or invents replacement content.
- The release command reconciles a clean retained local commit without assuming a clean worktree means push success. It scope-checks ahead commits, rejects divergence or a dirty remote mismatch, runs all gates, and verifies the exact GitHub `main` SHA before any deployment. A lost push acknowledgement, including a process deadline, is read back before one bounded transient retry. Permission/protection/race failures stop; an unavailable remote read-back is uncertain, not success.
- Only the sanitized `[teaching-publication:transient]` failure marker admits publication recovery; `blocked` and `uncertain` markers stop even if their text mentions a connection failure. Recovery of a retained commit/pending publication must rerun the existing scoped maintainer, never select or author another lesson. A live/checkpoint mismatch still requires explicit reconciliation rather than replaying a successful external write.
- Healthy/published guardian decisions read the actual live checkpoint too; scheduler `ok` alone is not publication evidence. No-change release runs preserve the rotation file byte-for-byte.
- Native Hermes already retries truly pre-model network failures and respects provider usage windows. Do not duplicate those mechanisms or erase update/drain fences.
- A future timezone-aware native `quota_hold_until` yields silent `quota_wait` before live fetch, budget reservation or enqueue. An expired hold only removes that guard: the six-hour due window, error classification, budget and live checkpoint still apply. Malformed/naive reset evidence fails closed; HTTP429 remains blocked even alongside transient wording. Do not infer a reset from generic quota text.
- Native `running`/`pending_slot` markers also mean busy, including during the final locked recheck. Unmarked git/GitHub/Vercel/deployment/publication errors are blocked regardless of network wording; only the explicit transient publication marker can reach recovery, still subject to exact live/checkpoint reconciliation.

## Recovery procedure for the authoring agent

1. Read the expected course/slot from the recovery prompt; compare with persisted rotation. Stop if the turn changed or publication already completed.
2. Inspect git status, retained failure log and actual live revision first. Preserve pending tracked/untracked work and save a binary diff outside the repo before reconciliation. Never reset/stash blindly or force push.
3. If provider failure interrupted a draft, recover the same draft before selecting another session. If publication state is ambiguous, reconcile exact source, remote and live effects before any new write.
4. If a test fails, load the focused debugging/testing skill. Capture failure dimensions and a discriminating reproduction. Repair only the owning boundary; do not add sleeps, skip gates, inflate timeouts or blindly retry a failed assertion.
5. After a proven repair, rerun the same full gates and exact production checks. If blocked by credentials, quota, protected content or uncertain state, report the blocker and preserve progress.
6. Keep the original schedule/delivery and mark no new student completion. Capture remaining unknowns instead of promising uninterrupted operation.

## Verification

### Explicit checkpoint reconciliation, no publication replay

An interrupted command can publish successfully before the rotation file is persisted. An unchanged normal rerun compares against the now-live payload and correctly remains no-change; it cannot infer the missing historical transition. An authorized deployment-recovery operator may use the canonical maintainer's separate reconciliation mode, never bootstrap, manual authoring, a new lesson, or a hand-edited rotation file.

1. Preserve the exact failed-run evidence. Establish the full original publishing commit, its pre-release checkpoint byte SHA-256, current clean main ancestry and canonical live payload. If any write remains uncertain, stop. A commit message alone is insufficient evidence of a published course.
2. Run `python3 /home/ubuntu/.hermes/scripts/hicall_courses_maintainer.py --course COURSE --reconcile-published FULL_ORIGINAL_COMMIT --expected-checkpoint ORIGINAL_ROTATION_SHA256 --reconcile-check-only`. This verifies full source/manifest equality, unchanged sibling, original changed-path scope, the parent manifest against the prior checkpoint, and exact canonical live content/downloads. It never changes rotation or publishes.
3. Only for authorized recovery, remove `--reconcile-check-only`. The command retains the release lock and every original unit/governance/content/link/type/build/browser/PWA/focus gate, then rechecks source, remote, checkpoint and live content. Native cron locking plus the fleet authorization command immediately before the atomic write protects pauses/claims and registered publishing contracts. Failed checks preserve the checkpoint. No source commit, push or deploy exists in this mode.
4. Read back the new checkpoint and repeat the same command to verify an idempotent no-op. The original publication is accounted for once, with its commit and prior checkpoint digest retained; later or unrelated checkpoints fail closed. The next course is a release turn, not learner completion. Preserve historical failed-run status and evidence; do not enqueue another lesson to clear the scheduler error.

Reconciliation is not part of routine daily authoring or an automatic guardian retry. It requires explicit recovery authority, an exact already-published release, and a matching prior checkpoint. It does not change schedules, destinations, baseline hashes, paused jobs or learner storage.

- `python3 scripts/test-teaching-guardian.py` uses isolated fixtures: healthy/paused/busy/missed/HTTP400/gate/auth/quota/ambiguous publication, cooldown/budget, atomic pause race, check-only and rotation preservation. It never fires a real job.
- `hicall_teaching_guardian.py --check` reads real job/checkpoint state without queuing work or changing recovery budget.
- For the real scheduled watchdog path, use its generated quality launcher and inspect both receipt and `cache/teaching-guardian/state.json`; a zero exit alone does not certify lesson content.
- Verify the exact updated job fields and gateway heartbeat. Do not restart an active gateway, update Hermes, switch providers or enable unrelated paused jobs as a side effect.
