# BubbleBeam — consolidated release baseline

Android 2.1.2-seq.116 / server build25 Apple-silicon preview / matching Group8 helpers. The Android APK and ARM64 Mac preview are available. First-time M5 installation remains unverified.

This is a curated summary of the current release lineage, including the recent eight repair groups. It is not a retroactive claim that every intermediate build was stable or that every feature has passed on every Mac. Historical work is summarized without inventing release dates for undocumented changes.

## What BubbleBeam provides

BubbleBeam connects an Android phone to Messages on a Mac you own. The fork includes SQLite-backed Android storage, Apple conversation grouping, read-state synchronization, spam filtering, attachment handling and an optional Find My integration. Some features require the optional native helper and compatible macOS versions. No upstream BlueBubbles installation or source build is required to use the packaged applications.

## Messaging and attachments

- Outgoing state tracks the actual send operation. Preparing or downloading a local attachment no longer counts as successful upload, and an ambiguous outcome is not reported as a confirmed terminal failure.
- Inactive local-only unknown outgoing items have a scoped **Remove from BubbleBeam** action. It does not delete Apple messages.
- Notification **Mark read** persists the background work, waits for server confirmation and protects newer unread state. A later repair handles active notifications whose visible presentation is older than the current unread frontier. Apple read propagation requires the appropriate server capability.
- Selected attachments retain native multi-file message identity. File captions use the native send path; separate Apple messages are not cosmetically merged.
- Attachment confirmation, cancellation, temporary-to-confirmed identity and durable file completion have been corrected across storage and rendering.
- Shared native attachments retain all message memberships. Startup repair revisits authoritative legacy associations rather than guessing missing links.
- Server retrieval requests missing native attachment files before returning downloads. Android's selected HEIC preview uses the gallery's actual local path.

## Conversations, history and presentation

- Mounted conversation lists reconcile committed grouping changes while retaining local state and drafts.
- History loading distinguishes progress, exhaustion and failure. Hidden or duplicate rows do not prevent pagination from advancing; genuine errors retain a Retry path.
- Reply context can hydrate parents outside the currently loaded window, and closed or superseded work cannot repopulate the view.
- Passive previews respect stored chronology and sparse updates of the same message.
- Timeline headers show known transport labels without waiting for network exhaustion, use consistent spacing/date formatting and avoid background paging jumps.
- Pending bubbles, quoted replies, reaction backgrounds and tails use their intended colors.
- Startup uses the current full-color logo and waits for usable content. Animation duration no longer adds a presentation-only delay; keyboard focus waits for splash removal.

## Resource lifetime and diagnostics

- Short-sound, media, screen and subscription ownership fixes stop work when its owner is finished and avoid unnecessary waveform/image work.
- Attachment enumeration and bounded reply-image work reduce avoidable foreground work.
- Server timers, watchers and pending operations have explicit cleanup; native helper reconnect handling has been repaired.
- Normal Android releases retain bounded frame, UI-stall, memory and operation history for ordinary log export. Export promptly after an incident. This is not a full CPU/heap recording and does not establish that all jank or leaks are eliminated.

## Availability and installation

The companion Mac must remain awake, running and connected. Dedicated closed-lid server operation was verified on one existing deployment using an explicitly selected host power policy. That policy is not a portable app fix and is not automatically applied to a friend's Mac.

The retained production server25 package is Intel-only and locally signed. The [Apple-silicon preview](https://github.com/sdeka1997/bluebubbles-server/releases/tag/v1.9.9-bubblebeam.25-arm64-preview.1) contains an ARM64 Electron app, ARM64 native Node modules and ARM64 Find My bridges, with the exact matching universal Messages/FaceTime helpers preserved. Both synthetic Find My bridge suites pass on ARM64, and deep signature verification and independent ZIP byte comparisons pass. The package declares macOS 15 as its build minimum and is ad-hoc signed, without an Apple Developer ID or notarization. Its first-time opening, account setup and M5 runtime behavior remain unverified; see the installation guide before using it.

## Validation and known limits

The frozen Seq116 client source passed 2,205 automated tests with one intentional skip; analysis reported zero errors and zero warnings, with 261 informational findings. The published Android APK matches the retained and installed artifact. Server download and lifecycle contract checks, production compilation, helper scenario tests and installed signature/health checks are recorded for the existing deployment. A clean full-server-suite pass and a fresh M5 installation are not claimed.

- Native Apple Messages blank attachment tiles and the origin of missing native references remain under investigation. The delivered download/preview fixes do not repair missing Apple records or establish that native cause.
- A server-versus-other-Mac chronology discrepancy remains deferred. Android follows server order without invented direction or timestamp priorities.
- Some notification, media and UI behaviors retain normal-use observation limits. No universal runtime acceptance or complete performance cure is claimed.
- FaceTime use and Private API behavior on a new M5/macOS combination need separate verification.
- Local client history/settings recovery and fresh-account/device-trust setup remain distinct from installing the APK.

See [the installation guide](INSTALL.md) for downloads, permissions, pairing and verification.

## Credits

BubbleBeam is an independent fork of BlueBubbles and retains its Apache 2.0 licensing and project attribution. BubbleBeam issues belong with this fork; the upstream team does not support this release.
