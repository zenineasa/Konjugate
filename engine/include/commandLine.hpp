/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// The engine's command line as a person or a script uses it (docs/proposals/engineCommandLine.md, stage 1; docs/engineCli.md):
//   konjugate run <project.kjt> [--configuration <name|id|file.json>] [--target-time <s>] [--record-array-parts]
//                               [--output-csv <file>] [--output-kjt <file>] [--report <file.json>]
//   konjugate validate <project.kjt> [--report <file.json>]
// both with [--library <dir>] [--toolchains <dir>] [--cache <dir>] (runFolders.hpp; stage 3): the plugins the project names are found in
// the library (pluginResolution.hpp) and its programs' toolchains in the toolchains folder (toolchains.hpp), their builds in the cache.
// `run` with `--output <result>` (the app's live runs) and `validate` with a report that is not .json (the app's protobuf report) keep their
// low-level forms in main.cpp. A refusal is written to stderr as `CODE: message`, in English with a stable code, and, with --report, as
// JSON holding the code, the message and its values. The app's `konjugate --cli run|validate` starts the engine with the same arguments
// (src/cliLauncher.mjs), adding the app's folders, and falls back to its own path for a project the engine refuses with NEEDS_PREPARATION
// (until stage 5: FMUs), UNSUPPORTED_VERSION or UNSUPPORTED_FILE_FORMAT.

#include "jsonText.hpp"
#include "projectContainer.hpp"
#include <limits>
#include <optional>
#include <string>
#include <vector>

namespace konjugate {

// Whether the arguments ask for one of the portable forms above.
bool isPortableCommand(int argc, char** argv);
// Runs it and ends the process with its exit status.
[[noreturn]] void runPortableCommand(int argc, char** argv);

// A result file of version 2 (docs/resultFileFormat.md), its samples as columns: what a CSV is written from.
struct ResultColumns {
    std::vector<double> stateIds;
    std::vector<double> times;
    // Sample by sample, each the states in stateIds' order.
    std::vector<double> values;
};
ResultColumns readResultColumns(const std::string& bytes);

// The CSV of a run (the app's Export CSV and `run --output-csv`; the former JS writer is tests/engine/fixtures/resultExportReference.mjs): a `time (s)` column, then one column per state
// of every node that is not deleted, in the document's order, headed `Node — State (unit)` (with the subsystem's path before it when two
// headers would be the same), one row per sample, each number as String(number) writes it.
std::string resultCsv(const jsonText::Value& document, const ResultColumns& result);

// That CSV written a sample at a time, for a result too large to hold as columns: the header line for the document's states, then each
// sample's row (`values` in the order of `stateIds`, the result's state table), those from 0 to `endTime` only.
class ResultCsvWriter {
public:
    ResultCsvWriter(const jsonText::Value& document, const std::vector<double>& stateIds, double endTime = std::numeric_limits<double>::infinity());
    const std::string& header() const { return header_; }
    // A line end and the sample's row appended to `csv`; nothing when the sample is outside the window or no column is in the result.
    void appendRow(std::string& csv, double time, const double* values) const;

private:
    std::string header_;
    std::vector<std::optional<std::size_t>> positions_;
    bool anyFound_ = false;
    double endTime_;
};

// `resultCsv <result> --project <project.kjt | model.json> --output <file.csv> [--end-time <seconds>]`: the CSV of a result the engine wrote
// (version 2, as a project keeps it, or 3, as it grew), for the project it is a run of, as `run --output-csv` writes it: what the app's
// Export CSV writes (docs/engineCli.md). Exits.
[[noreturn]] void resultCsvCommand(int argc, char** argv);

// A project's saved JSON after one more save by something that did not edit it (src/ownership.mjs, stampProjectContent): the same content
// with the ownership block's save times and Konjugate version brought up to date, written as JSON.stringify(document, null, 4) and a line
// end; content that is not a project document is returned as it is. `now` is seconds since 1970 (UTC).
std::string stampedProjectContent(const std::string& content, const jsonText::Value* document, long long now, const std::string& version);

// The bytes of a .kjt project holding `content`, one result and the files it keeps (src/projectFile.mjs, encodeProjectFile with `result`
// and `attachments`): container version 2 when it keeps any.
std::string encodedProjectFile(const std::string& content, const std::string& result, const std::vector<ProjectAttachment>& attachments = {});

// The name the engine was started as, for its usage lines: argv[0] without its folders (or .exe), `konjugate` from the engine on its own
// and from the app's launcher (src/cliLauncher.mjs gives that name), `konjugateEngine` from a checkout's build. main() remembers it first.
void rememberInvokedName(const char* argv0);
const std::string& invokedName();

// The Konjugate release this engine belongs to (package.json's version when it was built), as a saved project names it.
std::string konjugateVersion();

}
