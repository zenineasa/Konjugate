/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

#include "messageArguments.hpp"
#include <string>

namespace konjugate {

// Why a node program stopped a run, as a CodedError (docs/proposals/i18n.md, Engine messages): `prefix` the engine's own words
// ("A node program failed: "), `said` what the program said. What an FMU said when it refused a call is written by its host
// (refused() in engine/include/konjugate/fmiImportedNode.hpp, compiled into the FMU's wrapper, whose text is all that crosses the
// in-process ABI), "The FMU 'model' refused call (what) at t = time: reason."; it is read back here into code fmuRefused with
// its model, call, what it was doing, time and reason. Anything else is `code` with `reason`, the program's own words.
CodedError nodeProgramError(const std::string& code, const std::string& prefix, const std::string& said);

// The same error with the node it is about added (an entity argument "node"), for the run's caller to name.
CodedError withNode(const CodedError& error, const std::string& nodeId);

}
