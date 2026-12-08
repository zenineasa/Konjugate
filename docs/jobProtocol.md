---
type: Architecture
title: Engine job protocol
description: Live Protobuf streaming and event architecture replacing legacy file-based engine status protocols.
tags: [engine, protocol, protobuf, streaming]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Engine job protocol

**This document previously described a file-based status/cancellation protocol (`status.json`, `cancel.request`, `diagnostics.json`) that no longer exists.** It's been replaced by the live protobuf control/event stream described here and in [Protobuf architecture](protobufArchitecture.md); nothing in the current codebase reads or writes those three file names (confirmed by search — see `src/engineAdapter.mjs` for the real mechanism).

Each execution (`startEngineRun` in `src/engineAdapter.mjs`, as well as validation, fitting, gradient checks, and live sessions) uses a private temp directory holding only the static input/output files:

```text
konjugateRun-<random>/
├── input.kjt
├── runConfiguration.json
└── simulationResult.bin
```

`input.kjt` is written by `encodeEngineInput` (`src/projectFile.mjs`) with `"compression": "none"` — either a single raw UTF-8 JSON document or, when exceeding `formLimits` / given pre-chunked `{ core, chunks }`, uncompressed `modelChunks` (`[{ kind, length }]`) concatenated without gzip or per-chunk hashes (see [KJT container format](kjtFormat.md)). Everything else — lifecycle, progress, cancellation, diagnostics — is live, not file-polled-on-disk-by-name:

- **The engine subprocess is spawned with `--control-stream protobuf`** (and `--event-stream protobuf` when a live consumer is attached). Sample data streams out over the child's **stdout** as framed protobuf `EngineEvent` messages (`FramedEngineEventDecoder`), decoded incrementally as they arrive — not read back from a file.
- **Cancellation and pacing changes are sent as commands over the child's stdin**, framed protobuf `EngineCommand` messages (e.g. `sendCommand({ type: 'setRunState', state: 'stopped' })`), not by creating a `cancel.request` file.
- **A command can be held until a simulation time.** A run keeps a command whose `apply_at` is later than the time it has reached, and carries it out at the first step at or after that time, as if it had arrived then (held commands in the order they arrived). Sending a run's recorded parameter changes back with their recorded times repeats them at the same steps ([Steering by hand](resultExploration.md#steering-by-hand)). The capabilities report `heldCommands: true` when the engine does this.
- **Lifecycle state** (`running`/`paused`/`completed`/`stopped`) is read from the `metadata_json` field embedded in `simulationResult.bin` itself — the engine writes this file incrementally during a live run, and the adapter polls and decodes it (`decodeResultFile`) every 100ms for as long as a consumer is attached, rather than maintaining a separate `status.json`. See [Result file format](resultFileFormat.md) for the embedded metadata field's shape.
- **Diagnostics** are captured directly from the child process's **stderr** stream into memory (`src/engineAdapter.mjs`), not written to a `diagnostics.json` file.

A job UUID is still generated (`randomUUID()`) and used as the in-app key for tracking a live run (`activeEngineJobs` in `src/main.mjs`), but it names an in-memory map entry, not the temp directory — the directory itself is an anonymous `mkdtemp` path, removed (`rm -rf`) once the run completes and its result has been consumed.

See [Protobuf architecture](protobufArchitecture.md) for the wire-level message shapes and the migration history that replaced the old file-based mechanism, and [Result file format](resultFileFormat.md) for what `simulationResult.bin` actually contains.
