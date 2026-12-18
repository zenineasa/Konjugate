---
type: Proposal
title: Automatic app updates
description: Downloading and applying Konjugate's updates in the app, for the channels nothing else updates — the signed macOS app through Electron's own updater and a static feed, the AppImage by applying its zsync delta itself — and why Windows stays notify-only.
tags: [proposals, updates, electron, macos, appimage]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Automatic app updates

**Status: proposed, not started.** Rewritten on 18 December 2026. The first version (October 2026) was written while the macOS app was unsigned, which blocked macOS updates, and it proposed `electron-updater`. Since then the macOS app is signed and notarized, Konjugate is in the Snap Store and has an apt repository, and the AppImage's zsync delta has been measured. This version replaces it.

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
3. **In the app**, for a DMG install only (`installSource` 'other' on macOS; never Homebrew, whose `brew upgrade` must do it, nor the Mac App Store): the Updates section's **Download** becomes **Download and install**. It downloads in the background with progress, then offers **Restart to update**; quitting applies it too. It is never started without the person asking. Squirrel.Mac's own errors go to the Updates section in words, with the download link as the way out.
4. **An app run from where it cannot be replaced** (from Downloads, translocated by Gatekeeper, or from the DMG itself; `app.isInApplicationsFolder()` says which): the section says to move Konjugate to Applications first, and offers to (`app.moveToApplicationsFolder()`), rather than failing silently on restart.

The cost: the whole app every time. Squirrel.Mac has no deltas.

## The AppImage: Konjugate applies the zsync delta itself

Every AppImage carries its update information (`gh-releases-zsync|zenineasa|Konjugate|latest|Konjugate-*-<arch>.AppImage.zsync`), and every release publishes the `.zsync` file beside each AppImage. AppImageUpdate, Gear Lever and AppImageLauncher use it today. Measured on 18 December 2026, from 3.0.0 to 3.0.1 on aarch64: of the 277 MB AppImage, 211 MB was reused from the local file and 66 MB (24%) fetched, by range requests against GitHub's release assets, and the result matched the release's checksum. Releases further apart will reuse less.

Konjugate can do what those tools do, in JavaScript, so that the person needs nothing else:

1. Fetch the newest release's `.zsync` control file (a header and, for each block, a weak rolling checksum and a strong one).
2. Read the running AppImage (`APPIMAGE`), rolling the weak checksum over it and confirming matches with the strong one: zsync's is MD4, which Electron's Node offers (it is built on BoringSSL; plain Node's OpenSSL 3 does not, so the module's tests run under Electron, or carry a small MD4 of their own).
3. Fetch the blocks that did not match, as HTTP range requests, grouped into as few as are reasonable.
4. Write the new file beside the running one, check its SHA-1 against the control file's, copy the running file's mode, and rename it into place. The running copy is unaffected (its file system is already mounted from the old inode); the new version starts on the next launch, which **Restart to update** does at once.

Its place in the Updates section is the same as macOS's: **Download and install**, progress, **Restart to update**. The `appimageupdatetool` command stays for those who prefer it. When the AppImage's folder cannot be written to, it says so and offers the plain download.

## Windows: notify-only, for now

The installer is unsigned and installs for every user, into Program Files, as administrator. An update applied by the app would mean the app running an unsigned installer silently with administrator rights, and a UAC prompt each time anyway. Windows users who want automatic updates already have them through the Microsoft Store, which the Updates section can say beside the download. A Windows code-signing certificate would change this; then the same design as macOS applies, with the installer's silent mode (it already has one, and CI checks it).

## Common to both

- **Nothing happens without the person.** No background download, no restart. The badge and the Updates section stay what they are; only the action changes.
- **One download at a time, resumable within a run**, kept in the user data folder, deleted when applied or when a newer version replaces it.
- **The release is the only source.** The feed and the `.zsync` file come from the same release as the files they describe, over HTTPS; each download is checked against them (Squirrel.Mac also checks the signature).
- **Off for a store, a package manager, and a development run**, as the check already is (`storeSources`, Homebrew, apt, `development` in `src/updateCheck.mjs`).

## Testing

- **The feed generator and the zsync client are pure functions** with unit tests: the feed's shape against Squirrel.Mac's, and the zsync client against a control file and data made in the test (including a block at the end shorter than the block size, a file that is entirely new, and one that is unchanged).
- **The zsync client against real releases**: apply 3.0.0's AppImage to a later release's `.zsync`, compare with the published AppImage byte for byte, and record what was fetched.
- **macOS end to end after a release**: install the previous version, check, download, restart, and see the new version running. This needs two signed releases with feeds, so it starts with the second release that has one. It runs after a release is published, as a check on what went out, not as a gate before it.

## Decisions

1. Whether about 500 MB of macOS ZIPs on every release is acceptable.
2. Which comes first, macOS or the AppImage.

## Order of work

Once the decisions are made: the chosen platform end to end (its release files, its part of the Updates section, its tests), then the other.
