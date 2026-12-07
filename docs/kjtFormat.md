---
type: Specification
title: KJT container format, version 1
description: Binary container file specification for .kjt files, segment headers, and payload validation.
tags: [kjt, binary, container, format]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KJT container format, version 1

A component file (a subsystem saved on its own, [Subsystems](subsystems.md#component-files)) is an ordinary version 1 project in this container whose payload carries a `component` block, so every reader of `.kjt` reads it.

All integer fields are unsigned and big-endian. Limits are part of the format contract.

| Offset | Size | Meaning |
| --- | ---: | --- |
| 0 | 4 | ASCII magic `KJTF` |
| 4 | 1 | Container version: `1`, or `2` for a file with attachments (below) |
| 5 | 1 | Flags: bit 0 gzip, bit 1 AES-256-GCM |
| 6 | 4 | UTF-8 JSON header length, maximum 65,536 bytes |
| 10 | variable | JSON header |
| following | variable | Encoded payload |

The decoded payload holds a UTF-8 project document, and optionally a second, raw (uncompressed) binary blob concatenated immediately after it -- the embedded simulation result a project was saved with (see [Embedded binary result storage](resultFileFormat.md)). The header always records both section lengths, `modelPayloadLength` and `resultPayloadLength` (the latter `0` when a project has no embedded result), so a reader can split the decoded payload into its two sections without re-parsing either one. The maximum decoded size (both sections combined) is 1 GiB.

For gzip-only files, the header is `{"compression":"gzip","modelPayloadLength":<n>,"resultPayloadLength":<n>}` and the payload is gzip data for the model section followed by `resultPayloadLength` raw bytes for the result section, if any.

**The three model forms.** A model is written in the first of three forms that holds it ([Larger projects](proposals/largerProjects.md), recommendation 9): today's indented JSON in one gzip level-9 member whenever it fits in one JavaScript string; today's format as compact JSON in one gzip level-6 member when indented text would not fit; and, only when compact JSON would not fit either, a chunked model section inside the same version 1 (or 2 with attachments) container. Forms 2 and 3 are in the codec (`src/projectFile.mjs` and `src/browserProjectCodec.mjs`); the app's save and open use them after the IPC slice, so production saves still write form 1 and the app refuses a form-3 file with a clear message saying this version's app cannot open chunked files yet. In the chunked form the model section starts with a gzip member holding a minimal document (`format`, `version`, `requires: ["chunkedModel"]`, empty `nodes` and one sentinel relationship in `edges` referencing node `0`), followed immediately by a single `0x00` byte (which stops released gzip readers at the minimal document so released apps refuse it by the sentinel's name and load nothing), followed by gzip level-6 chunks for the rest of the document's core (`core`, with empty arrays for the chunked fields) and deterministic byte-bounded slices (up to 8 MiB of UTF-8 JSON per chunk in entity order) for `nodes`, `edges`, `relationshipArrays`, `subsystemDefinitions`, and `resultComponents` (`subsystems`, `edgeGroups`, `sharedParameters`, `scenarios`, and the keyed `addonData` object stay in `core`). For unencrypted files, the container header records `modelPreludeLength` (the length of the minimal-document gzip member) and `modelChunks: [{ kind, length, sha256 }]` (`kind` one of the six known kinds, `length` in bytes, `sha256` of the compressed chunk bytes), with `modelPreludeLength + 1 + sum(length) === modelPayloadLength`. For encrypted files, the chunk table (`modelPreludeLength` and `modelChunks`) is kept inside the encrypted model payload after the chunks (followed by its 4-byte big-endian length and the 8-byte trailer `KJTFCHK3`) so the readable container header carries no per-chunk metadata and reveals no more than today's encrypted files. Any future chunk kind beyond the six listed above must also be listed in the prelude's `requires` so readers that predate it refuse the file by name (`projectFile.document.unknownRequirement`) rather than as damaged. When a form-3 file is decoded, its assembled `document.requires` leaves out `chunkedModel` (keeping any other requirements) so re-saving a model that fits form 1 or 2 does not carry a stale `chunkedModel` marker. Both Node (`src/projectFile.mjs`) and the browser codec (`src/browserProjectCodec.mjs`) read and write all three forms without assembling the whole model as one string when chunked, cross-open all three forms with identical documents, and write identical bytes under Node's `CompressionStream` (real Chrome's deflate byte output is checked in the later stage-4 Chrome task).

**The engine's own input.** The file the app writes for its engine to validate, run, fit or hold a session with is never a project a person keeps, so its model is written as it is: flag bit 0 clear and `"compression":"none"` in the header, `modelPayloadLength` bytes of UTF-8 text in place of the gzip data ([Larger projects](proposals/largerProjects.md), recommendation 2). Only the engine reads it, under the same 1 GiB limit; every project file reader, this version's, the web edition's and every released one, refuses it as an unsupported compression, and every project file is written with gzip as before.

For encrypted files, gzip is applied before encryption. The header additionally contains:

- `kdf`: scrypt with a 16-byte Base64 salt, cost 2^14 through 2^18, block size 8, parallelization 1 through 4, and a 32-byte derived key.
- `cipher`: AES-256-GCM with a 12-byte Base64 IV and 16-byte Base64 authentication tag.
- `publicNotice`: optional, at most 300 characters of text the owner chose to show before the file is unlocked (for example who to ask for the password). It is the only part of the project's ownership details kept outside the encrypted payload, it is never written to an unencrypted file, and being in the header it is not covered by the authentication tag, so it is a notice and not a guarantee. See [Project document schema](projectSchema.md).

**Attachments (version 2).** A project may keep files of its own after its results: an imported FMU's archive above all, so a project shared with another computer runs there ([The FMU round trip](proposals/fmuImportWorkflow.md), stage 8). The header lists them as `attachments: [{ kind, name, length, sha256 }]` (`kind` `"fmu"`, `name` the file's name to show, `length` in bytes, `sha256` its SHA-256 in hexadecimal, which the project's document refers to it by), and the payload holds their bytes, raw, after the model section and every result section, in that order; the section lengths must add up to the payload. A reader checks each attachment against its SHA-256 and refuses a file whose attachment does not match (`CORRUPT_PAYLOAD`). Encrypted, the attachments are inside the encryption. A file is written as version 2 only when it has an attachment, so every other file is version 1, byte for byte as before, and a Konjugate that predates attachments refuses a file that needs them by its version ("Konjugate project version 2 is not supported."). The engine is never given a version 2 file: the app installs the FMUs a project keeps in its library when it opens the project, and hands the engine the model alone.

`.kjt` is the only supported project-file format. Readers reject every other extension and any `.kjt` file without a valid versioned `KJTF` container.
