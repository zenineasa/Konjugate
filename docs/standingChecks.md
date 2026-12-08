---
type: Guide
title: The standing checks
description: Four checks every change to the file, the engine or export is built against and run before it is delivered — arrays equal to their expanded models, byte-identical round trips, released versions refusing by name, and differential fuzzing — what each proves, where it lives, and what a new feature adds to each.
tags: [testing, compatibility, larger-projects, relationship-arrays, fuzzing]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# The standing checks

[Larger projects](proposals/largerProjects.md) holds every change to a hard rule of backwards compatibility, and relationship arrays to a bar of their own: an array is its expanded model, to the bit. Four checks keep both, run as one:

    npm run test:standing              # about 2 minutes: builds the engine, then all four
    npm run test:standing -- --full    # about 15 minutes more: the export of arrays too (needs a C++ compiler, Python and FMPy)

They come before a large piece of work rather than after it: the work is built against them, and is not delivered while one fails.

## 1. Arrays equal to their expanded models

A model with a relationship array validates, runs and exports exactly as the same model with every member an ordinary relationship: every sample, checkpoint and result header the same bits under every method, a run continued from a checkpoint included, and every exported CSV the same bytes.

- `tests/relationshipArrays.test.mjs`, `tests/componentArrays.test.mjs`, `tests/arrayLoops.test.mjs`: the document, components and the export's loop form.
- `tests/engine/relationshipArrays.mjs`, `componentArrays.mjs`, `arrayPrograms.mjs`: the engine, on the hand-made models of `tests/fixtures/relationshipArrayModels.mjs`.
- `tests/engine/arrayExportLoops.mjs` (`--full`): C++, Python and FMUs.

## 2. Byte-identical round trips

What is read and written again is what was read, byte for byte, unless the person changed it.

- `tests/projectRoundTrip.test.mjs`: every `.kjt` in the repository, every container version, with results, kept files and encryption.
- `tests/fileForms.test.mjs`: the three forms, Node's codec and the browser's.
- `tests/olderVersions.test.mjs`: files released versions saved open here; what this version writes opens in their readers.
- `tests/standingRoundTrips.test.mjs`: the random models of check 4, packed and unpacked, written in each form, stored back as separate relationships and as an array again.
- `tests/engine/exampleDigests.mjs`: every example runs to its recorded digest.
- An app Save is proved by the interaction scenario that saves twice against `tests/fixtures/roundTrip/todaysSaves.json`.

In today's form the browser codec writes other gzip bytes than Node's (its CompressionStream sets another compression-level flag in the gzip header), so there the check compares the text it gives back, not the bytes.

## 3. Released versions refuse by name

`tests/releasedVersions.test.mjs` holds one row for every name `src/projectRequirements.mjs` knows, saying what each kept release does with a file that needs it, and proves it against that release's own code (`tests/fixtures/olderVersions/<tag>/readers`, copied from the tag): refused at open, naming the feature (the sentinel relationship); opened, with `requires` kept at its next save and every run refused by its engine, naming the feature; refused by the container's version number; known to it; or not refused at all, said with why. v1.4.15 stands for 1.x, which reads no `requires`, and v2.3.5 for 2.x. **A new name in `requires` fails the test until it has its row**, so a feature says how released versions meet it before it ships. When a version is released, its readers are copied into `tests/fixtures/olderVersions/<tag>/readers` and added as a column.

## 4. Differential fuzzing

`tests/engine/differentialFuzz.mjs` draws a model from each seed (`tests/fixtures/randomArrayModels.mjs`: pulses between integrate-and-fire oscillators, or heat conducted along ordered pairs, varied where an array's handling branches: every pair or some, a value per member or shared, detached members, members switched off, one way or both, levels or crossings, the method, the step, substeps) and checks that the array packed, the same model expanded, and the flat model it was made from agree: the same validation report, the same bits in every run (the flat model's samples included, though its relationships may come in another order), the same continuation, and with `--export` or `--python` the same exported CSV. The seeds are fixed (1 to 24 in `npm run test:engine`, 1 to 60 here), so a failure is a seed: its files are kept in `out/differentialFuzz/seed-<n>`, and `--from <n> --seeds 1` runs it alone. `--from random` explores new seeds.

    npm run test:differentialFuzz -- --seeds 500 --from random

A new capability of arrays adds the variation that reaches it to the generator, so the fuzzing covers it from then on.
