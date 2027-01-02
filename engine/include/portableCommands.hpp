/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// What the portable commands share (commandLine.cpp's `run` and `validate`, batchRuns.cpp's `batch` and `batch-merge`; docs/engineCli.md):
// refusals with their codes and exit statuses, reading a project as a run reads it, choosing its run configuration and running it once.

#include "commandLine.hpp"
#include "jsonText.hpp"
#include "projectContainer.hpp"
#include "runFolders.hpp"
#include "toolchains.hpp"
#include <boost/property_tree/ptree.hpp>
#include <filesystem>
#include <initializer_list>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>

namespace konjugate {
struct ExecutionPlan;
}

namespace konjugate::portable {

// A command refused: its stable code, its English message and the values the message holds. Exit statuses are docs/engineCli.md's.
struct Refusal : std::runtime_error {
    Refusal(std::string codeGiven, const std::string& message, jsonText::Value valuesGiven, int exitStatusGiven)
        : std::runtime_error(message), code(std::move(codeGiven)), values(std::move(valuesGiven)), exitStatus(exitStatusGiven) {}
    std::string code;
    jsonText::Value values;
    int exitStatus;
};

constexpr int exitValidationErrors = 2;
constexpr int exitInvalidInput = 3;
constexpr int exitCredentials = 4;
constexpr int exitFailed = 5;
constexpr int exitUsage = 64;

jsonText::Value valuesOf(std::initializer_list<std::pair<const char*, std::string>> entries);
[[noreturn]] void refuse(const std::string& code, const std::string& message, jsonText::Value values, int exitStatus);
// Written beside the file, then put in its place, so a reader never sees half of it.
void writeFileAtomically(const std::filesystem::path& path, const std::string& bytes);
// The stdout and stderr flushed, then the process ended at once (konjugate/processExit.hpp).
[[noreturn]] void finish(int status);

// A project as the portable commands read it: its document as a tree for the engine, its text, and, for a run, what its programs need of
// the toolchains (toolchains.cpp needsOfText, read from the document as prepared).
struct ReadProject {
    OpenedProject opened;
    boost::property_tree::ptree document;
    std::string text;
    toolchains::Needs needs;
};
// Opened, decrypted with KONJUGATE_PASSWORD, prepared and resolved (plugins, FMUs: `switches` may hold no-fmus and build-fmus) as `run`
// reads it; the text kept when `keepText`.
ReadProject readProject(const std::string& path, bool keepText, const RunFolders& folders, const std::set<std::string>& switches);

struct ChosenConfiguration {
    boost::property_tree::ptree tree;
    std::string name;
    std::optional<double> targetTime;
    // The configuration as it is used, as JSON text: what a batch's identity hashes, so a configuration file changed between slices is seen.
    std::string text;
};
// src/cliArgs.mjs matchRunConfiguration: by name, id or .json file, else the active one, the first, or the default.
ChosenConfiguration chooseConfiguration(const jsonText::Value& document, const boost::property_tree::ptree& tree, const std::optional<std::string>& requested);
// --target-time, else the configuration's own.
double targetTimeOf(const std::optional<std::string>& given, const ChosenConfiguration& configuration);
// The configuration a portable run gives the engine: the target time, as fast as it can go, the toolchains made ready, every node watched.
boost::property_tree::ptree runConfigurationFor(const ChosenConfiguration& chosen, double targetTime, bool recordArrayParts, const RunFolders& folders,
    const ReadProject& project);

struct SimulatedRun {
    std::string resultBytes;
    ResultColumns columns;
};
// One run, its result written to `resultPath` and read back; refused with ENGINE_FAILURE when it fails.
SimulatedRun simulateRun(const boost::property_tree::ptree& document, const boost::property_tree::ptree& configuration,
    const std::shared_ptr<const ExecutionPlan>& plan, const std::filesystem::path& resultPath);

// A folder of its own under the system's temporary folder (konjugateRun-*).
std::filesystem::path temporaryDirectory();

// A CSV field as src/resultExport.mjs writes one.
std::string csvField(const std::string& text);

}
