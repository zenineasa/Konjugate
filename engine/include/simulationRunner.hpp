/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include <boost/property_tree/ptree.hpp>
#include <filesystem>
#include <istream>
#include <memory>
#include <ostream>

namespace konjugate {

struct ExecutionPlan;
struct SensitivityRequest;

// plan, when given, is the document's execution plan already compiled (by validateModel); otherwise the run compiles
// it. sensitivities, when given, asks for the run's forward sensitivities (sensitivities.hpp), worked out beside it without changing
// any of its numbers; the request says whether they were, and why not. controlStream, when non-null, must outlive the entire process: it is read from a detached
// background thread (see startControlReader() in simulationRunner.cpp) that is never joined and
// keeps blocking on stream->read() until EOF or an error, including after runSimulation() itself
// returns. The only real caller (main.cpp) passes &std::cin, whose lifetime already spans the
// whole process -- this is not enforced by the type system, so a caller passing anything with a
// shorter lifetime (a stack-local std::istringstream, for instance) would leave the background
// thread holding a dangling pointer. eventStream carries no such requirement: runSimulation()
// only ever dereferences it synchronously within its own call, so the ordinary "valid for the
// duration of the call" contract is enough.
void runSimulation(const boost::property_tree::ptree& document,
                   const boost::property_tree::ptree& configuration,
                   const std::filesystem::path& outputPath,
                   std::istream* controlStream = nullptr,
                   std::ostream* eventStream = nullptr,
                   std::shared_ptr<const ExecutionPlan> plan = nullptr,
                   SensitivityRequest* sensitivities = nullptr);

// A session (docs/proposals/liveEngineSession.md): sets the model up once, then answers commands on controlStream (advance,
// restore a checkpoint or a whole state, append input readings, retain checkpoints) on eventStream until controlStream
// closes. The configuration has a globalTimeStep and outputInterval and no targetTime, and may name `reportedStateIds`
// (the states whose samples are sent; all of them by default) and a `checkpointInterval` (the output interval by default).
void runSession(const boost::property_tree::ptree& document,
                const boost::property_tree::ptree& configuration,
                std::istream* controlStream,
                std::ostream* eventStream,
                std::shared_ptr<const ExecutionPlan> plan = nullptr);

}
