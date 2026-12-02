---
type: Architecture
title: Protobuf architecture
description: Design for migrating high-frequency IPC boundaries between the Electron host and C++ engine to Protobuf.
tags: [protobuf, ipc, engine, architecture]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Protobuf architecture

Konjugate is migrating performance-sensitive native-engine boundaries from JSON to versioned Protobuf messages. JSON remains appropriate for infrequent human-facing configuration and external AI-provider APIs; it is not the live simulation transport.

The first protocol version is defined using Protobuf Edition 2024 in `protocol/engineProtocol.proto`. The C++ engine uses generated Protobuf bindings. Electron now uses two different decode strategies, not one: one-shot report messages (`ValidationReport`, `InferenceReport`, `FittingReport`, `InspectionReport`) go through `protobufjs` and a `pbjs`-generated static module (`scripts/generateReportProtocol.mjs` produces `src/generated/reportMessages.mjs`; `src/reportProtocol.mjs` just calls `.decode()`/`.toObject()` against it, fully generic over the message shape). The live/streaming messages (`ResultFile`, `EngineEvent`, `EngineCommand`) still go through `src/engineProtocol.mjs`'s own hand-rolled minimal wire-format decoder, kept from the initial vertical slice specifically for those message shapes -- avoiding a second runtime dependency was the original reason, but that reasoning no longer applies project-wide now that `protobufjs` is already a real dependency for the report messages; a future cleanup could migrate `engineProtocol.mjs` onto the same generated module instead of maintaining two decode strategies. Edition 2024 requires a Protobuf toolchain that supports editions; the repository's pinned vcpkg dependency and development setup provide that toolchain.

Protocol messages have grown beyond the live/result path since this document was first written: `ValidationIssueReport`'s `IssueLocationReport`/`IssueAttributedParameterReport` carry structured, precise navigation targets for a validation warning (see `engine/src/modelValidator.cpp`'s `numericsPotentiallyUnstable` warning for the producer, and `navigateToValidationIssue` in `src/renderer/renderer.mjs` for the consumer), and `ResultFile.stability_findings` (a `repeated StabilityFindingReport`) carries during-run stability-monitor findings alongside the samples/checkpoints described below -- see [Embedded binary result storage](resultFileFormat.md). A validation issue, a stability finding and a run's failure carry, beside their English message, the values it puts into its sentence as `repeated MessageArgument` (a name, and a number or a text; a part of the model by its kind and id), so the app says them in the person's language while the engine stays English ([Engine messages](proposals/i18n.md#engine-messages)); `engine/include/messageArguments.hpp` gives the conventions every code follows.

## Live framing

When Electron launches a run it requests `--event-stream protobuf`. The engine writes events to stdout as a four-byte unsigned big-endian payload length followed by one serialized `EngineEvent`. stderr remains text diagnostics. A run or session that stops on an error sends a last `runFailure` event (its code, its English message and its arguments; an empty code for an error that has none) before it writes `ENGINE_FAILURE: message` on stderr, so an app that does not know the event reads stderr as before. Files remain responsible for durable results and recovery while the migration is incomplete.

Electron also requests `--control-stream protobuf` and writes length-prefixed `EngineCommand` messages to the engine's stdin. Commands carry protocol version 1, a strictly increasing sequence number and one of `SetPacing`, `SetRunState`, `SetParameterValue` or `ScheduleParameterValue` (a step, ramp, pulse, piecewise or waveform schedule; see [Result exploration](resultExploration.md#parameter-interventions)). The engine rejects malformed, oversized, unsupported and out-of-order frames. It queues valid commands immediately, then applies them only at the existing synchronization-boundary control checks. Transport latency therefore improves without changing numerical timesteps or deterministic solver ordering.

The engine publishes a stable state table once. Sample batches subsequently contain packed timestamps and packed double values in sample-major state-table order. Numeric state IDs are therefore not repeated for every value. The binary result segment embedded in `.kjt` uses the same packed columnar representation for samples and checkpoint state vectors. See [Embedded binary result storage](resultFileFormat.md).

Run `npm run benchmark:protocol` to compare the implemented live-sample wire shape with the previous newline-delimited JSON records. The benchmark reports bytes only; end-to-end CPU and memory measurements can now cover the binary checkpoint and result path as well as the live stream.

Protocol messages carry an explicit protocol version, frames are size-limited and order-sensitive collections use repeated fields rather than maps. IEEE-754 doubles are transferred without decimal conversion. These choices preserve deterministic state association and exact numerical values.

The engine compatibility suite compares the raw IEEE-754 bit patterns received in live Protobuf samples with the corresponding durable engine-result values. Solver regression tolerances remain separate and are not weakened to accommodate transport.

Closed native control values such as execution backend, backend-selection reason, pacing mode and run state are parsed from current JSON strings once and represented as strong enums thereafter. Compiled expression symbols and parameter bindings use stable integer slots. Execution-plan compilation also maps persistent state IDs to dense global snapshot slots and compact node-local slots. Each contribution therefore evaluates from contiguous double vectors without state, symbol or parameter hash-map lookups during node substeps. Persistent model identities remain positive JSON-safe integers and state-table IDs use Protobuf `uint64`.

## Migration sequence

1. Completed: measure and deploy framed live sample batches.
2. Completed: move live pacing, parameter and lifecycle commands to framed stdin messages.
3. Completed: define an embedded binary result segment containing packed samples and checkpoints.
4. Define the integer-ID-backed project and typed equation schemas, then introduce a Protobuf payload in the `.kjt` container.
5. Remove Boost.PropertyTree model ingestion and obsolete JSON protocol code after numerical and cross-language regression coverage is complete.
