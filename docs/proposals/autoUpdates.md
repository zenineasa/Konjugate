---
type: Proposal
title: Automatic app updates
description: Downloading and applying Konjugate's updates in the app, for the channels nothing else updates — the signed macOS app through Electron's own updater and a static feed, the AppImage by applying its zsync delta itself — and why Windows stays notify-only.
tags: [proposals, updates, electron, macos, appimage]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Automatic app updates

**Status: built, and tried end to end on Linux and on macOS (18 December 2026); it ships with the next release, and updates in the app from the one after.** Rewritten on 18 December 2026. The first version (October 2026) was written while the macOS app was unsigned, which blocked macOS updates, and it proposed `electron-updater`. Since then the macOS app is signed and notarized, Konjugate is in the Snap Store and has an apt repository, and the AppImage's zsync delta has been measured. This version replaces it.

## Where things stand

The app already knows how it was installed and says how to update ([How Konjugate gets updated](../updates.md)): a check at launch and once a day, a badge, and an Updates section in the Welcome window that shows the action that works for that install. It never downloads or installs anything. For most channels that is right, because something else does the updating:

| Installed from | Updated by | This proposal |
| --- | --- | --- |
| Microsoft Store, Snap Store (and Flatpak, the Mac App Store, when published) | The store, automatically; the app says so and makes no request | Unchanged |
| Homebrew, apt repository | Its package manager; the app shows the command to copy | Unchanged |
| Chocolatey | Its package manager; the app shows the download and a hint | Unchanged |
| **The macOS DMG from GitHub** | The person, by downloading the new DMG | **Download and apply in the app** |
| **The AppImage from GitHub** | The person, or AppImageUpdate with the command shown | **Apply the zsync delta in the app** |
| The Windows installer from GitHub | The person, by downloading the new installer | Unchanged (see "Windows") |

What is left is the two channels nothing updates for the person: the signed DMG and the AppImage.

## macOS: Electron's own updater and a static feed

Electron's built-in `autoUpdater` is Squirrel.Mac on macOS. It downloads a ZIP of the new app, checks that its code signature satisfies the running app's designated requirement (the same Developer ID), and swaps the bundle when the app quits. It reads a feed, which can be a static JSON file (`serverType: 'json'`), so no server is needed: GitHub's release assets are the feed.

`electron-updater`, which the first version proposed, is not needed: it is built around electron-builder's outputs (its NSIS installer, its blockmaps, its `latest*.yml`), none of which Konjugate makes, and on macOS it hands the work to this same Squirrel.Mac in the end.

What it takes:

1. **A ZIP of the signed, notarized app**, for each architecture, built beside the DMG (`ditto -c -k --keepParent`), with the notarization ticket stapled to the app inside it, so it opens without a network check. About 250 MB each: roughly 500 MB more on every release.
2. **A feed file on each release**, `update-mac-<arch>.json`, in Squirrel.Mac's JSON form (the release's version, name, notes, date and the ZIP's URL), written by a small `scripts/generateUpdateFeed.mjs` in the release workflow. The app asks for it at `releases/latest/download/update-mac-<arch>.json`, which GitHub redirects to the newest release.
3. **In the app**, for a DMG install only (`installSource` 'other' on macOS; never Homebrew, whose `brew upgrade` must do it, nor the Mac App Store): as the setting below says, the update downloads in the background when it is found, or the Updates section's **Download** becomes **Download and install**. Once it is downloaded, Squirrel.Mac applies it when Konjugate next quits, and the Updates section offers **Restart now**. Squirrel.Mac's own errors go to the Updates section in words, with the download link as the way out.
4. **An app run from where it cannot be replaced** (from Downloads, translocated by Gatekeeper, or from the DMG itself; `app.isInApplicationsFolder()` says which): the section says to move Konjugate to Applications first, and offers to (`app.moveToApplicationsFolder()`), rather than failing silently on restart.

The cost: the whole app every time. Squirrel.Mac has no deltas.

A download that is cut off (Konjugate quit, the network gone) is not started again from zero: what came is kept beside the downloads as `<zip>.part`, and the next attempt asks GitHub for the rest with a Range request (`bytes=<kept>-`), as `wget -c` does. GitHub's release downloads answer it with `206 Partial Content`. A server that ignores the Range gets the whole file again, and a range that does not start where the part ends, or a part longer than the file, starts it over. The whole ZIP is still checked against the signed manifest before Squirrel.Mac is given it, so a part that went wrong is never installed: it is deleted when that check fails, and the next attempt starts afresh. A part left behind by an older release is removed at the next attempt.

## The AppImage: Konjugate applies the zsync delta itself

Every AppImage carries its update information (`gh-releases-zsync|zenineasa|Konjugate|latest|Konjugate-*-<arch>.AppImage.zsync`), and every release publishes the `.zsync` file beside each AppImage. AppImageUpdate, Gear Lever and AppImageLauncher use it today. Measured on 18 December 2026, from 3.0.0 to 3.0.1 on aarch64: of the 277 MB AppImage, 211 MB was reused from the local file and 66 MB (24%) fetched, by range requests against GitHub's release assets, and the result matched the release's checksum. Releases further apart will reuse less.

Konjugate can do what those tools do, in JavaScript, so that the person needs nothing else:

1. Fetch the newest release's `.zsync` control file (a header and, for each block, a weak rolling checksum and a strong one).
2. Read the running AppImage (`APPIMAGE`), rolling the weak checksum over it and confirming matches with the strong one: zsync's is MD4, which Electron's Node offers (it is built on BoringSSL; plain Node's OpenSSL 3 does not, so the module's tests run under Electron, or carry a small MD4 of their own).
3. Fetch the blocks that did not match, as HTTP range requests, grouped into as few as are reasonable.
4. Write the new file beside the running one, check its SHA-1 against the control file's, copy the running file's mode, and rename it into place. The running copy is unaffected (its file system is already mounted from the old inode); the new version starts on the next launch, which **Restart to update** does at once.

Its place in the Updates section, and the setting that governs it, are the same as macOS's: downloaded in the background or on **Update now**, with progress, then **Restart now**. The `appimageupdatetool` command stays for those who prefer it. When the AppImage's folder cannot be written to, it says so and offers the plain download.

An update that is stopped (Konjugate quit, the network gone, **Pause**) is continued, not started again: each range is written into the hidden file beside the AppImage (`.<AppImage>.konjugate-update`) as it comes, and recorded in `<that file>.ranges` with the SHA-256 of the release's `.zsync`, so the next attempt for the same release fetches only the ranges not yet recorded. A record of another release is ignored, and the file written afresh. The whole file is still checked against the `.zsync`'s hash and the signed manifest; when either fails, both files are removed and the next attempt starts afresh.

## Windows: notify-only, for now

The installer is unsigned and installs for every user, into Program Files, as administrator. An update applied by the app would mean the app running an unsigned installer silently with administrator rights, and a UAC prompt each time anyway. Windows users who want automatic updates already have them through the Microsoft Store, which the Updates section can say beside the download. A Windows code-signing certificate would change this; then the same design as macOS applies, with the installer's silent mode (it already has one, and CI checks it).

## Authenticity, and post-quantum signatures

An updater decides what code runs on people's computers, so what it installs must be shown to be Konjugate's, not only intact. On its own the plan above rests on GitHub and on the connection to it: the feed, the `.zsync` file and the files they describe all come from the same release, and anyone who could change the release could change them all. zsync 0.6.2's whole-file check is SHA-1, which shows a file arrived intact but is no protection against someone who chooses what to send. Konjugate already signs extension packages with a hybrid post-quantum signature ([Post-quantum cryptography](../postQuantum.md)), and updates use the same scheme:

- **A signed update manifest on every release**, `update-manifest.json`: the version, and for each file the app updates from (each AppImage, each macOS ZIP) its size and SHA-512. The release workflow signs it with **ECDSA P-521 and ML-DSA-87 together** (`update-manifest.sig`), as `src/packageArchive.mjs` signs packages, so a forger would have to break both: the classical signature until a quantum computer exists, ML-DSA (FIPS 204) after. The keys are new ones for releases, made with `scripts/generateSigningKeys.mjs`; the private keys are GitHub secrets, the public keys are in the app.
- **The app refuses any update that does not verify**: the manifest's two signatures against the keys it carries, then the downloaded or rebuilt file's SHA-512 against the manifest, before the AppImage is renamed into place or the ZIP is handed to Squirrel.Mac. A refusal is said in the Updates section, with the download link.
- **On macOS the app downloads and checks the ZIP itself**, then serves it to Squirrel.Mac from a local address (`127.0.0.1`, for that one request), so Squirrel.Mac never fetches anything unchecked. Apple's code signature is still checked by Squirrel.Mac on top, as a second, independent check.
- **The connection** is already post-quantum where the server offers it: Chromium's and Node's TLS offer X25519MLKEM768 first, and GitHub's release servers are what it talks to.
- ML-DSA-87 signs and verifies in Electron 45's own runtime (BoringSSL) as in Node 24, checked on 18 December 2026; it is what the app's check uses.

A key's loss or compromise is answered as the registry's is: a new pair, the app's next version carrying both public keys while the old one is retired.

## The setting

Settings › General › **Updates**, one choice of three, kept with the app's other settings:

| Choice | What happens |
| --- | --- |
| **Download and install automatically** (the default where the app can update itself) | A newer version is downloaded in the background when the check finds it and applied the next time Konjugate starts. The badge and the Updates section say it is ready, with **Restart now**. Konjugate never restarts by itself. |
| **Tell me, and let me choose** | As today: the badge and the Updates section, with **Update now** where the app can update itself. |
| **Don't check for updates** | No request to GitHub unless **Check for updates** is pressed in the Updates section. No badge. |

While the choice is the first, the Updates section of the Welcome window says so on a quiet line at its foot ("Konjugate downloads and installs updates by itself."), with an **Ask me first** button that turns it to **Tell me, and let me choose**, so opting out needs no trip to Settings. Where asking first is not a choice (nothing in the app can install), the line is not shown.

**Pause and resume.** While an update downloads, the Updates section offers **Pause**. The download stops, what came is kept (as when Konjugate quits mid-download: see "macOS" above and "The AppImage" below), and **Resume** continues it, the bar starting where it stopped. Pause is offered only while bytes are coming: the signature check before and the hand-over to Squirrel.Mac after are short and are let finish. A paused update is not started again by the automatic choice in that run; the next launch's check resumes it. Windows has no updater in the app (the person downloads the installer, and the browser pauses and resumes that download), and apt, snapd and Flatpak download updates themselves.

Where something else updates Konjugate (a store, snapd, Homebrew, apt, Chocolatey), the app cannot install anything, so the setting offers only **Tell me** and **Don't check**; a store install makes no request either way, and says so. A skipped version is never downloaded. On the Windows installer it is **Tell me** or **Don't check** until Windows updates in the app.

## Common to both

- **Never a restart Konjugate did not ask for.** An update is applied when Konjugate next starts, or at once on **Restart now**; work is never interrupted for it.
- **One download at a time, resumable within a run**, kept in the user data folder, deleted when applied or when a newer version replaces it.
- **Nothing is installed that the signed manifest does not vouch for** (see "Authenticity" above); the feed and the `.zsync` file say where the bytes are, not whether they are Konjugate's.
- **Off for a store, a package manager, and a development run**, as the check already is (`storeSources`, Homebrew, apt, `development` in `src/updateCheck.mjs`).

## Testing

- **The feed generator and the zsync client are pure functions** with unit tests: the feed's shape against Squirrel.Mac's, and the zsync client against a control file and data made in the test (including a block at the end shorter than the block size, a file that is entirely new, and one that is unchanged).
- **The zsync client against real releases**: apply 3.0.0's AppImage to a later release's `.zsync`, compare with the published AppImage byte for byte, and record what was fetched.
- **`KONJUGATE_UPDATE_SERVER`**: a stand-in for GitHub (`<server>/releases/latest`, a release's files under `<server>/v<version>/`), for these runs. It weakens nothing: the manifest is still checked against the keys the app carries.
- **End to end on this computer, before any release**: two versions built here (for macOS both signed and notarized with the Developer ID, which works locally), the newer one's ZIP and feed (or AppImage and `.zsync`) served by a small local web server, and the older one pointed at it by a feed address only a test run can change. The older one finds the update, downloads it, restarts, and the newer one is running. This is the whole path a person's copy takes, without publishing anything, so the updater ships in one release and works from the next one on. (A copy can only update itself if it already has the updater: everyone on a version before it updates by hand once more.)
- **The setting**: each choice, on each install source, makes the requests and downloads it says and no others (a fake clock and a fake network, as the check's tests already use).

## Decisions

Made on 18 December 2026: the macOS ZIPs (about 500 MB more on every release) are acceptable; automatic download and install is the default, with the setting above to opt out; both platforms ship in one release, tested end to end on this computer first.

## Order of work

1. The AppImage's zsync client (`src/zsyncUpdate.mjs`, built 18 December 2026: 3.0.0's aarch64 AppImage brought to 3.0.1's from GitHub in 15.5 s, 66.8 MB of 277 MB fetched in 61 ranges, the result the release's own to the byte), with the shared download, progress, ready-to-restart flow and the setting.
1b. The signed update manifest: the release keys, the workflow's signing step, the app's check. Built 18 December 2026: `src/updateManifest.mjs`, `src/hybridSignature.mjs` (shared with extension packages), `scripts/signUpdateManifest.mjs` and the release job's step; the release keys' public halves are in the app, their private halves the secrets `UPDATE_SIGNING_ECDSA_PRIVATE_KEY` and `UPDATE_SIGNING_ML_DSA_PRIVATE_KEY`.
1c. The setting, the Updates section's Download and install, progress, Restart now and the reasons a failure gives, and the AppImage installer (`src/appImageUpdater.mjs`): built 18 December 2026, with tests against a stand-in release (signed manifest, AppImage and its 0.6.2 `.zsync`) and an interaction test of the setting. Tried end to end on 18 December 2026 on Ubuntu 26.04 (aarch64, in a virtual machine): two AppImages packaged from the same code as 3.0.90 and 3.0.91 (with a published release's engine), 3.0.91's `.zsync` made by zsync 0.6.2's zsyncmake and its manifest signed with the release keys, served by a stand-in for GitHub (`KONJUGATE_UPDATE_SERVER`). 3.0.90, installed and started with the default setting, updated itself in 42 s: the signed manifest checked, then 5 ranges (92 KB of a 208 MB AppImage, the two differing only by version) fetched, and the installed file became 3.0.91's to the byte, at its path, with its permissions; started again, it found itself up to date and fetched nothing. Against the same release with its AppImage altered by one byte and given a matching `.zsync` (what someone who could change a release's files could do), it rebuilt the altered file, found it did not match the signed manifest, and left the installed AppImage as it was, with nothing beside it. Not tried there: **Restart now** itself (the window's button), which the interaction tests do not reach either.
2. The macOS ZIP and feed in the release, and the macOS side in the app on the same flow.
2b. Built 18 December 2026: the ZIP in the release (`Makefile`, distributableMacos: the app's own ticket stapled, else the ZIP notarized by itself, then `ditto`), and `src/macUpdater.mjs`. The feed is not a release file after all: the app downloads the ZIP and checks it against the signed manifest itself, then serves Squirrel.Mac a feed of its own from `127.0.0.1` naming the checked ZIP, so Squirrel only ever fetches what was checked. Tried end to end on this Mac: two builds of the same code as 3.0.90 and 3.0.91, signed with the Developer ID (not notarized: nothing Squirrel puts in place is quarantined), 3.0.91's ZIP and its manifest signed with the release keys, served by a stand-in for GitHub. 3.0.90, run from ~/Applications with the default setting, fetched the signed manifest and the ZIP, handed it to Squirrel.Mac, and on quitting was replaced by 3.0.91 in 4 s (ShipIt: "Installation completed successfully"), its signature valid with the team's identifier; started again, it found itself up to date and fetched nothing. The run also found that a Homebrew cask on record whose app was gone made every copy on the machine take itself for Homebrew's (and so not update itself): the check is now that Homebrew's entry for the cask is the running copy.
3. Both tested end to end locally, then shipped together.
