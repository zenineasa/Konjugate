/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "boundedJsonCallbacks.hpp"
#include "causalInference.hpp"
#include "causalInferenceReport.hpp"
#include "batchRuns.hpp"
#include "commandLine.hpp"
#include "cppToolchain.hpp"
#include "documentPreparation.hpp"
#ifndef __EMSCRIPTEN__
#include "fmiImport.hpp"
#endif
#include "fmuResolution.hpp"
#include "modelValidator.hpp"
#include "nloptBackend.hpp"
#include "levenbergMarquardt.hpp"
#include "parameterFitting.hpp"
#include "konjugate/processExit.hpp"
#include "parameterFittingReport.hpp"
#include "partitionPlan.hpp"
#include "pluginResolution.hpp"
#include "projectCat.hpp"
#include "projectContainer.hpp"
#include "runFolders.hpp"
#include "toolchains.hpp"
#include "relationshipArrays.hpp"
#include "providerRuntime.hpp"
#include "resultWriter.hpp"
#include "simulationRunner.hpp"
#include "tableFit.hpp"
#include "validationReport.hpp"
#include "messageArgumentsProtocol.hpp"
#include "engineProtocol.pb.h"
#include <boost/property_tree/json_parser.hpp>
#include <filesystem>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <sstream>
#include <algorithm>
#include <functional>
#include <vector>
#if defined(_WIN32) || defined(_MSC_VER)
#include <fcntl.h>
#include <io.h>
#endif
#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#endif
#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)
#include <csignal>
#include <signal.h>
#endif

namespace {

#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)
// Asked to stop (the app's Stop or Cancel, a person's Ctrl-C in a terminal), the engine ends the programs it started first: each leads a
// process group of its own, so the signal that reaches the engine's group does not reach theirs. Then it stops as it would have.
extern "C" void endChildrenAndStop(int signalNumber) {
    if (const auto ender = konjugate::childProcessGroupsEnder.load()) ender();
    std::signal(signalNumber, SIG_DFL);
    std::raise(signalNumber);
}
#endif

#ifdef __EMSCRIPTEN__
extern "C" {
// Hands one complete framed live-run event's raw bytes to JS -- see
// src/webEngineLiveRunWorker.mjs, which forwards them (postMessage) to the page's main thread for
// FramedEngineEventDecoder (src/engineProtocol.mjs) to parse into a real onUpdate() call.
// Emscripten's own Module.print is text-only (splits on embedded newlines, assumes valid UTF-8)
// and would corrupt this binary, length-framed protobuf stream -- exactly why the web build's
// live-run event stream bypasses std::cout entirely, mirroring
// WasmPyodideProviderBackend's already-proven EM_JS-call-mid-blocking-execution pattern
// (engine/src/providerRuntime.cpp), just one-way here (no return value needed).
EM_JS(void, wasmEmitEngineEvent, (const unsigned char* bytes, int length), {
    if (typeof Module.emitEngineEvent === 'function') {
        Module.emitEngineEvent(HEAPU8.slice(bytes, bytes + length));
    }
});
}

// A std::streambuf that accumulates bytes across writeFramedEvent()'s (simulationRunner.cpp) two
// writes per event -- a 4-byte length header, then the serialized payload -- and hands the whole
// accumulated buffer to JS in one call exactly when that function's own explicit flush() reaches
// sync() below, giving the JS side natural per-event framing without needing to parse the length
// header itself. runSimulation() (simulationRunner.cpp) only ever writes through the
// std::ostream* it is given, with no assumption that it is std::cout specifically, so plugging
// this in at the call site below needs no changes there.
class EmJsEventStreamBuf final : public std::streambuf {
protected:
    std::streamsize xsputn(const char* data, std::streamsize count) override {
        buffer_.insert(buffer_.end(), data, data + count);
        return count;
    }
    int overflow(int character) override {
        if (character == traits_type::eof()) return traits_type::eof();
        buffer_.push_back(static_cast<char>(character));
        return traits_type::not_eof(character);
    }
    int sync() override {
        if (!buffer_.empty()) {
            wasmEmitEngineEvent(reinterpret_cast<const unsigned char*>(buffer_.data()), static_cast<int>(buffer_.size()));
            buffer_.clear();
        }
        return 0;
    }

private:
    std::vector<char> buffer_;
};

class EmJsEventStream final : public std::ostream {
public:
    EmJsEventStream() : std::ostream(&buf_) {}

private:
    EmJsEventStreamBuf buf_;
};
#endif

void writeFramedMessage(std::ostream& output, const google::protobuf::MessageLite& message) {
    const auto size = message.ByteSizeLong();
    if (size > 0xffffffffu) throw std::runtime_error("The protocol message is too large.");
    const unsigned char header[4] = {
        static_cast<unsigned char>((size >> 24) & 0xff), static_cast<unsigned char>((size >> 16) & 0xff),
        static_cast<unsigned char>((size >> 8) & 0xff), static_cast<unsigned char>(size & 0xff)
    };
    output.write(reinterpret_cast<const char*>(header), sizeof(header));
    if (!message.SerializeToOstream(&output)) throw std::runtime_error("Could not serialize the protocol message.");
    output.flush();
}

// Why a run or a session stopped, as its last event (RunFailure in protocol/engineProtocol.proto): the code and values of an error that
// has them (CodedError), for the app to say it in the person's language; stderr says the same in English after it. Nothing is sent on
// a stream that cannot take it: stderr still says why.
void sendRunFailure(std::ostream* events, const std::exception& error) {
    if (!events) return;
    try {
        konjugate::protocol::EngineEvent event;
        event.set_protocol_version(1);
        auto* failure = event.mutable_run_failure();
        failure->set_message(error.what());
        if (const auto* coded = dynamic_cast<const konjugate::MessageCode*>(&error); coded && !coded->code().empty()) {
            failure->set_code(coded->code());
            konjugate::writeMessageArguments(coded->arguments(), failure->mutable_arguments());
        }
        writeFramedMessage(*events, event);
    } catch (...) {
    }
}

// The option's value; given twice, the last (as the portable commands take it, commandLine.cpp).
std::filesystem::path optionPath(int argc, char** argv, const std::string& option) {
    std::filesystem::path found;
    for (int index = 3; index + 1 < argc; ++index) if (std::string(argv[index]) == option) found = argv[index + 1];
    return found;
}

// A switch with no value after it.
bool hasFlag(int argc, char** argv, const std::string& flag) {
    for (int index = 3; index < argc; ++index) if (std::string(argv[index]) == flag) return true;
    return false;
}

bool hasKjtExtension(const std::filesystem::path& path) {
    auto extension = path.extension().string();
    std::transform(extension.begin(), extension.end(), extension.begin(), [](unsigned char character) {
        return static_cast<char>(std::tolower(character));
    });
    return extension == ".kjt";
}

std::string readTextFile(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) throw std::runtime_error("The input file could not be opened.");
    std::ostringstream buffer;
    buffer << stream.rdbuf();
    return buffer.str();
}

std::vector<int> parseIntList(const std::string& csv) {
    std::vector<int> values;
    std::istringstream stream(csv);
    std::string item;
    while (std::getline(stream, item, ',')) values.push_back(std::stoi(item));
    return values;
}

std::vector<double> parseDoubleList(const std::string& csv) {
    std::vector<double> values;
    std::istringstream stream(csv);
    std::string item;
    while (std::getline(stream, item, ',')) values.push_back(std::stod(item));
    return values;
}

// A program command's toolchains (checkProgram, testProgram, describeProgram, describeNodeProgram), completed as a run's are (toolchains.cpp):
// the engine's SDK, and, when the app gives its Settings (providers.toolchainSettings), the compiler or Python by its rule, made ready.
konjugate::ProviderConfiguration programProviders(const boost::property_tree::ptree& check, int argc, char** argv, const std::string& kind) {
    boost::property_tree::ptree providers;
    if (const auto given = check.get_child_optional("providers")) providers = *given;
    konjugate::toolchains::Needs needs;
    needs.cpp = kind == "cpp";
    needs.python = kind == "python";
    konjugate::toolchains::completeProviders(providers, konjugate::runFoldersFrom(argc, argv), needs, false);
    konjugate::ProviderConfiguration providerConfig;
    providerConfig.cppCompiler = providers.get<std::string>("cpp.compiler", "");
    providerConfig.cppSdkPath = providers.get<std::string>("cpp.sdkPath", "");
    providerConfig.pythonInterpreter = providers.get<std::string>("python.interpreter", "");
    providerConfig.pythonSdkPath = providers.get<std::string>("python.sdkPath", "");
    providerConfig.buildDirectory = providers.get<std::string>("buildDirectory", "");
    return providerConfig;
}

konjugate::InferenceConfig inferenceConfigFromArgs(int argc, char** argv) {
    konjugate::InferenceConfig config;
    const auto skeletonThreshold = optionPath(argc, argv, "--skeleton-threshold").string();
    if (!skeletonThreshold.empty()) config.skeletonThreshold = std::stod(skeletonThreshold);
    const auto coefficientThreshold = optionPath(argc, argv, "--coefficient-threshold").string();
    if (!coefficientThreshold.empty()) config.coefficientThreshold = std::stod(coefficientThreshold);
    const auto validationFraction = optionPath(argc, argv, "--validation-fraction").string();
    if (!validationFraction.empty()) config.validationFraction = std::stod(validationFraction);
    const auto lags = optionPath(argc, argv, "--lags").string();
    if (!lags.empty()) config.candidateLags = parseIntList(lags);
    const auto ridgePenalties = optionPath(argc, argv, "--ridge-penalties").string();
    if (!ridgePenalties.empty()) config.ridgePenalties = parseDoubleList(ridgePenalties);
    const auto degrees = optionPath(argc, argv, "--degrees").string();
    if (!degrees.empty()) config.candidateDegrees = parseIntList(degrees);
    const auto includeInteractionTerms = optionPath(argc, argv, "--include-interaction-terms").string();
    if (!includeInteractionTerms.empty()) config.includeInteractionTerms = includeInteractionTerms == "true" || includeInteractionTerms == "1";
    return config;
}
}

int main(int argc, char** argv) {
    // The name it was started as, for its usage lines (`konjugate` from the engine on its own and the app's launcher).
    if (argc >= 1) konjugate::rememberInvokedName(argv[0]);
#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)
    // A signal the engine was started ignoring (nohup's SIGHUP, a background job's SIGINT) stays ignored.
    for (const int signalNumber : {SIGTERM, SIGINT, SIGHUP}) {
        struct sigaction current{};
        if (::sigaction(signalNumber, nullptr, &current) == 0 && current.sa_handler != SIG_IGN) std::signal(signalNumber, endChildrenAndStop);
    }
#endif
    // Where a run or a session sends its events, once it has started one: why it stopped goes there too (sendRunFailure).
    std::ostream* failureEvents = nullptr;
#ifdef __EMSCRIPTEN__
    EmJsEventStream emJsEventStream;
#endif
    // Wraps the entire body (not just the run/validate/infer/fit dispatch below) so an exception
    // from the capabilities/usage/argument-parsing paths above it -- all of which allocate
    // (std::string, std::vector, std::ostringstream) and could in principle throw std::bad_alloc
    // -- still produces this CLI's own clean "ENGINE_FAILURE: ..." message and exit code instead
    // of an uncaught-exception crash.
    try {
#if defined(_WIN32) || defined(_MSC_VER)
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    // Every exit below uses std::_Exit() instead of a normal return, deliberately skipping the
    // C++ runtime's atexit/stdio-flush machinery. A `run` invocation with --control-stream
    // protobuf leaves a detached background thread (startControlReader(), simulationRunner.cpp)
    // permanently blocked in a locked stream->read() on stdin if the caller never closes its
    // write end -- normal on a one-shot successful run. On glibc (Linux), the ordinary exit path
    // (a plain `return`/std::exit) tries to lock and flush every open stdio stream at process
    // exit, including stdin, and deadlocks forever against that thread's held lock; macOS's libc
    // does not do this, which is why this was invisible until the engine was first exercised on
    // Linux CI. std::_Exit() bypasses that machinery entirely and is safe here: nothing in this
    // program relies on exit-time flushing for correctness -- every real write already flushes or
    // closes explicitly (atomicWrite()'s std::ofstream::close(), writeFramedMessage()'s explicit
    // flush()). Each exit goes through konjugate::exitImmediately() (konjugate/processExit.hpp), which is
    // std::_Exit() but for a coverage build, where it writes the coverage counts first.
    // Every optimizer backend runParameterFit() will accept in this build.
    // The automatic choice first, the card's default, then Konjugate's own Levenberg–Marquardt, then NLopt's.
    auto optimizerBackendIds = konjugate::nloptAlgorithmIds();
    optimizerBackendIds.insert(optimizerBackendIds.begin(), {konjugate::automaticBackendId, konjugate::levenbergMarquardtBackendId});
    // Every parameter schedule mode this build evaluates (executionPlan.cpp's evaluateParameterSchedule).
    const std::vector<std::string> parameterScheduleModes = {"step", "ramp", "pulse", "piecewise", "waveform"};

    // Konjugate's toolchains installed from the release (toolchains.cpp; docs/proposals/engineCommandLine.md, stage 3).
    if (argc >= 2 && std::string(argv[1]) == "toolchains") konjugate::toolchains::installCommand(argc, argv);
    // A project printed as canonical JSON lines for Git's textconv, never decrypted (projectCat.cpp; docs/proposals/engineCommandLine.md,
    // stage 4).
    if (argc >= 2 && std::string(argv[1]) == "cat") konjugate::catCommand(argc, argv);
    // What an FMU is and how it runs here, for the app's FMU cards and for a person (fmuResolution.cpp; docs/proposals/engineCommandLine.md,
    // stage 5).
    if (argc >= 2 && std::string(argv[1]) == "describeFmu") konjugate::fmu::describeFmuCommand(argc, argv);
    if (argc >= 2 && std::string(argv[1]) == "resolveFmus") konjugate::fmu::resolveFmusCommand(argc, argv);
    // An installed FMU built from its sources, for the app's Build button and for a person (fmuResolution.cpp; docs/engineCli.md).
    if (argc >= 2 && std::string(argv[1]) == "buildFmu") konjugate::fmu::buildFmuCommand(argc, argv);
    // The CSV of a result the engine wrote, for the project it is a run of: the app's Export CSV (commandLine.cpp; docs/engineCli.md).
    if (argc >= 2 && std::string(argv[1]) == "resultCsv") konjugate::resultCsvCommand(argc, argv);
    // Batch runs of a project over a table or a seeded Latin hypercube, in parallel and in slices, and their slices merged (batchRuns.cpp;
    // docs/proposals/engineCommandLine.md, stage 7).
    if (konjugate::isBatchCommand(argc, argv)) konjugate::runBatchCommand(argc, argv);
    // Says whether an objective file (the one `fit --objective-file` reads) is a usable objective, as one line of JSON on stdout, so the
    // app can tell a person what is wrong as they write it, with the same rules the fit applies. Exit status 0 either way.
    if (argc == 3 && std::string(argv[1]) == "check-objective") {
        std::string message;
        try {
            konjugate::FittingProblem problem;
            konjugate::loadFittingObjective(argv[2], problem);
            konjugate::checkFittingObjective(problem);
        } catch (const std::exception& error) {
            message = error.what();
        }
        std::string escaped;
        for (const char character : message) {
            if (character == '"' || character == '\\') { escaped += '\\'; escaped += character; }
            else if (character == '\n') escaped += "\\n";
            else escaped += character;
        }
        std::cout << (message.empty() ? std::string("{\"valid\":true}") : "{\"valid\":false,\"message\":\"" + escaped + "\"}") << std::endl;
        konjugate::exitImmediately(0);
    }
    if (argc == 3 && std::string(argv[1]) == "capabilities" && std::string(argv[2]) == "--protobuf") {
        konjugate::protocol::EngineEvent event;
        event.set_protocol_version(1);
        auto* capabilities = event.mutable_capabilities();
        capabilities->set_metis_available(konjugate::metisPartitionerAvailable());
        capabilities->set_metis_version(konjugate::metisPartitionerVersion());
        for (const auto& id : optimizerBackendIds) capabilities->add_optimizer_backend_ids(id);
        for (const auto& mode : parameterScheduleModes) capabilities->add_parameter_schedule_modes(mode);
        capabilities->set_held_commands(true);
        writeFramedMessage(std::cout, event);
        konjugate::exitImmediately(0);
    }
    if (argc == 2 && std::string(argv[1]) == "capabilities") {
        // std::cout is fully buffered (not line-buffered) once stdout isn't a terminal -- e.g.
        // piped to a parent process, exactly this CLI's normal use -- so the trailing '\n' above
        // does not itself force a flush the way it would interactively. std::_Exit() below
        // skips the atexit flush that would otherwise cover this, so it must be explicit here
        // (writeFramedMessage()/writeFramedEvent() already flush themselves; this was the one
        // remaining stdout write in this file that didn't).
        std::ostringstream backendIdsJson;
        for (std::size_t index = 0; index < optimizerBackendIds.size(); ++index) {
            if (index > 0) backendIdsJson << ",";
            backendIdsJson << "\"" << optimizerBackendIds[index] << "\"";
        }
        std::ostringstream scheduleModesJson;
        for (std::size_t index = 0; index < parameterScheduleModes.size(); ++index) {
            if (index > 0) scheduleModesJson << ",";
            scheduleModesJson << "\"" << parameterScheduleModes[index] << "\"";
        }
        std::cout << "{\"metis\":{\"available\":"
                  << (konjugate::metisPartitionerAvailable() ? "true" : "false")
                  << ",\"version\":\"" << konjugate::metisPartitionerVersion() << "\"}"
                  << ",\"optimizerBackendIds\":[" << backendIdsJson.str() << "]"
                  << ",\"parameterScheduleModes\":[" << scheduleModesJson.str() << "]"
                  << ",\"heldCommands\":true}\n";
        std::cout.flush();
        konjugate::exitImmediately(0);
    }
    // Generic native-build command, not specific to any one caller -- given an explicit source
    // file and glue file (two ordinary C++ translation units, compiled and linked together in one
    // invocation), produces a shared library at the given output path. Reuses the exact
    // compiler-discovery/flag logic buildCppProvider() already relies on (cppToolchain.hpp), just
    // parameterized by explicit paths instead of provider-specific hash-based caching. Used by the
    // FMU-export feature to build the generated simulation's shared library; deliberately generic
    // so it isn't FMI-specific -- the engine doesn't need to know anything about FMI.
    if (argc >= 4 && std::string(argv[1]) == "buildSharedLibrary") {
        const std::filesystem::path sourcePath = argv[2];
        const std::filesystem::path gluePath = argv[3];
        const auto outputOption = optionPath(argc, argv, "--output").string();
        if (outputOption.empty()) {
            std::cerr << "buildSharedLibrary requires --output <path>.\n";
            konjugate::exitImmediately(64);
        }
        const auto sdkPathOption = optionPath(argc, argv, "--sdk-path").string();
        const auto compilerOption = optionPath(argc, argv, "--compiler").string();
        // --target: another platform, for Konjugate's own compiler (an Every platform FMU export, docs/proposals/oneCompilerEveryPlatform.md).
        const auto targetOption = optionPath(argc, argv, "--target").string();
        konjugate::cppToolchain::buildNativeArtifact(sourcePath, gluePath,
            sdkPathOption.empty() ? std::filesystem::path() : std::filesystem::path(sdkPathOption) / "include",
            outputOption, /*sharedLibrary=*/true, compilerOption, "the shared library", /*needsDynamicLoaderLibrary=*/false,
            /*selfContained=*/true, targetOption);
        konjugate::exitImmediately(0);
    }
    // A shared library built from an FMU's own C or C++ sources (docs/proposals/sourceFmuImport.md): `buildFmuSources <plan.json>
    // [--compiler <C compiler>] [--cxx-compiler <C++ compiler>] [--print-steps] [--progress]`. The plan (as tests/engine/fixtures/fmuSourceBuildReference.mjs writes it; the app builds with buildFmu) says
    // the source root, the object directory, the library to write, the folders searched first (the FMI standard's headers), each
    // source file set and the libraries; the engine turns it into the compiler's argument lists (cppToolchain.cpp, the same
    // compiler discovery, macOS SDK and MSVC environment as buildSharedLibrary) and runs them with a time limit, never through a
    // shell. --print-steps writes the argument lists as JSON instead of running them: what a build's cache key is made from.
    if (argc >= 3 && std::string(argv[1]) == "buildFmuSources") {
        boost::property_tree::ptree planTree;
        boost::property_tree::read_json(argv[2], planTree);
        konjugate::cppToolchain::SourceLibraryPlan plan;
        plan.sourceRoot = planTree.get<std::string>("sourceRoot");
        plan.objectDirectory = planTree.get<std::string>("objectDirectory");
        plan.artifactPath = planTree.get<std::string>("output");
        plan.threads = planTree.get<bool>("threads", false);
        plan.timeoutSeconds = planTree.get<int>("timeoutSeconds", 300);
        const auto strings = [](const boost::property_tree::ptree& tree, const std::string& key) {
            std::vector<std::string> values;
            if (const auto child = tree.get_child_optional(key)) for (const auto& item : *child) values.push_back(item.second.get_value<std::string>());
            return values;
        };
        for (const auto& directory : strings(planTree, "includeFirst")) plan.includeFirst.emplace_back(directory);
        plan.libraries = strings(planTree, "libraries");
        if (const auto sets = planTree.get_child_optional("sets")) {
            for (const auto& item : *sets) {
                konjugate::cppToolchain::SourceSet set;
                set.language = item.second.get<std::string>("language", "c");
                set.standard = item.second.get<std::string>("standard", "");
                set.files = strings(item.second, "files");
                set.definitions = strings(item.second, "definitions");
                set.includeDirectories = strings(item.second, "includeDirectories");
                set.options = strings(item.second, "compilerOptions");
                plan.sets.push_back(std::move(set));
            }
        }
        const auto steps = konjugate::cppToolchain::sourceLibrarySteps(plan, optionPath(argc, argv, "--compiler").string(), optionPath(argc, argv, "--cxx-compiler").string());
        if (hasFlag(argc, argv, "--print-steps")) {
            const auto quoted = [](const std::string& text) {
                std::string out = "\"";
                for (const unsigned char character : text) {
                    if (character == '"' || character == '\\') { out += '\\'; out += static_cast<char>(character); }
                    else if (character < 0x20) { char escaped[8]; std::snprintf(escaped, sizeof escaped, "\\u%04x", character); out += escaped; }
                    else out += static_cast<char>(character);
                }
                return out + "\"";
            };
            std::cout << "[";
            for (std::size_t index = 0; index < steps.size(); ++index) {
                std::cout << (index ? "," : "") << "{\"what\":" << quoted(steps[index].what) << ",\"compiler\":" << quoted(steps[index].compiler) << ",\"arguments\":[";
                for (std::size_t argument = 0; argument < steps[index].arguments.size(); ++argument) std::cout << (argument ? "," : "") << quoted(steps[index].arguments[argument]);
                std::cout << "]}";
            }
            std::cout << "]\n" << std::flush;
            konjugate::exitImmediately(0);
        }
        // --progress: a line before each step, "step <n> of <count>: <what>", for the app's progress.
        const bool progress = hasFlag(argc, argv, "--progress");
        konjugate::cppToolchain::buildSourceLibrary(plan, steps, [progress](std::size_t index, std::size_t count, const konjugate::cppToolchain::BuildStep& step) {
            if (progress) std::cout << "step " << (index + 1) << " of " << count << ": " << step.what << '\n' << std::flush;
        });
        konjugate::exitImmediately(0);
    }
    // The complementary half of buildSharedLibrary/fmiGlue.cpp: loads a compiled FMI2
    // Co-Simulation shared library (e.g. extracted from a Konjugate-exported .fmu) and drives it
    // through the real FMI2 C API, writing a CSV a caller can diff against the real engine's own
    // run of the same model. Used today as a narrow, dependency-free round-trip validator for
    // Konjugate's own FMU export, not a general-purpose FMI import capability. See fmiImport.hpp
    // and docs/codeExport.md.
#ifndef __EMSCRIPTEN__
    if (argc >= 3 && std::string(argv[1]) == "runFmu") {
        const std::filesystem::path libraryPath = argv[2];
        const auto stateCountOption = optionPath(argc, argv, "--state-count").string();
        const auto configurationOption = optionPath(argc, argv, "--configuration").string();
        const auto outputOption = optionPath(argc, argv, "--output").string();
        if (stateCountOption.empty() || configurationOption.empty() || outputOption.empty()) {
            std::cerr << "runFmu requires --state-count, --configuration and --output.\n";
            konjugate::exitImmediately(64);
        }
        bool verifyRollback = false;
        for (int index = 3; index < argc; ++index) {
            if (std::string(argv[index]) == "--verify-rollback") verifyRollback = true;
        }
        boost::property_tree::ptree runConfiguration;
        boost::property_tree::read_json(configurationOption, runConfiguration);
        konjugate::runFmu(libraryPath, std::stoi(stateCountOption),
            runConfiguration.get<double>("targetTime"), runConfiguration.get<double>("globalTimeStep"),
            runConfiguration.get<double>("outputInterval"), outputOption, verifyRollback,
            optionPath(argc, argv, "--guid").string().empty() ? std::string("guid") : optionPath(argc, argv, "--guid").string());
        konjugate::exitImmediately(0);
    }
#endif
    // Check program (docs/programs.md, "Testing a program"): a version 2 program's standard checks, run through the transport a run
    // uses. --configuration holds { kind, providers, inputs, time }; the answer is written to --report as JSON. testProgram is the code
    // editor's Test: the same checks and a trace, its configuration also holding { steps, stepSize }.
    if (argc >= 3 && (std::string(argv[1]) == "checkProgram" || std::string(argv[1]) == "testProgram")) {
        const auto configurationOption = optionPath(argc, argv, "--configuration").string();
        const auto reportOption = optionPath(argc, argv, "--report").string();
        if (configurationOption.empty() || reportOption.empty()) {
            std::cerr << argv[1] << " requires --configuration and --report.\n";
            konjugate::exitImmediately(64);
        }
        boost::property_tree::ptree check;
        boost::property_tree::read_json(configurationOption, check);
        auto providerConfig = programProviders(check, argc, argv, check.get<std::string>("kind", "python"));
        std::unordered_map<std::string, double> inputs;
        if (const auto given = check.get_child_optional("inputs")) for (const auto& [key, value] : *given) inputs[key] = value.get_value<double>();
        const auto kind = check.get<std::string>("kind", "python");
        const auto source = readTextFile(argv[2]);
        const auto time = check.get<double>("time", 0);
        const auto answer = std::string(argv[1]) == "checkProgram" ? konjugate::checkProgram(kind, source, providerConfig, inputs, time)
            : konjugate::testProgram(kind, source, providerConfig, inputs, time,
                  konjugate::ProgramTestRequest{std::clamp(check.get<int>("steps", 0), 0, 100000), check.get<double>("stepSize", 0)});
        std::ofstream reportStream(reportOption, std::ios::trunc);
        reportStream << answer << '\n';
        reportStream.close();
        konjugate::exitImmediately(reportStream ? 0 : 1);
    }
    // Describe program (docs/engineCli.md): a version 2 program's ports, memory and clock, with lines and conversions, for the code
    // editor's Ports. --configuration holds { kind, providers, inputs, ports: { inputs: { key: unit }, outputs: { key: { unit, rate } } } }.
    if (argc >= 3 && std::string(argv[1]) == "describeProgram") {
        const auto configurationOption = optionPath(argc, argv, "--configuration").string();
        const auto reportOption = optionPath(argc, argv, "--report").string();
        if (configurationOption.empty() || reportOption.empty()) {
            std::cerr << "describeProgram requires --configuration and --report.\n";
            konjugate::exitImmediately(64);
        }
        boost::property_tree::ptree check;
        boost::property_tree::read_json(configurationOption, check);
        auto providerConfig = programProviders(check, argc, argv, check.get<std::string>("kind", "python"));
        std::unordered_map<std::string, double> inputs;
        if (const auto given = check.get_child_optional("inputs")) for (const auto& [key, value] : *given) inputs[key] = value.get_value<double>();
        konjugate::ProgramPortUnits ports;
        if (const auto bound = check.get_child_optional("ports.inputs")) for (const auto& [key, value] : *bound) ports.inputs[key] = value.get_value<std::string>();
        if (const auto states = check.get_child_optional("ports.outputs")) for (const auto& [key, value] : *states) {
            ports.outputs[key] = {value.get<std::string>("unit", ""), value.get<bool>("rate", true)};
        }
        const auto answer = konjugate::describeProgram(check.get<std::string>("kind", "python"), readTextFile(argv[2]), providerConfig, ports, inputs);
        std::ofstream reportStream(reportOption, std::ios::trunc);
        reportStream << answer << '\n';
        reportStream.close();
        konjugate::exitImmediately(reportStream ? 0 : 1);
    }
    // Describe node program (docs/engineCli.md): a version 1 node program's ports, with names and units, for the settings given
    // (docs/proposals/solverPlugins.md, recommendation 3). --configuration holds { kind, providers, settings }.
    if (argc >= 3 && std::string(argv[1]) == "describeNodeProgram") {
        const auto configurationOption = optionPath(argc, argv, "--configuration").string();
        const auto reportOption = optionPath(argc, argv, "--report").string();
        if (configurationOption.empty() || reportOption.empty()) {
            std::cerr << "describeNodeProgram requires --configuration and --report.\n";
            konjugate::exitImmediately(64);
        }
        boost::property_tree::ptree check;
        boost::property_tree::read_json(configurationOption, check);
        auto providerConfig = programProviders(check, argc, argv, check.get<std::string>("kind", "python"));
        providerConfig.executionMode = konjugate::ProviderExecutionMode::inProcess;
        std::string settings;
        try {
            settings = konjugate::nodeProgramSettingsJson(check);
        } catch (const std::exception& error) {
            std::string message;
            for (const char character : std::string(error.what())) {
                if (character == '"' || character == '\\') message += '\\';
                if (static_cast<unsigned char>(character) >= 0x20) message += character;
            }
            std::ofstream reportStream(reportOption, std::ios::trunc);
            reportStream << "{\"ok\":false,\"inputs\":[],\"outputs\":[],\"problems\":[{\"message\":\"" << message << "\",\"line\":null}]}\n";
            reportStream.close();
            konjugate::exitImmediately(reportStream ? 0 : 1);
        }
        const auto answer = konjugate::describeNodeProgram(check.get<std::string>("kind", "python"), std::filesystem::absolute(argv[2]).string(), providerConfig, settings);
        std::ofstream reportStream(reportOption, std::ios::trunc);
        reportStream << answer << '\n';
        reportStream.close();
        konjugate::exitImmediately(reportStream ? 0 : 1);
    }
    // Fit a table (docs/engineCli.md, docs/proposals/fittedParts.md): candidate equations of a part's runs, scored by cross-validation,
    // the simplest within reach of the best preselected. --configuration holds { inputs, outputs, folds, seed, maximumDegree, transforms,
    // logOutput, ridgePenalties, predictionsFor, forms }; the report is JSON.
    if (argc >= 3 && std::string(argv[1]) == "fitTable") {
        const auto configurationOption = optionPath(argc, argv, "--configuration").string();
        const auto reportOption = optionPath(argc, argv, "--report").string();
        if (configurationOption.empty() || reportOption.empty()) {
            std::cerr << "fitTable requires --configuration and --report.\n";
            konjugate::exitImmediately(64);
        }
        try {
            boost::property_tree::ptree fitConfiguration;
            boost::property_tree::read_json(configurationOption, fitConfiguration);
            const auto answer = konjugate::fitTable(konjugate::parseSampleTable(readTextFile(argv[2])), fitConfiguration);
            std::ofstream reportStream(reportOption, std::ios::trunc);
            reportStream << answer << '\n';
            reportStream.close();
            konjugate::exitImmediately(reportStream ? 0 : 1);
        } catch (const std::exception& error) {
            std::cerr << "FIT_TABLE_FAILED: " << error.what() << "\n";
            konjugate::exitImmediately(1);
        }
    }
    // The command line as a person or a script uses it (docs/engineCli.md; docs/proposals/engineCommandLine.md, stage 1): `run` without
    // --output, writing a CSV or the project with its result, and `validate` printing its report as JSON or writing it to a .json file.
    // The low-level forms below stay as the app's live runs and validations use them.
    if (konjugate::isPortableCommand(argc, argv)) konjugate::runPortableCommand(argc, argv);
    if (argc < 3) {
        const auto& name = konjugate::invokedName();
        const std::string indent(7, ' ');
        std::cerr << "Usage: " << name << " run <project.kjt> [--configuration <name|id|file.json>] [--target-time <seconds>] [--record-array-parts] [--output-csv <file>] [--output-kjt <file>] [--report <file.json>]\n"
                  << indent << name << " validate <project.kjt> [--report <file.json>]\n"
                  << indent << name << " batch <project.kjt> (--parameters <table.csv> | --design latin-hypercube --ranges <ranges.json> --samples <n> --seed <n>) --output-dir <dir> [--slice <i>/<n>] [--jobs <k>] [--summary <outputs>]\n"
                  << indent << name << " batch-merge <dir>... --output-dir <dir>\n"
                  << indent << name << " cat <project.kjt>   (the project as canonical JSON lines, for Git; never decrypted)\n"
                  << indent << name << " toolchains install [--python] [--zig]\n"
                  << indent << name << " describeFmu <file.fmu> [--report <file.json>]\n"
                  << indent << name << " buildFmu <installed FMU folder> [--interface coSimulation|modelExchange] [--rebuild] [--prefer] [--confirmed] [--timeout <s>] [--report <file.json>]\n"
                  << indent << name << " resultCsv <result> --project <project.kjt> --output <file.csv> [--end-time <seconds>]\n"
                  << indent << name << " capabilities | <inspect|validate|run> <project.kjt> [--report report.bin] [--configuration run.json --output result.bin --control-stream protobuf]\n"
                  << indent << name << " session <project.kjt> --configuration session.json   (protobuf commands on stdin, events on stdout)\n"
                  << indent << name << " convert <result> --output <result>   (a result written as it grew, as a project keeps it)\n"
                  << indent << name << " prepare <project.kjt> --output <document.json>   (the project's document as the engine runs it)\n"
                  << indent << name << " infer <series.csv> --report report.json [--skeleton-threshold X] [--coefficient-threshold X] [--validation-fraction X] [--lags 1] [--ridge-penalties 0.01,0.1,1.0,10.0] [--degrees 1,3]\n"
                  << indent << name << " fitTable <samples.csv> --configuration fit.json --report report.json\n"
                  << indent << name << " fit <project.kjt> <measured.csv> --report report.json [--backend nlopt-bobyqa] [--max-iterations 200] [--max-seconds 600] [--stop-file path] [--progress-stream] [--objective-file objective.json]\n";
        konjugate::exitImmediately(64);
    }
    const std::string command = argv[1];
    const auto report = optionPath(argc, argv, "--report");
    const auto configurationPath = optionPath(argc, argv, "--configuration");
    const auto outputPath = optionPath(argc, argv, "--output");
    if ((command != "inspect" && command != "validate" && command != "run" && command != "infer" && command != "fit" && command != "session" && command != "convert" && command != "prepare") ||
        ((command == "inspect" || command == "validate" || command == "infer" || command == "fit") && report.empty()) ||
        (command == "run" && (configurationPath.empty() || outputPath.empty())) ||
        ((command == "convert" || command == "prepare") && outputPath.empty()) ||
        (command == "session" && configurationPath.empty()) ||
        (command == "fit" && argc < 4)) {
        std::cerr << "The selected command requires its report, configuration, and output paths.\n";
        konjugate::exitImmediately(64);
    }
    // A result written as it grew, as the version a project keeps (docs/resultFileFormat.md).
    if (command == "convert") {
        konjugate::convertToVersion2(argv[2], outputPath);
        konjugate::exitImmediately(0);
    }
    // infer takes a CSV, not a .kjt project -- every other command still requires the container
    // extension check below. fit takes both a .kjt project (argv[2]) and a measured CSV
    // (argv[3]) -- only the project half needs the extension check.
    if (command != "infer" && !hasKjtExtension(argv[2])) {
        std::cerr << "UNSUPPORTED_FILE_FORMAT: Only .kjt project files are supported.\n";
        konjugate::exitImmediately(3);
    }
        if (command == "infer") {
            const auto series = konjugate::parseInferenceCsv(readTextFile(argv[2]));
            const auto config = inferenceConfigFromArgs(argc, argv);
            const auto inferenceResult = konjugate::inferGraph(series, config);
            konjugate::writeInferenceReport(report, inferenceResult);
            konjugate::exitImmediately(0);
        }
        if (command == "inspect") {
            const auto inspection = konjugate::inspectProject(argv[2]);
            konjugate::writeInspectionReport(report, inspection.format, inspection.version, inspection.encrypted);
            konjugate::exitImmediately(0);
        }
        const auto passwordValue = std::getenv("KONJUGATE_PASSWORD");
        auto opened = konjugate::openProject(argv[2], passwordValue ? passwordValue : "");
        // The project as it is, prepared here as the app prepared it (docs/proposals/engineCommandLine.md, stage 2): its subsystems
        // flattened, its groups' records taken out, its arrays packed and its algebraic states marked. One prepared already is as it was.
        // Where its FMUs are found (fmuResolution.cpp, stage 5): the library, and the FMUs the project keeps, unpacked into the cache.
        const auto folders = konjugate::runFoldersFrom(argc, argv);
        konjugate::fmu::FmuContext fmus;
        fmus.library = folders.library;
        fmus.cache = folders.cache;
        fmus.toolchains = folders.toolchains;
        fmus.attachments = &opened.attachments;
        fmus.noFmus = hasFlag(argc, argv, "--no-fmus");
        fmus.buildFmus = hasFlag(argc, argv, "--build-fmus");
        if (command == "prepare") {
            std::ofstream out(outputPath, std::ios::binary | std::ios::trunc);
            out << konjugate::preparedDocumentText(opened);
            out.close();
            konjugate::exitImmediately(out ? 0 : 5);
        }
        // Its plugins resolved from the library (pluginResolution.cpp, stage 3) and its FMUs (fmuResolution.cpp, stage 5), as the app resolved
        // them before handing it over. The web edition's engine has no library, and refuses a node that needs an FMU.
#ifndef __EMSCRIPTEN__
        // A node's file and folder settings are found first from its project's folder, which the app names (--project-directory): the
        // file given here is the app's copy in a folder of its own. None for a project not saved.
        const auto projectDirectory = optionPath(argc, argv, "--project-directory");
        const konjugate::PluginLibrary pluginLibrary{folders.library, projectDirectory.empty() ? std::filesystem::path() : std::filesystem::absolute(projectDirectory), konjugate::konjugateVersion()};
        auto stepNames = konjugate::pluginResolutionNames();
        for (const auto name : konjugate::fmu::fmuResolutionNames()) stepNames.push_back(name);
        const konjugate::DocumentStep resolutionStep{stepNames, [&pluginLibrary, &fmus](konjugate::jsonText::Value& prepared) {
            const bool plugins = konjugate::resolvePlugins(prepared, pluginLibrary);
            return konjugate::fmu::resolveFmus(prepared, fmus) || plugins;
        }};
        konjugate::prepareOpenedProject(opened, &resolutionStep);
#else
        const konjugate::DocumentStep resolutionStep{konjugate::fmu::fmuResolutionNames(),
            [&fmus](konjugate::jsonText::Value& prepared) { return konjugate::fmu::resolveFmus(prepared, fmus); }};
        konjugate::prepareOpenedProject(opened, &resolutionStep);
#endif
        // What its programs need of the toolchains (toolchains.cpp), for the commands that run them: read from its text, before the text is
        // let go. Python when the text names it, as the app decided (engineAdapter.mjs mentionsPython); C++ read from the document below,
        // only when the text names it at all.
        konjugate::toolchains::Needs needs;
        const bool runsPrograms = command == "run" || command == "session" || command == "fit";
        const auto names = konjugate::toolchains::textNames;
        bool mentionsPython = false;
        bool mentionsCpp = false;
        if (runsPrograms && !opened.chunked) {
            mentionsPython = names(opened.json, "python");
            mentionsCpp = names(opened.json, "\"cpp\"");
        } else if (runsPrograms) {
            for (std::size_t index = 0; index < opened.chunks->chunkCount(); ++index) {
                const auto chunk = opened.chunks->readChunkJson(index);
                needs.python = needs.python || names(chunk, "python");
                needs.cpp = needs.cpp || names(chunk, "\"cpp\"");
            }
        }
        boost::property_tree::ptree document;
        konjugate::ValidationResult result;
        std::unique_ptr<konjugate::ChunkedModelSource> chunkedSource;
        if (!opened.chunked) {
            // Boost's own JSON parser run straight over the text, rather than through read_json's istream, which reads it a character at a
            // time through a stream buffer: the same parse, tree and error positions, in a fraction of the time for a large model. It is
            // the parser read_json itself calls (boost/property_tree/json_parser/detail/read.hpp), with Boost pinned by vcpkg's baseline.
            {
                using Callbacks = konjugate::BoundedJsonCallbacks<boost::property_tree::ptree>;
                Callbacks callbacks;
                boost::property_tree::json_parser::detail::encoding<char> encoding;
                boost::property_tree::json_parser::detail::read_json_internal(
                    opened.json.cbegin(), opened.json.cend(), encoding, callbacks, std::string{});
                document.swap(callbacks.output());
            }
            std::string{}.swap(opened.json);
            if (mentionsCpp) needs = konjugate::toolchains::needsOf(document, mentionsPython);
            else needs.python = mentionsPython;
            // Relationship arrays (docs/relationshipArrays.md): validation and compiling read each array's members one at a time; a fit, which
            // writes the values it tries into the model's relationships, works on them expanded, as the app would store them separately.
            if (command == "fit") konjugate::expandRelationshipArrays(document);
            result = konjugate::validateModel(document);
        } else {
            chunkedSource = std::make_unique<konjugate::ChunkedModelSource>(*opened.chunks);
            result = konjugate::validateModel(*chunkedSource);
            // Every chunk read, so a damaged one the model's passes never read (subsystemDefinitions, resultComponents) is refused as the
            // app's reader refuses it; those validation read are not read again.
            chunkedSource->verifyAllChunks();
        }
        if (command == "validate") {
            konjugate::writeValidationReport(report, result);
            konjugate::exitImmediately(result.valid ? 0 : 2);
        }
        if (!result.valid) {
            std::cerr << "MODEL_INVALID: The model must pass validation before it can run.\n";
            konjugate::exitImmediately(2);
        }
        if (command == "fit") {
            konjugate::FittingProblem problem;
            // A model read chunk by chunk is fitted chunk by chunk (FittingProblem::baseSource): no trial holds its whole tree or expands
            // its arrays. The chunks' reader lives in `opened`, until the process exits.
            if (chunkedSource) problem.baseSource = std::shared_ptr<const konjugate::ModelSource>(std::move(chunkedSource));
            else problem.baseDocument = document;
            // An objective file replaces the squared error against the CSV with an expression (see fittingObjective.hpp); the CSV is then
            // optional and only supplies columns the expression names.
            const auto objectiveFile = optionPath(argc, argv, "--objective-file");
            const auto csvText = readTextFile(argv[3]);
            if (objectiveFile.empty() || csvText.find_first_not_of(" \t\r\n") != std::string::npos) problem.measured = konjugate::parseInferenceCsv(csvText);
            problem.tunableParameters = problem.baseSource ? konjugate::findTunableParameters(*problem.baseSource)
                                                           : konjugate::findTunableParameters(document);
            if (problem.tunableParameters.empty()) {
                throw std::runtime_error("The model has no parameters marked tunable (parameters[].tuning).");
            }
            if (objectiveFile.empty()) {
                problem.mapping = problem.baseSource ? konjugate::autoMapColumnsToStates(problem.measured.columnNames, *problem.baseSource)
                                                     : konjugate::autoMapColumnsToStates(problem.measured.columnNames, document);
                if (problem.mapping.empty()) {
                    throw std::runtime_error("None of the measured CSV's columns matched a state in the model.");
                }
            } else {
                konjugate::loadFittingObjective(objectiveFile, problem);
            }
            // A run configuration (as `run` takes one) gives the toolchains the trials' programs and FMUs run with: its `providers`.
            if (!configurationPath.empty()) {
                boost::property_tree::ptree runConfiguration;
                boost::property_tree::read_json(configurationPath.string(), runConfiguration);
                if (const auto providers = runConfiguration.get_child_optional("providers")) problem.providers = *providers;
            }
            // The trials' toolchains, and an objective program's, found as a run's are (toolchains.cpp).
            if (!problem.providers.empty()) {
                auto fitNeeds = needs;
                if (problem.program) {
                    fitNeeds.cpp = fitNeeds.cpp || problem.program->language == "cpp";
                    fitNeeds.python = fitNeeds.python || problem.program->language == "python";
                }
                konjugate::toolchains::completeProviders(problem.providers, folders, fitNeeds, false);
                if (problem.program) {
                    if (problem.program->cppCompiler.empty()) problem.program->cppCompiler = problem.providers.get<std::string>("cpp.compiler", "");
                    if (problem.program->pythonInterpreter.empty()) problem.program->pythonInterpreter = problem.providers.get<std::string>("python.interpreter", "");
                    if (problem.program->cppSdkPath.empty()) problem.program->cppSdkPath = problem.providers.get<std::string>("cpp.sdkPath", "");
                    if (problem.program->pythonSdkPath.empty()) problem.program->pythonSdkPath = problem.providers.get<std::string>("python.sdkPath", "");
                    if (problem.program->buildDirectory.empty()) problem.program->buildDirectory = problem.providers.get<std::string>("buildDirectory", "");
                }
            }
            const auto backendOption = optionPath(argc, argv, "--backend").string();
            if (!backendOption.empty()) problem.optimizerBackendId = backendOption;
            const auto maxIterationsOption = optionPath(argc, argv, "--max-iterations").string();
            if (!maxIterationsOption.empty()) problem.options.maxIterations = static_cast<std::size_t>(std::stoul(maxIterationsOption));
            const auto maxSecondsOption = optionPath(argc, argv, "--max-seconds").string();
            if (!maxSecondsOption.empty()) problem.options.maxSeconds = std::stod(maxSecondsOption);
            // "exact" (the default): a gradient search takes exact gradients where the model allows them; "differences" everywhere; "check"
            // fits nothing, and writes as JSON the gradient a fit would take at the starting values and each of --check-points (a JSON
            // array of arrays of values), beside central differences (checkFittingGradient).
            const auto gradientOption = optionPath(argc, argv, "--gradient").string();
            if (!gradientOption.empty() && gradientOption != "exact" && gradientOption != "differences" && gradientOption != "check") {
                throw std::runtime_error("--gradient is exact, differences or check.");
            }
            problem.options.exactGradients = gradientOption != "differences";
            if (gradientOption == "check") {
                std::vector<std::vector<double>> points{{}};
                for (const auto& tunable : problem.tunableParameters) points.front().push_back(tunable.initialValue);
                const auto pointsFile = optionPath(argc, argv, "--check-points");
                if (!pointsFile.empty()) {
                    boost::property_tree::ptree given;
                    boost::property_tree::read_json(pointsFile.string(), given);
                    for (const auto& [key, point] : given) {
                        points.emplace_back();
                        for (const auto& [index, value] : point) points.back().push_back(value.get_value<double>());
                    }
                }
                const auto check = konjugate::checkFittingGradient(problem, points);
                const auto numbers = [](const std::vector<double>& values) {
                    std::ostringstream text;
                    text.precision(17);
                    text << '[';
                    for (std::size_t index = 0; index < values.size(); ++index) {
                        if (index) text << ',';
                        if (std::isfinite(values[index])) text << values[index];
                        else text << "null";
                    }
                    text << ']';
                    return text.str();
                };
                const auto quoted = [](const std::string& text) {
                    boost::property_tree::ptree holder;
                    holder.put("text", text);
                    std::ostringstream written;
                    boost::property_tree::write_json(written, holder, false);
                    const auto json = written.str();
                    return json.substr(json.find(':') + 1, json.rfind('}') - json.find(':') - 1);
                };
                std::ofstream out(report, std::ios::trunc);
                out << "{\"kind\":" << quoted(check.kind) << ",\"reason\":" << quoted(check.reasonCode) << ",\"parameterIds\":[";
                for (std::size_t index = 0; index < check.parameterIds.size(); ++index) out << (index ? "," : "") << check.parameterIds[index];
                out << "],\"exact\":[";
                for (std::size_t index = 0; index < check.exact.size(); ++index) out << (index ? "," : "") << (check.exact[index] ? "true" : "false");
                out << "],\"points\":[";
                for (std::size_t index = 0; index < check.points.size(); ++index) {
                    const auto& point = check.points[index];
                    out << (index ? "," : "") << "{\"values\":" << numbers(point.values) << ",\"objective\":" << numbers({point.objective}).substr(1, numbers({point.objective}).size() - 2)
                        << ",\"plainObjective\":" << numbers({point.plainObjective}).substr(1, numbers({point.plainObjective}).size() - 2)
                        << ",\"gradient\":" << numbers(point.gradient) << ",\"differences\":" << numbers(point.differences)
                        << ",\"finerDifferences\":" << numbers(point.finerDifferences) << ",\"unavailable\":" << quoted(point.unavailable) << "}";
                }
                out << "]}\n";
                out.close();
                konjugate::exitImmediately(out ? 0 : 1);
            }
            // The app asks a running fit to stop by creating this file (a file, not a signal or a message, so it works the same on
            // every platform and from any language); the best values found so far are then reported as usual.
            const auto stopFile = optionPath(argc, argv, "--stop-file");
            konjugate::FittingMonitor monitor;
            if (!stopFile.empty()) monitor.stopRequested = [stopFile] { std::error_code ignored; return std::filesystem::exists(stopFile, ignored); };
            if (hasFlag(argc, argv, "--progress-stream")) {
                monitor.onTrial = [](const konjugate::FittingTrialEvent& trial) {
                    konjugate::protocol::FittingProgressEvent event;
                    event.set_iteration(trial.iteration);
                    event.set_loss(trial.loss);
                    event.set_best_loss(trial.bestLoss);
                    event.set_failed(trial.failed);
                    event.set_failed_trials(trial.failedTrials);
                    event.set_elapsed_seconds(trial.elapsedSeconds);
                    for (const auto value : trial.parameterValues) event.add_parameter_values(value);
                    for (const auto value : trial.bestParameterValues) event.add_best_parameter_values(value);
                    event.set_baseline(trial.baseline);
                    event.set_violation(trial.violation);
                    event.set_best_violation(trial.bestViolation);
                    for (const auto id : trial.parameterIds) event.add_parameter_ids(id);
                    if (trial.baseline) {
                        event.set_backend(trial.backend);
                        event.set_backend_choice(trial.backendChoice);
                        event.set_gradient(trial.gradient);
                        event.set_gradient_reason(trial.gradientReason);
                        event.set_gradient_exact_parameters(trial.gradientExactParameters);
                        event.set_gradient_parameters(trial.gradientParameters);
                    }
                    writeFramedMessage(std::cout, event);
                };
            }
            const auto fittingReport = konjugate::runParameterFit(problem, nullptr, monitor);
            konjugate::writeFittingReport(report, fittingReport);
            konjugate::exitImmediately(fittingReport.converged ? 0 : 1);
        }
        boost::property_tree::ptree configuration;
        boost::property_tree::read_json(configurationPath.string(), configuration);
        // Its programs' toolchains, found and made ready as the app did before it started the engine (toolchains.cpp, stage 3).
        if (const auto providers = configuration.get_child_optional("providers")) {
            // A node's C++ program, which runs only in process, looked for in a chunked model's nodes when its text names C++ at all.
            if (chunkedSource && needs.cpp) {
                chunkedSource->forEachNode([&needs](const boost::property_tree::ptree& node) {
                    if (node.get<std::string>("implementation.kind", "") == "cpp") needs.inProcessNodeProvider = true;
                });
            }
            konjugate::toolchains::completeProviders(*providers, folders, needs, false);
        }
        auto executionPlan = result.plan;
        // A session always speaks protobuf both ways (docs/proposals/liveEngineSession.md): commands on stdin, samples and replies
        // on stdout, until stdin closes.
        if (command == "session") {
#ifdef __EMSCRIPTEN__
            throw std::runtime_error("The web edition has no engine session yet.");
#else
            failureEvents = &std::cout;
            if (!executionPlan && chunkedSource) {
                executionPlan = std::make_shared<const konjugate::ExecutionPlan>(konjugate::compileExecutionPlan(*chunkedSource));
            }
            chunkedSource.reset();
            opened.chunks.reset();
            konjugate::runSession(document, configuration, &std::cin, &std::cout, executionPlan);
            std::cout.flush();
            konjugate::exitImmediately(0);
#endif
        }
        const auto protobufEvents = optionPath(argc, argv, "--event-stream").string() == "protobuf";
        const auto controlStream = optionPath(argc, argv, "--control-stream").string();
        if (!controlStream.empty() && controlStream != "protobuf") {
            throw std::runtime_error("The requested engine control protocol is unsupported.");
        }
        const auto protobufControls = controlStream == "protobuf";
#ifdef __EMSCRIPTEN__
        if (protobufEvents) failureEvents = &emJsEventStream;
        if (!executionPlan && chunkedSource) {
            executionPlan = std::make_shared<const konjugate::ExecutionPlan>(konjugate::compileExecutionPlan(*chunkedSource));
        }
        chunkedSource.reset();
        opened.chunks.reset();
        konjugate::runSimulation(document, configuration, outputPath, protobufControls ? &std::cin : nullptr,
            protobufEvents ? &emJsEventStream : nullptr, executionPlan);
#else
        if (protobufEvents) failureEvents = &std::cout;
        if (!executionPlan && chunkedSource) {
            executionPlan = std::make_shared<const konjugate::ExecutionPlan>(konjugate::compileExecutionPlan(*chunkedSource));
        }
        chunkedSource.reset();
        opened.chunks.reset();
        konjugate::runSimulation(document, configuration, outputPath, protobufControls ? &std::cin : nullptr,
            protobufEvents ? &std::cout : nullptr, executionPlan);
#endif
        konjugate::exitImmediately(0);
    } catch (const konjugate::ContainerError& error) {
        std::cerr << error.code << ": " << error.what() << '\n';
        konjugate::exitImmediately(error.code == "PASSWORD_REQUIRED" || error.code == "DECRYPTION_FAILED" || error.code == "UNSUPPORTED_ENCRYPTION" ? 4 : 3);
    } catch (const std::exception& error) {
        sendRunFailure(failureEvents, error);
        // A plugin that cannot be used is said by its code (PLUGIN_NOT_INSTALLED, ...), as the app's resolver said it.
        const auto* coded = dynamic_cast<const konjugate::MessageCode*>(&error);
        auto pluginCode = coded ? konjugate::pluginRefusalCode(coded->code()) : std::string();
        // An FMU that cannot be run, likewise (FMU_NOT_INSTALLED, ...).
        if (pluginCode.empty() && coded) pluginCode = konjugate::fmu::fmuRefusalCode(coded->code());
        // A project the preparation cannot read (a damaged relationship array), likewise (RELATIONSHIP_ARRAY_INVALID).
        if (pluginCode.empty() && coded) pluginCode = konjugate::preparationRefusalCode(coded->code());
        std::cerr << (pluginCode.empty() ? std::string("ENGINE_FAILURE") : pluginCode) << ": " << error.what() << '\n';
        // For the app (KONJUGATE_APP_EVENTS=json), a plugin refused or Konjugate's Python not made ready by its code and values, to say it in
        // the person's language as it did when it did those itself.
        if (coded && (!pluginCode.empty() || coded->code() == "pythonNotPrepared") && std::getenv("KONJUGATE_APP_EVENTS") && std::string(std::getenv("KONJUGATE_APP_EVENTS")) == "json") {
            std::cerr << "PREPARATION_REFUSED " << konjugate::pluginRefusalJson(*coded) << '\n';
        }
        // A plugin or an FMU refused, or a project that cannot be read, is the input's (3), as the portable commands say it; only the engine's own failure is 5.
        konjugate::exitImmediately(pluginCode.empty() ? 5 : 3);
    }
}
