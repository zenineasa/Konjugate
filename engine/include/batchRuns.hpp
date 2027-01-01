/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// Batch runs (docs/proposals/engineCommandLine.md, Batch runs; stage 7; docs/engineCli.md, "Batch runs: `batch` and `batch-merge`"):
//   konjugate batch <project.kjt> (--parameters <table.csv> | --design latin-hypercube --ranges <ranges.json> --samples <n> --seed <n>)
//                   --output-dir <dir> [--slice <i>/<n>] [--jobs <k>] [--summary <outputs>]
//                   [--configuration <name|id|file.json>] [--target-time <s>] [--record-array-parts] [--no-fmus | --build-fmus]
//                   [--library <dir>] [--toolchains <dir>] [--cache <dir>]
//   konjugate batch-merge <dir>... --output-dir <dir>
// One run of the project per row of a table, or per point of a seeded Latin hypercube (samplingDesign.hpp, src/fittedSampling.mjs's), each
// a copy of the document read once with the row's values set, as `fit` sets a trial's. Each row's CSV is the one `run --output-csv` writes;
// summary.csv and batch.json are the same bytes however the rows were run: on one core or many, in one process or in slices merged
// afterwards, at once or resumed after a stop. `designPoints --ranges <ranges.json> --samples <n> --seed <n>` prints a design's points as
// JSON, the hook tests/engine/batchRuns.mjs compares with src/fittedSampling.mjs.

namespace konjugate {

// Whether the arguments name batch, batch-merge or designPoints.
bool isBatchCommand(int argc, char** argv);
// Runs it and ends the process with its exit status.
[[noreturn]] void runBatchCommand(int argc, char** argv);

}
