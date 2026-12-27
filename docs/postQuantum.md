---
type: Reference
title: Post-quantum cryptography
description: Where Konjugate uses cryptography, what of it stands against a future quantum computer, what was changed for it, and what is fixed by others' formats.
tags: [security, crypto, post-quantum, registry, push-service]
status: stable
---

# Post-quantum cryptography

A quantum computer large enough to run Shor's algorithm would break the public-key cryptography in use today (RSA, ECDH, ECDSA, Ed25519), though not symmetric ciphers or hashes of 256 bits, which Grover's algorithm only halves. Two threats follow, with different urgency:

- **Recorded now, read later.** Traffic encrypted with a classical key exchange can be stored today and decrypted once such a computer exists. This is the urgent one, and it is answered by the key exchange.
- **Forged later.** A signature can only be forged once such a computer exists, so a signature scheme can be replaced before then; what matters is that the replacement is in place, and that the old scheme stops being trusted, in time.

This page says, for each place Konjugate uses cryptography, where it stands. NIST's standards are ML-KEM (FIPS 203) for key exchange, and ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) for signatures.

## What Konjugate controls

| Where | What it uses | Post-quantum |
| :--- | :--- | :--- |
| Package signatures (`src/packageArchive.mjs`, `src/packageSignature.mjs`, `registry/`) | ECDSA P-521 and ML-DSA-87 together over a SHA-512 digest; Ed25519 still checked for packages signed before | **Yes**, for packages signed from version 2 of the signature format: see [Package registry, Signing a package](registry.md#signing-a-package) |
| App updates (`src/updateManifest.mjs`, `scripts/signUpdateManifest.mjs`) | Each release's update manifest (the size and SHA-512 of every file the app updates itself from) signed with ECDSA P-521 and ML-DSA-87 together over its SHA-512, with release keys kept as GitHub secrets; the app checks both against the public keys it carries before it puts an update in place | **Yes**, from the first release signed with them. The in-app update that relies on it is being built ([Automatic app updates](proposals/autoUpdates.md)) |
| Push service: HTTPS, secure WebSockets, gRPC over TLS (`src/pushService.mjs`) | TLS 1.3, the hybrid key exchange X25519MLKEM768 with any client that offers it, X25519 or P-256 with one that does not | **Yes** for the key exchange with a current client (Node 24, Electron 45, Python on OpenSSL 3.5, curl on OpenSSL 3.5 or later); a test keeps every front end agreeing on it |
| Push service certificate (`src/pushCertificate.mjs`) | A self-signed ECDSA P-256 certificate | No, and not needed yet: it authenticates the service when a script connects, which a forger would have to do live, and no TLS client a lab uses checks an ML-DSA certificate yet |
| Konjugate's outbound HTTPS (registry, updates, AI providers, downloads) | Chromium's and Node's TLS | **Yes** where the server offers it: both offer X25519MLKEM768 first |
| Encrypted project files (`src/projectFile.mjs`, `engine/src/projectContainer.cpp`) | scrypt, AES-256-GCM, SHA-256 | **Yes**: symmetric only, at 256 bits |
| Agent link (`src/agentLink.mjs`), push keys (`src/pushKeyStore.mjs`), sign-in (`src/aiOAuth.mjs`) | Random 256-bit secrets, HMAC-SHA256, SHA-256 | **Yes**: symmetric only |
| The engine's OpenSSL | SHA-256, scrypt, AES-256-GCM, Base64 | **Yes**: no public-key operation |

### Moving a prefix to post-quantum signatures

Konjugate's own six prefixes in `registry/` (fintech, helloWorld, logistics, poseVisualizer, resultPlotViewer, robotics) list their ECDSA P-521 and ML-DSA-87 keys beside the Ed25519 key they had, so an Ed25519 signature still counts for each of them. What remains for each: sign every package again with `node scripts/signPackage.mjs`, publish them, and then remove the Ed25519 key, so that a classical signature, which a quantum computer could forge, no longer counts for the prefix. [Package registry](registry.md#packages-signed-with-ed25519-before) has the details.

## What others' formats fix

These follow standards or tools Konjugate does not define, and move when they do:

- **OPC UA** (`src/opcuaSource.mjs`): the security policies are RSA-based by the OPC UA specification (Basic256Sha256 here); no post-quantum policy is specified yet.
- **BACnet/IP and Modbus** (`src/bacnetSource.mjs`, `src/modbusSource.mjs`): neither has any security to speak of, classical or post-quantum; both are read-only in Konjugate and kept on the building's or the plant's own network. BACnet Secure Connect (BACnet/SC, TLS over WebSockets) is where new sites are moving, and moves when its TLS does.
- **Zig's signature** (`src/packedToolchains.mjs`): Zig's releases are signed with minisign (Ed25519), which Konjugate checks, together with the file's SHA-256, before packing the compiler.
- **The apt repository** (`scripts/createAptRepository.mjs`): signed with OpenPGP, the only signature apt checks.
- **Code signing** for macOS, Windows and the Microsoft Store: the platforms' own schemes.
- **`DEBIAN/md5sums`** in a `.deb`, and an add-on's optional MD5 checksum for a file it downloads: formats that name MD5, used to find a damaged file rather than to prove who made it.
- **Third-party packages and the toolchains** (vcpkg, emsdk, npm): pinned by commit, tag or hash, fetched over HTTPS.
