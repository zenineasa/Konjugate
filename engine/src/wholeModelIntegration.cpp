/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "wholeModelIntegration.hpp"
#include "computeClock.hpp"
#include "instantSystem.hpp"
#include "messageArguments.hpp"
#include <algorithm>
#include <bit>
#include <chrono>
#include <cmath>
#include <cstring>
#include <limits>
#include <set>
#include <stdexcept>
#include <unordered_map>

namespace konjugate {

IntegrationSettings integrationSettingsFromTree(const boost::property_tree::ptree& configuration) {
    IntegrationSettings settings;
    const auto method = configuration.get<std::string>("method", "nodeByNode");
    if (method == "nodeByNode") settings.method = IntegrationMethod::nodeByNode;
    else if (method == "rungeKutta4") settings.method = IntegrationMethod::rungeKutta4;
    else if (method == "dormandPrince54") settings.method = IntegrationMethod::dormandPrince54;
    else if (method == "tsit5") settings.method = IntegrationMethod::tsit5;
    else if (method == "rodas4") settings.method = IntegrationMethod::rodas4;
    else if (method == "rodas5p") settings.method = IntegrationMethod::rodas5p;
    else if (method == "bdf") settings.method = IntegrationMethod::bdf;
    else {
        throw CodedError("runConfigurationMethodInvalid", "The run's method \"" + method + "\" is not one this version of Konjugate knows (it knows nodeByNode, "
            "rungeKutta4, dormandPrince54, tsit5, rodas4, rodas5p and bdf); open the model in the version that wrote it, or choose another method.",
            MessageArguments().variant("unknownMethod").text("method", method));
    }
    // BDF always chooses its own steps and orders: a multistep method has no fixed-step form to check here.
    if (settings.method == IntegrationMethod::bdf && configuration.get_optional<std::string>("stepsPerGlobalStep")) {
        throw CodedError("runConfigurationMethodInvalid", "stepsPerGlobalStep does not apply to the bdf method, which chooses its own steps.",
            MessageArguments().variant("bdfSteps"));
    }
    // The stiff methods' Jacobian: analytic unless the run says otherwise.
    if (const auto jacobian = configuration.get_optional<std::string>("jacobian")) {
        if (!isRosenbrock(settings.method) && settings.method != IntegrationMethod::bdf) {
            throw CodedError("runConfigurationMethodInvalid", "jacobian applies to the stiff methods, rodas4, rodas5p and bdf, which work out a Jacobian; this run's method does not.",
                MessageArguments().variant("jacobianNotStiff"));
        }
        if (*jacobian == "analytic") settings.jacobian = JacobianMethod::analytic;
        else if (*jacobian == "finiteDifference") settings.jacobian = JacobianMethod::finiteDifference;
        else if (*jacobian == "check") settings.jacobian = JacobianMethod::check;
        else {
            throw CodedError("runConfigurationMethodInvalid", "The run's jacobian \"" + *jacobian + "\" is not one this version of Konjugate knows (it knows analytic, "
                "finiteDifference and check).", MessageArguments().variant("unknownJacobian").text("jacobian", *jacobian));
        }
    }
    // Dormand–Prince, Tsit5, Rodas4 and Rodas5P choose their own steps unless told how many to take.
    if (isExplicitPair(settings.method) || isRosenbrock(settings.method) || settings.method == IntegrationMethod::bdf) {
        settings.stepsPerGlobalStep = 0;
    }
    if (const auto steps = configuration.get_optional<std::string>("stepsPerGlobalStep")) {
        char* end = nullptr;
        const auto value = std::strtod(steps->c_str(), &end);
        if (steps->empty() || end != steps->c_str() + steps->size() || !(value >= 1) || value > 10000 || value != std::floor(value)) {
            throw CodedError("runConfigurationMethodInvalid", "stepsPerGlobalStep must be an integer from 1 through 10000.", MessageArguments().variant("steps"));
        }
        settings.stepsPerGlobalStep = static_cast<std::size_t>(value);
    }
    // A relative tolerance is a fraction, below 1; an absolute one is in the state's own unit, any finite positive number.
    const auto positive = [&](const char* key, double fallback, bool fraction, const char* message, const char* variant) {
        const auto text = configuration.get_optional<std::string>(key);
        if (!text) return fallback;
        char* end = nullptr;
        const auto value = std::strtod(text->c_str(), &end);
        if (text->empty() || end != text->c_str() + text->size() || !std::isfinite(value) || !(value > 0) || (fraction && !(value < 1))) {
            throw CodedError("runConfigurationMethodInvalid", message, MessageArguments().variant(variant));
        }
        return value;
    };
    settings.relativeTolerance = positive("tolerance.relative", settings.relativeTolerance, true,
        "The run's relative tolerance must be a number greater than 0 and less than 1.", "relativeTolerance");
    settings.absoluteTolerance = positive("tolerance.absolute", settings.absoluteTolerance, false,
        "The run's absolute tolerance must be a finite number greater than 0.", "absoluteTolerance");
    return settings;
}

bool isAdaptive(const IntegrationSettings& settings) noexcept {
    return isExplicitPair(settings.method) && settings.stepsPerGlobalStep == 0;
}

bool isExplicitPair(IntegrationMethod method) noexcept {
    return method == IntegrationMethod::dormandPrince54 || method == IntegrationMethod::tsit5;
}

bool isRosenbrock(IntegrationMethod method) noexcept {
    return method == IntegrationMethod::rodas4 || method == IntegrationMethod::rodas5p;
}

bool isStiff(const IntegrationSettings& settings) noexcept {
    return isRosenbrock(settings.method) && settings.stepsPerGlobalStep == 0;
}

bool hasTolerance(IntegrationMethod method) noexcept {
    return isExplicitPair(method) || isRosenbrock(method) || method == IntegrationMethod::bdf;
}

bool toleranceBeyondPrecision(const IntegrationSettings& settings) noexcept {
    const bool governs = isAdaptive(settings) || isStiff(settings) || settings.method == IntegrationMethod::bdf;
    return governs && settings.relativeTolerance < tightestRelativeTolerance;
}

std::string_view integrationMethodName(IntegrationMethod method) noexcept {
    switch (method) {
    case IntegrationMethod::rungeKutta4: return "rungeKutta4";
    case IntegrationMethod::dormandPrince54: return "dormandPrince54";
    case IntegrationMethod::tsit5: return "tsit5";
    case IntegrationMethod::rodas4: return "rodas4";
    case IntegrationMethod::rodas5p: return "rodas5p";
    case IntegrationMethod::bdf: return "bdf";
    case IntegrationMethod::nodeByNode: break;
    }
    return "nodeByNode";
}

std::string_view solverKindName(IntegrationMethod method) noexcept {
    switch (method) {
    case IntegrationMethod::rungeKutta4: return "rungeKutta4";
    case IntegrationMethod::dormandPrince54: return "dormandPrince54";
    case IntegrationMethod::tsit5: return "tsit5";
    case IntegrationMethod::rodas4: return "rodas4";
    case IntegrationMethod::rodas5p: return "rodas5p";
    case IntegrationMethod::bdf: return "bdf";
    case IntegrationMethod::nodeByNode: break;
    }
    return "explicitEuler";
}

std::size_t integrationMethodStages(IntegrationMethod method) noexcept {
    switch (method) {
    case IntegrationMethod::rungeKutta4: return 4;
    case IntegrationMethod::dormandPrince54: return 6;
    case IntegrationMethod::tsit5: return 6;
    // Rodas4: six stages, and the Jacobian's evaluations besides (one per colour of the model's structure), not counted here.
    case IntegrationMethod::rodas4: return 6;
    // Rodas5P: eight stages, the Jacobian's evaluations besides.
    case IntegrationMethod::rodas5p: return 8;
    // BDF: about two Newton iterations a step, its Jacobian kept from step to step.
    case IntegrationMethod::bdf: return 2;
    case IntegrationMethod::nodeByNode: break;
    }
    return 1;
}

std::vector<double> absoluteTolerances(const boost::property_tree::ptree& document, const ExecutionPlan& plan, double runAbsoluteTolerance) {
    std::vector<double> tolerances(plan.initialStates.size(), runAbsoluteTolerance);
    const auto applyTolerance = [&](EntityId stateId, const std::string& text) {
        char* end = nullptr;
        const auto value = std::strtod(text.c_str(), &end);
        if (text.empty() || end != text.c_str() + text.size() || !std::isfinite(value) || !(value > 0)) {
            throw std::runtime_error("State " + std::to_string(stateId) + "'s absolute tolerance must be a finite number greater than 0.");
        }
        const auto index = plan.stateIndexes.find(stateId);
        if (index != plan.stateIndexes.end()) tolerances[index->second] = value;
    };
    if (plan.hasCompiledAbsoluteTolerances) {
        for (const auto& [stateId, text] : plan.stateAbsoluteToleranceTexts) applyTolerance(stateId, text);
        return tolerances;
    }
    const auto nodes = document.get_child_optional("nodes");
    if (!nodes) return tolerances;
    for (const auto& node : *nodes) {
        const auto states = node.second.get_child_optional("states");
        if (!states) continue;
        for (const auto& state : *states) {
            const auto text = state.second.get_optional<std::string>("numerics.absoluteTolerance");
            if (!text) continue;
            applyTolerance(state.second.get<EntityId>("id", 0), *text);
        }
    }
    return tolerances;
}

std::vector<unsigned char> statesWithOwnAbsoluteTolerance(const boost::property_tree::ptree& document, const ExecutionPlan& plan) {
    std::vector<unsigned char> own(plan.initialStates.size(), 0);
    const auto mark = [&](EntityId stateId) {
        const auto index = plan.stateIndexes.find(stateId);
        if (index != plan.stateIndexes.end()) own[index->second] = 1;
    };
    if (plan.hasCompiledAbsoluteTolerances) {
        for (const auto& [stateId, text] : plan.stateAbsoluteToleranceTexts) mark(stateId);
        return own;
    }
    const auto nodes = document.get_child_optional("nodes");
    if (!nodes) return own;
    for (const auto& node : *nodes) {
        const auto states = node.second.get_child_optional("states");
        if (!states) continue;
        for (const auto& state : *states) if (state.second.get_optional<std::string>("numerics.absoluteTolerance")) mark(state.second.get<EntityId>("id", 0));
    }
    return own;
}

namespace {

void addScheduleCorners(const ParameterSchedule& schedule, double from, double to, std::vector<double>& times) {
    const auto add = [&](double time) { if (time > from && time < to) times.push_back(time); };
    add(schedule.startTime);
    switch (schedule.mode) {
    case ParameterSchedule::Mode::step:
        return;
    case ParameterSchedule::Mode::ramp:
    case ParameterSchedule::Mode::pulse:
        add(schedule.startTime + schedule.duration);
        return;
    case ParameterSchedule::Mode::piecewise: {
        const auto first = std::upper_bound(schedule.samples.begin(), schedule.samples.end(), from,
            [](double time, const auto& sample) { return time < sample.first; });
        for (auto sample = first; sample != schedule.samples.end() && sample->first < to; ++sample) add(sample->first);
        return;
    }
    case ParameterSchedule::Mode::waveform:
        break;
    }
    const double end = schedule.duration > 0 ? schedule.startTime + schedule.duration : std::numeric_limits<double>::infinity();
    if (schedule.duration > 0) add(end);
    if (!(schedule.frequency > 0) || !std::isfinite(schedule.frequency)) return;
    // The fractions of a cycle at which the shape jumps or turns (waveformUnitValue); noise holds each value for a whole cycle,
    // counted from the start without the phase.
    std::vector<double> fractions;
    double phase = schedule.phaseDegrees / 360.0;
    switch (schedule.shape) {
    case ParameterSchedule::Shape::sine: return;
    case ParameterSchedule::Shape::square: fractions = {0.0, schedule.dutyCycle > 0 ? schedule.dutyCycle : 0.5}; break;
    case ParameterSchedule::Shape::triangle: fractions = {0.25, 0.75}; break;
    case ParameterSchedule::Shape::sawtooth: fractions = {0.5}; break;
    case ParameterSchedule::Shape::noise: fractions = {0.0}; phase = 0; break;
    }
    const double windowStart = std::max(from, schedule.startTime);
    const double windowEnd = std::min(to, end);
    if (!(windowEnd > windowStart)) return;
    const double firstCycle = std::floor((windowStart - schedule.startTime) * schedule.frequency + phase) - 1;
    const double lastCycle = std::ceil((windowEnd - schedule.startTime) * schedule.frequency + phase) + 1;
    for (double cycle = firstCycle; cycle <= lastCycle; ++cycle) {
        for (const auto fraction : fractions) {
            const double time = schedule.startTime + (cycle + fraction - phase) / schedule.frequency;
            if (time > windowStart && time < windowEnd) add(time);
        }
    }
}

}

std::vector<double> scheduleBreakpoints(const ExecutionPlan& plan, const std::vector<ParameterSchedule>& active, double from, double to) {
    std::vector<double> times;
    for (const auto& schedule : active) addScheduleCorners(schedule, from, to, times);
    std::set<const ParameterSchedule*> stored;
    const auto collect = [&](const std::vector<CompiledParameter>& parameters) {
        for (const auto& parameter : parameters) if (parameter.schedule) stored.insert(parameter.schedule.get());
    };
    // Every stored schedule the model reads, Updates' and algebraic relationships' too (though stages hold those), as code export
    // lands on every schedule it writes: the same breakpoints, so an exported program takes the engine's steps.
    for (const auto& node : plan.nodes) {
        for (const auto& task : node.contributions) collect(task.parameters);
        for (const auto& task : node.algebraicTasks) collect(task.parameters);
        if (node.nodeProvider) collect(node.nodeProvider->parameters);
    }
    for (const auto& relationship : plan.algebraicRelationships) collect(relationship.parameters);
    // And the parts of algebraic states and conditions: their residuals jump at a corner, and the algebraic states with them.
    for (const auto& [node, tasks] : plan.residualTasks) for (const auto& task : tasks) collect(task.parameters);
    for (const auto* schedule : stored) addScheduleCorners(*schedule, from, to, times);
    // Sorted, so the order the schedules were visited in does not matter.
    std::sort(times.begin(), times.end());
    const double gap = std::max(1e-9 * (to - from), 1e3 * std::numeric_limits<double>::epsilon() * std::max(std::abs(from), std::abs(to)));
    std::vector<double> kept;
    for (const auto time : times) {
        if (time - from <= gap || to - time <= gap) continue;
        if (!kept.empty() && time - kept.back() <= gap) continue;
        kept.push_back(time);
    }
    return kept;
}

// Version 1 of the record: a byte 1, then the proposed step and the previous error as IEEE doubles, little-endian.
std::string encodeAdaptiveSolverState(double proposedStep, double previousError) {
    if (!(proposedStep > 0)) return {};
    std::string record(17, '\0');
    record[0] = 1;
    for (const auto [offset, value] : {std::pair{1, proposedStep}, std::pair{9, previousError}}) {
        std::uint64_t bits = 0;
        std::memcpy(&bits, &value, sizeof bits);
        for (int byte = 0; byte < 8; ++byte) record[static_cast<std::size_t>(offset + byte)] = static_cast<char>((bits >> (8 * byte)) & 0xffU);
    }
    return record;
}

bool decodeAdaptiveSolverState(const std::string& record, double& proposedStep, double& previousError) {
    if (record.size() != 17 || record[0] != 1) return false;
    double values[2];
    for (int which = 0; which < 2; ++which) {
        std::uint64_t bits = 0;
        for (int byte = 7; byte >= 0; --byte) bits = (bits << 8) | static_cast<unsigned char>(record[static_cast<std::size_t>(1 + 8 * which + byte)]);
        std::memcpy(&values[which], &bits, sizeof bits);
    }
    if (!(values[0] > 0) || !std::isfinite(values[0]) || !(values[1] > 0) || !std::isfinite(values[1])) return false;
    proposedStep = values[0];
    previousError = values[1];
    return true;
}

// Version 1 of Rodas4's record: a byte 1, then the proposed step, the previous error and the previous step as IEEE doubles,
// little-endian.
std::string encodeStiffSolverState(double proposedStep, double previousError, double previousStep) {
    if (!(proposedStep > 0)) return {};
    std::string record(25, '\0');
    record[0] = 1;
    for (const auto [offset, value] : {std::pair{1, proposedStep}, std::pair{9, previousError}, std::pair{17, previousStep}}) {
        std::uint64_t bits = 0;
        std::memcpy(&bits, &value, sizeof bits);
        for (int byte = 0; byte < 8; ++byte) record[static_cast<std::size_t>(offset + byte)] = static_cast<char>((bits >> (8 * byte)) & 0xffU);
    }
    return record;
}

bool decodeStiffSolverState(const std::string& record, double& proposedStep, double& previousError, double& previousStep) {
    if (record.size() != 25 || record[0] != 1) return false;
    double values[3];
    for (int which = 0; which < 3; ++which) {
        std::uint64_t bits = 0;
        for (int byte = 7; byte >= 0; --byte) bits = (bits << 8) | static_cast<unsigned char>(record[static_cast<std::size_t>(1 + 8 * which + byte)]);
        std::memcpy(&values[which], &bits, sizeof bits);
    }
    if (!(values[0] > 0) || !std::isfinite(values[0]) || !(values[1] > 0) || !std::isfinite(values[1]) || !(values[2] >= 0) || !std::isfinite(values[2])) {
        return false;
    }
    proposedStep = values[0];
    previousError = values[1];
    previousStep = values[2];
    return true;
}

namespace {

void appendBits(std::string& record, std::uint64_t bits, int bytes) {
    for (int byte = 0; byte < bytes; ++byte) record.push_back(static_cast<char>((bits >> (8 * byte)) & 0xffU));
}

void appendDouble(std::string& record, double value) {
    std::uint64_t bits = 0;
    std::memcpy(&bits, &value, sizeof bits);
    appendBits(record, bits, 8);
}

std::uint64_t readBits(const std::string& record, std::size_t& offset, int bytes) {
    std::uint64_t bits = 0;
    for (int byte = bytes - 1; byte >= 0; --byte) bits = (bits << 8) | static_cast<unsigned char>(record[offset + static_cast<std::size_t>(byte)]);
    offset += static_cast<std::size_t>(bytes);
    return bits;
}

double readDouble(const std::string& record, std::size_t& offset) {
    const auto bits = readBits(record, offset, 8);
    double value = 0;
    std::memcpy(&value, &bits, sizeof value);
    return value;
}

}

// BDF's record, little-endian: a version byte (1, or 2 with switching conditions), the order (one byte), the steps taken at it (four
// bytes), the step (a double), the numbers of integrated states and of states (four bytes each), the table's rows 0 .. order + 2 (each a
// double per integrated state; the rows above are never read before they are written), and every state as the method left it; then, in
// version 2, the number of conditions (four bytes), each condition's latch (a double) and each one's armed flag (a byte).
std::string encodeBdfSolverState(const integrators::BdfHistory& history, const std::vector<double>* latches, const std::vector<unsigned char>* armed) {
    if (!history.order) return {};
    const std::size_t integrated = history.differences.empty() ? 0 : history.differences[0].size();
    const std::size_t rows = std::min(history.order + 3, history.differences.size());
    std::string record;
    record.reserve(22 + 8 * (rows * integrated + history.reached.size()));
    record.push_back(latches && armed ? 2 : 1);
    appendBits(record, history.order, 1);
    appendBits(record, history.equalSteps, 4);
    appendDouble(record, history.step);
    appendBits(record, integrated, 4);
    appendBits(record, history.reached.size(), 4);
    for (std::size_t row = 0; row < rows; ++row) for (const auto value : history.differences[row]) appendDouble(record, value);
    for (const auto value : history.reached) appendDouble(record, value);
    if (latches && armed) {
        appendBits(record, latches->size(), 4);
        for (const auto value : *latches) appendDouble(record, value);
        for (const auto flag : *armed) record.push_back(static_cast<char>(flag));
    }
    return record;
}

bool decodeBdfSolverState(const std::string& record, std::size_t integratedCount, std::size_t stateCount, integrators::BdfHistory& history,
                          std::vector<double>* latches, std::vector<unsigned char>* armed) {
    constexpr std::size_t maximumOrder = integrators::BdfCoefficients::maximumOrder;
    if (record.size() < 22 || (record[0] != 1 && record[0] != 2)) return false;
    const bool withConditions = record[0] == 2;
    std::size_t offset = 1;
    const auto order = static_cast<std::size_t>(readBits(record, offset, 1));
    const auto equalSteps = static_cast<std::size_t>(readBits(record, offset, 4));
    const double step = readDouble(record, offset);
    const auto integrated = static_cast<std::size_t>(readBits(record, offset, 4));
    const auto states = static_cast<std::size_t>(readBits(record, offset, 4));
    if (!order || order > maximumOrder || !(step > 0) || !std::isfinite(step) || integrated != integratedCount || states != stateCount) return false;
    const std::size_t rows = order + 3;
    const std::size_t tableEnd = offset + 8 * (rows * integrated + states);
    if (withConditions ? record.size() < tableEnd + 4 : record.size() != tableEnd) return false;
    std::size_t conditions = 0;
    if (withConditions) {
        std::size_t at = tableEnd;
        conditions = static_cast<std::size_t>(readBits(record, at, 4));
        if (record.size() != tableEnd + 4 + 9 * conditions || (latches && latches->size() != conditions)) return false;
    }
    integrators::BdfHistory read;
    read.order = order;
    read.equalSteps = equalSteps;
    read.step = step;
    read.differences.assign(maximumOrder + 3, std::vector<double>(integrated, 0.0));
    for (std::size_t row = 0; row < rows; ++row) for (auto& value : read.differences[row]) value = readDouble(record, offset);
    read.reached.resize(states);
    for (auto& value : read.reached) value = readDouble(record, offset);
    if (withConditions && latches && armed) {
        offset += 4;
        std::vector<double> readLatches(conditions);
        for (auto& value : readLatches) value = readDouble(record, offset);
        std::vector<unsigned char> readArmed(conditions);
        for (auto& flag : readArmed) flag = static_cast<unsigned char>(record[offset++]);
        *latches = std::move(readLatches);
        *armed = std::move(readArmed);
    }
    history = std::move(read);
    return true;
}

const std::set<std::string>& knownRequirements() {
    // The features this engine knows that a model may require, so that a feature that changes a model's numbers can be required by
    // name and refused by every engine that does not know it: settlingNodePrograms, a node program's implementation.updates "settle"
    // (docs/proposals/updateTiming.md, change 1); resets, a state set at the instant a condition becomes true (docs/proposals/resetAtEvent.md);
    // relationshipArrays, one relationship written once for many pairs of nodes (docs/relationshipArrays.md); chunkedModel, a model
    // written in chunks (docs/kjtFormat.md), which only a chunked file's prelude lists. The one list: the chunked file's prelude is
    // checked against it too (projectContainer.cpp). equalityTolerance, an = or ≠ with a tolerance of its own (docs/proposals/equalityTolerance.md).
    // fittedParts, a part read as the equations fitted to it rather than its program (docs/proposals/fittedParts.md). fmiModelExchange,
    // an FMU integrated by Konjugate rather than by itself (docs/proposals/modelExchange.md). algebraicStates, a state found at every instant so
    // that the sum of its parts is zero (docs/proposals/algebraicConstraints.md). solvedSettlingRings, a ring of settling Updates solved at
    // once by Newton rather than swept (numerics.settleRings "solve", algebraicConstraints.md, Settled Updates solved by Newton).
    static const std::set<std::string> known{"settlingNodePrograms", "resets", "resetCrossings", "relationshipArrays", "chunkedModel", "equalityTolerance", "fittedParts",
        "fmiModelExchange", "algebraicStates", "solvedSettlingRings"};
    return known;
}

void checkRequiredFeatures(const boost::property_tree::ptree& document) {
    const auto required = document.get_child_optional("requires");
    if (!required) return;
    const auto& known = knownRequirements();
    for (const auto& entry : *required) {
        const auto name = entry.second.get_value<std::string>();
        if (!known.contains(name)) {
            throw CodedError("requiresUnknownFeature", "This model requires \"" + name + "\", which this version of Konjugate does not know; open it in a newer version.",
                MessageArguments().text("feature", name));
        }
    }
}

WholeModelPlan buildWholeModelPlan(const ExecutionPlan& plan, const ProviderEvaluator* providers) {
    WholeModelPlan whole;
    whole.integrated.assign(plan.initialStates.size(), 0);
    const auto pure = [&](const std::string& key) { return providers && providers->declaredPure(key); };
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        WholeModelNode compiled;
        const auto& provider = node.nodeProvider;
        // A provider that sets its states' values is a co-simulation step (an imported FMU): it can only be told to step. A version 2 node
        // program's outputs into Update states are values read at the update instant instead (docs/proposals/programSdkV2.md), so it
        // takes part in the stages with its other outputs.
        compiled.stepped = provider && (!pure(provider->providerProcessKeyCache) || (provider->programVersion != 2 &&
            std::any_of(provider->outputs.begin(), provider->outputs.end(), [](const auto& output) { return output.setsValue; })));
        if (compiled.stepped) {
            whole.steppedNodes.push_back(index);
            whole.nodes.push_back(std::move(compiled));
            continue;
        }
        compiled.stageNode.nodeId = compiled.heldNode.nodeId = node.nodeId;
        compiled.stageNode.stateIds = compiled.heldNode.stateIds = node.stateIds;
        compiled.stageNode.stateIndexes = compiled.heldNode.stateIndexes = node.stateIndexes;
        compiled.stageNode.nodeProvider = provider;
        std::set<std::size_t> integrated;
        for (const auto& task : node.contributions) {
            const bool held = task.implementation != ContributionImplementation::equation && !pure(providerProcessKey(task));
            (held ? compiled.heldNode : compiled.stageNode).contributions.push_back(task);
            if (held) whole.heldTerms.push_back({task.sourceId, task.outputStateId});
            integrated.insert(task.outputStateIndex);
        }
        if (provider) {
            for (const auto& output : provider->outputs) if (!output.setsValue && !output.stageValue && !output.residual) integrated.insert(output.stateIndex);
        }
        for (const auto local : integrated) {
            compiled.integratedStates.push_back(node.stateIndexes.at(local));
            whole.integrated.at(node.stateIndexes.at(local)) = 1;
        }
        whole.errorGroups.push_back(compiled.integratedStates);
        whole.nodes.push_back(std::move(compiled));
    }
    return whole;
}

namespace {

// The kernels' terms batched by program (TermBatch): two terms go together when their instructions are the same but for the numbers
// they push, each symbol numbered by the order the program first reads it, and each input so numbered is of the same kind (a state, a
// parameter or the time): `c (a - b)` with another c on every edge is one batch, each member pushing its own. A term
// already shared (a relationship array's), reading a latch, or with a program that branches stays its kernel's. A program fewer than
// termBatchMinimumMembers terms share is left as it is. Groups and their members are in node order, so the batches are the same every run.
void batchKernelTerms(WholeModelPlan& whole) {
    whole.termBatches.clear();
    whole.termBatchSlots = 0;
    constexpr auto most = std::numeric_limits<std::uint32_t>::max();
    struct Group {
        TermBatch batch;
        // Per member: its node, its term, the kernel input positions it reads, in the batch's input order, and the numbers it pushes.
        std::vector<std::uint32_t> nodes, terms, positions;
        std::vector<double> numbers;
    };
    std::unordered_map<std::string, std::size_t> found;
    std::vector<Group> groups;
    std::string key;
    std::vector<std::uint32_t> positions;
    std::vector<double> numbers;
    const auto append = [&](const auto& value) { key.append(reinterpret_cast<const char*>(&value), sizeof(value)); };
    for (std::size_t nodeIndex = 0; nodeIndex < whole.nodes.size(); ++nodeIndex) {
        const auto& wholeNode = whole.nodes[nodeIndex];
        if (!wholeNode.kernel) continue;
        const auto& kernel = *wholeNode.kernel;
        for (std::size_t term = 0; term < kernel.terms.size(); ++term) {
            if (kernel.sharedTermSlots[term] != most) continue;
            const auto& compiled = kernel.terms[term];
            const auto* instructions = kernel.instructions.data() + compiled.firstInstruction;
            const auto firstInput = kernel.firstInput[term];
            const auto inputCount = (term + 1 < kernel.firstInput.size() ? kernel.firstInput[term + 1] : kernel.inputs.size()) - firstInput;
            if (!batchableProgram(instructions, compiled.instructionCount, inputCount)) continue;
            key.clear();
            positions.clear();
            numbers.clear();
            append(compiled.depth);
            bool latched = false;
            for (std::size_t at = 0; at < compiled.instructionCount; ++at) {
                const auto& instruction = instructions[at];
                append(instruction.code);
                if (instruction.code == InstructionCode::literal) {
                    numbers.push_back(instruction.value);
                    continue;
                }
                if (instruction.code != InstructionCode::symbol) {
                    append(instruction.index);
                    append(instruction.value);
                    continue;
                }
                const auto known = std::find(positions.begin(), positions.end(), instruction.index);
                const auto input = static_cast<std::uint32_t>(std::distance(positions.begin(), known));
                if (known == positions.end()) positions.push_back(instruction.index);
                const auto source = kernel.inputs[firstInput + instruction.index].source;
                if (source == NodeStageKernel::Source::latch) latched = true;
                append(input);
                append(source);
            }
            if (latched) continue;
            const auto [entry, added] = found.emplace(key, groups.size());
            if (added) {
                auto& batch = groups.emplace_back().batch;
                batch.depth = compiled.depth;
                batch.instructions.assign(instructions, instructions + compiled.instructionCount);
                std::uint32_t number = 0;
                for (auto& instruction : batch.instructions) {
                    if (instruction.code == InstructionCode::literal) instruction.index = number++;
                    if (instruction.code != InstructionCode::symbol) continue;
                    instruction.index = static_cast<std::uint32_t>(std::distance(positions.begin(), std::find(positions.begin(), positions.end(), instruction.index)));
                }
                for (const auto position : positions) batch.sources.push_back(kernel.inputs[firstInput + position].source);
            }
            auto& group = groups[entry->second];
            group.nodes.push_back(static_cast<std::uint32_t>(nodeIndex));
            group.terms.push_back(static_cast<std::uint32_t>(term));
            group.positions.insert(group.positions.end(), positions.begin(), positions.end());
            group.numbers.insert(group.numbers.end(), numbers.begin(), numbers.end());
        }
    }
    for (auto& group : groups) {
        const auto members = group.nodes.size();
        if (members < termBatchMinimumMembers) continue;
        const auto firstSlot = whole.sharedArrayTerms.size() + whole.termBatchSlots;
        if (firstSlot + members >= most) break;
        auto& batch = group.batch;
        batch.members = members;
        batch.firstSlot = static_cast<std::uint32_t>(firstSlot);
        const auto inputs = batch.sources.size();
        std::uint32_t stateColumns = 0, parameterColumns = 0;
        batch.column.assign(inputs, 0);
        for (std::size_t input = 0; input < inputs; ++input) {
            if (batch.sources[input] == NodeStageKernel::Source::state) batch.column[input] = stateColumns++;
            else if (batch.sources[input] == NodeStageKernel::Source::parameter) batch.column[input] = parameterColumns++;
        }
        batch.states.assign(static_cast<std::size_t>(stateColumns) * members, 0);
        batch.parameters.assign(static_cast<std::size_t>(parameterColumns) * members, CompiledParameter{});
        for (std::size_t member = 0; member < members; ++member) {
            auto& wholeNode = whole.nodes[group.nodes[member]];
            auto& kernel = *wholeNode.kernel;
            const auto term = group.terms[member];
            const auto& task = wholeNode.stageNode.contributions[term];
            for (std::size_t input = 0; input < inputs; ++input) {
                const auto& read = kernel.inputs[kernel.firstInput[term] + group.positions[member * inputs + input]];
                const auto cell = static_cast<std::size_t>(batch.column[input]) * members + member;
                if (batch.sources[input] == NodeStageKernel::Source::state) batch.states[cell] = read.index;
                else if (batch.sources[input] == NodeStageKernel::Source::parameter) batch.parameters[cell] = task.parameters.at(read.index);
            }
            kernel.sharedTermSlots[term] = static_cast<std::uint32_t>(firstSlot + member);
            kernel.readsSharedTerms = true;
        }
        batch.parameterValues.clear();
        if (std::none_of(batch.parameters.begin(), batch.parameters.end(), [](const CompiledParameter& parameter) { return static_cast<bool>(parameter.schedule); })) {
            batch.parameterValues.reserve(batch.parameters.size());
            for (const auto& parameter : batch.parameters) batch.parameterValues.push_back(parameter.value);
        }
        // Each number: its value when every member pushes the same (to the bit), else a column of the members' own.
        std::size_t numberCount = 0;
        for (const auto& instruction : batch.instructions) numberCount += instruction.code == InstructionCode::literal;
        std::uint32_t columns = 0;
        for (auto& instruction : batch.instructions) {
            if (instruction.code != InstructionCode::literal) continue;
            const auto number = instruction.index;
            const auto first = std::bit_cast<std::uint64_t>(group.numbers[number]);
            bool same = true;
            for (std::size_t member = 1; member < members && same; ++member) {
                same = std::bit_cast<std::uint64_t>(group.numbers[member * numberCount + number]) == first;
            }
            if (same) {
                instruction.index = most;
                instruction.value = group.numbers[number];
                continue;
            }
            instruction.index = columns++;
            batch.constants.resize(static_cast<std::size_t>(columns) * members);
            for (std::size_t member = 0; member < members; ++member) {
                batch.constants[static_cast<std::size_t>(instruction.index) * members + member] = group.numbers[member * numberCount + number];
            }
        }
        whole.termBatchSlots += members;
        whole.termBatches.push_back(std::move(batch));
    }
}

}

namespace {

// The nodes whose kernels read every term from a slot (shared array terms and batches), with their sums laid out in node order for
// sumSharedTerms: each sum's state as the plan numbers it, its slot, whether it starts its state's derivative, and its sign. A node's
// integrated states are exactly the states its terms add to (it has no program and holds nothing), so the sums set them all.
void planSharedSums(WholeModelPlan& whole) {
    constexpr auto most = std::numeric_limits<std::uint32_t>::max();
    whole.sharedSumStates.clear();
    whole.sharedSumStarts.assign(1, 0);
    whole.sharedSumSlots.clear();
    whole.sharedSumSigns.clear();
    whole.summedNodes.assign(whole.nodes.size(), 0);
    whole.summedNodeList.clear();
    whole.summedTerms.clear();
    whole.stageNodeList.clear();
    whole.unsummedNodeList.clear();
    bool everyNode = true;
    for (std::size_t index = 0; index < whole.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        whole.stageNodeList.push_back(static_cast<std::uint32_t>(index));
        const auto summable = [&] {
            if (!wholeNode.kernel || wholeNode.kernel->terms.empty()) return false;
            const auto& kernel = *wholeNode.kernel;
            if (std::any_of(kernel.sharedTermSlots.begin(), kernel.sharedTermSlots.end(), [&](std::uint32_t slot) { return slot == most; })) return false;
            if (kernel.outputStates.size() != wholeNode.integratedStates.size()) return false;
            for (const auto state : kernel.outputStates) {
                const auto global = wholeNode.stageNode.stateIndexes.at(state);
                if (global >= most || std::find(wholeNode.integratedStates.begin(), wholeNode.integratedStates.end(), global) == wholeNode.integratedStates.end()) return false;
            }
            // Each derivative's first sum starts it and the rest add to it, as the kernel's finalize sums them.
            std::vector<unsigned char> started(kernel.outputStates.size(), 0);
            for (const auto& sum : kernel.sums) {
                if (sum.slot >= started.size() || sum.first == static_cast<bool>(started[sum.slot])) return false;
                started[sum.slot] = 1;
            }
            return true;
        };
        if (!summable()) {
            everyNode = false;
            whole.unsummedNodeList.push_back(static_cast<std::uint32_t>(index));
            continue;
        }
        const auto& kernel = *wholeNode.kernel;
        // Each derivative's sums together, in the kernel's order.
        for (std::size_t slot = 0; slot < kernel.outputStates.size(); ++slot) {
            bool any = false;
            for (const auto& sum : kernel.sums) {
                if (sum.slot != slot) continue;
                any = true;
                whole.sharedSumSlots.push_back(kernel.sharedTermSlots[sum.term]);
                whole.sharedSumSigns.push_back(kernel.terms[sum.term].negate ? -1.0 : 1.0);
            }
            if (!any) continue;
            whole.sharedSumStates.push_back(static_cast<std::uint32_t>(wholeNode.stageNode.stateIndexes.at(kernel.outputStates[slot])));
            whole.sharedSumStarts.push_back(static_cast<std::uint32_t>(whole.sharedSumSlots.size()));
        }
        whole.summedNodes[index] = 1;
        whole.summedNodeList.push_back(static_cast<std::uint32_t>(index));
        whole.summedTerms.push_back(kernel.terms.size());
    }
    whole.everyNodeSummed = everyNode && !whole.summedNodeList.empty();
}

}

void compileStageKernels(const ExecutionPlan& plan, WholeModelPlan& whole) {
    whole.sharedArrayTerms.clear();
    if (!plan.relationshipArrays.empty()) {
        struct Candidate {
            std::size_t nodeIndex = 0;
            std::size_t taskIndex = 0;
        };
        std::unordered_map<std::string, std::vector<Candidate>> groups;
        for (std::size_t nodeIndex = 0; nodeIndex < whole.nodes.size(); ++nodeIndex) {
            auto& wholeNode = whole.nodes[nodeIndex];
            if (wholeNode.stepped) continue;
            auto& contributions = wholeNode.stageNode.contributions;
            for (std::size_t taskIndex = 0; taskIndex < contributions.size(); ++taskIndex) {
                auto& task = contributions[taskIndex];
                task.sharedTermSlot = std::numeric_limits<std::uint32_t>::max();
                if (task.relationshipArrayId == 0 || task.implementation != ContributionImplementation::equation) continue;
                std::vector<std::uint32_t> slots(task.bindings.size(), 0);
                for (std::size_t b = 0; b < task.bindings.size(); ++b) {
                    const auto& binding = task.bindings[b];
                    if (binding.source == BindingSource::localState) slots[b] = static_cast<std::uint32_t>(wholeNode.stageNode.stateIndexes.at(binding.valueIndex));
                    else if (binding.source == BindingSource::synchronizationSnapshot) slots[b] = static_cast<std::uint32_t>(binding.valueIndex);
                }
                if (auto key = oneEndedTaskKey({&task}, {slots}, {task.parameters.data()}, plan.stateNodeIndexes)) {
                    groups[std::move(*key)].push_back({nodeIndex, taskIndex});
                }
            }
        }
        for (auto& [key, list] : groups) {
            if (list.size() < 2) continue;
            const auto slot = static_cast<std::uint32_t>(whole.sharedArrayTerms.size());
            const auto first = list.front();
            ContributionTask canonical = whole.nodes[first.nodeIndex].stageNode.contributions[first.taskIndex];
            const auto& firstNode = whole.nodes[first.nodeIndex].stageNode;
            for (auto& binding : canonical.bindings) {
                if (binding.source == BindingSource::localState) {
                    binding.source = BindingSource::synchronizationSnapshot;
                    binding.valueIndex = firstNode.stateIndexes.at(binding.valueIndex);
                }
            }
            canonical.negateOutput = false;
            whole.sharedArrayTerms.push_back(std::move(canonical));
            for (const auto& candidate : list) {
                whole.nodes[candidate.nodeIndex].stageNode.contributions[candidate.taskIndex].sharedTermSlot = slot;
            }
        }
    }
    for (auto& node : whole.nodes) {
        node.kernel.reset();
        if (node.stepped || !node.heldNode.contributions.empty()) continue;
        node.kernel = compileNodeStageKernel(node.stageNode, plan.initialStates.size());
    }
    batchKernelTerms(whole);
    planSharedSums(whole);
}

bool sumSharedTerms(const WholeModelPlan& whole, const std::vector<double>& sharedTermValues, std::vector<double>& derivatives) {
    const auto* values = sharedTermValues.data();
    const auto* slots = whole.sharedSumSlots.data();
    const auto* signs = whole.sharedSumSigns.data();
    const auto* starts = whole.sharedSumStarts.data();
    auto* out = derivatives.data();
    // As the kernel's finalize gives a term's value: its sign, then refused when not finite. A term that is not finite leaves its sum not
    // finite (infinity plus a finite number, or the opposite infinity, or NaN), so each sum is checked rather than each term; a sum that
    // overflowed from finite terms is refused too, and the nodes then give the same derivatives (their kernels check the terms only). The
    // check is kept without a branch and answered at the end: a stage refused here goes to the nodes, which set every derivative again.
    bool finite = true;
    for (std::size_t index = 0; index < whole.sharedSumStates.size(); ++index) {
        auto at = starts[index];
        const auto end = starts[index + 1];
        double sum = values[slots[at]] * signs[at];
        for (++at; at < end; ++at) {
            // Its own statement, so the product is not fused into the sum.
            const double value = values[slots[at]] * signs[at];
            sum += value;
        }
        finite &= std::isfinite(sum);
        out[whole.sharedSumStates[index]] = sum;
    }
    return finite;
}

void evaluateTermBatches(const WholeModelPlan& whole, const StateValues& stageStates, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double stageTime, std::vector<double>& values) {
    values.resize(whole.sharedArrayTerms.size() + whole.termBatchSlots);
    for (const auto& batch : whole.termBatches) {
        evaluateTermBatch(batch, stageStates, liveParameterValues, activeSchedules, stageTime, values.data() + batch.firstSlot);
    }
}

namespace {

// The bindings an equation's expression uses, by position: the node editor binds every state of a node to each of its terms, but only
// the ones the expression names can change its value (code export reads an equation's states the same way).
void markUsedBindings(const CompiledExpression& expression, std::vector<unsigned char>& used) {
    if (expression.operation == ExpressionOperation::symbol && expression.symbolIndex < used.size()) used[expression.symbolIndex] = 1;
    for (const auto& argument : expression.arguments) markUsedBindings(argument, used);
}

std::vector<unsigned char> usedBindings(const ContributionTask& task) {
    std::vector<unsigned char> used(task.bindings.size(), task.implementation == ContributionImplementation::equation ? 0 : 1);
    if (task.implementation == ContributionImplementation::equation) markUsedBindings(task.expression, used);
    return used;
}

// The plan's index of the state a binding reads, or none for a parameter or the time.
std::size_t boundState(const NodeExecutionPlan& node, const CompiledBinding& binding) {
    if (binding.source == BindingSource::localState) return node.stateIndexes.at(binding.valueIndex);
    if (binding.source == BindingSource::synchronizationSnapshot) return binding.valueIndex;
    return std::numeric_limits<std::size_t>::max();
}

}

namespace {

// A version 2 program's declared dependencies: only the bindings to those inputs can change the output.
void narrowToDeclared(const ProviderEvaluator* providers, EntityId owner, const std::string& outputKey, const std::vector<CompiledBinding>& bindings,
                      std::vector<unsigned char>& used) {
    if (!providers) return;
    const auto declared = providers->programOutputDependencies(owner, outputKey);
    if (!declared) return;
    for (std::size_t binding = 0; binding < bindings.size(); ++binding) {
        if (std::find(declared->begin(), declared->end(), bindings[binding].symbol) == declared->end()) used[binding] = 0;
    }
}

// Per state, the states its stage terms and pure programs read at once (stageReads' first part, before anything is expanded through
// the instant values).
std::vector<std::vector<std::size_t>> directStageReads(const ExecutionPlan& plan, const WholeModelPlan& whole, const ProviderEvaluator* providers) {
    std::vector<std::vector<std::size_t>> reads(plan.initialStates.size());
    const auto narrow = [&](EntityId owner, const std::string& outputKey, const std::vector<CompiledBinding>& bindings, std::vector<unsigned char>& used) {
        narrowToDeclared(providers, owner, outputKey, bindings, used);
    };
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        const auto& node = plan.nodes[index];
        for (const auto& task : wholeNode.stageNode.contributions) {
            const auto output = node.stateIndexes.at(task.outputStateIndex);
            auto used = usedBindings(task);
            if (task.programVersion == 2) narrow(task.sourceId, task.providerOutputKey, task.bindings, used);
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto state = used[binding] ? boundState(node, task.bindings[binding]) : std::numeric_limits<std::size_t>::max();
                if (state != std::numeric_limits<std::size_t>::max()) reads[output].push_back(state);
            }
        }
        if (const auto& provider = wholeNode.stageNode.nodeProvider) {
            for (const auto& output : provider->outputs) {
                if (output.setsValue) continue;
                std::vector<unsigned char> used(provider->bindings.size(), 1);
                if (provider->programVersion == 2 || provider->withEvents) narrow(node.nodeId, output.key, provider->bindings, used);
                for (std::size_t index = 0; index < provider->bindings.size(); ++index) {
                    if (!used[index]) continue;
                    const auto& binding = provider->bindings[index];
                    const auto state = boundState(node, binding);
                    if (state != std::numeric_limits<std::size_t>::max()) reads[node.stateIndexes.at(output.stateIndex)].push_back(state);
                }
            }
        }
    }
    return reads;
}

}

std::vector<std::vector<std::size_t>> stageReads(const ExecutionPlan& plan, const WholeModelPlan& whole, const ProviderEvaluator* providers) {
    std::vector<std::vector<std::size_t>> reads = directStageReads(plan, whole, providers);
    const auto narrow = [&](EntityId owner, const std::string& outputKey, const std::vector<CompiledBinding>& bindings, std::vector<unsigned char>& used) {
        narrowToDeclared(providers, owner, outputKey, bindings, used);
    };
    // Algebraic states (docs/proposals/algebraicConstraints.md, stage 2) are no states of the method's either: each, and each output of a
    // node with events in its instant system, reads every state its block's rows read outside it, through the blocks before it.
    if (plan.instantSystem && plan.instantSystem->implicit) {
        constexpr auto none = std::numeric_limits<std::size_t>::max();
        const auto& system = *plan.instantSystem;
        std::vector<unsigned char> instant(reads.size(), 0);
        for (const auto& entry : system.entries) instant[entry.state] = 1;
        std::vector<std::vector<std::size_t>> through(reads.size());
        for (const auto& block : system.blocks) {
            std::vector<std::size_t> found;
            const auto add = [&](std::size_t state) {
                if (state == none) return;
                if (!instant[state]) found.push_back(state);
                else found.insert(found.end(), through[state].begin(), through[state].end());
            };
            for (const auto& derivative : block.derivatives) add(derivative.state);
            for (const auto& [residualNode, task] : block.programParts) {
                const auto& node = (*system.residualNodes)[residualNode];
                for (const auto& binding : node.contributions[task].bindings) add(boundState(node, binding));
            }
            for (const auto planNode : block.programNodes) {
                const auto& node = plan.nodes[planNode];
                for (const auto& binding : node.nodeProvider->bindings) add(boundState(node, binding));
            }
            for (const auto entry : block.entries) {
                const auto& at = system.entries[entry];
                if (at.implicit) {
                    // An explicit block of one output, or a ring of them: what its node binds.
                    continue;
                }
                const auto& node = plan.nodes[at.node];
                const auto& provider = *node.nodeProvider;
                std::vector<unsigned char> used(provider.bindings.size(), 1);
                narrow(node.nodeId, provider.outputs[at.output].key, provider.bindings, used);
                for (std::size_t binding = 0; binding < provider.bindings.size(); ++binding) if (used[binding]) add(boundState(node, provider.bindings[binding]));
            }
            std::sort(found.begin(), found.end());
            found.erase(std::unique(found.begin(), found.end()), found.end());
            for (const auto entry : block.entries) through[system.entries[entry].state] = found;
        }
        for (std::size_t state = 0; state < reads.size(); ++state) {
            if (instant[state]) continue;
            std::vector<std::size_t> result;
            for (const auto read : reads[state]) {
                if (!instant[read]) result.push_back(read);
                else result.insert(result.end(), through[read].begin(), through[read].end());
            }
            reads[state] = std::move(result);
        }
        for (std::size_t state = 0; state < reads.size(); ++state) if (instant[state]) reads[state] = std::move(through[state]);
    } else if (!plan.stageValueNodes.empty()) {
        std::vector<unsigned char> stageValue(reads.size(), 0);
        for (const auto index : plan.stageValueNodes) {
            const auto& node = plan.nodes[index];
            for (const auto& output : node.nodeProvider->outputs) if (output.stageValue) stageValue[node.stateIndexes.at(output.stateIndex)] = 1;
        }
        // A ring of them (docs/proposals/algebraicConstraints.md): each one reads, through the ring, every state any of its members reads, so
        // the states each reads are gathered by a walk through the outputs it reaches, each once.
        if (plan.instantSystem) {
            std::vector<std::vector<std::size_t>> through(reads.size());
            std::vector<unsigned char> walked(reads.size(), 0);
            std::vector<std::size_t> stack;
            for (std::size_t state = 0; state < reads.size(); ++state) {
                if (!stageValue[state]) continue;
                std::fill(walked.begin(), walked.end(), 0);
                stack.assign(1, state);
                walked[state] = 1;
                while (!stack.empty()) {
                    const auto at = stack.back();
                    stack.pop_back();
                    for (const auto read : reads[at]) {
                        if (!stageValue[read]) {
                            through[state].push_back(read);
                        } else if (!walked[read]) {
                            walked[read] = 1;
                            stack.push_back(read);
                        }
                    }
                }
            }
            for (std::size_t state = 0; state < reads.size(); ++state) {
                if (stageValue[state]) continue;
                std::vector<std::size_t> result;
                for (const auto read : reads[state]) {
                    if (!stageValue[read]) result.push_back(read);
                    else result.insert(result.end(), through[read].begin(), through[read].end());
                }
                reads[state] = std::move(result);
            }
            for (std::size_t state = 0; state < reads.size(); ++state) if (stageValue[state]) reads[state] = std::move(through[state]);
        }
        std::vector<unsigned char> expanded(reads.size(), 0);
        const auto expand = [&](auto&& self, std::size_t state) -> void {
            if (expanded[state]) return;
            expanded[state] = 1;
            std::vector<std::size_t> result;
            for (const auto read : reads[state]) {
                if (!stageValue[read]) {
                    result.push_back(read);
                    continue;
                }
                self(self, read);
                result.insert(result.end(), reads[read].begin(), reads[read].end());
            }
            reads[state] = std::move(result);
        };
        for (std::size_t state = 0; state < reads.size(); ++state) expand(expand, state);
    }
    for (auto& list : reads) {
        std::sort(list.begin(), list.end());
        list.erase(std::unique(list.begin(), list.end()), list.end());
    }
    return reads;
}

std::vector<std::vector<std::size_t>> massMatrixReads(const ExecutionPlan& plan, const WholeModelPlan& whole, const ProviderEvaluator* providers) {
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    std::vector<std::vector<std::size_t>> reads = directStageReads(plan, whole, providers);
    const auto& system = *plan.instantSystem;
    // An explicit instant value (an FMU's output worked out at the stages) is no state of the method's: what reads it reads, through it,
    // what it reads (an algebraic state among them, which is a state of the method's here).
    std::vector<unsigned char> explicitValue(reads.size(), 0);
    std::vector<std::vector<std::size_t>> through(reads.size());
    const auto add = [&](std::vector<std::size_t>& into, std::size_t state) {
        if (state == none || state >= reads.size()) return;
        if (!explicitValue[state]) into.push_back(state);
        else into.insert(into.end(), through[state].begin(), through[state].end());
    };
    for (const auto& block : system.blocks) {
        if (!block.newton) {
            for (const auto entry : block.entries) {
                const auto& at = system.entries[entry];
                const auto& node = plan.nodes[at.node];
                const auto& provider = *node.nodeProvider;
                std::vector<unsigned char> used(provider.bindings.size(), 1);
                narrowToDeclared(providers, node.nodeId, provider.outputs[at.output].key, provider.bindings, used);
                std::vector<std::size_t> found;
                for (std::size_t binding = 0; binding < provider.bindings.size(); ++binding) if (used[binding]) add(found, boundState(node, provider.bindings[binding]));
                through[at.state] = std::move(found);
                explicitValue[at.state] = 1;
            }
            continue;
        }
        // An algebraic state's row: what its residual's parts read (each part onto the equation its row is matched to; a node program's
        // parts, every state the program binds, onto each of the block's rows).
        std::vector<std::size_t> rowOfState(reads.size(), none);
        for (std::size_t row = 0; row < block.rows.size(); ++row) rowOfState[system.entries[block.rows[row]].state] = row;
        std::vector<std::vector<std::size_t>> rowReads(block.rows.size());
        for (const auto& derivative : block.derivatives) add(rowReads[derivative.row], derivative.state);
        for (const auto& [residualNode, task] : block.programParts) {
            const auto& node = (*system.residualNodes)[residualNode];
            const auto& part = node.contributions[task];
            const auto row = rowOfState[node.stateIndexes.at(part.outputStateIndex)];
            if (row == none) continue;
            for (const auto& binding : part.bindings) add(rowReads[row], boundState(node, binding));
        }
        for (const auto planNode : block.programNodes) {
            const auto& node = plan.nodes[planNode];
            for (auto& into : rowReads) for (const auto& binding : node.nodeProvider->bindings) add(into, boundState(node, binding));
        }
        for (std::size_t row = 0; row < block.rows.size(); ++row) reads[system.entries[block.tears[row]].state] = std::move(rowReads[row]);
    }
    for (std::size_t state = 0; state < reads.size(); ++state) {
        if (explicitValue[state]) {
            reads[state].clear();
            continue;
        }
        std::vector<std::size_t> result;
        for (const auto read : reads[state]) add(result, read);
        reads[state] = std::move(result);
    }
    for (auto& list : reads) {
        std::sort(list.begin(), list.end());
        list.erase(std::unique(list.begin(), list.end()), list.end());
    }
    return reads;
}

bool stagesReadTime(const ExecutionPlan& plan, const WholeModelPlan& whole) {
    // An algebraic state's part reading the time (or a scheduled parameter, or a program, given the time) moves it within a step.
    if (plan.instantSystem && plan.instantSystem->implicit) {
        for (const auto& block : plan.instantSystem->blocks) {
            if (!block.implicit) continue;
            if (!block.exactTime) return true;
            for (const auto& derivative : block.derivatives) if (derivative.state == std::numeric_limits<std::size_t>::max()) return true;
        }
    }
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        if (wholeNode.stageNode.nodeProvider) return true;
        for (const auto& task : wholeNode.stageNode.contributions) {
            if (task.implementation != ContributionImplementation::equation) return true;
            const auto used = usedBindings(task);
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                if (!used[binding]) continue;
                const auto& compiled = task.bindings[binding];
                if (compiled.source == BindingSource::simulationTime) return true;
                if (compiled.source == BindingSource::parameter && compiled.parameterIndex < task.parameters.size() &&
                    task.parameters[compiled.parameterIndex].schedule) return true;
            }
        }
    }
    return false;
}

NodeStageResult evaluateNodeStage(const NodeExecutionPlan& node, const WholeModelNode& stageNode, const StateValues& stageStates,
                                  const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                                  double stageTime, double stepSize, bool evaluateHeld, double heldStepSize,
                                  std::vector<EvaluatedContribution>& held, ProviderEvaluator* providerEvaluator,
                                  const std::vector<double>* latches, const std::vector<double>* sharedTermValues) {
    NodeStageResult result;
    evaluateNodeStageInto(node, stageNode, stageStates, liveParameterValues, activeSchedules, stageTime, stepSize, evaluateHeld, heldStepSize,
        held, providerEvaluator, latches, result, true, sharedTermValues);
    return result;
}

// What one stage of one node needs in passing, kept per thread so a stage allocates nothing once each buffer has grown to the
// largest node's size. Every buffer is overwritten before it is read.
struct StageScratch {
    StateValues localStates;
    NodeParameterValues parameters;
    std::vector<double> providerParameters;
    std::vector<EvaluatedContribution> evaluated;
    std::vector<std::vector<double>> symbolsByTask;
    std::vector<double> termValues;
};

// The thread's scratch, reached once a call through this function: on macOS each reach for a thread_local is a call of its own, and a
// function-local one's declaration and each use reached for it separately.
StageScratch& threadStageScratch() {
    thread_local StageScratch scratch;
    return scratch;
}

void evaluateSharedArrayTerms(const WholeModelPlan& whole, const StateValues& stageStates,
                              const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                              double stageTime, const std::vector<double>* latches, std::vector<double>& values) {
    evaluateSharedTerms(whole.sharedArrayTerms, stageStates, liveParameterValues, activeSchedules, stageTime, latches, values);
}

void evaluateNodeStageInto(const NodeExecutionPlan& node, const WholeModelNode& stageNode, const StateValues& stageStates,
                           const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                           double stageTime, double stepSize, bool evaluateHeld, double heldStepSize,
                           std::vector<EvaluatedContribution>& held, ProviderEvaluator* providerEvaluator,
                           const std::vector<double>* latches, NodeStageResult& result, bool timeNode,
                           const std::vector<double>* sharedTermValues, StageScratch* givenScratch) {
    const auto startedAt = timeNode ? computeClockNanoseconds() : std::uint64_t{0};
    auto& scratch = givenScratch ? *givenScratch : threadStageScratch();
    if (evaluateHeld) held.clear();
    // The compiled kernel, when the node has one and holds nothing: the same derivatives without the bookkeeping.
    if (stageNode.kernel && held.empty()) {
        const auto& stage = stageNode.stageNode;
        const auto& kernel = *stageNode.kernel;
        // Plain parameters, while no value is live and no schedule active: the values the kernel keeps, which resolving would give.
        const NodeParameterValues* parameters = &scratch.parameters;
        if (kernel.hasParameters) {
            if (kernel.plainParameters && activeSchedules.empty() && liveParameterValues.empty()) {
                parameters = &kernel.plainParameterValues;
            } else {
                resolveParameterValuesInto(stage.contributions, liveParameterValues, activeSchedules, stageTime, scratch.parameters);
            }
        }
        result.evaluatedContributions = evaluateNodeStageKernel(kernel, stage, stageStates, *parameters, stageTime, latches,
            result.derivatives, sharedTermValues, &scratch.termValues);
        result.computeNanoseconds = timeNode ? computeClockSince(startedAt) : 0;
        return;
    }
    auto& localStates = scratch.localStates;
    localStates.resize(node.stateIndexes.size());
    for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = stageStates[node.stateIndexes[index]];
    if (evaluateHeld) {
        held.clear();
        if (!stageNode.heldNode.contributions.empty()) {
            resolveParameterValuesInto(stageNode.heldNode.contributions, liveParameterValues, activeSchedules, stageTime, scratch.parameters);
            evaluateContributionTasksInto(stageNode.heldNode, localStates, stageStates, scratch.parameters, stageTime, heldStepSize, providerEvaluator,
                nullptr, nullptr, nullptr, held, scratch.symbolsByTask, sharedTermValues);
        }
    }
    const auto& stage = stageNode.stageNode;
    resolveParameterValuesInto(stage.contributions, liveParameterValues, activeSchedules, stageTime, scratch.parameters);
    static const std::vector<double> noProviderParameters;
    const std::vector<double>* providerParameters = &noProviderParameters;
    if (stage.nodeProvider && !stage.nodeProvider->parameters.empty()) {
        scratch.providerParameters = resolveNodeProviderParameterValues(*stage.nodeProvider, liveParameterValues, activeSchedules, stageTime);
        providerParameters = &scratch.providerParameters;
    }
    auto& evaluated = scratch.evaluated;
    evaluateContributionTasksInto(stage, localStates, stageStates, scratch.parameters, stageTime, stepSize, providerEvaluator, nullptr,
        providerParameters, latches, evaluated, scratch.symbolsByTask, sharedTermValues);
    // A provider's outputs come after every contribution of the node, as node by node orders them, held contributions included.
    const auto shift = node.contributions.size() - stage.contributions.size();
    for (auto& contribution : evaluated) if (contribution.sequence >= stage.contributions.size()) contribution.sequence += shift;
    result.evaluatedContributions = evaluated.size();
    evaluated.insert(evaluated.end(), held.begin(), held.end());
    reduceContributionsInto(evaluated, result.derivatives);
    result.computeNanoseconds = timeNode ? computeClockSince(startedAt) : 0;
}

}
