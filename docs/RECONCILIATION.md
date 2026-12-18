# Historical BlueBubbles reconciliation record — retired

> **Historical snapshot only.** Last verified 2026-10-26 UTC against the retired Ventura/daily build topology. The referenced worktrees and build lines are not current instructions. Do not regenerate this record or use it to select a build. `docs/reconcile.sh` is now an inert fail-fast marker. Current pins, topology, recovery state and approval gates live in the private BubbleBeam ops repository.

## The invariant

**What runs on the Pixel and on the server == upstream + the open PRs + one
private commit each.** Both deployed lines are built by merging every open PR
branch onto current upstream, then adding a single private commit. Any other
difference is lost work or a bug in this record.

## Deployed builds

| Target | Version | Commit | Fork branch |
|---|---|---|---|
| Pixel 10 (`com.bluebubbles.messaging.alpha`) | 2.1.2-daily.53 (code 60006144), APK `84530952f101…` | tip of fork branch | `deployed/app-daily.53` |
| Server (Ventura 13.7.8, custom build) | v8.12.19, asar `b462b06d237a…`, main.js `358062eb730b…` | tip of fork branch | `deployed/server-v8.12.19` |

The fork branch tip is the built source plus this `docs/` folder, which is
added after the build. This record names the branch rather than a hash because
editing the record changes the hash it would name.

Previous lines are kept as `deployed/app-daily.52`, `deployed/app-daily.39-47`
(daily.51) and `deployed/server-v8.12.13` … `v8.12.18`. Those were long-lived custom lines,
not rebuilt from upstream; do not build from them.

## How each line is built

App `daily/53`: `upstream/master` (`7e5f1bce5`) + merge of
#3309, #3378, #3306, #3370 + private commit.

Server `custom-v8.12.19`: `development` (`e2a5bf6e`) + merge of
#856, #874, #872, #871, #855, #854, #875 + private commit.

Next build: same recipe on the then-current upstream and PR heads. Never
cherry-pick onto the previous deployed line.

## Open PRs and their heads at verification time

| PR | Branch | Head |
|---|---|---|
| app #3309 read sync + chat delete + message delete/restore | `feat/apple-read-and-delete-sync` | `533036b59` |
| app #3378 Spam: hide, mute, leave out of badge | `pub/chat-spam-list` | `70c3706de` |
| app #3306 Find My | `fix/findmy-list-order-and-inset` | `5a2a6cbfc` |
| app #3370 multi-select tile reuse | `fix/conversation-tile-select-reuse` | `1c1b24576` |
| server #856 read sync + message delete | `feat/apple-read-and-delete-sync` | `b4dff357` |
| server #874 Spam flag | `pub/chat-spam-flag` | `0656dd98` |
| server #872 FCM 4 KB (stock bug) | `fix/fcm-4kb-and-read-priority` | `5fe322b2` |
| server #871 TS2769 | `fix/scheduledservice-timeout-type` | `986c6bc1` |
| server #855 Find My SecureLocationCache | `feat/findmy-securelocationcache-refresh` | `2664a6cb` |
| server #854 Unicode filenames | `fix/unicode-attachment-filenames` | `8c210e9c` |
| server #875 migration name | `fix/migration-name-minified` | `c452dd23` |

## Known private-only differences (deliberate; never to be filed)

**App** — the private commit only:
- `android/app/build.gradle`: alpha launcher name "BlueBubbles+".
- `LOCAL-BUILD.md`: local build notes.
- `docs/`: this record and the reconcile script.

**Server** — the private commit only:
- `updateService/customBuildPolicy.ts`, `updateService/index.ts`, and the
  `serverRouter.ts` `installUpdate` guard: disable the official update checker
  so the custom build never self-replaces. Marker `CUSTOM_BUILD_UPDATE_DISABLED`.
- `package.json`: `devEngines` removed (npm 10.9 rejects it).
- `.gitignore`, `build-server.sh`, `BUILD-README.md`, `docs/`: local build.
- Binary daemons/dylibs/icons under `appResources/` are upstream's. The Find
  My geocoder is the script `appResources/macos/tools/findmy-geocoder.js`
  (#855); the old compiled helper is removed from the deployed app.

## Build-line facts that bit us

- **The pre-v8.12.18 server line was a separate git root** (`98771d3d`), so
  commit comparisons against PRs were meaningless and drift went unnoticed.
  v8.12.18 onward is built on `development` and shares its history.
- **PR decisions** (what was cut and why) live in `docs/PR-REVIEW.md`, a copy of
  `~/durable/bluebubbles-pr-review/DECISIONS.md` on halo.
- **Squashed PR commits do not patch-id-match an original series.** The
  merged-tree diff is the only trustworthy test.
- **Never trust `origin/<branch>` without checking the fetch refspec.** The
  reconcile script reads tips from the GitHub API.

## Historical verification method — retired

The former Air reconciliation command depended on removed daily-build worktrees and must not be reconstructed or run. `docs/reconcile.sh` exits with status 2 by design. For current verification, begin with the private BubbleBeam ops repository and its component manifest; any new source comparison requires a separately approved, current-path procedure.
