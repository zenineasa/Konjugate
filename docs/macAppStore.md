---
type: Guide
title: Publishing on the Mac App Store
description: Not built yet. The certificates, provisioning profile, sandbox and review the Mac App Store asks for, what its sandbox means for Konjugate, and the steps to publish there.
tags: [distribution, macos, app-store, signing]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Publishing on the Mac App Store

Notes for when Konjugate goes onto the Mac App Store. Nothing here is built yet. The DMG on the releases page and the Homebrew tap are signed with a Developer ID and notarized ([releasePackaging.md](releasePackaging.md)); the Mac App Store is a separate channel with its own certificates, its own build of the app and Apple's review, and a Developer ID build cannot be uploaded to it.

## What the Mac App Store asks that the DMG does not

- **Different certificates.** An "Apple Distribution" certificate (or the older "3rd Party Mac Developer Application") signs the app, and a "Mac Installer Distribution" certificate ("3rd Party Mac Developer Installer") signs the installer package uploaded to Apple. Neither is the Developer ID Application certificate the DMG uses.
- **A provisioning profile.** A Mac App Store distribution profile for the app's bundle ID (`com.konjugate`), embedded in the app as `Contents/embedded.provisionprofile`.
- **The App Sandbox.** Every Mac App Store app runs sandboxed (`com.apple.security.app-sandbox`), and every executable it starts must be sandboxed too, inheriting the app's sandbox (`com.apple.security.inherit`). This is the large change for Konjugate; see below.
- **Electron's Mac App Store build.** Electron publishes a separate build for the Mac App Store (`mas`), without the private APIs Apple refuses; the app is packaged for platform `mas` instead of `darwin`.
- **Apple updates the app.** The in-app update check ([updates.md](updates.md)) must be off in that build, as it is for the Microsoft Store.
- **Review.** A person at Apple reviews every version against the App Review Guidelines, which takes a day to a few days.

## What the sandbox means for Konjugate

These need deciding, and some testing, before anything is built:

- **The engine and the toolchains.** `konjugateEngine`, the bundled Zig and Python, and every compiler and interpreter they start run inside the sandbox, signed with `com.apple.security.app-sandbox` and `com.apple.security.inherit`. A sandboxed process may only read and write its own container and the files the person chose in an open or save panel, so a C++ or Python provider that reads a file elsewhere would fail.
- **Code built on the person's computer.** C++ providers, programs and FMUs are compiled and loaded at run time. Guideline 2.5.2 refuses apps that download or run code that changes the app's features; tools that compile code the person writes themselves are accepted in practice (Xcode, Swift Playgrounds), but this is Apple's call at review, so the submission notes should explain it. Loading those libraries needs `com.apple.security.cs.disable-library-validation`, as the engine has today.
- **Files.** Projects, results and imports open through the system's open and save panels (`com.apple.security.files.user-selected.read-write`). Recent files must be kept as security-scoped bookmarks to open again after a restart. Add-ons and their data live in the app's container instead of `~/Library/Application Support/Konjugate`.
- **Network.** The assistant's providers, the registry, MQTT and OPC UA connections need `com.apple.security.network.client`; a connector that listens needs `com.apple.security.network.server`.
- **The command line and the MCP server.** `konjugate --cli` and `konjugate --cli mcp` run from a Terminal or an agent, outside the app's container; in the Mac App Store build they are sandboxed too, and reach only what the sandbox allows. The DMG and Homebrew stay the way to get the unrestricted command line.

## Steps

1. **Certificates.** At developer.apple.com, Certificates, IDs & Profiles: create an "Apple Distribution" certificate and a "Mac Installer Distribution" certificate (each from a certificate signing request made in Keychain Access), download both and open them, so they land in the login keychain. `security find-identity -v` then lists them.
2. **App ID.** Under Identifiers, register the bundle ID `com.konjugate` as an App ID for macOS, with no extra capabilities unless the sandbox work needs one.
3. **The app record.** In App Store Connect, Apps, "+", New App: platform macOS, the name, the primary language, the bundle ID `com.konjugate` and a SKU (any unique text, such as `konjugate-mac`).
4. **Provisioning profile.** Under Profiles, create a "Mac App Store Connect" distribution profile for `com.konjugate` with the Apple Distribution certificate, and download it.
5. **Entitlements.** Two files: the app's (`app-sandbox`, `network.client`, `files.user-selected.read-write`, Electron's `cs.allow-jit`, and `com.apple.application-identifier` and `com.apple.developer.team-identifier` with the team ID `2K5Z4KAF3Y`), and the child processes' (`app-sandbox` and `inherit` only, plus `cs.disable-library-validation` for the engine).
6. **Build for the Mac App Store.** Package with platform `mas` (`@electron/packager` with `platform: 'mas'`), the update check turned off, and the provisioning profile embedded.
7. **Sign.** `@electron/osx-sign` with `platform: 'mas'`, `type: 'distribution'`, the Apple Distribution identity, the provisioning profile and the two entitlements files, as `scripts/signMacApp.mjs` does for the DMG.
8. **Package.** `productbuild --component Konjugate.app /Applications --sign "3rd Party Mac Developer Installer: … (2K5Z4KAF3Y)" Konjugate.pkg` (the installer identity as `security find-identity` names it).
9. **Upload.** With Apple's Transporter app (free, in the Mac App Store), or `xcrun altool --upload-package Konjugate.pkg --type macos` with the same App Store Connect API key the notarization uses.
10. **Test with TestFlight.** The upload appears in App Store Connect's TestFlight tab after Apple processes it; install it on a Mac through TestFlight and try a model, a C++ provider, an FMU, an add-on and the assistant, inside the sandbox.
11. **Fill in the listing.** Screenshots (at least one, 1280 × 800 or larger), the description, keywords, the support and privacy-policy URLs, the App Privacy answers (what the assistant sends to the provider the person chooses), the age rating, the price, and the export-compliance answer about encryption (Konjugate uses HTTPS and standard cryptography).
12. **Submit for review**, with notes for the reviewer that explain the run-time compilation of the person's own code and how to try it.

Each release after that repeats steps 6 to 10 and a submission; CI can do steps 6 to 9 with the two certificates, the profile and the API key as secrets, as `release.yml` does for the DMG.
