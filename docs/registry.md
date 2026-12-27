---
type: Reference
title: Package registry
description: Specification for package namespace prefixes, cryptographic key verification, and registry index files.
tags: [registry, security, crypto, packages]
status: stable
---

# Package registry

Every Konjugate package (`.kja` add-on, `.kjp` plugin) has a dot-namespaced id, like `konjugate.fintech.toolbox` — the same shape as a Java reverse-DNS package name or an npm scope. The `registry/` directory reserves a prefix of that namespace (its first segment or two) to a publisher, one JSON file per prefix, so a package id claiming to belong to a given author can be checked against a public key that author controls, via `signPackageArchive`/`verifyPackageArchive` in [`src/packageArchive.mjs`](../src/packageArchive.mjs). The same file also carries whatever a publisher wants to say about the prefix for discovery purposes — see Fields, below — loaded together by `loadNamespaceRegistry`.

This design, and the fuller "Extensions Explorer" it's the foundation for, is described in [docs/extensionsExplorer.md](extensionsExplorer.md); this document is the narrower, practical one — how to actually reserve a prefix and sign a package.

## What this is, and isn't

This is a namespace registry, not an app store review. Reserving a prefix here doesn't grant permission to publish, doesn't vet the quality or safety of anything published under it, and isn't required to write or distribute a Konjugate plugin at all — an unclaimed prefix, or a claimed prefix whose packages aren't signed, works exactly as it does today. What reservation adds is a way for a package's *identity claim* to be checkable: if `konjugate.fintech.toolbox` is signed with a key registered here under `konjugate.fintech`, a user (or the app) can confirm the package claiming that identity actually controls the key associated with it. Nothing in Konjugate's install or run path *requires* this check to pass, or even to exist — see the note on `verifyPackageArchive` in `packageArchive.mjs` for why that's deliberate: an unsigned or unverifiable package installs and runs exactly as it always has. This is a trust signal, not a gate.

## Reserving a prefix

Open a pull request adding `registry/<your-prefix>.json` (e.g. `registry/your.prefix.json`):

```json
{
    "format": "konjugate-namespace-entry",
    "formatVersion": 1,
    "owner": "Your name or organization",
    "contact": "A URL or address someone can reach you at",
    "publicKeys": ["-----BEGIN PUBLIC KEY-----\n(ECDSA P-521)\n-----END PUBLIC KEY-----\n", "-----BEGIN PUBLIC KEY-----\n(ML-DSA-87)\n-----END PUBLIC KEY-----\n"]
}
```

`owner`, `contact`, and `publicKeys` are the only required fields — an entry with just these three reserves the prefix without listing it anywhere for discovery, which is the intended way to express "reserved but private," not a gap to fill in another way.

- `publicKeys` is a list (not a single key): it holds your ECDSA P-521 and ML-DSA-87 public keys (see Signing a package), and a key can be rotated by adding the new one alongside the old, rather than needing every already-signed package re-signed atomically the moment a key changes. Each must be an Ed25519 (packages signed before), ECDSA P-521 or ML-DSA-87 key; an entry with any other is refused.
- Reservations are first-come, first-served, reviewed the way any pull request is — there's no separate approval process beyond that, and it won't scale indefinitely if the ecosystem actually grows, but that's worth revisiting once volume makes it a real bottleneck, not before.
- A prefix must not already be reserved, or be a parent/child of one that is, by a different owner (`konjugate.fintech` and `konjugate.fintech.markets` can't be reserved by two different people — the longer prefix would make the shorter one's signature claim ambiguous).
- You don't need to reserve a prefix to publish under it. You need to reserve it if you want packages under it to be checkable as genuinely yours.

### Fields for discovery (all optional)

Add any of these to also make the prefix discoverable, once there's an Explorer to show it (see [docs/extensionsExplorer.md](extensionsExplorer.md)):

- `title`, `description` — human-readable.
- `license` — an SPDX identifier or expression, not a plain open-source boolean (a boolean can't say "AGPLv3 and also a commercial option"; SPDX's `OR` syntax can: `AGPL-3.0-or-later OR LicenseRef-Commercial`). Pair with `commercialLicenseUrl` if there's a separate commercial option to point at.
- `domain` — reuses the app's existing example-domain vocabulary (`finance`, `robotics`, `mechanical`, ...).
- `url` — one link to the project, typically its repository.
- `packages` — the package(s) this prefix's reservation covers, each `{ "packageType": "addon" | "plugin" | "suite", "packageId": "..." }` (a suite is one `.kjp` holding a plugin and its launcher, see [Plugin development](pluginDevelopment.md#suites)). Every listed `packageId` must actually fall under this entry's own prefix — a registry entry can't name another prefix's package (see the Multi-package bundles section of `docs/extensionsExplorer.md` for why: it would let one entry borrow another's verified status by association).
- `image` — a cover picture for the entry: the thumbnail beside it in Discover and Installed, the picture at the top of its detail pane, and its card on konjugate.com's toolbox gallery. Commit the file to this registry's own `images/` directory in the same pull request as the entry and name it there (`"image": "images/example.fintech.webp"`); a URL, or a path anywhere else, is rejected. Keeping it here rather than in the publisher's repository means the picture is reviewed along with the entry and can't be swapped for something else afterwards, and it ships inside the app, so Discover shows it with no network access at all. PNG, JPEG or WebP, at most 512 KB; aim for a 1280×720 WebP under 300 KB, cropped to the model itself rather than the whole window, since it's shown as small as 72 px wide. **To change an image, commit it under a new file name** and point `image` at that: an app keeps showing the copy it shipped with for as long as the entry names the same file. An entry without one shows its initial instead. Images not bundled with an installed release (an entry published after it) are downloaded from this repository and cached for a day (see the `packageRegistryImage` handler in `src/main.mjs`), so the project window's `img-src 'self' data:` policy stays as strict as it is. `scripts/verifyPackagedRegistry.mjs` checks, after every packaging run, that every file here made it into the app.
- `screenshots` — pictures of the add-on at work, shown as a strip of thumbnails (each expands when clicked) in Discover's detail pane: a list of one to six `{ "image": "screenshots/example.fintech.1.webp", "caption": "..." }`, where every `image` is a file in this registry's own `screenshots/` directory (not `images/`) and every `caption` (at most 140 characters) is required, because it is also the picture's alternative text. They are committed in the same pull request as the entry, for the same reason `image` is: reviewed with it and not swappable afterwards. PNG, JPEG or WebP, at most 512 KB each, so the same advice applies (a WebP around 1280×720 under 300 KB, cropped to the model rather than the whole window). Unlike `image`, screenshots are **not bundled with the app**: they only matter next to an Install button, which needs the network anyway, so Konjugate downloads them when an entry's detail pane is opened and caches them for a day (see the `packageRegistryScreenshot` handler in `src/main.mjs`), and a screenshot that can't be downloaded simply doesn't appear. `scripts/packageElectron.mjs` leaves `registry/screenshots/` out of the packaged app on purpose, and `scripts/verifyPackagedRegistry.mjs` still checks that every screenshot an entry names exists. To change a screenshot, commit it under a new file name.
- `videos` — links to videos about the add-on, shown as a "Videos" list in Discover's detail pane: a list of one to four `{ "title": "...", "url": "https://www.youtube.com/watch?v=..." }`. Only YouTube's two plain watch-link forms are accepted (`https://www.youtube.com/watch?v=<11-character id>` and `https://youtu.be/<id>`), with nothing after the video id, so an entry can't link a playlist, a redirect or any other page. A video is only a link: Konjugate never embeds or fetches it, so nothing is requested from YouTube until a person clicks one, and it opens in their own browser (the main process re-checks the link against the entry it already knows before opening it, so the app window never supplies a URL itself).
- `downloadUrl` — where to get every package `packages` lists, as one archive (in the common case, a release zip containing all of them — see `docs/extensionsExplorer.md`'s Multi-package bundles section on why a bundle is one download, not one per package).
  - **Release selection.** When `downloadUrl` points at GitHub Releases (`https://github.com/<owner>/<repo>/releases/latest/download/<file>`), Konjugate does not simply download the latest release. It lists the repository's releases (drafts and pre-releases are ignored), looks at them newest first for one that has the same file name, downloads each candidate and reads its `package.json` and contribution manifest, and installs the first whose `minimumKonjugateVersion` and `apiVersion` the running Konjugate can use. It gives up after five candidates. Because of this, `<file>` should be a stable, versionless name (`konjugate.example.kja`), the same in every release, and the version belongs in the release tag and in the package. What Konjugate learns about each release (its requirements, not whether this Konjugate meets them) is remembered in `releaseFacts.json` beside the installed packages, so a release that is too new is not downloaded again at every start. For any other address the file is downloaded as before and checked when it is installed.
- `recommended` — `true` to appear in the Welcome window's one-time starter-pack offer (see the Recommended add-ons section of `docs/extensionsExplorer.md`). Requires `downloadUrl` and `packages` to already be set, same as any other installable entry — there's nothing to recommend installing otherwise.

## Signing a package

A package is signed twice over one SHA-512 digest of its contents, with **ECDSA P-521** and with **ML-DSA-87** (FIPS 204), and both signatures must hold for it to verify. ML-DSA is a post-quantum signature: a quantum computer large enough to forge ECDSA or Ed25519 would not forge it. ECDSA stays beside it so the signature still stands if a weakness is ever found in the newer scheme. This is the pairing CNSA 2.0 sets for the move to post-quantum signatures, at its strength (P-521 and ML-DSA-87, SHA-512).

Make the two key pairs once, in a folder outside this repository:

```sh
node scripts/generateSigningKeys.mjs ~/konjugate-signing-keys
```

It writes `ecdsa-p521.private.pem` and `ml-dsa-87.private.pem`, readable by you only, never over keys already there, and prints the two public keys as a `publicKeys` list to put in your entry. Then sign each package:

```sh
node scripts/signPackage.mjs your.prefix.toolbox.kja --prefix your.prefix --keys ~/konjugate-signing-keys
```

It signs in place (or to `--out`), and only once the signature verifies against `registry/` here, so a key not yet in your entry is said at once rather than by everyone who installs the package. From code, `signPackageArchive(archiveBytes, { privateKeys: [ecdsaPem, mlDsaPem], prefix: 'your.prefix' })` does the same; it takes exactly those two keys, in either order, and nothing else.

The private keys never appear in this repository — only the public keys do, in the registry entry. Keep them wherever you keep other release secrets (a CI secret store, for instance); losing them means registering new keys here, not recovering the old ones.

### What signature.json holds

```json
{
    "format": "konjugate-package-signature",
    "formatVersion": 2,
    "prefix": "your.prefix",
    "digest": "sha512:…",
    "signatures": [
        { "algorithm": "ecdsa-p521-sha512", "signature": "…" },
        { "algorithm": "ml-dsa-87", "signature": "…" }
    ],
    "signedAt": "…"
}
```

The digest is SHA-512 over the sorted lines `<file name>:<SHA-512 of the file>` of every file but `signature.json`, so re-zipping the same contents never changes it. The ECDSA signature is SHA-512 over that digest, written as `r || s` (IEEE P1363, the form WebCrypto checks); the ML-DSA-87 signature is over the digest itself, with an empty context. Each is checked against the registered keys of its own kind, and a signature with one of the two missing, doubled or of another algorithm is not this format.

### Packages signed with Ed25519 before

Packages were signed with one Ed25519 signature over a SHA-256 digest (`formatVersion` 1) until version 2. They still verify, against an Ed25519 key in the entry, but are not shown as post-quantum, and new ones are no longer made. To move a prefix over: make the new keys, add both public keys to `publicKeys` beside the Ed25519 one, sign every package again and publish them, then **remove the Ed25519 key** from the entry. Until it is removed, an Ed25519 signature still counts for the prefix, and one forged by a quantum computer would too; once it is removed, only the post-quantum signatures do.

### Where it is checked

The desktop checks with `node:crypto` in `verifyPackageArchive`, and the web edition with WebCrypto in `verifyPackageArchiveAsync` (`src/packageSignature.mjs`); a test signs archives on the desktop and checks that the two agree on every status. ML-DSA is in Chrome's WebCrypto but not yet in every browser's: a browser without it says the package is signed but that it cannot check ML-DSA-87 signatures, and claims nothing either way. A verified post-quantum signature is shown as "verified, post-quantum" after the package's name, and in the web edition's review before it is installed.

## Loading the registry

```js
import { loadNamespaceRegistry, verifyPackageArchive } from './src/packageArchive.mjs';
const namespaces = await loadNamespaceRegistry('registry');
const result = verifyPackageArchive(archiveBytes, { namespaces });
```

`loadNamespaceRegistry` reads every `*.json` file in the given directory, keyed by each file's own name (minus `.json`) rather than anything declared inside it — the prefix is where the file lives, not a field that could disagree with it. It throws on a malformed entry rather than skipping it silently, so a broken registry entry fails loudly in review or CI, not invisibly.
