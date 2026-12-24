---
type: Reference
title: Assurance case
description: What you can and cannot expect from Konjugate's security, the threats it is designed against, its trust boundaries and why its design and code meet those expectations.
tags: [security]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Assurance case

This page says what you can and cannot expect from Konjugate's security, and argues why the app meets those expectations. [SECURITY.md](../SECURITY.md) says how to report a vulnerability. [Post-quantum cryptography](postQuantum.md) lists each place Konjugate uses cryptography.

## What you can expect

- **A project file with a password stays private.** Its contents are encrypted with AES-256-GCM under a key derived from the password with scrypt. The password is never stored. A changed byte makes the file refuse to open instead of opening altered.
- **A project you open is checked before it runs.** The engine validates the whole model and refuses one that is not sound, naming the reason, before it simulates anything.
- **Add-ons cannot reach your files or your system on their own.** An add-on's page runs in its own window in Chromium's sandbox, with context isolation and no Node.js. It reaches the model and files only through the bridge Konjugate gives it, within the permissions it declared ([Add-on development](addonDevelopment.md)).
- **A package from the registry is the one its publisher signed.** Packages are signed with ECDSA P-521 and ML-DSA-87, and Konjugate refuses one whose signature does not match its publisher's registered key ([Package registry](registry.md)).
- **An update is the one the release signed.** The app installs an update only if the release's signed manifest (ECDSA P-521 and ML-DSA-87) vouches for its size and SHA-512 ([Updates](updates.md)). The macOS app is signed and notarized by Apple, and the apt repository is signed with its own key.
- **Your API keys stay out of project files.** Keys for hosted AI models are kept apart from projects and settings, encrypted with the operating system's own protection (the Keychain on macOS, DPAPI on Windows, the Secret Service on Linux), and can be replaced in Settings at any time.
- **Network connections are encrypted by default.** Konjugate's own connections use HTTPS and verify certificates. The push service requires TLS for any client not on this computer, accepts TLS 1.2 or later, and with a current client agrees TLS 1.3 with the post-quantum key exchange ([Post-quantum cryptography](postQuantum.md)).
- **The app shows each connection's protection where it is made.** A connection you set up that leaves this computer unencrypted (a model server over plain HTTP, an MQTT broker without TLS, OPC UA in its None mode) is marked red, with ⛔ and a sentence saying what is exposed and what to do, on your network as across the internet. One protected more weakly than it could be (OPC UA Sign, a broker or a push client on TLS 1.2) is marked yellow, with ⚠; Modbus and BACnet, which have no encryption, have a plain note. The mark is under the field where the connection is chosen and stays while the connection is in use, in the live twin's control room and in Settings › Push service. Nothing on this computer is marked ([Connection security](proposals/connectionSecurity.md)).

## What you cannot expect

- **A project's programs are not sandboxed.** A program written in C++ or Python inside a project runs with your permissions, like any program you download and run. Open and run projects that contain programs only from people you trust. The same goes for building an FMU from its sources, which the app says before it builds one.
- **In-process mode gives up isolation.** By default a C++ program runs in its own process, so a crash there stops only that program. The optional in-process mode, which the app warns about, runs it inside the engine.
- **Industrial protocols are as secure as the protocol.** Modbus and BACnet have no encryption of their own. Use them on a network you control. OPC UA can sign and encrypt (Basic256Sha256), and the source's setup lets you choose that mode. A local model server reached over the network (Ollama) is unencrypted unless you put it behind TLS.
- **Only the latest release is patched.** Security fixes go into the newest release, so keep the app up to date.
- **Add-ons and toolboxes from others are theirs.** Konjugate checks a registry package's signature, but the signature says who published it, not that its code is safe.

## Threat model

Konjugate is a desktop app (and a static web edition) that a person runs on their own computer. The threats it is designed against:

1. **A hostile project file**, received by email or downloaded, that tries to crash the engine, read or write files outside what the person chose, or run script in the app's windows. Programs inside a project are the exception described above.
2. **A hostile add-on or a tampered package**, which tries to act beyond its declared permissions or to pass for another publisher's package.
3. **A tampered download or update**, served by a compromised mirror or a network attacker.
4. **An attacker on the network** who reads or changes the app's connections to hosted AI models, the registry, the update server or the push service.
5. **Someone with a copy of a password-protected project** who tries to read it without the password.

Out of scope: an attacker who already controls the person's account or computer, and programs the person chose to run.

## Trust boundaries

| Boundary | Between | What crosses it and how it is checked |
| :--- | :--- | :--- |
| App and project file | The app and a file from anyone | The container format is parsed with size limits and checks. The engine validates the model before running it. |
| Main process and windows | Electron's main process and each window | Windows run with context isolation and no Node.js integration in the page. They reach the main process only through the named IPC channels their preload exposes (`scripts/checkIpcChannels.mjs` checks that each is handled). Each page has a Content Security Policy. |
| App and engine | The JavaScript app and the native engine process | Typed protobuf messages over the engine's standard input and output. The engine rejects malformed messages. |
| App and add-on | Konjugate and an add-on's page | A sandboxed window and a bridge that grants only the declared permissions. |
| App and registry, updates | Konjugate and files from the internet | HTTPS, then a signature check against keys the app carries before anything is installed. |
| Engine and program | The engine and a project's C++ or Python program | A separate worker process by default. This boundary contains crashes, not hostile code. |
| App and network services | Konjugate and AI providers, the push service, devices | TLS with certificate verification where the protocol has it. |

## Secure design principles

- **Least privilege.** No window's page gets Node.js: it reaches the main process only through its preload. Add-ons get only the permissions they declare, and their windows run in Chromium's sandbox. The preloads of the main, code editor and twin windows run outside Chromium's sandbox.
- **Fail-safe defaults.** An invalid model, a bad signature or an unverified update is refused, never used with a warning. Programs run out of process unless the person chooses otherwise.
- **Complete mediation.** Every request from a window or add-on to the main process goes through a named handler that checks it.
- **Economy of mechanism.** One container format, one validator in the engine and one signature scheme for packages, manifests and keys, each used everywhere it applies ([Design principles](designPrinciples.md)).
- **Open design.** Only published algorithms are used, from OpenSSL, Node.js crypto and WebCrypto. None is implemented here.
- **Separation of privilege.** Packages and updates carry two signatures from different algorithms (classical and post-quantum), and both must verify.
- **Psychological acceptability.** Security choices are said in plain words where they are made: the in-process warning, the FMU build warning and the reason a project or package is refused.

## Common weaknesses countered

| Weakness | Countered by |
| :--- | :--- |
| Memory errors in C++ (buffer overflows, use after free, undefined behaviour) | The engine's tests can be run under AddressSanitizer and UndefinedBehaviorSanitizer (`npm run test:engine:sanitize`, run by hand). clang-tidy checks the engine (`npm run lint:engine`, by hand). The engine builds with `-Wall -Wextra -Wpedantic`. |
| Injection and cross-site scripting | Content Security Policies on the app's pages, so injected markup cannot run script. CodeQL scans the JavaScript and C++ on every push. |
| Path traversal from archives | File names in packages and FMUs are checked before extraction: an absolute path, a backslash or a `..` segment is refused (`safeArchivePath` in `src/packageInspection.mjs`). |
| Weak or broken cryptography | AES-256-GCM, scrypt, SHA-256 and SHA-512, ECDSA P-521, ML-DSA-87 and TLS 1.3 only, from standard libraries. Random values come from the operating system's generator. |
| Tampered downloads | Signed update manifests, Apple notarization, a signed apt repository and build provenance attestations for every release file. |
| Credentials in files or logs | API keys are encrypted with the operating system's protection, apart from other settings. Project passwords are never stored. Release signing keys are kept in GitHub Actions secrets and by the maintainer offline, never in the repository. |
| Vulnerable dependencies | Dependabot alerts and updates for npm and GitHub Actions. Dependencies are pinned in `package-lock.json` and `vcpkg.json`. |

## Evidence

- The unit tests and the engine's C++ tests, run on every push (`.github/workflows/tests.yml`), and the interaction and command-line suites, run with each release ([Development setup](developmentSetup.md)), with their coverage published at [web.konjugate.com/coverage](https://web.konjugate.com/coverage/).
- CodeQL on every push and pull request (`.github/workflows/codeql.yml`).
- Sanitizer builds of the engine (`npm run test:engine:sanitize`) and a differential fuzz test (`npm run test:differentialFuzz`), run by hand.
- The release checks run on every platform before each release (`.github/workflows/release.yml`).
