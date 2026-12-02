/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Round-trip tests for the report writers that had no coverage of their own report-writing logic
// before this file existed: writeInferenceReport() (causalInferenceReport.cpp) and
// writeValidationReport()/writeInspectionReport() (validationReport.cpp). writeFittingReport()'s
// equivalent coverage lives in parameterFittingTests.cpp instead, alongside the recovery tests
// that already exercise it end to end. These construct the report structs directly (not through
// inferGraph()/validateModel()) -- what's being tested here is specifically "does the writer
// serialize a given struct correctly", not the inference/validation logic itself, which already
// has its own dedicated test coverage elsewhere.

#include "causalInferenceReport.hpp"
#include "engineProtocol.pb.h"
#include "runFailureCodes.hpp"
#include "validationReport.hpp"
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>

namespace {

void require(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

std::string readBytes(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}

void writeInferenceReportRoundTripsEdgesWithAndWithoutInteractionTerms() {
    konjugate::InferenceResult result;

    konjugate::InferredEdge withInteraction;
    withInteraction.sourceColumn = "sourceTemperature";
    withInteraction.targetColumn = "targetTemperature";
    withInteraction.lag = 1;
    withInteraction.terms = {{1, 0.5}, {2, -0.25}};
    withInteraction.interaction = konjugate::InteractionTerm{0.125};
    withInteraction.intercept = 1.5;
    withInteraction.score = 0.875;
    withInteraction.provenance = "continuousLagged";
    result.edges.push_back(withInteraction);

    konjugate::InferredEdge withoutInteraction;
    withoutInteraction.sourceColumn = "pressure";
    withoutInteraction.targetColumn = "flow";
    withoutInteraction.lag = 0;
    withoutInteraction.terms = {{1, 2.0}};
    // .interaction left unset -- must not round-trip as a zero-valued interaction term.
    withoutInteraction.intercept = 0.0;
    withoutInteraction.score = -std::numeric_limits<double>::infinity(); // a real, reachable case: the held-out score of an unusably bad fit
    withoutInteraction.provenance = "correlationOnly";
    result.edges.push_back(withoutInteraction);

    result.selfTerms.push_back({"targetTemperature", 0.05});

    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateInferenceReportTest.bin";
    konjugate::writeInferenceReport(scratchPath, result);
    const auto bytes = readBytes(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    konjugate::protocol::InferenceReport decoded;
    require(decoded.ParseFromString(bytes), "Expected the written report to parse as a valid InferenceReport protobuf message.");
    require(decoded.edges_size() == 2, "Expected both edges to round-trip.");

    const auto& first = decoded.edges(0);
    require(first.source_column() == "sourceTemperature" && first.target_column() == "targetTemperature", "Expected the first edge's columns to round-trip.");
    require(first.lag() == 1, "Expected the first edge's lag to round-trip.");
    require(first.terms_size() == 2 && first.terms(0).degree() == 1 && first.terms(0).coefficient() == 0.5,
        "Expected the first edge's polynomial terms to round-trip.");
    require(first.has_interaction() && first.interaction().coefficient() == 0.125, "Expected the first edge's interaction term to round-trip as present.");
    require(first.intercept() == 1.5 && first.score() == 0.875, "Expected the first edge's intercept/score to round-trip.");

    const auto& second = decoded.edges(1);
    require(!second.has_interaction(), "Expected the second edge (no interaction term set) to round-trip as absent, not a zero-valued interaction.");
    require(std::isinf(second.score()) && second.score() < 0, "Expected the second edge's -Infinity score to round-trip exactly, not as some finite sentinel.");

    require(decoded.self_terms_size() == 1 && decoded.self_terms(0).target_column() == "targetTemperature" && decoded.self_terms(0).rate() == 0.05,
        "Expected the self term to round-trip.");
}

void writeValidationReportRoundTripsIssuesAndSummary() {
    konjugate::ValidationResult result;
    result.valid = false;
    result.nodeCount = 3;
    result.edgeCount = 2;
    konjugate::ValidationIssue issue;
    issue.code = "stateSymbolInvalid";
    issue.severity = "error";
    issue.message = "The state symbol must be lower-camel-case.";
    issue.location = {"node", "42", "states"};
    issue.arguments.variant("shared").number("limit", 12).entity("state", "state", "7", "Tank · Level");
    result.issues.push_back(issue);

    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateValidationReportTest.bin";
    konjugate::writeValidationReport(scratchPath, result);
    const auto bytes = readBytes(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    konjugate::protocol::ValidationReport decoded;
    require(decoded.ParseFromString(bytes), "Expected the written report to parse as a valid ValidationReport protobuf message.");
    require(decoded.valid() == false, "Expected valid to round-trip.");
    require(decoded.summary().nodes() == 3 && decoded.summary().edges() == 2, "Expected the summary counts to round-trip.");
    require(decoded.issues_size() == 1, "Expected the one issue to round-trip.");
    const auto& issueOut = decoded.issues(0);
    require(issueOut.code() == "stateSymbolInvalid" && issueOut.severity() == "error", "Expected the issue's code/severity to round-trip.");
    require(issueOut.location().kind() == "node" && issueOut.location().entity_id() == "42" && issueOut.location().field() == "states",
        "Expected the issue's location to round-trip.");
    // The values its sentence holds, for the app to say it in the person's language: a text, a number and a part of the model.
    require(issueOut.arguments_size() == 3, "Expected the issue's three arguments to round-trip.");
    require(issueOut.arguments(0).name() == "variant" && issueOut.arguments(0).has_text() && issueOut.arguments(0).text() == "shared" &&
        issueOut.arguments(0).entity_kind().empty(), "Expected a text argument to round-trip.");
    require(issueOut.arguments(1).name() == "limit" && issueOut.arguments(1).has_number() && issueOut.arguments(1).number() == 12,
        "Expected a number argument to round-trip.");
    require(issueOut.arguments(2).name() == "state" && issueOut.arguments(2).text() == "Tank · Level" && issueOut.arguments(2).entity_kind() == "state" &&
        issueOut.arguments(2).entity_id() == "7", "Expected an entity argument to round-trip with its kind, id and name.");
}

// What an FMU's host wrote when it refused a call (refused() in fmiImportedNode.hpp) reads back as its values; anything else is a reason.
std::string argumentText(const konjugate::MessageArguments& arguments, const std::string& name) {
    for (const auto& argument : arguments.items) if (argument.name == name) return argument.number ? std::to_string(*argument.number) : argument.text;
    return "(none)";
}

void nodeProgramErrorReadsAnFmuRefusal() {
    const auto setting = konjugate::nodeProgramError("nodeProgramFailed", "A node program failed: ",
        "The FMU 'Feedthrough' refused fmi3SetInt64 (setting 'Enumeration_input') at t = 0.5: logStatusError: 0 is not a legal value.");
    require(setting.code() == "fmuRefused", "Expected an FMU's refusal to be told apart.");
    require(std::string(setting.what()) == "A node program failed: The FMU 'Feedthrough' refused fmi3SetInt64 (setting 'Enumeration_input') at t = 0.5: "
        "logStatusError: 0 is not a legal value.", "Expected the English to stay as it was.");
    const auto& arguments = setting.arguments();
    require(argumentText(arguments, "model") == "Feedthrough" && argumentText(arguments, "call") == "fmi3SetInt64" &&
        argumentText(arguments, "fatal") == "false" && argumentText(arguments, "doing") == "setting" &&
        argumentText(arguments, "variable") == "Enumeration_input" && argumentText(arguments, "timed") == "true" &&
        argumentText(arguments, "time") == "0.500000" && argumentText(arguments, "said") == "true" &&
        argumentText(arguments, "reason") == "logStatusError: 0 is not a legal value.", "Expected the refusal's values.");

    const auto step = konjugate::nodeProgramError("nodeProgramFailed", "", "The FMU 'Heater' refused fmi2DoStep (a step of 0.1) at t = 3.2: it gave no reason.");
    require(argumentText(step.arguments(), "doing") == "step" && argumentText(step.arguments(), "step") == "0.100000" &&
        argumentText(step.arguments(), "said") == "false" && argumentText(step.arguments(), "reason").empty(), "Expected a step's length and no reason.");

    const auto fatal = konjugate::nodeProgramError("nodeProgramCouldNotStart", "", "The FMU 'Plant' failed fatally in fmi2Instantiate: it gave no reason.");
    require(argumentText(fatal.arguments(), "fatal") == "true" && argumentText(fatal.arguments(), "doing") == "none" &&
        argumentText(fatal.arguments(), "timed") == "false" && argumentText(fatal.arguments(), "time") == "(none)", "Expected a fatal call at no time.");

    const auto other = konjugate::nodeProgramError("nodeProgramFailed", "A node program failed: ", "division by zero");
    require(other.code() == "nodeProgramFailed" && argumentText(other.arguments(), "reason") == "division by zero",
        "Expected another program's failure to keep its code and say its reason.");
    const auto named = konjugate::withNode(other, "12");
    require(named.code() == "nodeProgramFailed" && named.arguments().items.back().entityKind == "node" && named.arguments().items.back().entityId == "12" &&
        std::string(named.what()) == other.what(), "Expected the node to be added and nothing else changed.");
}

void writeInspectionReportRoundTripsFields() {
    const auto scratchPath = std::filesystem::temp_directory_path() / "konjugateInspectionReportTest.bin";
    konjugate::writeInspectionReport(scratchPath, "konjugate", 1, true);
    const auto bytes = readBytes(scratchPath);
    std::error_code removeError;
    std::filesystem::remove(scratchPath, removeError);

    konjugate::protocol::InspectionReport decoded;
    require(decoded.ParseFromString(bytes), "Expected the written report to parse as a valid InspectionReport protobuf message.");
    require(decoded.format() == "konjugate" && decoded.container_version() == 1 && decoded.encrypted() == true,
        "Expected format/containerVersion/encrypted to round-trip.");
}

}

int main() {
    try {
        writeInferenceReportRoundTripsEdgesWithAndWithoutInteractionTerms();
        writeValidationReportRoundTripsIssuesAndSummary();
        nodeProgramErrorReadsAnFmuRefusal();
        writeInspectionReportRoundTripsFields();
        std::cout << "Report protocol tests passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
