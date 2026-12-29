# Install BubbleBeam

Apple-silicon preview for Android Seq116 and Mac server25. The Mac package has passed build and package checks; first-time M5 setup remains unverified. The older public server20 download is separate from this preview.

BubbleBeam has two applications: an Android APK and a Mac server. Install both from the BubbleBeam repositories. You do not need to install upstream BlueBubbles first, build from source, or create a signing key.

## What you need

- An Android phone running Android 8.0 or later. The standard Firebase notification setup also needs Google Play services.
- Your own Mac, signed into Messages with your Apple account and able to send and receive iMessages normally.
- An internet connection on both devices. The Mac must remain running, awake and connected for messages to reach your phone.
- A Google account and your own Firebase project for the standard notification setup.

The Mac candidate targets Apple silicon, including the proposed M5 setup, and declares macOS 15 or later as its build minimum. Fresh-install compatibility on the exact M5/macOS combination is still unverified. An existing Intel package is separately retained. Feature availability also depends on macOS and on whether you enable the optional Private API helper.

## Downloads

- Android: [BubbleBeam Seq116](https://github.com/sdeka1997/bluebubbles-app/releases/tag/v2.1.2-seq.116%2Bandroid.100013162). Under Assets, download the file ending in `-alpha.apk`.
- Mac: [BubbleBeam-Server-1.9.9-b25-macos-arm64.zip](https://github.com/sdeka1997/bluebubbles-server/releases/download/v1.9.9-bubblebeam.25-arm64-preview.1/BubbleBeam-Server-1.9.9-b25-macos-arm64.zip) and its [SHA-256 checksum](https://github.com/sdeka1997/bluebubbles-server/releases/download/v1.9.9-bubblebeam.25-arm64-preview.1/BubbleBeam-Server-1.9.9-b25-macos-arm64.zip.sha256). The ZIP checksum is `93f19a9461415377bfd775f7650b089836ffb57976402fe02d00b9c71291ec2e`. Do not substitute the older server20 download when following this release's instructions.

The APK's `alpha` suffix is its existing package flavor. Its application ID is `com.bluebubbles.messaging.alpha`.

## Set up the Mac

1. Open Apple's Messages app and sign in. Verify that ordinary messaging works before setting up the bridge.
2. Download the Mac ZIP intended for your processor, compare its SHA-256 with the release checksum, and extract it. Move `BlueBubbles.app` to Applications. Some Mac interface labels retain the BlueBubbles name.
3. Open the app from Applications. This preview is ad-hoc signed for integrity checks, without an Apple Developer ID or notarization. If macOS blocks it and you choose to trust this release, use Apple's per-app **System Settings → Privacy & Security → Open Anyway** procedure. Do not disable Gatekeeper globally. An unexpected damaged-app or malware alert needs investigation rather than blindly overriding it. See [Apple's opening instructions](https://support.apple.com/en-us/102445).
4. Follow the server's **Permissions** screen. Enable Full Disk Access for the installed app. Grant Contacts, Automation or Accessibility permissions when required for the features you use; Accessibility is optional for base functionality.
5. Complete **Notifications & Firebase** using your own Google/Firebase account. The server offers **Google Login** and **Manual Setup**. Automatic provisioning has not yet been verified for a fresh account on this release. If using manual setup, import your own client configuration and service-account JSON into the server. Keep the service-account file private.
6. In **Connection Setup**, set and save a strong server password and configure a connection method. The UI offers Cloudflare and other proxy choices. For use away from home, verify that the address is reachable over the phone's mobile connection. Keep the password and pairing QR code private.
7. Finish the walkthrough and leave the server running. Configure normal login/startup and energy settings appropriate for your Mac. A laptop with its lid closed needs its own verification; this release does not automatically configure a dedicated-server sleep policy.

The underlying [BlueBubbles setup guide](https://bluebubbles.app/install/) explains the inherited walkthrough. Use BubbleBeam downloads, and report fork-specific problems to BubbleBeam. The [manual Firebase guide](https://docs.bluebubbles.app/server/installation-guides/manual-setup) is reference material. First-time account setup and background notifications still need verification for this preview; this guide does not claim they have passed.

## Install and pair Android

1. Download the Seq116 APK on your phone. Allow your browser or file manager to **install unknown apps** when Android asks, then open the APK and install it. You can revoke that installation permission afterward.
2. Open BubbleBeam and follow setup. Grant notification permission if requested and review the battery/background settings shown by the app.
3. Scan your server's pairing QR code, or enter your server address and password manually. Use your own server and account details.
4. Choose the offered history-sync settings and let synchronization finish.
5. With the phone owner controlling the actions, check one ordinary message in each direction and an attachment. Background the app and confirm that a newly received message produces a notification. Check again on mobile data; an open chat working on Wi-Fi does not establish background or remote delivery.

## Optional Private API features

The packaged Messages and FaceTime helpers come with the Mac application. You do not download helper source or compile it separately. Their presence does not automatically enable them.

The server labels Private API setup **Advanced | Optional**. Features such as sending reactions and propagating read actions to Apple depend on it. Setup can require changing macOS System Integrity Protection settings and restarting your Mac. Read the [Private API documentation](https://docs.bluebubbles.app/private-api/) and decide whether you want those features before making such changes. Do not treat this as a required prerequisite for installing the base applications. Verify the helper's connection/status in the server after setup; compatibility on the exact M5/macOS combination is not yet established.

Find My is also optional. Its setup and account/key requirements are separate from basic messaging.

## Updates and help

Install later BubbleBeam APKs over the existing app using the same package and signer; do not uninstall merely to update. Uninstalling can remove local history and settings. General Android backup/restore of this app's private state is not guaranteed.

Use matching BubbleBeam server releases and their checksums. This ARM64 preview is installed manually and is deliberately excluded from the normal in-app updater. Read the notes for any later release before updating.

For problems, record the app/server versions, Mac processor/macOS version, approximate time and whether the app was foregrounded or backgrounded. Ordinary Android log export includes bounded performance history. Review logs before sharing them publicly; do not post credentials, pairing codes, Firebase service-account files or message content.

BubbleBeam is an independent fork, not an upstream-supported BlueBubbles release. Read the accompanying release notes for known limitations.
