---
type: Proposal
title: "Results written as they grow"
description: Design for KJR 3, the engine's own result file written block by block as a run goes instead of whole at its end, with each value kept once, checkpoints read when they are asked for, one signal read without the others and a low and a high of every stretch, used by ordinary runs and by live twins, and read by every window and add-on through one adapter.
tags: [proposals, engine, results, storage, performance, digital-twin]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Results written as they grow

**Status: proposed 1 December 2026; steps 1 to 4 of [Order of work](#order-of-work), 5 for the desktop app's window, and 6 but for what it says, are done: writing blocks as a run goes is measured ([What was measured](#what-was-measured)), the app no longer loads every checkpoint, the writer and the reader of version 3 are built and compared with version 2, and the app reads either through one adapter and one cache, with the plots drawn so that no spike is missed ([What was built](#what-was-built)). Runs in the desktop app's window are written as version 3, and projects keep version 2. The figures in [Why](#why) are from before it. It changes the [embedded binary result storage](../resultFileFormat.md), and is where a live twin's record goes ([What a live twin follows and shows](twinFollowedStates.md)).**

## Why

What Konjugate holds of a run grows with the run. Measured on 1 December 2026 on an 8 GB M1 MacBook Air, the tank's model as it is and with 97 more states, one sample a second:

| States | Run | Engine | File | App, the result | App, its reader | App, at its peak |
|---|---|---|---|---|---|---|
| 3 | 1 day | 103 MB | 12 MB | 46 MB | | 431 MB |
| 3 | 7 days | 780 MB | 85 MB | 310 MB | | 1,307 MB |
| 100 | 12 h | 323 MB | 70 MB | 374 MB | 380 MB | 1,579 MB |
| 100 | 1 day | 620 MB | 140 MB | 716 MB | | 1,701 MB |

The app's share stays until the result is closed, and every run compared with it adds its own.

- **The engine keeps every sample and every checkpoint until the run is done**, then builds the whole file in memory and writes it at once (`writeResult` in `simulationRunner.cpp`). Until then the file has no samples. A crash loses the run.
- **Every sample has a checkpoint beside it**, so that a fork can start anywhere, and the two hold the same values: twice in the engine, twice in the file.
- **All the checkpoints are in the header**, so opening a file reads every one. The app reads them twice, once for the result and once for its reader.
- **A batch keeps its values sample by sample**, so reading one signal reads them all.
- **A plot is thinned by taking evenly spaced samples**, so a spike between two of them is not seen.
- **A live twin has no file at all.** Its engine is a session that answers over a pipe.

## What stays

KJR is the right kind of file: exact values, compact, checked when opened, the same on the desktop and the web, and kept inside an encrypted `.kjt` as it is. None of the above needs a database. SQLite was looked at (it is in Electron, and fast enough), and would put a library in the engine, need another store on the web and a conversion at every save, for what a file that is only ever added to can do.

## Two rules

1. **Every kind of file has one writer.** The engine writes KJR. The app writes data logs, which are the readings from outside, and reads KJR.
2. **What is in memory is a cache.** Everything computed goes to the file as it is made, whether the run is long or short, and nothing in memory is the only copy for more than a second. There is no size at which a run changes over from one way to the other.

## The file

`KJR\x03`, then frames, one after another, never changed once written. Each has its kind, its length and a checksum.

| Frame | Holds |
|---|---|
| **Header** | What is known at the start: the state table, the parts recorded, the model's fingerprint, the streams |
| **Block** | Up to 4,096 samples or 1 MB of one stream, whichever is less: the times, then each signal's values together, with where each begins |
| **Summary** | For sixteen stretches at a time, each signal's lowest, highest, first and last, with more than one level (16, 256, 4,096 samples) |
| **Checkpoint** | What a fork needs besides the values: the method's and the programs' memory, the providers' state, what the Updates were settled from. The values are its sample's |
| **Note** | What happens on the way: a stability finding, a change made while running, pausing, the end and why |
| **Index** | Where the frames since the last index are and the times they cover, and where the last index is |

The file ends with the place of its last index and `KJIX`.

- **Written as it goes:** a block when it is full or a second has passed. A block cut off by the second is written again whole once it fills, and the index names the whole one, so a slow run is not left as thousands of small blocks.
- **An index every so many frames**, so a reader of a growing file follows it from the last one.
- **After a crash** the last index that is whole is found, the frames after it are read until one fails its checksum, and the rest is left out. The run opens as one that stopped there, and says so.
- **A stream** is a set of signals with times of their own. A run has one. A twin has several (below).
- **A checkpoint with nothing but values is not a frame at all:** its sample is enough.
- **Its identity** is the run's and its sample's number, in place of a text of 36 characters for each.

## The engine

It keeps the block being filled and the running summaries, and the state it needs to go on. So its memory does not depend on how long it runs.

- **A run that is extended** takes the earlier run's frames over as they are, where today the whole is read into memory.
- **Tuning, the stability check and the code that compares** read a run's samples in the engine or the app. They go to one reader, a block at a time.
- **Streaming to the app stays as it is**, at most 256 samples a time, for what is shown while it runs.

## Reading it

One adapter, for the canvas, the result plots, the twin's window and the add-ons:

| Call | Answers |
|---|---|
| `signals()` | What is there, with units and the times it covers |
| `read(signals, from, to, points)` | The stretch, at about so many points: from the samples themselves when they are few, and otherwise the lowest and highest of each part |
| `at(time)` | Every value at the sample nearest a time |
| `latest()` and `follow()` | The end of a file that is growing, and what is added to it |
| `checkpoint(time)` | What a fork there needs |

- It is a reader of a file, whether it is finished, growing or cut short. A store of another kind (a lab's database, say) can be put behind the same calls.
- **One cache for the whole app**, of decoded columns, 256 MB to start with (decision 2), whichever results are open. What has not been used longest goes first.
- **Reading and decoding are off the main process.**
- **Add-ons** have `read` in place of what they are given today, which keeps working. The frames are not a promise; the calls are.

## Inside a `.kjt`

- **Opening** reads sections of version 2 and 3, always.
- **Saving** goes on writing version 2 at first, made by the engine from the file (`konjugateEngine result convert`), since a Konjugate that does not know version 3 refuses the whole project, its model too. Once the version that reads 3 has been out for a while, saving copies the bytes as they are (decision 3).
- **The conversion must be exact to the bit**, as a fork depends on it.

## The web edition

The engine writes the same file into its worker's memory, and the page reads it through the same calls. How much it holds today has not been measured. A run longer than the page can hold is as it is now, and a file in the browser's own storage (OPFS) is for later.

## A live twin

The twin's session is given a file to write, with streams for:

| Stream | From |
|---|---|
| The model's line: the stretch each move adds, at every step, for the followed and measured states | The engine, as it computes it |
| Each move: the state it started from, what it applied | The engine |
| Jumps, trends, the estimator's bands, events | The app, sent with the move |
| The readings as the twin took them, for drawing | The app, as they arrive |

- **The app says which run to record.** One engine runs the moves, the estimator's members and what is run again after a late reading, and cannot tell them apart.
- **"Record this"** is a command of the session, for what the app works out. The app keeps a move's until the engine has said it is written.
- **A file for each engine.** A twin's engine starts again at a refit, a change to the model and a failure; a file also ends at 256 MB or at the end of a day. The adapter shows them as one. Deleting the oldest is how a record is kept short.
- **The data log stays the truth of the readings**, written by the app as today, whether the engine is there or not. The readings in KJR can be put back from it.
- **A forecast made earlier is run again** from the state its move started from, not stored.
- **A sandbox is not recorded.**

## What was measured

On 1 December 2026, with a throwaway writer in a scratch copy of the engine: blocks by signal, three levels of summary, a checksum, an index, and what a checkpoint needs besides its values, in place of the samples and checkpoints kept today. The engine alone, streaming to the app as it does now, five runs of each in turn, the median:

| Run, every step a sample but where said | Today | Blocks | Peak today | Peak, blocks | File today | File, blocks |
|---|---|---|---|---|---|---|
| 3 states, 604,800 samples | 1.23 s | 0.49 s | 780 MB | 64 MB | 85 MB | 40 MB |
| 100 states, 86,400 | 0.78 s | 0.59 s | 630 MB | 52 MB | 140 MB | 87 MB |
| 1,000 states, 14,400 | 1.12 s | 0.88 s | 940 MB | 58 MB | 222 MB | 142 MB |
| 100 states, every tenth step, 86,400 | 4.57 s | 4.35 s | 612 MB | 27 MB | 140 MB | 87 MB |
| 100 states, Dormand–Prince, 20,000 | 0.36 s | 0.32 s | 170 MB | 38 MB | 33 MB | 21 MB |
| 100 states, BDF, 20,000 | 0.30 s | 0.26 s | 259 MB | 49 MB | 49 MB | 37 MB |
| 1,000 states, BDF, 2,000 | 0.26 s | 0.22 s | 255 MB | 42 MB | 46 MB | 35 MB |
| Two-link arm, 60,000 | 0.17 s | 0.09 s | 115 MB | 22 MB | 16 MB | 10 MB |

- **Runs are faster, by 5 to 60%:** what writing costs is less than what keeping and copying cost. Written beside what is kept today, blocks add 2 to 15%, which is what they cost by themselves.
- **Memory does not depend on the length:** 10 MB at 86,400, 604,800 and 2,419,200 samples of 3 states, 23 MB at 43,200, 172,800 and 691,200 of 100 states (without the streaming to the app, whose last quarter second of samples is the rest).
- **The size of a block in bytes matters, not in samples:** at 4,096 samples a model of 1,000 states peaked at 175 MB, with blocks of at most 1 MB at 58 MB, and ran faster.
- **A thread for the writing is worth a few percent**, so it is left out.
- **The values are exact:** 2,000,000 against version 2, to the bit.
- **Killed while running**, at three moments, every sample in a block written was there (57,344 to 262,144), ending on a whole frame. Cut short at 200 places, the file opened up to its last whole frame.
- **Not measured:** a version 2 program's memory or a provider's state at every sample, which the file must keep as today; a slow disk; Windows and Linux; the web.

## What was built

The writer ([resultWriter.cpp](../../engine/src/resultWriter.cpp)) and the reader ([growingResultReader.mjs](../../src/growingResultReader.mjs)), with the [file as it is](../resultFileFormat.md#version-3-written-as-it-grows). Measured on 1 December 2026 as above, the engine before against version 3 now:

| Run | Before | Version 3 | Peak before | Peak, version 3 | File before | File, version 3 |
|---|---|---|---|---|---|---|
| 3 states, 604,800 samples | 1.28 s | 0.53 s | 779 MB | 64 MB | 85 MB | 37 MB |
| 100 states, 86,400 | 0.81 s | 0.65 s | 635 MB | 51 MB | 140 MB | 78 MB |
| 1,000 states, 14,400 | 1.10 s | 0.97 s | 931 MB | 57 MB | 222 MB | 126 MB |
| 100 states, every tenth step, 86,400 | 4.61 s | 4.38 s | 610 MB | 22 MB | 140 MB | 78 MB |
| 100 states, BDF, 20,000 | 0.31 s | 0.27 s | 259 MB | 38 MB | 49 MB | 35 MB |
| Two-link arm, 60,000 | 0.17 s | 0.09 s | 115 MB | 24 MB | 16 MB | 9 MB |

Version 2 takes as long as it did. [growingResults.mjs](../../tests/engine/growingResults.mjs) compares the two on the examples and every method, extends runs from either into either, cuts and spoils files, kills an engine, follows one that is growing, checks that a spike is in what is drawn, and holds the engine's memory for a week to that for a day. The runs of the engine's other tests were compared too: 145, with 43,311 checkpoints, 12,429 of them with a program's memory and 27 with a provider's state.

What turned out otherwise than designed:

- **A summary has the lowest and the highest, and the times,** not the first and the last, which nothing drawn needs.
- **The newest sample waits for the next one,** since a change made while a run is held revises it.
- **What is shown of a run as it goes stays in a file of its own.** Written four times a second into one that only grows, it would be more than the samples of a small model.
- **A checkpoint's uuid is the run's and the sample's number together**, also for the part of an extended run that came from another: nothing goes by a checkpoint's uuid.

**Reading it** ([resultFile.mjs](../../src/resultFile.mjs), step 4): `readSeries` and `readPartSeries` (`read` above), `readNearestSample` (`at`), `readCheckpoint`, `refresh` (`follow`) and `readSamples`, the same for either version. With 100 states and 86,400 samples, the app opens the file in 193 ms (version 2) or 2 ms (version 3), draws three signals in 70 or 15 ms, and all hundred in 229 or 460 ms, for which version 3 reads a hundred columns one by one. Reading gives way to what else is waiting at every block: the longest anything waited, while all hundred were read, was 41 or 99 ms. Reading is therefore still on the main process (the design has it off it), to be moved if a window is seen to wait.

**The twin's record** ([twinRecord.mjs](../../src/twinRecord.mjs), step 6): streams in the same file, each a signal's readings or the model's line. What turned out otherwise than designed: a move's state goes to the engine from the app, which has it from the engine's own answer; a reading that comes out of order is kept in memory (at most 20,000 a signal) and put in its place when read, since a stream's times only go forward; what is not yet known to be in the file is kept until it is, and given to the next engine when one dies; the model's line may lose its last sixteen moves or twenty seconds then; a record that cannot be written ends, and the twin runs on.

Left as it was: playback, which asks for the samples themselves, and a plot zoomed into, which shows the stretches of the whole run and is not read again.

Step 5 built forking, extending and saving on it, for the desktop app's window.

## Order of work

1. **Measure** (done): a writer of blocks in the engine and nothing else changed. The limit was 5% slower, and runs are faster ([What was measured](#what-was-measured)).
2. **The app stops loading every checkpoint** (built), with version 2 as it is: they are read from the file when a fork asks. With 100 states, what the app holds after 12 hours' samples went from 754 MB (the result and its reader) to 33 MB, its peak from 1,579 to 394 MB, and the run's time from 4.9 to 1.1 s; after a day's samples it holds 32 MB. With 3 states and 7 days it holds 1 MB, where it held 310 MB before the reader's share, and some 20 bytes a sample beside that, for where each checkpoint is.
3. **The writer and the reader of version 3** (built), for a run whose configuration asks for it, compared with version 2 bit for bit ([What was built](#what-was-built)).
4. **The adapter**, the one cache, and the result plots on it, spikes and all (built, for node and relationship plots, on the desktop and the web).
5. **Saving, opening, extending, forking, tuning and the web**, and version 2 no longer written by a run. Built for runs in the desktop app's window, with saving by `konjugateEngine convert`: 100 states and 86,400 samples, run and opened, in 1.26 s where it was 2.59 s, the engine at 39 MB where it was 627 MB and the app at 353 MB at its peak where it was 502 MB; preparing them for saving takes 0.6 s and 19 MB. Left as version 2, since they hold no long run open: the command line, launcher add-ons, tuning, the stability check and the web edition. A run that fails, or whose engine is killed, keeps what it had: ended as a stopped run where its results are on screen, and offered on the panel that says why it failed where they are not; so a run that is extended and then fails keeps its earlier part. Not built: offering, at the next start, what the app itself left when it crashed (decision 5), which needs the model as the person had it beside the result.
6. **The twin's record.** Built: the readings and the model's line, one file for each engine, read back to be drawn ([What was built](#what-was-built)). And each move's starting state and what it set, which a reading that comes late is applied from. Not yet recorded: jumps, trends and bands, and the memory and provider states of models that have them.
7. **Add-ons.** Built: an add-on's `readSeries` reads the file, whole or a stretch of it in full, while the run goes as well; thinned evenly unless it asks for an envelope, since an add-on may draw one signal against another by their places ([Add-on development](../addonDevelopment.md)). Not built: `at` and `checkpoint` for add-ons.

## Tests

- **Exactness:** every example run both ways, samples, parts, checkpoints and findings the same to the bit; forks from both the same.
- **Memory:** the engine's and the app's at 1 and at 7 days of a run within a tenth of each other.
- **Cut short:** a file cut at every byte of its last block, a checksum spoiled, a full disk, the engine killed. Each opens up to the last whole frame and says what it left out.
- **Growing:** a reader following a run sees every sample once.
- **A spike** of one sample is in `read` at every number of points.
- **Older files** of version 2 open as before, and what a Konjugate of today saves and opens is in the tests for older versions.

## Open decisions

1. **The block's size.** Settled by step 1: 4,096 samples or 1 MB, whichever is less, or a second.
2. **The cache.** Proposed: 256 MB for the app, or an eighth of the computer's memory if that is less.
3. **When saving writes version 3.** Proposed: two releases after the first that reads it, so that a project can still be opened by the release before.
4. **Whether the blocks are compressed.** Proposed: not at first. The values of a slow signal compress well, and the kind of frame leaves room for it.
5. **Where a run's file is while it runs.** Proposed: the app's temporary folder, as now, with what a crash left offered at the next start.

## Considered and left out

- **SQLite, for the base or for the twin**: see [What stays](#what-stays). Behind the adapter it can still be had, should files prove wrong.
- **Memory first, and the disk past some size.** Two ways of holding a run, a change from one to the other in the middle of it, and the crash still losing a short one. The operating system already keeps a small file in memory.
- **The app writing a twin's record.** A second writer of the format, in another language.
- **Parquet, HDF5 and the like**: made to be written at once or with a large library, and not read while they grow. A conversion to one is a good export.
- **A reader for other programs, in Python.** The format written down once more, in another language, outside the adapter and copied where it cannot be kept up to date. Results go out as CSV, and an export by the engine, with its own reader, can be had should someone need one.

## Not part of this

- Fewer samples: a run still keeps what its output interval says.
- A twin's data in the window, which [its own proposal](twinFollowedStates.md) has.
