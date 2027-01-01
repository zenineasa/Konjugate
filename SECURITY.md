<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->

# Security policy

## Reporting a vulnerability

Please do not report a vulnerability in a public issue. Report it privately through GitHub instead: open the repository's [Security tab](https://github.com/zenineasa/Konjugate/security) and choose **Report a vulnerability**. Only the maintainer can read the report.

Say what is affected (the version, the platform and the part of Konjugate), how to reproduce it and what an attacker could do with it. A proof of concept helps but is not required.

## What happens next

- You get a first reply within 14 days, usually much sooner.
- The maintainer confirms the problem or explains why it is not one, and keeps you informed while a fix is made.
- A confirmed vulnerability is fixed in a release, aimed at within 60 days of the report. The release notes name it, and a GitHub security advisory describes it, crediting you unless you prefer not to be named.
- Please keep the report private until the fixed release is out.

## Supported versions

Security fixes go into the latest release. Update to it to receive them; older releases are not patched.

## What to expect

[Assurance case](docs/assuranceCase.md) says what you can and cannot expect from Konjugate's security, the threats it is designed against and why its design meets those expectations. In short: a project's programs run with your permissions, so open projects that contain programs only from people you trust.

## Verifying a download

Every installer and update file of a release is signed by the release workflow that built it, through GitHub's build provenance attestations (Sigstore). The signing key is short-lived and issued to that workflow run, so no private key is stored anywhere, least of all on the sites that serve the downloads. To check a file you downloaded, install the [GitHub CLI](https://cli.github.com) and run:

```bash
gh attestation verify Konjugate-3.0.8-arm64.dmg --repo zenineasa/Konjugate
```

It confirms that the file is byte for byte what `release.yml` built from this repository, and names the commit and tag. A file that was changed, or built anywhere else, fails. The attestations of each release are listed at [github.com/zenineasa/Konjugate/attestations](https://github.com/zenineasa/Konjugate/attestations).

Some files carry signatures of their own as well:

- **macOS:** the app is signed with Konjugate's Developer ID and notarized by Apple. macOS checks both when it opens the app; `spctl --assess --verbose /Applications/Konjugate.app` shows the result.
- **Debian and Ubuntu:** the apt repository is signed, and its public key is published beside it as `konjugate-archive-keyring.gpg`, which apt checks every package against, as the [README](ReadMe.md#linux) sets it up.
- **The engine on its own:** each `konjugate-engine-<version>-<platform>` archive's SHA-256 is listed in the release's signed update manifest (`update-manifest.json`), beside its size and SHA-512; compare it with `sha256sum`, `shasum -a 256` or `Get-FileHash`. The macOS engine is signed with Konjugate's Developer ID and notarized, as the app is ([Engine CLI](docs/engineCli.md#the-engine-on-its-own)).
- **Updates in the app:** each release's update manifest is signed with ECDSA P-521 and ML-DSA-87, and the app installs an update only if the manifest matches it, against public keys built into the app ([Updates](docs/updates.md)).

## Scope

This policy covers the code in this repository: the app, the engine and the web edition. Add-ons and toolboxes in their own repositories have their own maintainers; report a problem in one of them to its repository. Where Konjugate uses cryptography, and how, is described in [Post-quantum cryptography](docs/postQuantum.md).
