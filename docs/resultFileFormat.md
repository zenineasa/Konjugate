---
type: Specification
title: Embedded binary result storage
description: Format specification for storing simulation time-series arrays as an authenticated binary segment inside .kjt files.
tags: [results, binary, storage, format]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Embedded binary result storage

`.kjt` is Konjugate's only user-facing project and simulation format. A project may contain only its editable model or may additionally contain the current immutable simulation result. Simulation arrays are stored as an optional binary segment inside the authenticated KJT payload; they are never converted to JSON.

The internal indexed result segment begins with the four bytes `KJR\x02`, followed by a four-byte unsigned big-endian header length and one serialized `ResultFile` header from `protocol/engineProtocol.proto`. This magic identifies an implementation section, not a supported standalone file type. The header contains metadata, the stable state table, restart checkpoints and any during-run numerical-stability-monitor findings (`repeated StabilityFindingReport stability_findings`, each carrying the flagged node/state id, a code, a message and the simulation time it fired at) -- but no sample values.

The header is followed by independently framed `SampleBatch` messages containing at most 4,096 samples. Each frame begins with a four-byte unsigned big-endian payload length. After the final batch, a serialized `ResultIndex`, its four-byte length and the footer magic `KJIX` complete the file. Index entries record each frame's absolute offset, payload length, sample count and inclusive time bounds. Readers validate that indexed frames are contiguous, within the file and dimensionally consistent before accepting the result.

Each `SampleBatch` contains packed IEEE-754 timestamps and values in sample-major state-table order. A result written since parts were recorded also has, in its header, a `part_table` (field 8): one `PartDescriptor` per recorded part, the id of a node's own term or of a relationship, the state it lands on, and whether it is a two-way relationship's negated term at its far end; and in each batch `part_count` and `part_values` (fields 4 and 5), each part's value at each sample, sample-major in the table's order, worked out from that sample's states and the parameters as they stood then, NaN where it could not be. Only parts written as equations are recorded (working a program out again would run it again). The result version stays 2: a reader that does not know these fields skips them, and a result written before them simply has none. Each checkpoint stores its UUID, time, solver identity and one packed state vector in the same order. State IDs are therefore recorded once rather than repeated for every numerical value or batch.

Execution, dependency, partition and lifecycle metadata remains a UTF-8 JSON field during this migration slice. It does not contain sample or checkpoint arrays. A later protocol revision can replace that field with typed messages without changing the packed numerical layout.

Live samples use the same `SampleBatch` layout over the framed stdout event stream. The engine aggregates samples available between result publications into a representative batch of at most 256 samples, retaining both time boundaries. This live projection does not alter the complete samples written to internal result storage. Live snapshots contain metadata but do not repeatedly rewrite accumulated numerical history; stopped and completed snapshots of a version 2 result contain the complete packed samples and checkpoints. Electron retains only the latest streamed batch for live presentation instead of repeatedly cloning a growing history. It validates dimensions before reconstructing the current renderer-facing result view.

Electron's main process owns the completed result and does not transfer its complete nested sample graph to the renderer. It retains an open read-only handle to temporary internal result storage, keeps only the header's metadata, where each checkpoint is and when it was taken, and the index resident, and reads indexed batch byte ranges on demand. A checkpoint is read from the header, one at a time, when a fork asks for it; only the last, which a run is extended from, is held. The renderer receives a time-preserving playback projection bounded by both sample count and scalar value count. A plot of more samples than it has points is drawn from the lowest and highest of each stretch of them, so a spike of one sample is drawn however long the run ([signalEnvelope.mjs](../src/signalEnvelope.mjs)); only its signals' numbers are gone through, never samples built for it. Numbers read from result files are kept, packed, in one least-recently-used cache for the whole app, of 256 MB or an eighth of the computer's memory ([columnCache.mjs](../src/columnCache.mjs)), so adjacent playback frames and plots reuse them. Either version's file is opened by [resultFile.mjs](../src/resultFile.mjs) and answers the same calls. Closing results or shutting down lets go of what the cache has of them, closes the handle and then deletes the owned temporary job directory. This keeps playback and plots responsive without weakening the authoritative embedded data.

When results exist, Save offers **Model only** and **Model and results**. Both choices produce a `.kjt`. The second choice embeds the exact result segment alongside the locked producing model, and encryption authenticates both sections together. Opening such a project restores Results mode and its indexed on-demand playback session. Closing Results mode explicitly removes the samples and restart checkpoint from the current session and unlocks model editing; a saved copy containing results can restore them later.

Completed-result playback follows a wall-clock playhead rather than creating one timer for every stored sample. Numeric playback rates are literal: 1× advances one simulated second per wall-clock second. When a result completes, the UI selects 1× for durations through 300 seconds, 2× through 600 seconds, 5× through 1,800 seconds and 10× for longer results. Automatic selection is therefore never below 1× or above 10×. This presentation control remains independent from engine pacing.

The bounded renderer projection does not limit active playback cadence. While playing, the renderer advances its wall-clock playhead at a preferred 10 frames per second and requests the nearest exact full-resolution stored sample from the main process. The playhead remains time-driven, so faster rates naturally skip recorded samples instead of slowing playback to render every value. Visible state updates are limited by this presentation cadence, the configured output interval and IPC response time; no interpolated numerical values are invented.

## Version 3: written as it grows

A run whose configuration says `resultVersion: 3` writes its result a part at a time while it runs ([Results written as they grow](proposals/growingResults.md)). A run started in the desktop app's window is written so, and read from its file while it is open ([growingResultReader.mjs](../src/growingResultReader.mjs)). A saved project keeps version 2, above, which an older Konjugate opens too: the engine turns one into the other (`konjugateEngine convert <result> --output <result>`), exactly, but for the checkpoints' uuids. The command line, launcher add-ons, tuning, the stability check and the web edition write version 2.

The file is the four bytes `KJR\x03`, then frames, never changed once written. A frame is twelve bytes (its kind, three zero bytes, its payload's length and a CRC-32 of those eight bytes and the payload, the last two as little-endian 32-bit numbers) and its payload. All numbers in it are little-endian.

| Kind | Payload |
|---|---|
| `H`, first and once | `ResultRunHeader`: the state table, the part table, the run's uuid and its method |
| `B`, a whole block; `T`, a part of one | The first sample's number (64 bits), the count, the columns, how many samples have no checkpoint and a zero (32 bits each); those samples' places in the block (32 bits each, with a zero more if their number is odd); then, as doubles, the times, and each state's values together, then each part's |
| `C` | `ResultCheckpointExtras`: what checkpoints need besides their samples' values |
| `S` | The first group's number (64 bits), the groups, the columns, the level and a zero (32 bits each); then, as doubles, the groups' start times, their end times, and each column's lowest values and highest values. A group of level *n* is 16ⁿ samples; a value that is not a number is passed over where there is one that is |
| `N` | `ResultFile` without checkpoints or tables: the metadata, findings and changes. The last one is the run's |
| `I` | `ResultFrameIndex`: the frames since the index before it, and where that is |

A block is 4,096 samples, or the power of two that keeps it within 1 MB. What has not been written for a second is written as a part, and a block or a part takes the place of those before it that it covers. Every sample has a checkpoint but those a block names, so a checkpoint is its sample's values with its extra, when it has one. The newest sample is written when the next one comes, since a change made while the run is held may still revise it.

A finished file ends with the place of its last index (64 bits) and `KJIX`. One without them is still growing, or was left by an engine that ended without warning: it is read up to its last whole frame, the last index on the way saying where those before it are. What is shown of a run while it goes is in a file of its own beside it (`.live`), a version 2 result without samples.

## Components a result ran with

A run records which version of every component its model used ([Subsystems](subsystems.md#components)): for each component definition its instances use, its name, the sha256 of its document as the run had it, how many instances use it, and, for a linked component, where it came from (`{ kind: "file", fileName, sha256 }` or `{ kind: "library", templateId, sha256 }`, the version of the file or library entry the definition was taken from). So a result can always be told apart from one made before a component was updated, and the branch it belongs to names them in its tooltip. The record is kept beside the result, not inside the result segment: a project saved with its results carries it as `resultComponents` in its JSON payload, an array of `{ branchUuid?, components }` (one entry without `branchUuid` for a single result, one per branch for a tree, matching `resultSections`), and opening the project gives each result its record back. A project saved without its results does not write it.

There is intentionally no user-facing standalone result-file workflow yet, in beta.
