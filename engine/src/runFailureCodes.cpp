/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "runFailureCodes.hpp"
#include <cstdlib>
#include <regex>

namespace konjugate {

CodedError nodeProgramError(const std::string& code, const std::string& prefix, const std::string& said) {
    static const std::regex refusal(R"(^The FMU '([\s\S]+?)' (refused|failed fatally in) (\S+)(?: \(([^)]*)\))?(?: at t = (\S+?))?: ([\s\S]*)$)");
    std::smatch match;
    if (!std::regex_match(said, match, refusal)) {
        MessageArguments arguments;
        arguments.text("reason", said);
        return CodedError(code, prefix + said, std::move(arguments));
    }
    MessageArguments arguments;
    arguments.text("model", match[1].str()).flag("fatal", match[2].str() != "refused").text("call", match[3].str());
    // What the call was doing: setting or getting a variable, a step of a length, or nothing said.
    const auto what = match[4].str();
    static const std::regex variable(R"(^(setting|getting) '([\s\S]+)'$)");
    static const std::regex step(R"(^a step of (\S+)$)");
    std::smatch part;
    if (std::regex_match(what, part, variable)) arguments.text("doing", part[1].str()).text("variable", part[2].str());
    else if (std::regex_match(what, part, step)) arguments.text("doing", "step").number("step", std::strtod(part[1].str().c_str(), nullptr));
    else arguments.text("doing", what.empty() ? "none" : "other").text("what", what);
    arguments.flag("timed", match[5].matched);
    if (match[5].matched) arguments.number("time", std::strtod(match[5].str().c_str(), nullptr));
    // "it gave no reason." is the host's words for none.
    auto reason = match[6].str();
    const bool none = reason == "it gave no reason.";
    arguments.flag("said", !none).text("reason", none ? std::string() : reason);
    return CodedError("fmuRefused", prefix + said, std::move(arguments));
}

CodedError withNode(const CodedError& error, const std::string& nodeId) {
    auto arguments = error.arguments();
    arguments.entity("node", "node", nodeId, "");
    return CodedError(error.code(), error.what(), std::move(arguments));
}

}
