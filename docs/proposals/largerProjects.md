---
type: Proposal
title: Larger projects
description: Accepted 6 December 2026 (all twenty-one recommendations). Opening, saving, editing and running much larger models and their results -- a 1,000-neuron all-to-all network of 499,500 relationships first -- under a hard rule of backwards compatibility; every place the whole model or a whole result is held as one piece mapped and measured; relationship arrays (one definition, many members) as the main answer, a file written in today's format whenever today's format can hold it and otherwise behind a requires marker and a sentinel every released app refuses by name, results decoded lazily into typed arrays, no protobuf model format, and a staged plan with the tests that prove each stage
tags: [proposals, project-file, kjt, kjr, results, engine, renderer, memory, performance, web, edge-groups, compatibility]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Larger projects

**Status: accepted 6 December 2026, all twenty-one [recommendations](#recommendations) as written; nothing is built yet, and stage 0 of the [staged plan](#staged-plan) is under way.** Proposed the same day. It builds on [Relationship groups](../edgeGroups.md) (a shared definition over a set of member nodes, today expanded into ordinary relationships before it is saved), the [KJT container format](../kjtFormat.md), [Embedded binary result storage](../resultFileFormat.md), the [Protobuf architecture](../protobufArchitecture.md) (whose migration step 4, a protobuf payload in the `.kjt`, this proposal recommends against), [Results written as they grow](growingResults.md) and the [Web edition](webEdition.md). The recommendations at the end are numbered so they can be accepted one at a time.

## The hard rule: backwards compatibility

Everything proposed here must meet these five conditions. An option that cannot is reworked or rejected below, and the section [How each recommendation keeps the rule](#how-each-recommendation-keeps-the-rule) shows, recommendation by recommendation, how it is met and what proves it.

1. **Every existing `.kjt` opens and runs bit for bit, forever:** every container version, with kept FMUs, result branches, encryption and ownership details where present; and every existing result plays and continues as it does today.
2. **A model that does not need a new capability is saved in today's format,** byte for byte as today's version saves it, so older versions keep opening the files ordinary users make. Only a model that needs it (too large for today's format, or using the compact repeated form) is written in a new form.
3. **Such a file carries a `requires` marker,** and every older version refuses it by name with a clear message: never a crash, never a silent loss of data.
4. **No migration is forced:** opening and saving an old file never changes its form unless the person uses the new capability.
5. **The same holds for the engine's command line, the headless `--cli`, the web edition, code and FMU export, and the example digests.**

What a released version can do is fixed by its code, so the third condition is met by choosing what a new file looks like to a released reader, measured against the readers v1.4.15 shipped (kept in `tests/fixtures/olderVersions`) and the 2.x releases' code: released app windows, 1.x and 2.x, refuse such a file by name when it is opened (see [The sentinel](#the-sentinel)). Released engines and the headless `--cli`, run directly on such a file, refuse it as invalid and never run it, but cannot name the feature; this proposal says so where it applies rather than claim otherwise.

## The problem

A 1,000-neuron network with every pair coupled has 499,500 relationships, and Konjugate cannot hold it. The app writes a project as JSON indented by four spaces (`projectFileContent` in `src/renderer/renderer.mjs`), which measures **5.0 KB per relationship** for a pulse-coupled relationship with two resets (1.55 KB compact): 2.5 GB of text for the network. A JavaScript string holds at most **536,870,888 characters** (V8's limit, measured here in Node 24.19.0 and in the app's Electron 45.6; Chrome has the same V8 limit). `src/projectFile.mjs` opens a `.kjt` by gunzipping the whole model into one buffer (`maxOutputLength` 1 GiB), turning it into one string and `JSON.parse`-ing it, and saves with one `JSON.stringify`. So today's ceiling for opening or saving is about **107,000 such relationships**, an all-to-all network of about 460 nodes. Gzip at level 9 shrinks the indented text about 79 times, so the file at that ceiling is only **6.8 MB**: a modest `.kjt` can already be one Konjugate cannot open, and it says "The project payload is damaged", which is wrong.

The string is only the first wall. The same measurements show three more, each lower than the string limit for an 8 GB Mac: the engine holds a model as a Boost property tree at **25.9 KB per relationship**, the canvas spends **13.3 KB per relationship** before the GPU, and every edit re-validates the whole model through a level-9 gzip, a temporary file and a fresh engine process, which already takes about 9 s at 20,000 relationships. And results are worse than models: a 40-period run of 40 fireflies, whose engine peaked at 108 MB, decodes in Node to **718 MB**, 41 times its file, almost all of it checkpoints whose solver state is held as strings built one character at a time. A design that only splits the file into pieces would move the failure from "cannot open" to "opens, then swaps and crashes". What follows maps each place the whole model or result is held as one piece, measures what it costs, and then weighs the options.

## How this was measured

On this Mac (Apple silicon, 8 GB, shared with another worker running heavy jobs, so `memory_pressure` was watched and every process kept below 1 GB): Node 24.19.0; a Release engine built from this tree; networks made by the Firefly Synchrony generator (`fireflySynchronyProject({ count })` in `scripts/generateFireflySynchronyExample.mjs`), every pair of N fireflies coupled by one relationship with two resets, 113 JSON values per relationship, at N = 50, 100, 200 and 300 (1,225 to 44,850 relationships) for models, and N = 20 and 40 run for 40 periods (27.7 s, a sample every 0.05 s, Dormand–Prince) for results. Times are the best of five at N = 100, the least disturbed by the other worker; the N = 300 run was taken under memory pressure and only its sizes are used. Engine memory is the peak resident size from `/usr/bin/time -l`; the property tree's own share was isolated with a small program that parses the same JSON with the engine's parser call and reads the allocator's live bytes (`mstats`) before and after. The canvas's share was measured by building the same three.js objects `createRelationship` builds, in Node, without a GPU. Decoded results were measured as V8 heap after `decodeResultFile` with garbage collected before and after. Electron's own limits were read from its runtime in Node mode (`ELECTRON_RUN_AS_NODE`). What released readers do with a new file was tried on the v1.4.15 readers in `tests/fixtures/olderVersions` and read from the 2.x releases' code. Nothing here drove the app.

### Sizes

| Per relationship (pulse coupling, two resets) | Measured |
| --- | ---: |
| JSON as the app saves it (indented by 4) | 5,001–5,018 bytes |
| JSON compact | 1,550–1,567 bytes |
| In the `.kjt` (gzip level 9 of the indented text, ratio 75–80) | 63 bytes |
| As a member of an array: `[id, source node, target node]` | 16–18 bytes |
| As a member of an array whose pattern is "every pair of these nodes" | 0 bytes (the pattern is stored once) |

| Whole network | 460 nodes (today's ceiling) | 1,000 nodes |
| --- | ---: | ---: |
| Relationships | ~107,000 | 499,500 |
| Indented JSON | ~537 MB, the string limit | 2.5 GB, 4.7 times the limit |
| Compact JSON | ~167 MB | 0.78 GB, 1.5 times the limit |
| `.kjt` | ~6.8 MB | ~32 MB |
| As one relationship array | -- | 4.2 MB of JSON (measured), almost all of it the 1,000 nodes |

### Time per relationship

| Step (best of five, N = 100) | µs per relationship | 499,500 relationships |
| --- | ---: | ---: |
| `JSON.stringify`, indented / compact | 21.8 / 12.3 | 11 s / 6 s |
| `JSON.parse`, indented / compact | 21.6 / 13.9 | 11 s / 7 s |
| gzip level 9 (today), ratio 78 | 186 | 93 s |
| gzip level 6, ratio 53 | 38 | 19 s |
| gzip level 1, ratio 25 | 11 | 5.6 s |
| gunzip | 3–6 | 2–3 s |

Gzip at level 9 is the largest single cost of a save, and it is paid on every validation too, since validation writes a `.kjt` for the engine. Measured once stage 0 was built: the engine's input is compact JSON, which level 9 compresses far faster than indented text, 211 ms for the 19,900 relationships of the 200-node network against 74 ms written as it is, so leaving it out saves about 7 µs a relationship, some 3.4 s at 499,500, not the 93 s the indented figure gave.

### Memory per relationship

| Where | Measured | 499,500 relationships |
| --- | ---: | ---: |
| The parsed document as JavaScript objects (V8 heap) | 3.3–3.5 KB | 1.7 GB |
| The canvas: a `THREE.Line` with its own 43-point geometry, material and curve, and a cone marker with its own geometry and material | 8.2 KB heap + 5.1 KB typed arrays | 6.6 GB, and 999,000 draw calls |
| The engine's Boost property tree of the document (~229 bytes per JSON value) | 25.9 KB | 12.9 GB |
| The engine's run beyond validation (compiled plan, run state; peak minus validate peak) | ~10.7 KB | ~5.3 GB |

| Engine (Release build), whole process | 1,225 relationships | 4,950 | 19,900 |
| --- | ---: | ---: | ---: |
| `validate`: peak memory, time | 54 MB, 1.5 s | 159 MB, 3.4 s | 572 MB, 8.9 s |
| `run`, 1 s of Dormand–Prince with crossings: peak memory, time | 69 MB, 40 s | 220 MB, 46 s | 784 MB, 133 s |

The engine's validation is almost all property tree (490 of 572 MB at 19,900 relationships). The run times are dominated by event location on all-to-all crossings and were taken under load; they say that running the 1,000-neuron network is a second problem after holding it (see [Running it](#running-it)).

### Results

| 40 periods, 555 samples | 20 fireflies (190 relationships) | 40 fireflies (780 relationships) |
| --- | ---: | ---: |
| Engine's peak memory during the run | 34 MB | 108 MB |
| Result file | 4.5 MB | 17.4 MB |
| of which samples (times, states, parts) | 0.17 MB | 0.34 MB |
| Checkpoints | 555, one per sample | 555, one per sample |
| Solver state per checkpoint (switching functions' overshoots and latches, the reset event list) | 7,845 bytes, 41 a relationship | 31,647 bytes, 41 a relationship |
| Decoded by `decodeResultFile`, every checkpoint (the default) | 179 MB, 40 times the file | 718 MB, 41 times the file |
| Decoded, last checkpoint only | 1.4 MB | 3.1 MB |
| Heap per stored 8-byte sample value (`{ stateId, value }` objects) | 65 bytes | 73 bytes |
| Heap per decoded checkpoint | 328 KB | 1,319 KB |

The checkpoints are the result's weight, in the file and far more once decoded. Each checkpoint's solver state is turned into base64 by `encodeBase64` (`src/engineProtocol.mjs`), which appends one character at a time; V8 keeps such a string as a rope of tiny pieces until something flattens it, about 32 bytes of heap per character. Measured on its own, the 31,647-byte solver state takes **1,318 KB** as built and **41 KB** as the same string flattened or made by `Buffer.toString('base64')`: the decoded result's 1,319 KB per checkpoint is that rope. Carried on to 100 fireflies (4,950 relationships, about 200 KB of solver state per checkpoint), 555 checkpoints decode to about 4.6 GB, the order of the 8 GB seen decoding such a result elsewhere. Carried on to the 1,000-neuron network as ordinary relationships, a checkpoint's solver state is about 20 MB and 555 of them an 11 GB file, so results need the same structural answer as models.

## Where the whole model is held as one piece

Each row is a place that holds or writes the entire model at once, what grows with the model, and the ceiling it meets first.

| Place | What it does today | Grows with | First ceiling |
| --- | --- | --- | --- |
| Open, desktop (`decodeProjectBundle`, `src/projectFile.mjs`; `decodeProjectForRenderer`, `src/main.mjs`) | Reads the file into one buffer, decrypts the whole payload (one AES-256-GCM tag), gunzips the model into one buffer (≤ 1 GiB), makes one string, then `JSON.parse`s it once only to check it and sends the string to the renderer, which parses it again | Text size | The string limit: ~107,000 relationships indented; reported as "payload damaged" |
| Save, desktop (`projectSave`, `src/main.mjs`) | The renderer stringifies the whole document (indented), sends it over IPC; main parses it for kept FMUs, gzips it at level 9, decodes the bytes again and compares the whole string to verify | Text size, gzip time | The string limit at `JSON.stringify` (a `RangeError`), and ~5 s of gzip per 25,000 relationships |
| Container versions, kept FMUs, branches | Version 1; version 2 (not yet in any release) only when attachments are kept. Results (one or many branches) and attachments follow the model section as raw bytes and are not strings; the header (≤ 64 KiB) lists their lengths | Results with samples × states (and parts and checkpoints, below) | Memory, not strings |
| Encryption | scrypt then one AES-256-GCM pass over the whole payload, one tag; the plaintext is a `Buffer` (Node allows 2^53 − 1 bytes) | Payload size | Memory: the ciphertext and plaintext are both held |
| Engine handoff (`src/engineAdapter.mjs`, `src/engineSession.mjs`) | Every validate, run, fit, convergence check and live session: `resolveInstalledPlugins` and `resolveInstalledFmus` each `JSON.parse` the content (and stringify it again if they change it), `encodeProjectFile` gzips it at level 9 into a temporary `.kjt`, run also parses it twice more; the engine reads the file into one vector, inflates it into one `std::string` (≤ 1 GiB) and builds one property tree of the whole document (`engine/src/main.cpp`), which `fit` copies into its problem | Text, then tree | The tree: 25.9 KB per relationship, ~300,000 relationships in 8 GB before anything else |
| Engine container reader (`engine/src/projectContainer.cpp`) | Accepts container version 1 only and one model section, inflating the first gzip member; the app always hands it a fresh version 1 file | -- | -- |
| Protobuf | Only the live control and event streams, reports and KJR results; the model never travels as protobuf | -- | -- |
| Validation on every edit (`scheduleEngineValidation`) | After each change: `serializeProjectDocument()`, `applyRootPortSignals`, `executionProjectDocument` (a copy), `stripEdgeGroups` (a `structuredClone`), `JSON.stringify`, IPC, then the engine handoff above | Everything above, per edit | Seconds per edit from ~20,000 relationships (8.9 s of engine alone) |
| Renderer state | The model as JavaScript objects, plus a three.js line, material, curve and cone per relationship, each its own draw call | Objects, meshes | Electron 45.6's V8 heap is capped at 4,192 MB (measured; `--max-old-space-size=8192` does not raise it, as V8's pointer compression keeps the heap in 4 GB); document plus canvas reach it near 250,000 relationships, far less with copies |
| Whole-document copies in the renderer | `serializeProjectDocument()` is called from about 80 places (validation, run, assistant summaries, tutorials, export, tuning, twin outline); several compare `JSON.stringify(serializeProjectDocument())` with a kept string to tell whether an example or tutorial is untouched | One full copy (and often a string) each | Each copy is another 3.3 KB per relationship |
| Undo and Redo (`documentController.mjs`) | Commands hold their own before and after, so most steps are small; but `applyDocumentChange` (components, pasting, assistant proposals, FMU replacement) keeps the whole document before and after, and `sameJson` stringifies both | Whole document per such step, kept in history | 2 × 1.7 GB per step at 499,500 relationships |
| Web autosave (`webShims/projectFiles.mjs`, `flushAutosave`) | 600 ms after each change: serializes, builds the file text, compares `details + content` with the last kept string, encodes and writes the whole thing to IndexedDB | Text per edit | The string limit, and a full encode per pause in typing |
| Web edition engine (`src/webEngineAdapter.mjs`) | Encodes a `.kjt` into Emscripten's in-memory file system, then the same engine parse in wasm, `MAXIMUM_MEMORY=1GB` (`engine/CMakeLists.txt`) | Tree in wasm memory | ~35,000 relationships before the tree alone fills 1 GB |
| CLI and headless (`--cli run`, `src/main.mjs`; [FMU projects from the command line](cliFmuProjects.md)) | Decodes the whole bundle, runs, re-encodes the project with the result | Same as open and save | Same as open and save |
| Live engine session and twin | The session is given the `.kjt` once; live changes are small protobuf commands; the twin window is sent `twinOutline(serializeProjectDocument())` | Nodes and states | Not a ceiling of its own |
| Code and FMU export (`src/codeExport.mjs`, `src/fmiCodeGen.mjs`) | Emits code per node and per relationship from one document | Generated source per relationship | Source of hundreds of MB that no compiler will take in reasonable time |
| Assistant | Summarises the whole document for the model's prompt | Document | The model's context, long before memory |
| Example digests (`tests/engine/exampleDigests.mjs`) | Decodes each example, flattens subsystems and groups, runs it, decodes the whole result and hashes every sample | -- | The gate that proves a change keeps old models' numbers |

## Where a whole result is held as one piece

| Place | What it does today | Grows with | First ceiling |
| --- | --- | --- | --- |
| The engine's result (`resultWriter.cpp`; KJR 2, and KJR 3 for interactive runs) | Packed sample batches (times, states, parts), and a checkpoint at every sample with the state vector and the method's solver state | Samples × (states + parts) and samples × (states + solver state) | Checkpoints: 41 bytes per relationship with crossings, per sample |
| Parts | Every relationship written as an equation records its part's value at every sample (`part_table`) | Relationships × samples | 4 MB per sample at 499,500 equation relationships |
| Interactive run, desktop (`startEngineRun`, `src/engineAdapter.mjs`) | While the run goes, the `.live` snapshot is decoded again on every poll by `decodeResultFile` with `checkpoints` defaulting to `'all'` and up to 4,000 samples, then `structuredClone`d to the window | Checkpoints, per poll | Every checkpoint decoded as a rope, per poll |
| Opened and embedded results, desktop (`openResult`: `src/indexedResultReader.mjs`, `src/growingResultReader.mjs`) | Lazy: the last checkpoint only, any other read when asked for, samples by column through a 64 MB `ColumnCache`, up to a playback limit | What is asked for | Already bounded |
| Headless `--cli run`, convergence checks, post-run stability diagnostics | `decodeResultFile` of the whole result, every checkpoint | Whole result | The checkpoints' ropes |
| Web edition: final run result, embedded results (`webEngineLiveRunWorker.mjs`, `webEngineAdapter.mjs`, `webShims/projectFiles.mjs`) | `decodeResultFile` of the whole result, every checkpoint, kept per job (`webEngineLiveShim.mjs`) | Whole result | The browser tab's memory |
| Renderer | Samples as arrays of `{ time, states: [{ stateId, value }], parts }`; Compare with original keeps a `structuredClone` of them | Samples × states | 65–73 bytes per value, 8 to 9 times the stored 8 |
| Example digests, 47 engine test files, `scripts/fmiExamples.mjs`, `scripts/generateTankCalibrationExample.mjs` | `decodeResultFile` of the whole result, every checkpoint | Whole result | The checkpoints' ropes |

Four things stand out. First, the model file is not the binding limit for long: the engine's tree and the canvas are, far below the string limit in an 8 GB machine. Second, the per-edit validation path is the first practical wall, and it pays a level-9 gzip and two to four parses for a temporary file nobody keeps. Third, a large model is almost always large because the same relationship is repeated: a population, a lattice, a mesh, a network; Konjugate already has a notion of that, relationship groups, and throws it away before saving. Fourth, decoded results are dominated by one inefficiency (checkpoint strings built a character at a time, decoded whether wanted or not), which costs nothing in compatibility to fix.

## What a relationship group already is

A [relationship group](../edgeGroups.md) owns one shared definition (an equation or a program, and parameters) and a live list of member nodes; members may not diverge, and a member is detached to be changed alone. But the group is expanded into one full relationship per ordered pair when it is made, every member is saved as an ordinary relationship carrying a `groupId`, and `stripEdgeGroups` removes the group before the engine sees the model. So a 1,000-node group is 999,000 relationships in the file, the renderer, the canvas and the engine: the structure that would make the model small is known and not used. Groups also make every pair two directed relationships, while a pulse coupling such as the fireflies' is one relationship per unordered pair with a reset at each end.

## What a released version does with a file it does not understand

The design rests on five facts, each checked:

- **Released apps keep only the top-level fields they know.** `serializeProjectDocument` builds the document field by field, so a released app that opened a model with a new top-level field (an array) would show the model without it and drop it at the next save. Entity-level fields it does not know are kept, but that does not help a field at the top.
- **Released apps do not check `requires`;** released engines from 2.0.0 on do, when they compile a run (`checkRequiredFeatures`, called by `compileExecutionPlan`), and refuse an unknown feature by name. 1.x engines predate `requires`.
- **Every released app, 1.x and 2.x, refuses a relationship whose node does not exist when it opens a project, and names the relationship:** "The relationship “{name}” references a missing node." (2.x, `hydrateProjectDocument`), "Edge “{name}” references a missing node." (1.4.15). Nothing is loaded, so nothing can be saved over the file.
- **Released readers stop at trailing zero bytes after a gzip member.** Node's gunzip treats them as padding and ignores everything after (tried on today's reader and on v1.4.15's), and the engine's reader inflates only the first member. Concatenated gzip members with no gap are read as one stream by both Node readers (tried too).
- **No release reads container version 2** (attachments are unreleased), so any new container version, or chunks kept as attachments, would be refused by number, not by name.

### The sentinel

A file that needs a new capability carries, besides its `requires` entry, one **sentinel relationship**, the first in its list: a relationship whose name says what the file needs and whose source node does not exist, for example named "Needs a newer Konjugate (2.4 or later): relationship arrays". A released app refuses the file the moment it is opened, naming it: "The relationship “Needs a newer Konjugate (2.4 or later): relationship arrays” references a missing node." This version recognises the sentinel by a field of its own matched with `requires`, never shows it, never lets it be edited, and writes it again at every save. The name is English in every language, since it is data; the version in it is the first release that reads the capability, filled in when that release is made.

Released engines and the headless `--cli` validate before they run, so they refuse such a file as invalid ("Relationship source node no longer exists."), not by the feature's name, and never run it. That is the one place the third condition is met only in part, and only for someone running a released engine directly on a new file.

## Options

### (a) Larger files: today's format first, chunks only when it cannot hold the model

A model is written in the first of three forms that can hold it:

1. **Today's form, byte for byte:** JSON indented by four, one gzip member at level 9, container version 1 (2 with kept FMUs), as today's version writes it. Every model whose indented text fits in one string (with room for the save's own check) is written this way: today's files, the files ordinary users make.
2. **Today's format, compact:** when the indented text would not fit but compact JSON does, one compact JSON text in one gzip member: still an ordinary version 1 file, which every release opens wherever its own memory allows (~343,000 relationships of the measured kind fit). No `requires`, since nothing new is needed to read it.
3. **Chunked, behind `requires: ["chunkedModel"]` and the sentinel:** only when even compact JSON would not fit in one string. The model section holds, first, one gzip member with a minimal document (its format and version, `requires` and the sentinel, and nothing else, so no other check of a released app can fail first), then a zero byte, then the rest of the document's core and its nodes and relationships as gzip members of up to 4,096 entities each, their lengths and SHA-256 listed in the header (123 entries for 500,000 relationships, a few kilobytes of the 64 KiB header). Released readers read the minimal document alone (the zero byte stops them) and refuse it by the sentinel's name; this version reads it and then each chunk, never one string, and writes and compresses the chunks in parallel at gzip level 6.

- **Gains:** removes the string limit for files without changing what any existing file looks like; form 2 lets released versions open models far larger than they can save; chunks are written and read on every core, and a change to one relationship rewrites one chunk.
- **Does not help:** the renderer's objects and canvas, the engine's tree, results or export. A chunked 499,500-relationship model would open into a 1.7 GB document, try to draw 999,000 meshes and hand the engine 12.9 GB of tree; (c) and the engine and renderer changes below are what make such a model usable.
- **Encryption:** unchanged: one AES-256-GCM pass over the whole payload, the scheme and header fields as today. A released app asks for the password (the header is readable without it) and then refuses by name. A per-chunk construction would let open start before the whole file is read, but it would change the encryption format for no present need: not proposed.
- **Rejected under the rule:** a new container version 3 (released readers refuse it by number, not by name); chunks kept as version 2 attachments (no release reads version 2, so refused by number, and a released app's save would drop attachments it does not know); a document `"version": 2` (released apps refuse it as "not a supported Konjugate project document", not by name); and a fixed size threshold for chunking below what today's format holds (it would write in a new form files released versions could open).
- **Cost, rough:** the three forms in both codecs (Node and browser), the engine's reader for every gzip member, IPC as chunk strings, and the engine parsing per chunk (below). Two to three weeks.

### (b) A protobuf model format

The engine transport and KJR results already use protobuf; the model could be stored as a protobuf `Project`, with JSON kept for diffs and reading ([Protobuf architecture](../protobufArchitecture.md), migration step 4).

- **Gains:** a C++ protobuf parse is several times faster than Boost's JSON parser and its message objects are far smaller than a property tree; doubles travel exactly; no string limit.
- **Costs:** the project schema is wide and still moving (equations as LaTeX and MathJSON, resets, programs, subsystems, components, add-on data, ownership, twin and tuning setups), and much of it would be strings or JSON blobs inside protobuf anyway, so the file would shrink perhaps two to three times against compact JSON, not orders of magnitude; every schema change would land in three places (`.proto`, JavaScript codec, engine); the renderer would still hold the same objects and canvas.
- **Against the rule:** a protobuf payload is a new form no release can read; to keep the second condition every model that fits today's format would still be written as JSON, so protobuf would serve only the largest models, which (c) and (a) already serve without it.
- **The engine's real problem is the tree, not the format:** the same savings come from building a smaller structure from JSON (each chunk's tree compiled into the plan and dropped; or a compact document such as Boost.JSON, a new vcpkg port from the same pinned Boost), without changing what is stored.
- **Verdict:** rejected for the stored model. Protobuf stays the transport and result format it is.

### (c) Relationship arrays: repeated structure stored once

A relationship array is a relationship group that is saved, edited, drawn and run as one thing:

```json
{
    "requires": ["relationshipArrays"],
    "relationshipArrays": [{
        "id": 9000, "name": "Pulses", "color": "#d9b43c",
        "definition": { "...": "one relationship, written once, its endpoints as roles (source, target) and its states bound by symbol" },
        "members": { "pattern": "unorderedPairs", "nodes": { "list": [100, 110, 120] } },
        "memberIds": { "first": 1000000, "step": 1 },
        "perMember": { "parameters": { "epsilon": [0.1, 0.1, 0.12] } },
        "detached": [1000017]
    }],
    "edges": [{ "id": 999999, "name": "Needs a newer Konjugate (2.4 or later): relationship arrays", "sentinel": "relationshipArrays", "source": { "nodeId": 0 }, "...": "" }]
}
```

- **Patterns:** `orderedPairs` (both directions, what groups make today), `unorderedPairs` (one relationship per pair, as the fireflies need), `pairs` (an explicit list of `[source, target]`, 8 to 18 bytes each as packed JSON numbers), and later `oneToOne` between two node lists. The member list is the group's node list, so a 1,000-neuron all-to-all array stores 1,000 ids and one definition.
- **Member ids:** derived, `first + step × index` in the pattern's order, so results, plots, validation messages, Undo and the twin refer to a member as they refer to a relationship today; a detached member becomes an ordinary relationship with that id, listed in `detached`, and the array skips it.
- **Per-member values:** a parameter may be one value for the array or a column of values, one per member (weights, delays); a column of 499,500 doubles is about 10 MB of JSON, still well below every limit, and chunked by (a) if it grows further.
- **Every hop shrinks:** the file, the save and open, IPC, validation, the engine's tree (one definition, not 499,500), the assistant's summary, Undo snapshots, export and the checkpoints' solver state (see [Running it](#running-it)) all scale with nodes plus one definition, not with members.
- **The engine:** expands an array natively into the compiled plan: the definition's expressions, resets and bindings compiled once, and per member only its two state slots, its parameter slots and its reset state, tens of bytes rather than 25.9 + 10.7 KB. A run of an array must equal, bit for bit, the run of the same model with the array expanded into ordinary relationships, which is how it is proved.
- **The canvas and editor:** an array is one object: its members drawn as straight segments in one merged geometry (one draw call; about 24 bytes a member on the GPU, 12 MB for 499,500), bundled and faded with distance, picked as the array; clicking it opens the group's editor (which exists); a member is found by name or by its two nodes ("Pulses 3–17"), shown highlighted, inspected and plotted, and detached to be changed alone. The connections panel lists the array, not its members.
- **Code and FMU export:** an array becomes a loop over a member table in the generated code, so source size stays proportional to nodes; a model without arrays exports the same code as today.
- **Compatibility:** written only when the person stores a group as an array (a new group made from a selection offers it; existing groups stay expanded until the person chooses), with `requires: ["relationshipArrays"]` and the sentinel, in an ordinary version 1 document and container; released apps refuse it by name at open, released 2.x engines by name when compiling a run (and as invalid at validation, before that), and a model without arrays is written byte for byte as before. Expanding an array back into ordinary relationships ("Store as separate relationships") gives a file every release opens.
- **Limits:** it only helps models that repeat. A model imported from somewhere else with 500,000 different relationships (a city's road network from [OpenStreetMap](openStreetMapTrafficSimulation.md), a fitted causal graph) gains nothing, which is what (a) is for.
- **Cost, rough:** the document codec and validation in JavaScript, the engine's expansion and compiled member slots, the canvas and editor, results and export. Four to six weeks over several stages, each shippable.

### (r) Results: lazy, typed and thin, with the files as they are

No result format changes: KJR 2 and 3, and the result sections of a `.kjt`, are written and read as today. Every change is in how a result is decoded and held, so every existing result plays and continues as it does now, and every release reads every result this version writes.

- **(r1) Build the checkpoints' base64 in one piece** (`Buffer.toString('base64')`, or `btoa` in the browser), the same string at about a thirtieth of the memory: 1,318 KB to 41 KB per checkpoint measured. A fix with no format or behaviour change.
- **(r2) Decode checkpoints only when asked for:** the live poll and every `decodeResultFile` caller that does not continue a run ask for the last checkpoint or none; continuing from an instant reads that one checkpoint, as the desktop's lazy readers already do. Samples are read batch by batch through the result's own index (the KJR footer already lists every batch's offset, times and count), streamed, never the whole file decoded at once, as the desktop's lazy readers already do; the web edition, the headless paths, the digests and the scripts move to the same readers. Decoded memory for the 40-firefly result goes from 718 MB to 3 MB.
- **(r3) Samples as typed columns:** `times` and each state's and part's values as `Float64Array`s, 8 bytes a value instead of 65–73, with an accessor that yields today's `{ time, states }` shape to callers not yet moved, and the example digests hashing the same doubles in the same order, so every digest is unchanged.
- **(r4) Plots get what they can show:** at most two points (the low and the high) per pixel column, from KJR 3's stretches or worked out while reading, with exact values read on demand for the cursor, export and Compare with original. Nothing stored changes.
- **(r5) Fewer checkpoints only for results that would not fit:** when a run's checkpoints would pass a budget (say 1 GB, or a quarter of the memory), the engine keeps one every k samples and the result's metadata and the run's summary say so; continuing from an instant without its own checkpoint replays from the one before it, bit for bit, since runs are deterministic. A released reader given such a result continues from the nearest kept checkpoint (its `readCheckpoint` already picks the nearest), from that checkpoint's own time: correct numbers, a start at a nearby sample, never a failure. Every run under the budget keeps a checkpoint at every sample, byte for byte as today.
- **(r6) Parts of array members recorded on request** above a threshold of 10,000 parts, said in words; a result without parts is already one every reader handles ("written before they were recorded").
- **Rejected under the rule:** a new result version for columnar storage on disk; the samples are already packed columnar doubles, and the cost is all in decoding.

### (d) The combination

(r1) and (r2) at once, since they cost nothing in compatibility and remove most of a decoded result's memory. Then (c), because it solves the case that prompted this at every hop by orders of magnitude, the web edition included. Then (a) with the engine parsing per chunk and the renderer's copies removed, for large models that do not repeat, and (r3) to (r6) with them. (b) is rejected.

## Running it

Holding the network is not running it quickly. At 19,900 relationships a second of Dormand–Prince with crossings took 133 s here (under load), most of it locating events: every relationship checks its two crossing conditions at every step and stage, and every one of those conditions is a switching function whose overshoot and latch go into every checkpoint. At 499,500 relationships that is about 25 times the work per step and about 20 MB of solver state per checkpoint. An array opens a remedy a flat model cannot: a condition or term that reads only one end (the firefly's x_A ↗ 1) is the same for every member sharing that end, so the engine evaluates it once per node, 1,000 times, not once per member, 499,500 times, keeps 1,000 switching functions instead of 999,000, and fans out only the members whose condition fired. Evaluating the same expression once rather than many times gives the same value, so the numbers stay bit for bit those of the flat model. This is a later stage, measured before it is promised.

## How each recommendation keeps the rule

The five conditions are (1) old files and results open and run bit for bit, (2) a model that does not need the capability is saved in today's format, (3) one that does carries `requires` and is refused by name, (4) no forced migration, (5) the same for the engine CLI, the headless `--cli`, the web, export and the digests.

| Recommendation | (1) Old files | (2) Today's format | (3) Refused by name | (4) No migration | (5) CLI, web, export, digests |
| --- | --- | --- | --- | --- | --- |
| 1. "Too large", never "damaged" | Readers unchanged | Nothing written | -- | -- | Same words in the web edition and `--cli` |
| 2. Engine input uncompressed | Saved files untouched | Saved files stay gzip | -- | -- | Temporary files only, app to its own engine; digests unchanged |
| 3. Relationship arrays | Arrays are a new field; nothing old changes meaning | Only a model with an array is written with one | `requires` and the sentinel: released apps by name at open, 2.x engines by name at compile (as invalid at validation) | Only on the person's choice; reversible | Engine CLI and `--cli` read arrays; export loops; array digests equal their expanded models' |
| 4. `requires` checked at open | Old files have no unknown `requires` | -- | Every later feature named at open by this version on | -- | `--cli` refuses by name too |
| 5. Engine expands arrays | Flat models compile as today | -- | -- | -- | Bit for bit against expansion |
| 6. Canvas and editor | Flat models drawn as today | -- | -- | -- | Same in the web edition |
| 7. Existing groups stay | Expanded groups open and save as today | Byte for byte | -- | Conversion only on request | -- |
| 8. Parts on request, export loops | Old results unchanged | Small models record parts as today | -- | -- | Export of a model without arrays unchanged |
| 9. Three file forms | Readers keep reading every existing form | Form 1 is today's, byte for byte; form 2 is today's format | Form 3: `requires`, sentinel, zero-byte stop | Form chosen by need, never by age | Engine reads every gzip member; browser codec too |
| 10. Engine parses per chunk | Same tree for an unchunked file | -- | -- | -- | Digests unchanged |
| 11. Renderer stops copying | Behaviour unchanged | Same bytes saved | -- | -- | Web autosave stores the same file |
| 12. No protobuf model | -- | JSON stays the stored model | -- | -- | -- |
| 13. Base64 in one piece | Same strings | -- | -- | -- | Digests unchanged |
| 14. Checkpoints on demand | Same results | -- | -- | -- | Same in the web edition, `--cli` and tests |
| 15. Typed sample columns | Same values | -- | -- | -- | Digests hash the same doubles |
| 16. Plots of lows and highs | Same stored results | -- | -- | -- | -- |
| 17. Fewer checkpoints above a budget | Old results unchanged | Under the budget, every sample keeps its checkpoint | Released readers continue from the nearest kept one: correct numbers | Only for runs that would not fit | Engine CLI writes the same; web reads it |
| 18. Git text converter | Reads every form | Writes nothing | -- | -- | -- |
| 19. Web edition follows | Same readers | Same forms | Same sentinel | -- | -- |
| 20. One-ended conditions per node | Flat models as today | -- | -- | -- | Bit for bit against stage 1 |

Where the rule is met only in part, it is said: a released engine or a released app's `--cli` run directly on a new file refuses it as invalid without naming the feature; a released app refuses it by name inside its own sentence about a missing node, in English; an encrypted new file asks a released app for its password before it is refused; and a released reader continues a thinned result from the nearest kept checkpoint rather than the exact instant. The web edition is served as the current version, so an older web edition meets a new file only from a stale cached copy, whose browser gunzip may refuse it as damaged rather than by name.

## Diffs and Git

A `.kjt` is gzip, so Git has never diffed one; readable history comes from the in-app diff (`src/modelDiff.mjs`) and the assistant's history. The cheap, format-independent answer is a text converter: `konjugate --cli cat project.kjt` printing canonical JSON, one node, relationship or array per line in id order, with a documented `.gitattributes` line (`*.kjt diff=kjt`) and `git config diff.kjt.textconv "konjugate --cli cat"`. An array's change then shows as one line (or one column), where a flat group's would be a million. Neither chunking nor arrays makes this harder; deterministic chunk boundaries (by entity order, never by time) keep unchanged chunks byte-identical between saves.

## The web edition

The browser's string limit is the desktop's in Chrome (the same V8), so the same three forms apply; whether Chrome's `DecompressionStream` stops at the zero byte as Node does is checked in real Chrome in stage 4, and this version's browser codec reads the core and each chunk from the header's lengths regardless. IndexedDB stores bytes, not strings, and has room for large files, but autosave must stop re-encoding the whole model 600 ms after every keystroke: write when idle, and for chunked files only the chunks that changed. The engine's wasm memory is capped at 1 GB, which the property tree fills at about 35,000 relationships; arrays bring the 1,000-neuron network well inside it, and the cap can be raised to wasm32's 4 GB once the stage measurements show it is needed. Results in the web edition get (r1) to (r4) like the desktop. Encryption is the same scheme in both editions, unchanged.

## Performance targets

Measured by a harness of its own (below) on this 8 GB Mac with nothing else running, each process's peak resident memory:

| Model | Open | Save | Validate after an edit | Renderer | Engine before the first step |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1,000-neuron all-to-all as one array (499,500 members) | ≤ 3 s | ≤ 2 s | ≤ 2 s | ≤ 600 MB | ≤ 300 MB |
| 100,000 different relationships (form 1 or 2) | ≤ 15 s | ≤ 15 s | ≤ 10 s | ≤ 2 GB | ≤ 2 GB |
| 500,000 different relationships (form 3) | opens and saves | | | not targeted on 8 GB | not targeted on 8 GB |
| Every bundled example | as today or faster | identical bytes | | | identical numbers |

| Result | Decoded in Node or the renderer |
| --- | ---: |
| 40 periods of 100 fireflies (555 samples and checkpoints) | ≤ 200 MB, against ~4.6 GB today |
| A plot of any result | ≤ 2 points per pixel column per series |

The run's own speed is targeted per stage once profiled: an array runs no slower per step than its expanded form, and with one-ended conditions evaluated per node, the 1,000-neuron network's step costs on the order of its nodes, not its members.

## Recommendations

1. **Say "too large", never "damaged".** Open and save detect a model beyond the string limit (and the engine's 1 GiB) and say so in words with its size; nothing else changes.
2. **Stop gzipping the engine's temporary input at level 9.** Validation, runs, fits and sessions hand the engine an uncompressed container (a flag both the Node writer and the engine's reader accept for this temporary file only; saved files stay gzip). Today's models validate faster at once, and the gzip share of a large model's validation disappears (measured once built: about 7 µs a relationship of compact JSON, some 3.4 s at 499,500).
3. **Relationship arrays as the main answer (option c):** a relationship group stored, edited, drawn and run as one definition with members by pattern (`orderedPairs`, `unorderedPairs`, `pairs`), derived member ids, per-member parameter columns and detached members, under `requires: ["relationshipArrays"]` and the sentinel, written only when the person stores a group as an array.
4. **The app checks `requires` when it opens a project** and refuses a feature it does not know by name, so every later feature is refused in words at open by this version and every one after it, not only by the engine at a run.
5. **The engine expands arrays natively:** one compiled definition and tens of bytes per member, proved bit for bit against the same model expanded into ordinary relationships.
6. **The canvas and editor show an array as one thing:** one merged geometry and draw call, picked and edited as the group, members found by name or endpoints, highlighted, inspected and plotted, and detached to be changed alone.
7. **Existing groups stay as they are** until the person chooses to store one as an array, and an array can always be stored back as separate relationships.
8. **Parts of array members are recorded on request** above a threshold of 10,000 parts, said in words; code and FMU export emit arrays as loops.
9. **Three file forms, the first that holds the model:** today's form byte for byte; today's format as compact JSON when indented text would not fit one string; and, only when compact would not fit either, the chunked form behind `requires: ["chunkedModel"]`, the sentinel and a zero byte that stops released readers at the core; encryption unchanged; no new container version.
10. **The engine parses per chunk:** each chunk's tree built, compiled into the plan and dropped, so the tree never holds the whole model; replacing the property tree is left until measured to be needed.
11. **The renderer stops copying the whole model:** `serializeProjectDocument()` memoised per revision; "untouched" checks by revision, not by comparing JSON strings; `applyDocumentChange` keeps a diff, not two whole documents, in Undo; IPC sends chunks; web autosave writes on idle and only changed chunks.
12. **No protobuf model format (option b):** JSON stays the stored model; migration step 4 of the protobuf architecture is withdrawn, since it cannot keep the rule without writing JSON anyway.
13. **Build the checkpoints' base64 in one piece:** the same strings at a thirtieth of the memory.
14. **Decode checkpoints only when asked for, and samples streamed batch by batch through the result's index,** in the live poll, the headless and web paths, diagnostics, tests and scripts.
15. **Samples as typed columns,** with an accessor in today's shape while callers move, and digests hashing the same doubles.
16. **Plots get a low and a high per pixel column,** exact values read on demand.
17. **Fewer checkpoints only for runs that would pass a budget,** said in the run's summary and the result's metadata; continuing replays from the checkpoint before, bit for bit.
18. **A Git text converter:** `konjugate --cli cat` printing canonical JSON one entity per line, with the `.gitattributes` and `diff.kjt.textconv` lines documented.
19. **The web edition follows:** arrays, the three forms and the results' changes in the browser codec and worker; wasm memory raised to 4 GB only if the measurements need it.
20. **One-ended conditions and terms evaluated once per node** for arrays, a later stage, proved bit for bit and measured before it is promised.
21. **The performance targets above** as the stage gates.

## Staged plan

Each stage ships on its own and is proved by its own tests; every stage also runs the compatibility gates: `tests/olderVersions.test.mjs`, the example digests, and a new check that opening and saving every bundled example and every older-version fixture writes the bytes today's version writes. The full engine and interaction suites run once after the last stage.

### Stage 0: measure, name the limits, and decode results cheaply (recommendations 1, 2, 13, 14, 21)

- `benchmarks/largeModels/`: a generator for all-to-all networks of N nodes (from the Firefly Synchrony generator) and for N different relationships, and a harness that opens, saves, validates and runs each in its own process and decodes its result, recording peak memory and time, locally, as the benchmark suite records timing.
- "Too large" at open and save, with its size, in the nine languages.
- The uncompressed temporary engine input.
- Base64 built in one piece; checkpoints decoded only when asked for.
- **Proved by:** a model built just past the string limit is refused as too large at save and at open, never as damaged; validation's output is byte for byte the same with the uncompressed input on every bundled example; `decodeResultFile` returns the same values and checkpoint strings as before on every engine test result; the 40-firefly result decodes within 5 MB without checkpoints and continues from any sample as before; the example digests hold; the harness records today's numbers at 100, 200 and 300 nodes and they match this proposal's within noise.

### Stage 1: relationship arrays in the document and the engine (3, 4, 5, 7)

- The `relationshipArrays` field, its codec and validation in JavaScript; an expansion function shared by the codec, the digests and the tests; `requires` and the sentinel; the open-time `requires` check; Store as separate relationships.
- The engine's native expansion with compiled member slots.
- **Proved by:** the Firefly Synchrony example stored as one array gives the same digest as today's flat example, bit for bit; a generated 1,000-neuron array opens, validates and runs 0.1 s within the engine target (≤ 300 MB before the first step), and its run equals the expanded model's at 100 nodes bit for bit; the v1.4.15 reader and a 2.x release's `hydrateProjectDocument` refuse the file at open with the sentinel's name and load nothing; a released 2.x engine refuses it and never runs it; this version names an unknown `requires` entry at open; storing the array back as separate relationships gives a file v1.4.15's reader opens; projects without arrays save byte for byte as before.

### Stage 2: the canvas and the editor (6)

- One merged geometry per array, picking, the group editor for arrays, finding, highlighting, inspecting, plotting and detaching a member, Undo for each, and the same in the web edition.
- **Proved by:** the 1,000-neuron array opens in the app within the renderer target (≤ 600 MB, ≤ 3 s), measured off-screen; detaching a member and undoing it restores the file byte for byte; interaction scenarios for find, plot and detach; every bundled example's canvas unchanged.
- **Measured 9 December 2026** (after arrays were held packed everywhere, and the batched drawing; `step.mjs app-open <directory> 1000 array`, three runs): the 1,000-neuron array, 499,500 members, opened and drawn off-screen in 0.99–1.03 s (the window's own work 0.21 s), validated 2.6 s from the start; the renderer's peak 485–573 MB. Both within the target.

### Stage 3: results, typed and plotted, and export (8, 15, 16, 17)

- Typed sample columns with today's accessor; plots of lows and highs; parts recorded on request above the threshold; fewer checkpoints above the budget; arrays as loops in code export and FMUs.
- **Proved by:** every engine test and digest gives the same values through the typed columns; the 100-firefly 40-period result decodes within 200 MB; a run below the budget writes the same result bytes as today; a thinned result continues from an instant without its own checkpoint to the same numbers as the unthinned run, and v1.4.15's reader opens it and continues from the nearest kept checkpoint; code export of the Firefly array gives the engine's numbers, and export of every bundled example is byte for byte as today; an FMU of the array passes the FMU checks.

### Stage 4: the three file forms and the copies (9, 10, 11)

- Forms 2 and 3 in Node, the browser and the engine; chunked IPC; per-chunk engine parsing; the renderer's whole-model copies removed; autosave on idle.
- **Proved by:** a generated model of 100,000 different relationships is written in form 1 or 2 and opens in v1.4.15's reader; one too large for compact JSON is written in form 3, and v1.4.15's reader and a 2.x release's open path read only its core and refuse it by the sentinel's name; this version opens, saves and runs 100,000 within the targets and opens and saves 500,000; an encrypted form 3 file round-trips, fails on a changed byte, and is refused by name by a released reader after the password; Chrome's gunzip behaviour on form 3 is recorded in real Chrome; every file below form 2's threshold is written byte for byte as before; peak memory is recorded by the harness for each.
- **Built 8 December 2026, recommendation 11's first part:** the app opens and saves every form. A model that is not one text crosses between main and the window in parts (`src/projectTransfer.mjs`): a form-3 file opens as its core and its long arrays 4,096 items at a time, and a save whose indented text would pass the string limit is sent the same way and written by main in form 2, or form 3 when compact JSON would not fit, verified item by item. A model that fits is sent and written as its text, as before (every project file in the repository saves to the bytes recorded from the app before). Proved in the app by an interaction scenario: a form-3 file opens in parts to the model its form-1 copy gives, and saved in parts it is written to the very bytes its text gives. The web edition's autosave followed (below).
- **Measured 8 December 2026, the renderer's whole-model copies:** after opening, the desktop app builds the whole document (`serializeProjectDocument`) once per edit and once per Undo, for validation, and nowhere else: 0.53 s at 20,000 different relationships (some 2.7 s at 100,000, against the 10 s target for validating after an edit) and 0.085 s for the 1,000-neuron array. A copy kept per revision would save nothing there, and would risk saving a stale model whenever a change that is not a history step (the file's place, a component's name) slipped past it, so it is not built on the desktop. The web edition builds it twice per edit (validation, then autosave), and once more while a linked example is untouched (a whole-model string comparison): the copy per revision and the revision checks are built there, with autosave on idle. The other whole-model string comparisons (starting a tutorial on its example, applying an assistant's proposal) run once per such action, not per edit.
- **Built 8 December 2026, Undo's whole documents:** a change made to the project as a document (`applyDocumentChange`: a component placed, a paste, a subsystem made, an assistant's proposal) keeps, as its Undo step, what it changed (`src/documentDiff.mjs`): the entities that differ, each as before and after, the order of ids where it changed, and any other field that differs, whole; the document either side is made again from the canvas's document when the step is undone or redone. What the change makes of the model's components is synced inside the step, so undoing takes it away too, as the whole document did. The two whole-document texts it compared are gone with them, which a model past the string limit could not make. Measured in Node with one node placed: at 100,000 different relationships the step keeps 0.29 MB (the order of ids, as the node is new) where it kept the 89 MB model twice, and the comparison takes 0.55 s; the 1,000-neuron array, 11 KB in 7 ms. Every scenario that undoes such a change byte for byte passes as before.
- **Built 8 December 2026, recommendation 11's last part:** the web edition keeps the open project in slices (`src/projectKeeping.mjs`): the core, and each long array 512 items at a time, each slice stored in IndexedDB under a key made from its own text, so a change writes only the slices it changed and the core, in one transaction with the record that lists them, and removes the slices nothing lists any more. It is written once the page is idle (600 ms after the last change, then `requestIdleCallback`, at most 2 s later), not on every change. What it keeps reads back to the same document, and downloads as the bytes Save writes; a record kept whole by an earlier version still opens. Whether an example opened from a link is still untouched is told by a fingerprint of its model (the core without file-only fields, and its slices' keys), not by comparing two whole texts. Measured in Node: at 100,000 different relationships, slicing takes 0.37 s and one relationship renamed writes one slice and the core, 410 KB, where every change wrote the 89 MB model; at 20,000, 76 ms and 404 KB. The page still serializes the document before slicing it, as the desktop does on every edit (milestone 2, measured above). Proved in Chromium by the web scenarios for a reload and for an example opened from a link.
- **Measured 8 December 2026, the proof at 100,000 in the app** (`npm run benchmark:largeModels -- --family distinct --sizes 100000 --steps app`: the app off the screen, every other app closed, 71% of memory free; 25,000 nodes, 100,000 different relationships, a 6 MB form-1 file of 197 MB of text). It opens, validates, saves and runs, but misses every target the renderer has: opened and drawn in 176 s (the window's own work 87 s; target 15 s), its renderer peaking at 2.34 GB (target 2 GB) and 2.56 GB by the end; a node renamed in its card took 74 s before its change was through and 134 s until the validation after it answered (target 10 s); Save 26 s (target 15 s), sent to main as its text; a run to 0.1 s 207 s from Start, the engine's process at 762 MB (target 2 GB, met). So 500,000 is not tried yet: at this rate it would not open on this 8 GB machine. Where the renderer's time goes is the next thing to find.
- **Profiled 9 December 2026, and the first two fixes** (`KONJUGATE_LARGE_MODEL_PROFILE=<folder>` on the app step writes CPU profiles of the open and each action; `benchmarks/largeModels/profileSummary.mjs` lists a profile's costliest functions). All the time is the window's; the main process is idle for all but 3 s of the open. Two causes. Finding a node or a relationship by reading the model through (`model.nodes.find` by id, 79 places), done for each of the 100,000 relationships: 45 s of the open's 73 s of loading, and a node's edit snapshotted and looked up every relationship's bindings, 20 s more. And the canvas drawn up to 30 times a second whether or not anything changed, at 100,000 separate lines each a draw call of its own. Fixed: a node or relationship by its id through an index that checks each hit and rebuilds on a miss (`src/renderer/idIndex.mjs`), a node's edit holding only its own relationships' bindings, and the canvas drawn when something asks (an input, a change to the model, a result's sample, the camera moving, a test waiting for a frame) and otherwise once every ten frames' cost, which leaves a model that draws in a few milliseconds at 30 frames a second as before; a relationship's line is kept when its ends and bends have not moved; a model's lists are filled item by item, since `splice(0, n, ...items)` throws somewhere past 100,000 items. Measured again: opened and drawn in 43 s (window's work 15 s; was 176 and 87), validated 51 s from the start (it never settled within the 60 s waited before), the rename itself 9 s (was 74 s) and 41 s until its validation answered (was 134 s), Save 17 s (was 26 s), a run to 0.1 s 87 s (was 207 s). What is left is the canvas itself: one frame of 100,000 lines takes about 10 s, idle or not, and the renderer holds 2.2 GB of JavaScript heap after a collection (peak 2.97 GB), of which about 1.9 GB is the three.js objects made for each relationship: 700 MB of uniforms copied for each one's own material, 480 MB of scene objects (a line and a direction marker each), the rest vertex-array state and geometry; the model itself is 100–200 MB. Both are answered by drawing a large model's relationships as one batched drawing, as an array's members are drawn already: the next step.
- **The batched drawing and the engine's input, 9 December 2026.** A model opened with more than 3,000 relationships draws them as one (`src/renderer/relationshipBatch.mjs`): every curve 17 points of one indexed line geometry with its colour and opacity per point, the direction markers one instanced cone, and one picker in the scene that finds the relationship nearest the ray (by its bounding sphere, then its segments) and answers as three.js answers for a line. Each relationship keeps its entry, whose line and marker are stand-ins writing into the shared drawing, so the code that colours, hides, selects and routes relationships is the same for both drawings; a smaller model is drawn as before. The engine is given a large model (over 20,000 nodes and relationships) as its document in parts, as Save sends one, which main resolves in place and the engine reads in the form it fits, never one text; validation reads each distinct equation's LaTeX once rather than once a relationship, and copies its document once rather than twice. Measured at 100,000: opened and drawn in 26–31 s (window's work 11–13 s; target 15 s), validated 31–38 s from the start, a node renamed in 3.7–4.0 s and validated 18–24 s after the change (target 10 s), Save 14–16 s (target 15 s), a run to 0.1 s 72–85 s; the renderer's peak 1.9–2.6 GB while opening and 2.8–3.1 GB after an edit, Save and a run (target 2 GB). Left in the window, by the profile: the labels of every pair of nodes' relationships, made and filled for all 100,000 though they are hidden (7 s of the open, 3 s of an edit); the 25,000 nodes, still an object and a draw call each (5–6 s of frames); the subsystem view's refresh (4 s of the open); and each validation's document, 2–3 s. The engine's own validation and run are the rest of an edit's and a run's time.
- **Labels made when shown, nodes as one drawing, and frames paced by their whole cost, 9 December 2026.** While relationship labels are hidden, as they are for a large model, a pair's label is made only when it can be seen: the selected or hovered pair's, a pinned one, one a tour shows. A model opened with more than 3,000 nodes draws them as a few instanced meshes, one for each shape and opacity (`src/renderer/nodeBatch.mjs`): each node keeps its mesh, which is picked, dragged and labelled, and whose material is told not to draw; its place, turn, size and colour are copied into the instances before each frame, and a node of an imported shape is drawn by its own mesh. A frame is then 4–5 draw calls rather than 25,003. That showed a fault in the drawing on request: a frame's cost was counted from its start to the end of its code, not the drawing after it, so a frame that was cheap to ask for but slow to draw was asked for ten times as often and the GPU (in the harness, the processor) fell behind, keeping the window waiting: the edit took 138 s. A frame's cost now runs to when the page could draw again, less a display frame (not counted while the page is hidden, and at most 4 s). Measured at 100,000: opened and drawn in 20 s (window's work 11 s; target 15 s), validated 26 s from the start, a node renamed in 0.5 s and validated 13 s after the change (target 10 s), Save 10 s (target 15 s), a run to 0.1 s 33 s; the renderer's peak 2.3 GB while opening and 2.6 GB after an edit, Save and a run (target 2 GB). Tried at 500,000 relationships (125,000 nodes, a 27 MB file): the window's JavaScript heap reaches V8's 4 GB, which Electron does not let be raised, 57 s into the open, and the window is lost. A model that size needs the relationships held in packed arrays rather than as objects each, a change to the renderer's model rather than to its drawing, left until a model that size is asked for.
- **The chunked form in real Chrome, 9 December 2026** (Chromium 159, through Playwright, a 30-firefly model written chunked with small form limits). This version's browser codec reads a chunked file Node wrote as the same model, Node reads the one the browser writes, and the two files are the same bytes (21,807 each). Chrome's `DecompressionStream` does not stop at the zero byte as Node's gunzip does: it refuses anything after a gzip member, a single zero byte, a zero byte and more, or a second member alike (`TypeError: Failed to fetch` from the stream's reader). So a web edition from before the chunked form refuses a chunked file as damaged (its `projectFile.payloadDamaged`) rather than as needing a newer Konjugate, as a released desktop reader does; it is refused either way, nothing is read wrong, and the web edition is served, so its readers are this version's. Left as it is.

### Stage 5: Git and the web (18, 19)

- `--cli cat` and the documented text converter; the browser's codec, worker, autosave and results for arrays and the three forms.
- **Proved by:** `git diff` of two saves of an example shows the one changed line; the 1,000-neuron array opens and runs in Chrome within 1 GB of wasm memory; files written by the web edition open on the desktop and in v1.4.15's reader wherever form 1 or 2 is used.
- **Measured 8 December 2026, recommendation 19:** with the web engine built from today's engine (`npm run build:web:threads`), the 1,000-neuron array (499,500 members, one array) opens in the web edition in Chrome in 1.7 to 2.4 s, is valid, and runs: the engine's wasm memory is capped at 1 GB (`MAXIMUM_MEMORY`), so the run finishing is the proof, and the tab's renderer process (the page, its workers and the wasm heap together) peaked at 806 to 892 MB by the system's count. The memory cap stays at 1 GB. The browser's codec already wrote and read the three forms (Node and browser give the same bytes, `tests/fileForms.test.mjs`), and a web run's result comes back as columns with its last checkpoint only, as the desktop's. Every interaction scenario of [the canvas and the editor](../relationshipArrays.md#the-canvas-and-the-editor) passes in Chromium. Slow, though: from Start to the result, 21 s whatever the run's length (0.1 or 0.3 s), where the native engine takes 2.3 s: 4.5 s validating again on the page's own thread before the run (the web edition's validation runs in the page), then the engine's 10.8 s of which most is reading and compiling the array; its calls go through Emscripten's exceptions in JavaScript (`invoke_*`), which `-fwasm-exceptions` would remove, but METIS's `longjmp` then needs every dependency rebuilt with `-sSUPPORT_LONGJMP=wasm`. Turning assertions off changed nothing (21.3 s). **Measured again 10 December 2026** (`benchmarks/largeModels/webRun.mjs`, three runs of each length): 9.8 to 10.3 s from Start to the result, median 10.1 s for 0.1 s of run and 10.0 s for 0.3 s; the engine's job starts 0.07 s after Start, the validation again on the page gone (e7c6b566, the Run dialog's settings compared whatever their fields' order). Chrome's CPU profile of a run (`--trace`): the engine's worker busy 11.1 s, of which about 5.8 s is Emscripten's exceptions through JavaScript, each call that may throw made through an `invoke_*` wrapper (the stack saved, `emscripten_stack_get_current` 1.3 s; the function looked up in the table, `getWasmTableEntry` and `get` 2.4 s; the wrappers' own time 1.2 s; the crossings between wasm and JavaScript 0.7 s); the rest is the engine's own work, compiling the plan (`oneEndedTaskKey`, `compileEventPlan`, `compileExecutionPlan`), allocating and hashing. `-fwasm-exceptions` would remove that half: a web run of about 4.5 to 5 s, where the desktop's is 2.3 s. **With `-fwasm-exceptions`, the same day:** the web engine is built with wasm's own exceptions, and every dependency with them too, so that METIS's `longjmp` is wasm's as well (`vcpkgOverlays/triplets/`); its JavaScript has no `invoke_*` wrapper left. Three runs of each length: median 3.69 s from Start to the result for 0.1 s of run (3.67 to 3.76 s) and 4.41 s for 0.3 s (4.29 to 4.75 s), where it was 10.1 and 10.0 s; the engine's worker busy 3.2 s, where it was 11.1 s, with none of it in exceptions. The rest is the engine's own work, freeing and allocating (`emscripten_builtin_free`, `emscripten_builtin_malloc`, 0.8 s), `oneEndedTaskKey` (0.4 s), the step-size bound and hashing the members' names, then the run. The legacy encoding of wasm exceptions, Emscripten's default, runs in Chrome 95, Firefox 100 and Safari 15.2 and later.

### Stage 6: evaluating arrays per node (20)

- One-ended conditions and terms evaluated once per node.
- **Proved by:** bit-for-bit equality with stage 1's array runs on the Firefly example and the 1,000-neuron network at 100 nodes; the harness's time per step and checkpoint size at 1,000 neurons.
- **Measured 8 December 2026** (`benchmarks/largeModels`, Dormand–Prince with event location; [What it costs](../relationshipArrays.md#what-it-costs)): the 1,000-neuron array validates in 1.1 s at 117 MB, holds 155 MB before its first step (412 MB before this stage; the target 300 MB) and at most 177 MB through five periods, every neuron firing about five times; a global step of 0.01 s takes about 2.7 ms after some 2 s of reading, validating and compiling; a checkpoint's solver state is 40 KB. At 100 and 200 neurons the array's run equals the separate relationships' bit for bit, with a step 170 and 330 times faster (0.24 against 42 ms, 0.51 against 169 ms) and a checkpoint's solver state 65 and 130 times smaller.
