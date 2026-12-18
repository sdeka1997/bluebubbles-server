# Truthful send status — server implementation (not deployed)

## Baseline

Isolated Air worktree: `~/BlueBubbles-Worktrees/truthful-send-status`, branch `fix/truthful-send-status`, base `24d96ed6` (wgroup/main). The older `BlueBubbles-Server-Build-v812` HEAD `48ba4c6c` is NOT the correct optimization-preserving baseline.

Read production ASAR in memory, without changing production. Installed ASAR SHA256: `4a696bc4564c619fd3ec88a5605b8e745ac16af673d39df83d638c4f9ce7b44a`; main.js SHA256: `f190165db96442ad52cfff7d0a1b8f99752f71960122dd271eda317e217585c6`.

Installed main.js.map sourcesContent exactly matches all four edited baseline files (SHA256):
- MessageSerializer.ts: `0cfaae85dc6a25e991589d4fc24a6082d65ef388e51d02c1fe0495fca489da9d`
- types.ts: `73e0115f9853ab6f0b973fdeed0e3e7a826818d11fe4737a19dd4ed26580bd22`
- pollers/index.ts: `88a07d1917e77d2ff9402c3df2db648c348d004dee969289b9aec84bfb55b456`
- MessagePoller.ts: `fee38b69d189425e36a3e6b709cabc4abb4c0942abb3d082817619b2bb8ccec4`

This establishes exact source parity for the changed files, not a byte-identical rebuild of the entire installed app.

## Wire contract

Additive `isSent?: boolean | null` on MessageResponse; serializer emits the observed Apple boolean, or null if unavailable. `true` is Apple sent evidence, `false` is not-yet-sent evidence, null/absent is unknown. A real GUID or successful HTTP acknowledgement alone is not sent evidence. No synthetic timeout/failure and no timestamp/order revision is introduced.

Shared serializer includes the field in ordinary HTTP/socket payloads AND reduced notification/error payloads. Existing error and delivery/read fields are unchanged; clients continue to treat actual failures as failures and delivery/read as stronger confirmation. This server does not reinterpret those fields into a new status enum.

Existing events reused: `new-entry`, `updated-entry`, `message-send-error`, and the existing message-manager resolve/reject emission path. A tracked pending->sent transition emits an update even if another poller already cached the same state. Pending->error still delegates to manager reject; only unmatched rejection returns a message-send-error for the listener, avoiding a second manager-owned error emission.

## Changes

- Serialize isSent before the nonessential-notification pruning section.
- Cache and compare normalized isSent/error so unchanged dates do not hide transitions.
- Include changed outgoing evidence in the existing poll prefilter; reseed still-pending rows discovered within the existing lookback after restart.
- Do not let a null cache event suppress tracked terminal settlement/emission.
- Do not requeue failed rows (or incoming rows) as pending sends.
- Preserve indexed lookback, fast/reconciliation windows, and attachment hydration optimization. No Apple database writes, new timers, new persistence, network sends, deployments, restarts or pushes.

## Tests / actual evidence

Sixteen tests load the real production MessagePoller, IMessagePoller/IMessageCache, EventCache and MessageSerializer; platform/server edges and repository responses are synthetic. No live database or Electron boot. Serializer checks true/false/null/absent, ordinary and notification forms, and JSON roundtrip.

Poll tests cover unchanged-date pending->sent/error, duplicate polls, cached terminal null event, missing message-state cache, restart discovery of older pending rows, error-only change on an already sent row, manager-owned matched rejection, and exclusion of incoming/failed rows from pending tracking.

Vertical RED/GREEN cycles were executed before each implementation slice: serializer missing field; both unchanged-date terminal transitions lost; both null-event transitions lost; restart discovery and sent-row error prefilter lost. The prefilter fix also exposed failure requeue in the existing transition regression, fixed before proceeding. Three additional boundary/characterization tests were then added. Final independent baseline-source replay: 0/10 pass against unchanged wgroup source; fixed source: 10/10 pass.

Commands (Node 22.23.5 on Air, max two workers):
```
# Existing truthful-send-status worktree root
node --test --test-concurrency=2 packages/server/test/truthfulSendStatus.test.cjs
# Historical baseline replay used the removed wgroup worktree. That command is intentionally
# not runnable from this record; create a fresh isolated checkout of base 24d96ed6 before any replay.
# Full suite MUST run from packages/server (cwd-relative updater fixtures)
node --require ../../register-test-ts.cjs --test --test-concurrency=2 test/*.test.ts test/truthfulSendStatus.test.cjs
node ../../node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
```

Initial full suite: 414 passed, 0 failed. Typecheck exit 0. git diff --check clean. Logs in worktree root: truthful-baseline-red.log, truthful-focused-green.log, truthful-full-tests.log, truthful-typecheck.log. First full-suite attempt from repo root failed 12 cwd-relative updater fixtures; rerun from packages/server passed. No product changes were made for that harness error.

## Remaining limits / review gates

- No actual HTTP/socket/FCM transport or device E2E run; common serializer paths are exercised, callers were inspected.
- Independent review reproduced overlapping snapshots and the default tracked-query cap. Both are fixed below; the new diff still needs independent review. Changes remain local and uncommitted.
- Restart recovery discovers only the newest 100 chat-joined rows within the date predicate: normally 30 minutes, widened to one week on first poll and every five minutes. This is NOT a complete week scan. Older pending rows can remain undiscovered even inside that week. Terminal changes while offline still rely on normal HTTP reconciliation; no replay protocol added.
- The tests fake repository reads; they do not prove SQLite query planning or large-production-data performance. Existing query windows/hydration mechanics are retained.
- `getMessageEvent`'s missing-state general policy is unchanged; tracked terminal transitions are rescued independently. No global cache/order rewrite.

## Review correction: ordered observations and complete tracked-ID reads

Discovery -> changed-row attachment hydration -> tracked-ID reads are sequential observations, not a transaction. Before any cache mutation, settlement or event production, merge overlapping ROWIDs using the later tracked read. Process each accepted terminal observation once; omit it from the ordinary-entry pass even when manager rejection emits the error itself. No invented timestamp/revision ordering and no stale hydration payload emitted after a later tracked payload.

Tracked IDs are queried in explicit chunks of at most 100, with limit equal to each chunk size and full attachments. Every known ID is queried, irrespective of creation date; membership checks use Sets. Returned terminal IDs settle, returned pending IDs remain tracked, and IDs absent from the joined query remain tracked rather than being silently lost. This bounds each SQL ID query, not total per-cycle work: work remains proportional to the tracked set. Persistently missing/deleted/unjoined rows can remain tracked for this process's lifetime. No persistence or expiry protocol was added.

Recovery discovery explicitly retains limit 100 / DESC. No week pagination was added: complete background recovery would require separate budgeting/cursor semantics and production query-cost evidence, not an unbounded full-history scan per tick. The regression with 101 recent rows demonstrates that an older pending row beyond the newest 100 is NOT recovered. This limitation also affects untracked status/receipt changes, not just restarts.

Executed vertical RED/GREEN evidence:
- `review-overlap-red.log`: 10 pass / 2 fail; reproduced stale success after newer failure (two events instead of one), and stale success after newer pending. `review-overlap-green.log`: 12/12.
- `review-chunks-red.log`: 12 pass / 1 fail; 251 tracked IDs produced only 100 terminal events. `review-chunks-green.log`: 13/13, 250 terminal rows delivered and one missing ID retained across 100/100/51 chunks.
- `review-recovery-red.log`: 15 pass / 1 fail for absent explicit discovery bound. Real OutgoingMessageManager and MessagePromise matching/reject/error-emission characterization tests pass for matched and unmatched promises; only the constructor timer is bypassed, platform emission is captured.
- Final `review-focused-green.log`: **16 passed, 0 failed, exit 0**.
- Final `review-full-tests.log`: **420 passed, 0 failed, exit 0** (416 top-level tests, nested tests counted by Node).
- `review-typecheck.log`: **exit 0**; `git diff --check`: **exit 0**.

Executed with available Air Node v22.18.0. Original staged seven-file work was preserved; review corrections are unstaged additions on top. Serializer true/false/null/absent contract and notification/ordinary JSON checks remain unchanged and passing. No Apple DB reads/writes were required for these tests; no sends, production edits, deployments, restarts or pushes.
