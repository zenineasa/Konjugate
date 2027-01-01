/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "modelValidator.hpp"
#include "instantSystem.hpp"
#include "indexReduction.hpp"
#include "conditionPlan.hpp"
#include "relationshipArrays.hpp"
#include "executionPlan.hpp"
#include "fittedParts.hpp"
#include "stabilityAnalysis.hpp"
#include "wholeModelIntegration.hpp"
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <functional>
#include <iomanip>
#include <limits>
#include <regex>
#include <cstdlib>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <tuple>
#include <unordered_map>
#include <unordered_set>

namespace konjugate {
namespace {
ValidationIssue& add(ValidationResult& result, std::string code, std::string severity, std::string message,
         std::string kind = "model", std::string entityId = {}, std::string field = {}) {
    result.issues.push_back({std::move(code), std::move(severity), std::move(message), {std::move(kind), std::move(entityId), std::move(field)}, std::nullopt, {}});
    return result.issues.back();
}

std::string value(const boost::property_tree::ptree& tree, const std::string& key) {
    return tree.get<std::string>(key, "");
}

// A part of the model a message names in a list: its kind and id for the app (MessageArgument), and its name in English.
struct NamedPart {
    std::string kind;
    std::string id;
    std::string label;
};

// "A", "A and B", "A, B and C", "A, B, C and 2 others".
std::string listText(const std::vector<NamedPart>& parts) {
    std::string text;
    const std::size_t shown = std::min<std::size_t>(parts.size(), 3);
    for (std::size_t index = 0; index < shown; ++index) {
        if (index) text += index + 1 == shown && shown == parts.size() ? " and " : ", ";
        text += parts[index].label;
    }
    if (shown < parts.size()) text += " and " + std::to_string(parts.size() - shown) + (parts.size() - shown == 1 ? " other" : " others");
    return text;
}

// The list's arguments, as listText says it: the parts it names, and how many there are.
void listArguments(MessageArguments& arguments, const std::string& name, const std::vector<NamedPart>& parts) {
    const std::size_t shown = std::min<std::size_t>(parts.size(), 3);
    for (std::size_t index = 0; index < shown; ++index) arguments.entity(name, parts[index].kind, parts[index].id, parts[index].label);
    arguments.number(name + "Count", static_cast<double>(parts.size()));
}

// A number to two significant digits, as the app writes it for these messages (engineMessages.mjs): 180, 4.6, 0.25.
std::string twoSignificantDigits(double number) {
    std::ostringstream text;
    if (std::abs(number) >= 10) {
        const auto scale = std::pow(10.0, std::floor(std::log10(std::abs(number))) - 1);
        text << std::fixed << std::setprecision(0) << std::round(number / scale) * scale;
    } else {
        text << std::setprecision(2) << number;
    }
    return text.str();
}

// A part named once in a list.
void note(std::vector<NamedPart>& parts, NamedPart part) {
    if (std::none_of(parts.begin(), parts.end(), [&](const auto& noted) { return noted.label == part.label; })) parts.push_back(std::move(part));
}

// What is wrong with an expression: the English sentence, which of them it is, and the symbol, operation or text it names.
struct ExpressionProblem {
    std::string message;
    std::string variant;
    std::string detail;
};

// An expression's problems as arguments: each a `problem` (which one) and its `detail` (empty where it names nothing), in order.
void problemArguments(MessageArguments& arguments, const std::vector<ExpressionProblem>& problems) {
    for (const auto& problem : problems) arguments.text("problem", problem.variant).text("detail", problem.detail);
}

EntityId idValue(const boost::property_tree::ptree& tree, const std::string& key) {
    return tree.get<EntityId>(key, 0);
}

struct ResolvedAttribution {
    AttributedParameter location;
    std::string phrase;
};

struct NodeStateSummary {
    std::string id;
    std::string symbol;
};

struct NodeSummary {
    std::string name;
    bool hasImplementation = false;
    std::vector<NodeStateSummary> states;
};

// Stability-attribution targets resolved on demand only for nodes that actually emit a stability warning with a dominant parameter.
struct ResolvedStabilityEntities {
    std::unordered_map<EntityId, boost::property_tree::ptree> edges;
    std::unordered_map<EntityId, boost::property_tree::ptree> sourceTerms;
};

ResolvedStabilityEntities resolveStabilityEntities(
    const ModelSource& source,
    const std::unordered_set<EntityId>& neededEdgeIds,
    const std::unordered_set<EntityId>& neededSourceTermIds) {
    ResolvedStabilityEntities resolved;
    if (!neededSourceTermIds.empty()) {
        source.forEachNode([&](const boost::property_tree::ptree& node) {
            if (const auto terms = node.get_child_optional("sourceTerms")) {
                for (const auto& termEntry : *terms) {
                    const auto termId = idValue(termEntry.second, "id");
                    if (neededSourceTermIds.contains(termId)) resolved.sourceTerms.emplace(termId, termEntry.second);
                }
            }
        });
    }
    if (!neededEdgeIds.empty()) {
        source.forEachEdge([&](const boost::property_tree::ptree& edge) {
            const auto edgeId = idValue(edge, "id");
            if (neededEdgeIds.contains(edgeId)) resolved.edges.emplace(edgeId, edge);
        });
        if (resolved.edges.size() < neededEdgeIds.size()) {
            forEachArrayMember(source, [&](const boost::property_tree::ptree& member) {
                const auto memberId = idValue(member, "id");
                if (neededEdgeIds.contains(memberId)) resolved.edges.emplace(memberId, member);
            });
        }
    }
    return resolved;
}

// The parameter with this id among an entity's parameters, or null.
const boost::property_tree::ptree* findParameter(const boost::property_tree::ptree& entity, EntityId parameterId) {
    if (const auto parameters = entity.get_child_optional("parameters")) {
        for (const auto& parameterEntry : *parameters) {
            if (idValue(parameterEntry.second, "id") == parameterId) return &parameterEntry.second;
        }
    }
    return nullptr;
}

std::optional<ResolvedAttribution> resolveAttributedParameter(const ResolvedStabilityEntities& entities, const ParameterAttribution& attribution) {
    if (const auto edge = entities.edges.find(attribution.sourceId); edge != entities.edges.end()) {
        const auto parameter = findParameter(edge->second, attribution.parameterId);
        if (!parameter) return std::nullopt;
        const auto edgeName = value(edge->second, "name");
        std::ostringstream description;
        description << "the relationship" << (edgeName.empty() ? "" : " \"" + edgeName + "\"") << "'s '" << value(*parameter, "name") << "' parameter";
        return ResolvedAttribution{
            {"edge", std::to_string(attribution.sourceId), std::to_string(attribution.parameterId)},
            description.str()
        };
    }
    if (const auto term = entities.sourceTerms.find(attribution.sourceId); term != entities.sourceTerms.end()) {
        const auto parameter = findParameter(term->second, attribution.parameterId);
        if (!parameter) return std::nullopt;
        return ResolvedAttribution{
            {"sourceTerm", std::to_string(attribution.sourceId), std::to_string(attribution.parameterId)},
            "this node's own '" + value(*parameter, "name") + "' source-term parameter"
        };
    }
    return std::nullopt;
}

std::string stateSymbol(const std::unordered_map<EntityId, std::string>& stateSymbolsById, EntityId stateId) {
    const auto found = stateSymbolsById.find(stateId);
    return found == stateSymbolsById.end() ? std::string() : found->second;
}

// A growth rate as the growth warnings give it (docs/proposals/intendedGrowth.md): to three significant figures, the same number in
// the sentence and in its argument, and written out without an exponent, as the app writes numbers, however slow the growth.
double roundedGrowthRate(double rate) {
    if (!(rate > 0) || !std::isfinite(rate)) return 0;
    const auto scale = std::pow(10.0, 2 - std::floor(std::log10(rate)));
    return std::round(rate * scale) / scale;
}

std::string growthRateText(double rate) {
    const auto decimals = std::max(0, 2 - static_cast<int>(std::floor(std::log10(rate))));
    std::ostringstream out;
    out << std::fixed << std::setprecision(decimals) << rate;
    auto text = out.str();
    if (text.find('.') != std::string::npos) {
        text.erase(text.find_last_not_of('0') + 1);
        if (text.back() == '.') text.pop_back();
    }
    return text;
}

// The sentence a growth that no step holds is said with (docs/proposals/intendedGrowth.md): the growth first, with its rate when
// there is one, then what to do whether it is meant or not. `subject`: "The model" or "This node"; `driver`: how a node's growth
// is driven (", driven mainly by ..."), or empty; `numerics`: what follows "not the numerics", for a node the method no substep
// count can help.
std::string growthSentence(const std::string& subject, double rate, const std::string& symbol, const std::string& driver, const std::string& numerics) {
    std::ostringstream message;
    message << subject << " grows" << (rate > 0 ? " at " + growthRateText(rate) + " per second" : "") << " whatever the step"
            << (symbol.empty() ? "" : " ('" + symbol + "' moves fastest)") << driver << ", so it is the dynamics that grow, not the numerics"
            << numerics << ". If the model is meant to grow (an inverted pendulum, a traffic wave, a population), mark it as intended; "
            << "otherwise check the signs and gains " << (symbol.empty() ? "in the model." : "of what feeds '" + symbol + "'.");
    return message.str();
}

// The stability pass under a whole-model method (assessWholeModelStability): one finding for the model, on its run settings, where
// the step is chosen -- a global timestep, or steps per global step, rather than a node's substeps.
// Which version of the program SDK a program's source is written against: 2 when it includes konjugate/sdk/v2 or imports konjugate.v2.
bool sourceIsVersion2(const std::string& kind, const std::string& source) {
    if (kind == "cpp") return source.find("konjugate/sdk/v2/") != std::string::npos;
    static const std::regex python(R"((^|\n)\s*(from\s+konjugate\.v2(\.\w+)*\s+import|import\s+konjugate\.v2\b))");
    return std::regex_search(source, python);
}

// A program's providerApiVersion: 1 or 2, and agreeing with its source; another version is one this Konjugate does not have
// (docs/proposals/programSdkV2.md, Versioning). The file is the engine's switch and the source the truth, so a disagreement says which to
// change.
void checkProgramVersion(ValidationResult& result, const boost::property_tree::ptree& implementation, const std::string& kind,
                         const std::string& entityType, const std::string& id, const std::string& field) {
    const auto version = value(implementation, "providerApiVersion");
    if (version != "1" && version != "2") {
        add(result, "providerApiVersionInvalid", "error", version.empty()
            ? "A program must say which version of the program SDK it is written for (providerApiVersion)."
            : "This program is written for version " + version + " of the program SDK, which this Konjugate does not have; update Konjugate.",
            entityType, id, field).arguments.variant(version.empty() ? "missing" : "unknown").text("version", version);
        return;
    }
    const auto source = value(implementation, "source");
    if (source.empty()) return;
    const bool newer = sourceIsVersion2(kind, source);
    if (version == "1" && newer) {
        add(result, "programVersionMismatch", "error", "This program's code is written in the newer program format, but the file says it is "
            "in the older one. Save the program again from its editor, or set its providerApiVersion to 2.", entityType, id, field)
            .arguments.variant("fileSaysOlder");
    } else if (version == "2" && !newer) {
        add(result, "programVersionMismatch", "error", std::string("This program's code is written in the older program format, but the file says "
            "it is in the newer one. ") + (kind == "cpp" ? "Include <konjugate/sdk/v2/program.hpp>" : "Import from konjugate.v2") +
            ", or set its providerApiVersion to 1.", entityType, id, field).arguments.variant("fileSaysNewer").text("language", kind);
    }
}

// What the stability pass says of a whole-model run (assessWholeModelStability): each finding's code, sentence and values, handed to
// `sink`, which gives the arguments to fill. The validator's issues, and a run's findings for a model it could not judge beforehand (one
// with a node with events, docs/proposals/modelExchange.md, stage 4), say the same.
void describeStability(const WholeModelStabilityAssessment& assessed, const std::string& symbol, const IntegrationSettings& integration,
                       const WholeModelStabilitySink& sink) {
    const auto* assessment = &assessed;
    const auto judged = assessment->perNode
        ? " (Judged node by node, each node's neighbours held: the model has " + std::to_string(assessment->stateCount) +
          " integrated states, more than the whole-model check takes.)" : std::string();
    // What every one of these sentences may hold: the state that moves fastest, and whether it was judged node by node.
    const auto common = [&](MessageArguments& arguments) -> MessageArguments& {
        arguments.flag("named", !symbol.empty()).text("symbol", symbol).flag("judged", assessment->perNode)
            .number("stateCount", static_cast<double>(assessment->stateCount));
        return arguments;
    };
    // How fast the model itself grows, said and given with every growth no step holds (docs/proposals/intendedGrowth.md).
    const auto growthRate = roundedGrowthRate(assessment->growthRate);
    const auto rated = [&](MessageArguments& arguments) -> MessageArguments& {
        return arguments.flag("rated", growthRate > 0).number("growthRate", growthRate);
    };
    // The names the Run dialog gives the methods.
    const auto adaptive = isAdaptive(integration);
    const std::string methodName = integration.method == IntegrationMethod::dormandPrince54
        ? (adaptive ? "Adaptive" : "Dormand–Prince 5(4) at fixed steps")
        : integration.method == IntegrationMethod::tsit5 ? (adaptive ? "Adaptive" : "Tsit5 at fixed steps") : "Runge–Kutta 4";
    const std::string methodId = integration.method == IntegrationMethod::dormandPrince54
        ? (adaptive ? "adaptive" : "dormandPrince54Fixed")
        : integration.method == IntegrationMethod::tsit5 ? (adaptive ? "adaptive" : "tsit5Fixed") : "rungeKutta4";
    std::ostringstream message;
    if (isRosenbrock(integration.method) || integration.method == IntegrationMethod::bdf) {
        // Stiff is L-stable: no step is too large for a mode that decays, however fast, and a stiff model is what it is for. Only a
        // mode that grows whatever the step is worth saying.
        if (assessment->unconditionallyUnstable) {
            message << growthSentence("The model", growthRate, symbol, "", "");
            rated(common(sink("numericsPotentiallyUnstable", message.str() + judged))
                .variant("growsWhateverStep"));
        } else if (integration.method == IntegrationMethod::bdf && assessment->largestDecayingAngleDegrees > 51.0) {
            // BDF's orders 3 to 5 are stable only for modes within 80, 66 and 51 degrees of the negative real axis: a model that
            // oscillates as it decays holds it to lower orders, or to small steps.
            message << "The model oscillates as it decays (a mode " << std::lround(assessment->largestDecayingAngleDegrees) << " degrees from "
                    << "the negative real axis" << (symbol.empty() ? "" : ", '" + symbol + "' moving fastest") << "): BDF's higher orders are "
                    << "not stable for such modes, so it will keep to low orders or small steps there. The Rosenbrock solver (Rodas4) is "
                    << "stable for every mode that decays.";
            common(sink("numericsBdfOscillatoryModes", message.str() + judged))
                .number("angle", static_cast<double>(std::lround(assessment->largestDecayingAngleDegrees)));
        }
        return;
    }
    if (adaptive) {
        // Adaptive keeps itself stable by shrinking its steps; what matters is a mode no step can hold, or a stiff model whose
        // stability, not its accuracy, will set the steps.
        if (assessment->unconditionallyUnstable) {
            message << growthSentence("The model", growthRate, symbol, "", "");
            rated(common(sink("numericsPotentiallyUnstable", message.str() + judged))
                .variant("growsWhateverStep"));
        } else if (assessment->stiffnessRatio && *assessment->stiffnessRatio > 1000) {
            message << "The model is stiff (fastest/slowest rate ratio " << *assessment->stiffnessRatio << "): Adaptive stays stable only with "
                    << "steps of at most about ";
            if (assessment->largestStableStep) message << *assessment->largestStableStep;
            message << " s" << (symbol.empty() ? "" : " ('" + symbol + "' moves fastest)") << ", whatever its tolerance, so it will take "
                    << "many small steps where its slowest parts need few.";
            auto& arguments = common(sink("numericsStiffModel", message.str() + judged))
                .variant("adaptive").number("ratio", *assessment->stiffnessRatio);
            if (assessment->largestStableStep) arguments.number("largestStep", *assessment->largestStableStep);
        }
        return;
    }
    if (!assessment->stable) {
        std::string shape = "fixed";
        if (assessment->unconditionallyUnstable) {
            // The growth first: a smaller step would not change it. The step's amplification after it, as a detail.
            message << growthSentence("The model", growthRate, symbol, "", "") << " (With " << methodName << " at its step of "
                    << assessment->stepSize << " s, an amplification factor of " << assessment->maxAmplificationFactor << " per step.)";
            shape = "fixedGrowsWhateverStep";
        } else {
            message << "The model may be unstable with " << methodName << " at its step of " << assessment->stepSize << " s (amplification factor "
                    << assessment->maxAmplificationFactor << " > 1 per step)";
            if (assessment->requiredStepsPerGlobalStep && assessment->largestStableStep) shape = "fixedSteps";
        }
        if (shape == "fixedSteps") {
            message << " -- take at least " << *assessment->requiredStepsPerGlobalStep << " steps per global step (Run settings, Steps per "
                    << "global step), or a global timestep of at most " << *assessment->largestStableStep * static_cast<double>(assessment->stepsPerGlobalStep)
                    << " s" << (symbol.empty() ? "" : " ('" + symbol + "' moves fastest)") << ".";
        }
        auto& arguments = common(sink("numericsPotentiallyUnstable", message.str() + judged))
            .variant(shape).text("method", methodId).number("step", assessment->stepSize).number("amplification", assessment->maxAmplificationFactor);
        if (shape == "fixedGrowsWhateverStep") rated(arguments);
        if (shape == "fixedSteps") {
            arguments.number("requiredSteps", static_cast<double>(*assessment->requiredStepsPerGlobalStep))
                .number("largestStep", *assessment->largestStableStep * static_cast<double>(assessment->stepsPerGlobalStep));
        }
    } else if (assessment->stiffnessRatio && *assessment->stiffnessRatio > 1000) {
        message << "The model is stable with " << methodName << " but stiff (fastest/slowest rate ratio " << *assessment->stiffnessRatio
                << ") -- its fastest dynamics set the step, much smaller than its slowest need.";
        common(sink("numericsStiffModel", message.str() + judged))
            .variant("fixed").text("method", methodId).number("ratio", *assessment->stiffnessRatio);
    }
}

void addWholeModelStability(ValidationResult& result, const boost::property_tree::ptree& core, const ExecutionPlan& plan,
                            const std::unordered_map<EntityId, std::string>& stateSymbolsById,
                            double globalTimeStep, const IntegrationSettings& integration) {
    // With algebraic states, judged where they hold at the start (a start that cannot be solved is the run's to say, by name).
    std::optional<WholeModelStabilityAssessment> assessment;
    if (plan.instantSystem && plan.instantSystem->implicit) {
        try {
            assessment = assessWholeModelStability(plan, instantValuesAtStart(plan, plan.initialStates, {}, 0, nullptr), globalTimeStep,
                integration.stepsPerGlobalStep, 400, integration.method);
        } catch (const std::exception&) {
            return;
        }
    } else {
        assessment = assessWholeModelStability(plan, plan.initialStates, globalTimeStep, integration.stepsPerGlobalStep, 400, integration.method);
    }
    if (!assessment) return;
    const auto configurationId = core.get<std::string>("activeRunConfigurationId", "");
    const auto symbol = stateSymbol(stateSymbolsById, assessment->dominantStateId);
    describeStability(*assessment, symbol, integration, [&](const std::string& code, const std::string& message) -> MessageArguments& {
        return add(result, code, "warning", message, "runConfiguration", configurationId, "numerics").arguments;
    });
}

void validateProviderOutput(ValidationResult& result,
                            const boost::property_tree::ptree& implementation,
                            const std::unordered_map<std::string, std::set<std::string>>& stateIds,
                            const std::string& sourceNode,
                            const std::string& targetNode,
                            const std::string& edgeId) {
    const auto role = value(implementation, "output.role");
    const auto stateId = value(implementation, "output.stateId");
    const auto key = value(implementation, "output.key");
    if (key.empty() || !isLowerCamelSymbol(key)) {
        add(result, "providerOutputKeyInvalid", "error", "Provider output key must be lower camel case.", "edge", edgeId, "implementation");
    }
    if (role != "source" && role != "target") {
        add(result, "providerOutputMissing", "error", "Provider output role must be source or target.", "edge", edgeId, "implementation").arguments.variant("role");
        return;
    }
    const auto nodeId = role == "source" ? sourceNode : targetNode;
    const auto states = stateIds.find(nodeId);
    if (stateId.empty() || states == stateIds.end() || !states->second.contains(stateId)) {
        add(result, "providerOutputMissing", "error", "Provider output must reference an existing endpoint state.", "edge", edgeId, "implementation")
            .arguments.variant("endpointState");
    }
}

// Mirrors executionPlan.cpp's bidirectional-edge "other endpoint" defaulting exactly (a
// bidirectional edge's reciprocal contribution targets that node's own source/target.stateId when
// given, else its first state) -- needed so the setsValue "sole contributor" count below can see
// a bidirectional edge's implicit second target, not just its declared primary one.
std::string firstStateIdOf(const std::unordered_map<std::string, NodeSummary>& nodesById, const std::string& nodeId) {
    const auto found = nodesById.find(nodeId);
    if (found == nodesById.end() || found->second.states.empty()) return {};
    return found->second.states.front().id;
}

bool numericToken(const std::string& token) {
    if (token.empty()) return false;
    char* end = nullptr;
    std::strtod(token.c_str(), &end);
    return end == token.c_str() + token.size();
}

// Expressions are typed: numeric everywhere except the conditions of a "Which" (LaTeX cases),
// which must be comparisons or logic over comparisons. Keeping the two apart means a comparison's
// 1/0 never silently becomes a number in a derivative.
void validateTypedMathJson(const boost::property_tree::ptree& expression,
                           const std::set<std::string>& symbols,
                           std::vector<ExpressionProblem>& errors,
                           bool condition) {
    if (expression.empty()) {
        const auto token = expression.data();
        if (token == "True" || token == "False") {
            if (!condition) errors.push_back({"True/False can only be used as a condition.", "trueFalseNotCondition", token});
            return;
        }
        if (condition) {
            errors.push_back({"A condition must be a comparison such as x > 0.", "conditionNotComparison", ""});
            return;
        }
        if (!numericToken(token) && !symbols.contains(token)) errors.push_back({"Unknown executable symbol: " + token + ".", "unknownSymbol", token});
        return;
    }
    std::vector<const boost::property_tree::ptree*> items;
    for (const auto& item : expression) items.push_back(&item.second);
    if (items.empty() || !items.front()->empty()) {
        errors.push_back({"The executable expression is malformed.", "malformed", ""});
        return;
    }
    const auto operation = items.front()->data();
    const auto arguments = items.size() - 1;
    static const std::set<std::string> unary = {"Abs", "Arccos", "Arcosh", "Arcsin", "Arctan", "Arsinh", "Artanh", "Ceil", "Cos", "Cosh", "Cot",
                                                "Csc", "Erf", "Exp", "Floor", "Ln", "Negate", "Sec", "Sign", "Sin", "Sinh", "Sqrt", "Tan", "Tanh"};
    static const std::set<std::string> binary = {"Arctan2", "Divide", "Power"};
    // Log: the natural logarithm of one argument, or of the first to the base of the second. Max and Min: of two or more.
    const bool logarithm = operation == "Log";
    const bool extremum = operation == "Max" || operation == "Min";
    static const std::set<std::string> comparisons = {"Less", "LessEqual", "Greater", "GreaterEqual", "Equal", "NotEqual", "EqualWithin",
                                                      "NotEqualWithin"};
    const bool numericOperation = unary.contains(operation) || binary.contains(operation) || logarithm || extremum || operation == "Add" ||
                                  operation == "Multiply" || operation == "Which";
    const bool booleanOperation = comparisons.contains(operation) || operation == "And" || operation == "Or" || operation == "Not";
    if (!numericOperation && !booleanOperation) {
        errors.push_back({"Unsupported or malformed executable operation: " + operation + ".", "unsupportedOperation", operation});
        return;
    }
    if (booleanOperation && !condition) {
        errors.push_back({"A comparison (" + operation + ") can only be used as the condition of a cases expression.", "comparisonOutsideCases", operation});
        return;
    }
    if (numericOperation && condition) {
        errors.push_back({"A condition must be a comparison such as x > 0.", "conditionNotComparison", ""});
        return;
    }
    const bool malformed =
        (unary.contains(operation) && arguments != 1) || (binary.contains(operation) && arguments != 2) ||
        (logarithm && arguments != 1 && arguments != 2) || (extremum && arguments < 2) ||
        ((operation == "Add" || operation == "Multiply") && arguments < 2) ||
        (operation == "Which" && (arguments < 2 || arguments % 2 != 0)) ||
        (operation == "NotEqual" && arguments != 2) ||
        ((operation == "EqualWithin" || operation == "NotEqualWithin") && arguments != 3) ||
        (comparisons.contains(operation) && arguments < 2) ||
        ((operation == "And" || operation == "Or") && arguments < 2) ||
        (operation == "Not" && arguments != 1);
    if (malformed) {
        errors.push_back({"Unsupported or malformed executable operation: " + operation + ".", "unsupportedOperation", operation});
        return;
    }
    if (operation == "Which") {
        for (std::size_t index = 1; index < items.size(); ++index) {
            validateTypedMathJson(*items[index], symbols, errors, index % 2 == 1);
        }
        const auto& lastCondition = *items[items.size() - 2];
        if (!lastCondition.empty() || lastCondition.data() != "True") {
            errors.push_back({"A cases expression needs a final \\text{otherwise} branch.", "casesNeedsOtherwise", ""});
        }
        return;
    }
    // An = or ≠ with its own tolerance (docs/proposals/equalityTolerance.md): its third argument is that tolerance, a number of at least 0.
    if (operation == "EqualWithin" || operation == "NotEqualWithin") {
        const auto& tolerance = *items[3];
        const auto number = tolerance.empty() && numericToken(tolerance.data()) ? std::strtod(tolerance.data().c_str(), nullptr) : -1.0;
        if (!std::isfinite(number) || number < 0) {
            errors.push_back({"The tolerance of = or ≠ must be a number of at least 0.", "equalityToleranceInvalid", ""});
            return;
        }
        for (std::size_t index = 1; index < 3; ++index) validateTypedMathJson(*items[index], symbols, errors, false);
        return;
    }
    const bool childCondition = operation == "And" || operation == "Or" || operation == "Not";
    for (std::size_t index = 1; index < items.size(); ++index) validateTypedMathJson(*items[index], symbols, errors, childCondition);
}

// The symbols an executable expression actually reads. A binding list can name more (the node
// editor binds every state of a node to each of its source terms), and only these are references.
void collectMathJsonSymbols(const boost::property_tree::ptree& expression, std::set<std::string>& symbols) {
    if (expression.empty()) {
        const auto token = expression.data();
        if (token != "True" && token != "False" && !numericToken(token)) symbols.insert(token);
        return;
    }
    bool operation = true;
    for (const auto& item : expression) {
        if (!operation) collectMathJsonSymbols(item.second, symbols);
        operation = false;
    }
}

// Whether an expression is there: the app writes null where its reader could not read the LaTeX, which the JSON reader gives as the
// leaf "null" -- a name only when something binds that name.
template <typename Optional>
bool hasMathJson(const Optional& expression, const std::set<std::string>& symbols) {
    return expression && !(expression->empty() && expression->data() == "null" && !symbols.contains("null"));
}

// Whether a reset's condition compares by order somewhere (less, at most, greater, at least), and whether it uses = or ≠, which are never
// crossed over an interval (docs/proposals/resetAtEvent.md).
void resetConditionComparisons(const boost::property_tree::ptree& expression, bool& ordering, bool& equality) {
    if (expression.empty()) return;
    bool first = true;
    for (const auto& item : expression) {
        if (first) {
            const auto operation = item.second.data();
            if (operation == "Less" || operation == "LessEqual" || operation == "Greater" || operation == "GreaterEqual") ordering = true;
            if (operation == "Equal" || operation == "NotEqual" || operation == "EqualWithin" || operation == "NotEqualWithin") equality = true;
            first = false;
            continue;
        }
        resetConditionComparisons(item.second, ordering, equality);
    }
}

// The symbols read by the sides of every = and ≠ that keeps the default tolerance, the comparisons equalityOnContinuous looks at
// (docs/proposals/equalityTolerance.md); one with a tolerance of its own was set on purpose.
void defaultEqualitySymbols(const boost::property_tree::ptree& expression, std::set<std::string>& read) {
    if (expression.empty()) return;
    auto item = expression.begin();
    const auto operation = item->second.data();
    const bool equality = operation == "Equal" || operation == "NotEqual";
    for (++item; item != expression.end(); ++item) {
        if (equality) collectMathJsonSymbols(item->second, read);
        else defaultEqualitySymbols(item->second, read);
    }
}

void validateMathJson(const boost::property_tree::ptree& expression,
                      const std::set<std::string>& symbols,
                      std::vector<ExpressionProblem>& errors) {
    validateTypedMathJson(expression, symbols, errors, false);
}

std::vector<ExpressionProblem> equationErrors(const boost::property_tree::ptree& edge) {
    const auto latex = value(edge, "equationModel.latex").empty() ? value(edge, "equation") : value(edge, "equationModel.latex");
    std::vector<ExpressionProblem> errors;
    int braces = 0;
    for (const char character : latex) {
        if (character == '{') ++braces;
        else if (character == '}' && --braces < 0) break;
    }
    if (braces != 0) errors.push_back({"The LaTeX expression has unbalanced braces.", "unbalancedBraces", ""});
    // An equality condition inside cases is fine; top-level "a = b" is still caught here (and as a
    // misplaced comparison by the typed MathJSON check).
    const bool hasCases = latex.find("\\begin{cases}") != std::string::npos;
    if (!hasCases && latex.find('=') != std::string::npos) errors.push_back({"Assignments are not supported in relationship expressions.", "assignment", ""});

    // The LaTeX is not read again here: the app's reader (src/latexReader.mjs) wrote the MathJSON from it, and the MathJSON, which is
    // what runs, is checked against the bindings by validateMathJson. A second reading of the text with rules of its own once refused
    // \tanh while its MathJSON ran.
    return errors;
}
}

void validateAlgebraicRelationship(ValidationResult& result, const boost::property_tree::ptree& edge, const boost::property_tree::ptree& outputs,
                                   std::unordered_map<std::string, std::set<std::string>>& stateIds, const std::set<std::string>& parameterIds,
                                   const std::string& sourceNode, const std::string& targetNode, const std::string& id,
                                   std::set<std::string>& relationshipStateIds) {
    const auto implementationKind = value(edge, "implementation.kind");
    if (!implementationKind.empty() && implementationKind != "equation") {
        add(result, "relationshipOutputsInvalid", "error", "A relationship with several equations is written as equations, not a program.", "edge", id, "implementation")
            .arguments.variant("notEquations");
    }
    if (value(edge, "directionality") == "bidirectional") {
        add(result, "relationshipOutputsInvalid", "error", "A relationship with several equations is directed: each equation names the state it sets.", "edge", id, "output")
            .arguments.variant("bidirectional");
    }
    std::set<std::string> symbols;
    if (const auto bindings = edge.get_child_optional("equationModel.bindings")) for (const auto& bindingEntry : *bindings) {
        const auto& binding = bindingEntry.second;
        symbols.insert(value(binding, "symbol"));
        if (value(binding, "kind") == "parameter") {
            if (!parameterIds.contains(value(binding, "parameterId"))) {
                add(result, "edgeBindingMissing", "error", "Equation binding references a missing parameter.", "edge", id, "equation").arguments.variant("parameter");
            }
        } else if (value(binding, "kind") != "time") {
            const auto bindingNode = value(binding, "nodeId");
            if ((bindingNode != sourceNode && bindingNode != targetNode) || !stateIds[bindingNode].contains(value(binding, "stateId"))) {
                add(result, "edgeBindingMissing", "error", "Equation binding references a missing endpoint state.", "edge", id, "equation")
                    .arguments.variant("endpointState");
            }
        }
    }
    if (const auto definitions = edge.get_child_optional("equationModel.definitions")) for (const auto& definitionEntry : *definitions) {
        const auto& definition = definitionEntry.second;
        const auto symbol = value(definition, "symbol");
        std::vector<ExpressionProblem> errors;
        const auto mathJson = definition.get_child_optional("mathJson");
        if (!hasMathJson(mathJson, symbols)) errors.push_back({"Its expression is missing.", "expressionMissing", ""});
        else validateMathJson(*mathJson, symbols, errors);
        if (!isDefinitionSymbol(symbol) || !symbols.insert(symbol).second) {
            errors.push_back({"A definition needs a name of its own (letters and digits).", "definitionName", symbol});
        }
        if (!errors.empty()) {
            auto& issue = add(result, "relationshipDefinitionInvalid", "error", "Definition \"" + symbol + "\": " + errors.front().message, "edge", id, "equation");
            issue.arguments.text("symbol", symbol);
            problemArguments(issue.arguments, {errors.front()});
        }
    }
    if (outputs.empty()) add(result, "edgeOutputMissing", "error", "A relationship with several equations needs at least one.", "edge", id, "output").arguments.variant("noEquations");
    std::set<std::string> outputStates;
    for (const auto& outputEntry : outputs) {
        const auto& output = outputEntry.second;
        const auto role = value(output, "role");
        const auto stateId = value(output, "stateId");
        const auto& candidates = role == "source" ? stateIds[sourceNode] : stateIds[targetNode];
        if ((role != "source" && role != "target") || !candidates.contains(stateId)) {
            add(result, "edgeOutputMissing", "error", "Each equation sets an existing state of one of the relationship's two nodes.", "edge", id, "output")
                .arguments.variant("equationState");
            continue;
        }
        if (value(output, "setsValue") != "true") {
            add(result, "relationshipOutputNotAlgebraic", "error", "Each equation of a relationship with several equations sets its state's value (setsValue).", "edge", id, "output");
        }
        if (!outputStates.insert(stateId).second) {
            add(result, "relationshipOutputDuplicate", "error", "A relationship sets each state with one equation.", "edge", id, "output");
        }
        std::vector<ExpressionProblem> errors;
        const auto mathJson = output.get_child_optional("mathJson");
        if (!hasMathJson(mathJson, symbols)) errors.push_back({"Equation requires a valid executable expression.", "expressionRequired", ""});
        else validateMathJson(*mathJson, symbols, errors);
        if (!errors.empty()) problemArguments(add(result, "edgeEquationInvalid", "error", errors.front().message, "edge", id, "equation").arguments, {errors.front()});
        relationshipStateIds.insert(stateId);
    }
}

// A node program's outputs into Update states do not settle, whatever its node's `updates` says (docs/proposals/updateTiming.md,
// Node programs): one in the current format works them out from the Updates as they were at the start of the step (and the
// Rates at its end) and they are set after the update phase (applyProgramUpdates in executionPlan.cpp); one in the older format,
// and an FMU (an older-format program once the host has resolved it), advances over the step from what it read at its start. So
// a ring of Updates that passes through one is not swept as a ring, and goes round at most once a step. Said once for each node
// whose program is in such a ring and something in the ring asks to settle (a settling step, or the program's own node): one
// pass, Tarjan's strongly connected sets over every update step and every program's links, read -> written.
template <typename Label, typename List>
void addNodeProgramRings(ValidationResult& result, const ExecutionPlan& plan,
                         const std::unordered_map<std::string, NodeSummary>& nodesById,
                         const std::unordered_set<std::string>& fmuNodeIds,
                         const Label& label, const List& list) {
    struct Link { std::size_t from; std::size_t to; bool settles; std::size_t program; };
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    std::vector<Link> links;
    std::vector<const NodeExecutionPlan*> programs;
    for (const auto& node : plan.nodes) {
        // A program that settles is steps of the update phase, so a ring through it is a ring of settling Updates (updatesRing).
        if (!node.nodeProvider || node.nodeProvider->settles) continue;
        const auto program = programs.size();
        bool any = false;
        for (const auto& output : node.nodeProvider->outputs) {
            if (!output.setsValue || output.stateIndex >= node.stateIndexes.size()) continue;
            const auto written = node.stateIndexes[output.stateIndex];
            for (const auto& binding : node.nodeProvider->bindings) {
                if (binding.source == BindingSource::localState && binding.valueIndex < node.stateIndexes.size()) {
                    links.push_back({node.stateIndexes[binding.valueIndex], written, node.settles, program});
                    any = true;
                } else if (binding.source == BindingSource::synchronizationSnapshot) {
                    links.push_back({binding.valueIndex, written, node.settles, program});
                    any = true;
                }
            }
        }
        if (any) programs.push_back(&node);
    }
    if (programs.empty()) return;
    for (const auto& step : plan.updateSteps) {
        const bool settles = plan.nodes.at(step.node).settles;
        for (const auto read : step.reads) links.push_back({read, step.writes, settles, none});
    }
    // The graph over the states the links touch.
    std::unordered_map<std::size_t, std::size_t> vertexOf;
    std::vector<std::size_t> stateOf;
    const auto vertex = [&](std::size_t state) {
        const auto [found, added] = vertexOf.emplace(state, stateOf.size());
        if (added) stateOf.push_back(state);
        return found->second;
    };
    std::vector<std::vector<std::size_t>> after;
    for (const auto& link : links) {
        const auto from = vertex(link.from);
        const auto to = vertex(link.to);
        if (after.size() < stateOf.size()) after.resize(stateOf.size());
        after[from].push_back(to);
    }
    after.resize(stateOf.size());
    // Tarjan's algorithm, iterative, as buildUpdatePhase's.
    const auto count = stateOf.size();
    std::vector<std::size_t> order(count, none), low(count, 0), component(count, none);
    std::vector<bool> onStack(count, false);
    std::vector<std::size_t> stack;
    std::size_t visited = 0, components = 0;
    for (std::size_t root = 0; root < count; ++root) {
        if (order[root] != none) continue;
        std::vector<std::pair<std::size_t, std::size_t>> calls{{root, 0}};
        order[root] = low[root] = visited++;
        stack.push_back(root);
        onStack[root] = true;
        while (!calls.empty()) {
            auto& [at, next] = calls.back();
            if (next < after[at].size()) {
                const auto to = after[at][next++];
                if (order[to] == none) {
                    order[to] = low[to] = visited++;
                    stack.push_back(to);
                    onStack[to] = true;
                    calls.emplace_back(to, 0);
                } else if (onStack[to]) {
                    low[at] = std::min(low[at], order[to]);
                }
                continue;
            }
            if (low[at] == order[at]) {
                std::size_t member = none;
                do {
                    member = stack.back();
                    stack.pop_back();
                    onStack[member] = false;
                    component[member] = components;
                } while (member != at);
                ++components;
            }
            const auto finished = at;
            calls.pop_back();
            if (!calls.empty()) low[calls.back().first] = std::min(low[calls.back().first], low[finished]);
        }
    }
    // Per set: whether something in it settles, and the programs with a link inside it.
    std::vector<bool> settles(components, false);
    std::vector<std::vector<std::size_t>> programsIn(components);
    for (const auto& link : links) {
        const auto set = component[vertexOf.at(link.from)];
        if (set != component[vertexOf.at(link.to)]) continue;
        if (link.settles) settles[set] = true;
        if (link.program != none && std::find(programsIn[set].begin(), programsIn[set].end(), link.program) == programsIn[set].end()) programsIn[set].push_back(link.program);
    }
    std::vector<std::vector<std::size_t>> membersOf(components);
    for (std::size_t index = 0; index < count; ++index) membersOf[component[index]].push_back(stateOf[index]);
    std::set<std::size_t> said;
    for (std::size_t set = 0; set < components; ++set) {
        if (!settles[set] || programsIn[set].empty()) continue;
        auto members = membersOf[set];
        std::sort(members.begin(), members.end());
        std::vector<NamedPart> names;
        for (const auto stateIndex : members) note(names, label(std::to_string(plan.stateIds.at(stateIndex))));
        for (const auto program : programsIn[set]) {
            if (!said.insert(program).second) continue;
            const auto& node = *programs[program];
            const auto nodeId = std::to_string(node.nodeId);
            const auto found = nodesById.find(nodeId);
            const auto nodeName = found == nodesById.end() ? std::string("A node") : found->second.name;
            const bool fmu = fmuNodeIds.contains(nodeId);
            std::string why;
            std::string advice;
            const std::string variant = fmu ? "fmu" : node.nodeProvider->programVersion == 2 ? "program" : "olderProgram";
            if (fmu) {
                why = nodeName + "'s FMU advances over the step from what it read at its start, whatever its node's Updates setting says, so its "
                    "values do not settle with the Updates around it";
                advice = "An FMU cannot be made to settle within the step: to make the step of delay plain, put a Previous step on the link "
                    "into or out of it (Component library), or accept the delay.";
            } else if (node.nodeProvider->programVersion == 2) {
                why = "A node program's values into Updates are worked out from the Updates as they were at the start of the step (and the "
                    "Rates at its end) and set after the step's updates, whatever its node's Updates setting says, so they do not settle "
                    "with the Updates around them";
                advice = "To have it settle, choose Settle within the step for its program's values (its Numerics tab), or write the "
                    "calculation as a relationship program or as equations.";
            } else {
                why = nodeName + "'s program, in the older format, advances over the step from what it read at its start, whatever its "
                    "node's Updates setting says, so its values do not settle with the Updates around it";
                advice = "To have it settle, convert it to the current format and write the calculation as a relationship program (one node "
                    "gathering its inputs, another holding its outputs), or as equations.";
            }
            auto& issue = add(result, "nodeProgramInRing", "warning", nodeName + "'s " + (fmu ? "FMU" : "program") + " is in a ring of values set "
                "from each other: " + list(names) + ". " + why + ": the ring is not worked out within the step, and goes round at most once a step. " +
                advice, "node", nodeId, "numerics");
            issue.arguments.variant(variant).entity("node", "node", nodeId, nodeName);
            listArguments(issue.arguments, "states", names);
        }
    }
}

// A reset's condition and value (docs/proposals/resetAtEvent.md), on a node's or a relationship's (`kind` "node" or "edge"): its firing, a
// condition with an ordering comparison and no = or ≠, and a value, each readable from the symbols its bindings give.
// What a fit was made from (docs/proposals/fittedParts.md, "When the live part changes"): the part's kind and program format, its
// source, an FMU's SHA-256, id and version, and a plugin's id and version, joined by NUL and hashed with 64-bit FNV-1a over their bytes,
// exactly as fittedFingerprint in src/fittedParts.mjs works it out.
std::string fittedFingerprint(const boost::property_tree::ptree& implementation) {
    std::string text;
    bool first = true;
    for (const char* field : {"kind", "providerApiVersion", "source", "fmuSha256", "fmuId", "fmuVersion", "pluginId", "pluginVersion"}) {
        if (!first) text.push_back('\0');
        first = false;
        text += value(implementation, field);
    }
    std::uint64_t hash = 0xCBF29CE484222325ULL;
    for (const char character : text) {
        hash ^= static_cast<std::uint8_t>(character);
        hash *= 0x100000001B3ULL;
    }
    char buffer[32];
    std::snprintf(buffer, sizeof buffer, "fnv1a64:%016llx", static_cast<unsigned long long>(hash));
    return buffer;
}

// A part's fitted version (docs/proposals/fittedParts.md): what it says checked against the part it stands in for, whether or not it is
// in use, so switching to it later finds nothing new wrong. `owner` is node (a node program), part (a node's own part) or relationship.
void validateFittedVersion(ValidationResult& result, const boost::property_tree::ptree& implementation, const std::string& owner,
                           const std::string& name, const std::string& entityKind, const std::string& entityId, const std::string& field,
                           std::vector<NamedPart>& inUse) {
    const auto fittedTree = implementation.get_child_optional("fitted");
    if (!fittedTree) return;
    const auto& fitted = *fittedTree;
    const std::string phrase = owner == "relationship" ? "relationship " + name : owner == "part" ? "node " + name + "'s own part" : "node " + name + "'s program";
    const auto issue = [&](const std::string& variant, const std::string& message) -> ValidationIssue& {
        auto& added = add(result, "fittedVersionInvalid", "error", message, entityKind, entityId, field);
        added.arguments.entity("part", entityKind, entityId, name).text("owner", owner).variant(variant);
        return added;
    };
    const auto use = value(fitted, "use");
    if (use != "live" && use != "fitted") {
        issue("use", "The fitted version of " + phrase + " says use \"" + use + "\", which is neither \"live\" nor \"fitted\".").arguments.text("use", use);
    }
    const auto outsideRange = value(fitted, "outsideRange");
    if (!outsideRange.empty() && outsideRange != "warn" && outsideRange != "stop" && outsideRange != "refuse") {
        issue("outsideRange", "The fitted version of " + phrase + " says outsideRange \"" + outsideRange + "\", which is not \"warn\", \"stop\" or \"refuse\".")
            .arguments.text("outsideRange", outsideRange);
    }
    // The part's ports: what its bindings give it, and what it outputs.
    std::set<std::string> inputs, outputs;
    if (const auto bindings = implementation.get_child_optional("bindings")) for (const auto& [unused, binding] : *bindings) inputs.insert(value(binding, "key"));
    if (const auto several = implementation.get_child_optional("outputs")) for (const auto& [unused, output] : *several) outputs.insert(value(output, "key"));
    if (!value(implementation, "output.key").empty()) outputs.insert(value(implementation, "output.key"));
    if (const auto declared = fitted.get_child_optional("inputs")) {
        for (const auto& [unused, input] : *declared) {
            const auto key = value(input, "key");
            const auto minimum = input.get_optional<std::string>("minimum");
            const auto maximum = input.get_optional<std::string>("maximum");
            // A held input of an FMU may be one its node leaves unbound, at the FMU's own start value: only a varied input, which the
            // equations read, must be bound.
            if (!inputs.contains(key) && (minimum || maximum)) {
                issue("inputPort", "The fitted version of " + phrase + " names an input ‘" + key + "’, which is not an input of the part.").arguments.text("key", key);
                continue;
            }
            if (!minimum && !maximum) continue;
            const auto number = [](const boost::optional<std::string>& text) {
                if (!text) return std::numeric_limits<double>::quiet_NaN();
                char* end = nullptr;
                const double parsed = std::strtod(text->c_str(), &end);
                return end && *end == '\0' && !text->empty() ? parsed : std::numeric_limits<double>::quiet_NaN();
            };
            const double low = number(minimum);
            const double high = number(maximum);
            if (!std::isfinite(low) || !std::isfinite(high) || !(low < high)) {
                const auto minimumText = minimum ? *minimum : std::string("none");
                const auto maximumText = maximum ? *maximum : std::string("none");
                issue("range", "Input ‘" + key + "’ of the fitted version of " + phrase + " is fitted over " + minimumText + " to " + maximumText +
                    ": its minimum must be a number below its maximum.").arguments.text("key", key).text("minimum", minimumText).text("maximum", maximumText);
            }
        }
    }
    std::set<std::string> equations;
    // An output that is another's standard deviation (a tally's error) weights that one's fit and is not fitted itself: in use, the
    // fitted version leaves its state as it is.
    std::set<std::string> deviations;
    if (const auto declared = fitted.get_child_optional("outputs")) {
        for (const auto& [unused, output] : *declared) {
            if (!value(output, "standardDeviation").empty()) deviations.insert(value(output, "standardDeviation"));
        }
    }
    if (const auto declared = fitted.get_child_optional("outputs")) {
        for (const auto& [unused, output] : *declared) {
            const auto key = value(output, "key");
            if (!outputs.contains(key)) {
                issue("outputPort", "The fitted version of " + phrase + " names an output ‘" + key + "’, which is not an output of the part.").arguments.text("key", key);
                continue;
            }
            const auto mathJson = output.get_child_optional("equation.mathJson");
            if (!mathJson || (mathJson->empty() && mathJson->data().empty())) continue;
            equations.insert(key);
            std::vector<ExpressionProblem> problems;
            validateTypedMathJson(*mathJson, inputs, problems, false);
            const auto unknown = std::find_if(problems.begin(), problems.end(), [](const auto& problem) { return problem.variant == "unknownSymbol"; });
            if (unknown != problems.end()) {
                issue("equationSymbol", "The fitted equation of output ‘" + key + "’ of " + phrase + " reads ‘" + unknown->detail +
                    "’, which is not an input of the part.").arguments.text("key", key).text("symbol", unknown->detail);
            } else if (!problems.empty()) {
                issue("equation", "The fitted equation of output ‘" + key + "’ of " + phrase + " is not one Konjugate can evaluate.").arguments.text("key", key);
            }
        }
    }
    // Fitted to another version of the part: a warning until it is fitted again, or dismissed with a reason for this version of it.
    const auto recorded = value(fitted, "source.fingerprint");
    if (!recorded.empty()) {
        const auto now = fittedFingerprint(implementation);
        if (recorded != now && value(fitted, "dismissed.fingerprint") != now) {
            auto& added = add(result, "fittedPartOutOfDate", "warning", "The fitted version of " + phrase + " was fitted to an earlier version of the part, "
                "so its equations may no longer stand for it. Fit it again, or dismiss this with a reason.", entityKind, entityId, field);
            added.arguments.entity("part", entityKind, entityId, name).text("owner", owner);
        }
    }
    if (use != "fitted") return;
    inUse.push_back({entityKind, entityId, name});
    for (const auto& key : outputs) {
        if (equations.contains(key) || deviations.contains(key)) continue;
        issue("equationMissing", "The fitted version of " + phrase + " is in use but has no equation for output ‘" + key + "’.").arguments.text("key", key);
    }
}

void validateFittedVersions(ValidationResult& result, const ModelSource& source, const boost::property_tree::ptree& core) {
    std::vector<NamedPart> inUse;
    source.forEachNode([&](const boost::property_tree::ptree& node) {
        const auto nodeId = value(node, "id");
        const auto name = value(node, "name");
        if (const auto implementation = node.get_child_optional("implementation")) {
            validateFittedVersion(result, *implementation, "node", name, "node", nodeId, "implementation", inUse);
        }
        if (const auto terms = node.get_child_optional("sourceTerms")) {
            for (const auto& [unused, term] : *terms) {
                if (const auto implementation = term.get_child_optional("implementation")) {
                    validateFittedVersion(result, *implementation, "part", name, "node", nodeId, "sourceTerms", inUse);
                }
            }
        }
    });
    source.forEachEdge([&](const boost::property_tree::ptree& edge) {
        if (const auto implementation = edge.get_child_optional("implementation")) {
            validateFittedVersion(result, *implementation, "relationship", value(edge, "name"), "edge", value(edge, "id"), "implementation", inUse);
        }
    });
    if (inUse.empty()) return;
    const auto required = core.get_child_optional("requires");
    const bool said = required && std::any_of(required->begin(), required->end(),
        [](const auto& entry) { return entry.second.template get_value<std::string>() == "fittedParts"; });
    if (said) return;
    // A part's name is in the list once, however many of its parts are fitted.
    std::vector<NamedPart> names;
    for (const auto& part : inUse) note(names, part);
    auto& issue = add(result, "fittedRequiresMissing", "warning", "Fitted versions are in use in " + listText(names) + ", but the file does not list "
        "\"fittedParts\" in its requires, so a Konjugate from before it was added would run the live parts instead of refusing the file. Saving the "
        "model here adds it.", names.front().kind, names.front().id, "implementation");
    listArguments(issue.arguments, "parts", names);
}

void validateResetExpressions(ValidationResult& result, const boost::property_tree::ptree& reset, const std::set<std::string>& resetSymbols,
                              const std::string& kind, const std::string& id) {
    const auto fires = value(reset, "fires");
    if (!fires.empty() && fires != "crosses") {
        add(result, "resetConditionInvalid", "error", "A reset fires when its condition becomes true, or, said with fires: \"crosses\", when it changes either way.",
            kind, id, "resets").arguments.variant("fires");
    }
    const auto condition = reset.get_child_optional("when.mathJson");
    if (!hasMathJson(condition, resetSymbols)) {
        add(result, "resetConditionInvalid", "error", "A reset needs a condition that can be worked out, such as h < 0.", kind, id, "resets").arguments.variant("unreadable");
    } else if (const auto split = splitResetCrossing(*condition); !split.problem.empty()) {
        // A crossing (docs/proposals/resetAtEvent.md, Addendum: crossing operators) is one comparison of two sides, joined to the levels by and.
        add(result, "resetConditionInvalid", "error", split.problem == "twoCrossings"
            ? "A reset's condition holds one crossing at most: two at one instant are a coincidence it cannot promise."
            : split.problem == "crossingChain" ? "A crossing compares two sides: a chain of them says no one instant."
            : "A crossing (rises through, falls through, crosses) is an instant: join it to the rest of the condition with and, never under or or not.",
            kind, id, "resets").arguments.variant(split.problem);
    } else if (split.crossing && !fires.empty()) {
        // fires: "crosses" belongs to a level of an older file; a crossing says how it fires itself.
        add(result, "resetConditionInvalid", "error", "A condition with a crossing says how it fires itself: fires: \"crosses\" belongs only beside a single comparison.",
            kind, id, "resets").arguments.variant("firesCrossing");
    } else {
        std::vector<ExpressionProblem> errors;
        validateTypedMathJson(split.guard, resetSymbols, errors, true);
        if (split.crossing) {
            bool head = true;
            for (const auto& item : *split.crossing) {
                if (head) { head = false; continue; }
                validateMathJson(item.second, resetSymbols, errors);
            }
        }
        bool ordering = split.crossing != nullptr;
        bool equality = false;
        resetConditionComparisons(split.guard, ordering, equality);
        if (!errors.empty()) {
            auto& issue = add(result, "resetConditionInvalid", "error", errors.front().message, kind, id, "resets");
            issue.arguments.variant("problem");
            problemArguments(issue.arguments, {errors.front()});
        } else if (!ordering || equality) {
            add(result, "resetConditionInvalid", "error", "A reset fires when a comparison becomes true; = and ≠ are never crossed over an interval: write < or >.",
                kind, id, "resets").arguments.variant("ordering");
        }
    }
    const auto newValue = reset.get_child_optional("value.mathJson");
    if (!hasMathJson(newValue, resetSymbols)) {
        add(result, "resetValueInvalid", "error", "A reset needs the value its state becomes, a number or an equation that can be worked out.", kind, id, "resets")
            .arguments.variant("unreadable");
    } else {
        std::vector<ExpressionProblem> errors;
        validateMathJson(*newValue, resetSymbols, errors);
        if (!errors.empty()) {
            auto& issue = add(result, "resetValueInvalid", "error", errors.front().message, kind, id, "resets");
            issue.arguments.variant("problem");
            problemArguments(issue.arguments, {errors.front()});
        }
    }
}

ValidationResult validateModel(const boost::property_tree::ptree& document) {
    return validateModel(PtreeModelSource(document));
}

ValidationResult validateModel(const ModelSource& source) {
    ValidationResult result;
    const auto& core = source.core();
    if (value(core, "format") != "konjugate" || core.get<int>("version", 0) != 1) {
        add(result, "unsupportedProject", "error", "The project format or schema version is not supported.");
        result.valid = false;
        return result;
    }
    if (!source.hasNodesField() || !source.hasEdgesField()) {
        add(result, "invalidDocument", "error", "The project must contain node and relationship arrays.");
        result.valid = false;
        return result;
    }

    std::unordered_set<EntityId> allIds;
    // Every node id's states and symbols, pooled across nodes sharing an id (an error reported anyway), as today's engine reads them:
    // where it indexed them with [], a missing node gets an empty entry, which the "has no state variables" check below then sees.
    std::unordered_map<std::string, std::set<std::string>> stateIds;
    std::unordered_map<std::string, std::set<std::string>> stateSymbols;
    // The last node with each id, as today's engine kept a pointer to it: its name, program and states in order.
    std::unordered_map<std::string, NodeSummary> nodesById;
    std::unordered_set<std::string> fmuNodeIds;
    std::unordered_map<EntityId, std::string> stateSymbolsById;
    // Populated while walking source terms and edges below, then checked once at the end: a
    // source term authored as "sets the value" (setsValue) must be the SOLE contribution to its
    // state -- no other source term, no edge -- since a directly-set value and an
    // additively-summed derivative from anything else would silently fight each other every
    // substep. stateContributorCounts counts every enabled contribution (source term or edge)
    // targeting a given stateId; setsValueStateIds names which states have a setsValue source
    // term at all (most states have none, and never need the count checked).
    std::unordered_map<std::string, int> stateContributorCounts;
    std::set<std::string> setsValueStateIds;
    // `what` says what has the id (node, state, ownEquation, sourceTermParameter, relationship, parameter, sharedParameter or
    // runConfiguration) and `name` its name, for the message's arguments: an id that is not valid or not its own names nothing.
    auto registerId = [&](const std::string& id, const std::string& kind, const std::string& entityId, const std::string& label,
                          const std::string& what, const std::string& name) {
        bool validId = isEntityId(id);
        EntityId numericId = 0;
        if (validId) {
            try {
                numericId = std::stoull(id);
                validId = numericId <= 9007199254740991ULL;
            } catch (...) { validId = false; }
        }
        if (!validId) add(result, "invalidId", "error", label + " does not have a valid positive integer id.", kind, entityId, "id").arguments.text("what", what).text("name", name);
        else if (!allIds.insert(numericId).second) add(result, "duplicateId", "error", label + " reuses an existing id.", kind, entityId, "id").arguments.text("what", what).text("name", name);
    };

    // A node's or relationship's conditions (docs/proposals/algebraicConstraints.md, Conditions and found states): each an id, a name and two
    // sides that can be worked out from its bindings -- a node's: its own states, its own parameters and the time; a relationship's: its two
    // ends' states, its parameters and the time. `ends` the nodes its states may be read from (a node's own first, for a binding that says
    // no node). Their structure (too few, too many) is the plan's compile's to say, by owner (conditionPlan.hpp).
    bool modelHasConditions = false;
    const auto validateConditions = [&](const boost::property_tree::ptree& owner, const std::string& kind, const std::string& id, bool enabled,
                                        const std::vector<std::string>& ends, const std::set<std::string>& ownerParameterIds) {
        const auto conditions = owner.get_child_optional("conditions");
        if (!conditions) return;
        for (const auto& entry : *conditions) {
            const auto& condition = entry.second;
            const auto name = value(condition, "name");
            // Said by its owner and its own name, as every message about a condition says it: "Coupler rod's length condition".
            const auto said = value(owner, "name") + "'s " + name + " condition";
            registerId(value(condition, "id"), kind, id, "Condition \"" + name + "\"", "condition", name);
            std::set<std::string> parameterIds = ownerParameterIds;
            if (const auto parameters = condition.get_child_optional("parameters")) for (const auto& parameterEntry : *parameters) {
                const auto& parameter = parameterEntry.second;
                registerId(value(parameter, "id"), kind, id, "Condition parameter \"" + value(parameter, "name") + "\"", "sourceTermParameter", value(parameter, "name"));
                parameterIds.insert(value(parameter, "id"));
            }
            if (!enabled) continue;
            modelHasConditions = true;
            std::set<std::string> symbols;
            bool readsElsewhere = false;
            bool missingParameter = false;
            if (const auto bindings = condition.get_child_optional("bindings")) for (const auto& bindingEntry : *bindings) {
                const auto& binding = bindingEntry.second;
                symbols.insert(value(binding, "symbol"));
                const auto bindingKind = value(binding, "kind");
                if (bindingKind == "parameter") {
                    if (!parameterIds.contains(value(binding, "parameterId"))) missingParameter = true;
                } else if (bindingKind != "time") {
                    auto node = value(binding, "nodeId");
                    if (node.empty()) node = ends.front();
                    if (std::find(ends.begin(), ends.end(), node) == ends.end() || !stateIds[node].contains(value(binding, "stateId"))) readsElsewhere = true;
                }
            }
            if (readsElsewhere) {
                add(result, "conditionInvalid", "error", kind == "edge" ? said + " may read only its relationship's two ends' states, its parameters and the time."
                    : said + " may read only its node's own states, its parameters and the time.", kind, id, "conditions")
                    .arguments.text("condition", said).variant(kind == "edge" ? "notEnds" : "otherNode");
                continue;
            }
            if (missingParameter) {
                add(result, "conditionInvalid", "error", said + " reads a parameter its owner does not have.", kind, id, "conditions")
                    .arguments.text("condition", said).variant("parameter");
                continue;
            }
            for (const std::string side : {"left", "right"}) {
                const auto expression = condition.get_child_optional(side + ".mathJson");
                if (!hasMathJson(expression, symbols)) {
                    add(result, "conditionInvalid", "error", said + " needs its " + side + " side written in a form that can be worked out.",
                        kind, id, "conditions").arguments.text("condition", said).variant(side);
                    break;
                }
                std::vector<ExpressionProblem> errors;
                validateMathJson(*expression, symbols, errors);
                if (!errors.empty()) {
                    auto& issue = add(result, "conditionInvalid", "error", said + ": " + errors.front().message, kind, id, "conditions");
                    issue.arguments.text("condition", said).variant("problem");
                    problemArguments(issue.arguments, {errors.front()});
                    break;
                }
            }
        }
    };

    // Project-level shared parameters: one definition that any number of relationship or
    // source-term parameters link to (via sharedParameterId), so a single value or live control
    // drives all of them. Their ids share the project-wide id space.
    std::set<std::string> sharedParameterIds;
    std::set<std::string> sharedParameterSymbols;
    if (const auto sharedParameters = core.get_child_optional("sharedParameters")) for (const auto& entry : *sharedParameters) {
        const auto& shared = entry.second;
        const auto sharedId = value(shared, "id");
        registerId(sharedId, "sharedParameter", sharedId, "Shared parameter \"" + value(shared, "name") + "\"", "sharedParameter", value(shared, "name"));
        sharedParameterIds.insert(sharedId);
        const auto symbol = value(shared, "symbol");
        if (!isLowerCamelSymbol(symbol)) {
            add(result, "parameterSymbolInvalid", "error", "Shared parameter symbol must be lower camel case.", "sharedParameter", sharedId, "symbol").arguments.variant("shared");
        } else if (!sharedParameterSymbols.insert(symbol).second) {
            add(result, "parameterSymbolDuplicate", "error", "Shared parameter symbol \"" + symbol + "\" is duplicated.", "sharedParameter", sharedId, "symbol")
                .arguments.variant("shared").text("symbol", symbol);
        }
        const auto mode = value(shared, "mode");
        if (mode != "constant" && mode != "live") add(result, "parameterModeInvalid", "error", "Parameter mode must be constant or live.", "sharedParameter", sharedId, "mode");
        if (!shared.get_optional<double>("value") || !std::isfinite(*shared.get_optional<double>("value"))) {
            add(result, "parameterValueInvalid", "error", "A shared parameter needs a finite value.", "sharedParameter", sharedId, "value");
        }
        if (shared.get_child_optional("tuning")) {
            const auto tuningMinimum = shared.get_optional<double>("tuning.minimum");
            const auto tuningMaximum = shared.get_optional<double>("tuning.maximum");
            const auto tuningValue = shared.get_optional<double>("value");
            if (!tuningMinimum || !tuningMaximum || !tuningValue || !std::isfinite(*tuningMinimum) || !std::isfinite(*tuningMaximum) ||
                !(*tuningMinimum < *tuningMaximum) || *tuningValue < *tuningMinimum || *tuningValue > *tuningMaximum) {
                add(result, "parameterTuningInvalid", "error", "Tunable parameter fitting bounds require minimum < maximum and an initial value within the bounds.", "sharedParameter", sharedId, "tuning");
            }
        }
        // A stored schedule: the parameter follows these samples over simulation time.
        if (const auto schedule = shared.get_child_optional("schedule")) {
            const auto interpolation = schedule->get<std::string>("interpolation", "linear");
            if (interpolation != "linear" && interpolation != "hold") {
                add(result, "parameterScheduleInvalid", "error", "A parameter schedule's interpolation must be linear or hold.", "sharedParameter", sharedId, "schedule")
                    .arguments.variant("interpolation");
            }
            std::size_t count = 0;
            bool wellFormed = true;
            double previousTime = -std::numeric_limits<double>::infinity();
            if (const auto samples = schedule->get_child_optional("samples")) for (const auto& sampleItem : *samples) {
                std::vector<double> pair;
                try {
                    for (const auto& component : sampleItem.second) pair.push_back(component.second.get_value<double>());
                } catch (const boost::property_tree::ptree_error&) {
                    pair.clear();
                }
                if (pair.size() != 2 || !std::isfinite(pair[0]) || !std::isfinite(pair[1]) || !(pair[0] > previousTime)) wellFormed = false;
                else previousTime = pair[0];
                ++count;
            }
            if (!count || !wellFormed) {
                add(result, "parameterScheduleInvalid", "error", "A parameter schedule needs at least one [time, value] sample, every number finite and the times strictly increasing.", "sharedParameter", sharedId, "schedule")
                    .arguments.variant("samples");
            }
            if (shared.get_child_optional("tuning")) {
                add(result, "parameterScheduleTuned", "error", "A parameter that follows a schedule cannot also be a fitting target.", "sharedParameter", sharedId, "tuning");
            }
        }
        if (mode == "live" && shared.get_child_optional("control")) {
            const auto minimum = shared.get_optional<double>("control.minimum");
            const auto maximum = shared.get_optional<double>("control.maximum");
            const auto step = shared.get_optional<double>("control.step");
            const auto initialValue = shared.get_optional<double>("value");
            if (!minimum || !maximum || !step || !initialValue || !std::isfinite(*minimum) || !std::isfinite(*maximum) ||
                !std::isfinite(*step) || !std::isfinite(*initialValue) || !(*minimum < *maximum) || !(*step > 0) ||
                *initialValue < *minimum || *initialValue > *maximum) {
                add(result, "parameterControlInvalid", "error", "Live parameter slider settings require minimum < maximum, step > 0 and an initial value within the bounds.", "sharedParameter", sharedId, "control");
            }
        }
    }
    // A parameter linked to a shared one takes its value and mode from it, so the link must
    // resolve and the parameter cannot also carry its own fitting bounds (a shared parameter
    // carries them instead, and fitting it moves every parameter linked to it).
    auto validateSharedLink = [&](const boost::property_tree::ptree& parameter, const std::string& kind, const std::string& ownerId, const std::string& field) {
        if (!parameter.get_child_optional("sharedParameterId")) return;
        if (!sharedParameterIds.contains(value(parameter, "sharedParameterId"))) {
            add(result, "sharedParameterMissing", "error", "Parameter \"" + value(parameter, "name") + "\" links to a shared parameter that does not exist.", kind, ownerId, field)
                .arguments.variant("parameter").entity("parameter", "parameter", value(parameter, "id"), value(parameter, "name"));
        }
        if (parameter.get_child_optional("tuning")) {
            add(result, "sharedParameterTuningUnsupported", "error", "A parameter linked to a shared parameter cannot be marked as tunable.", kind, ownerId, field);
        }
    };

    std::set<std::string> runConfigurationIds;
    // Populated when the active run configuration parses cleanly, for the stability-diagnostic
    // pass near the end of this function -- the pre-run phase of
    // docs/proposals/numericalStabilityDiagnostics.md needs a concrete step size to check against,
    // and the active run configuration is the closest thing a static document has to "the step
    // size this model will actually run at." Left empty (no check performed) when the document has
    // no run configurations at all, or the active one fails to parse -- there is nothing honest to
    // check against in either case.
    std::optional<double> activeGlobalTimeStep;
    // The active run configuration's method (docs/proposals/integrators.md): the stability pass judges a whole-model method by the
    // whole model's Jacobian and the method's stability function, not node by node with Euler's.
    IntegrationSettings activeIntegration;
    if (const auto configurations = core.get_child_optional("runConfigurations")) {
        const auto activeId = value(core, "activeRunConfigurationId");
        for (const auto& configurationEntry : *configurations) {
            const auto& configuration = configurationEntry.second;
            const auto configurationId = value(configuration, "id");
            registerId(configurationId, "runConfiguration", configurationId, "Run configuration \"" + value(configuration, "name") + "\"", "runConfiguration",
                value(configuration, "name"));
            runConfigurationIds.insert(configurationId);
            try {
                const auto globalTimeStep = configuration.get<double>("globalTimeStep");
                const auto outputInterval = configuration.get<double>("outputInterval");
                if (!(globalTimeStep > 0) || !(outputInterval > 0) ||
                    !std::isfinite(globalTimeStep) || !std::isfinite(outputInterval)) throw std::out_of_range("configuration");
                const auto ratio = outputInterval / globalTimeStep;
                if (outputInterval < globalTimeStep || std::abs(ratio - std::round(ratio)) > 1e-9) throw std::out_of_range("configuration");
                if (configurationId == activeId) activeGlobalTimeStep = globalTimeStep;
            } catch (...) {
                add(result, "runConfigurationInvalid", "error", "Numerical configuration values must be finite and positive; output interval must be an integer multiple of the global timestep.", "runConfiguration", configurationId, "numerics");
            }
            // A method this version does not know, or steps per global step out of range, refused by name.
            try {
                const auto integration = integrationSettingsFromTree(configuration);
                if (configurationId == activeId) activeIntegration = integration;
                // Accepted, as any tolerance between 0 and 1 is, but said: a run cannot meet it.
                if (toleranceBeyondPrecision(integration)) {
                    add(result, "relativeToleranceTooTight", "warning", toleranceBeyondPrecisionMessage, "runConfiguration", configurationId, "numerics");
                }
            } catch (const CodedError& error) {
                add(result, "runConfigurationMethodInvalid", "error", error.what(), "runConfiguration", configurationId, "numerics").arguments = error.arguments();
            } catch (const std::exception& error) {
                add(result, "runConfigurationMethodInvalid", "error", error.what(), "runConfiguration", configurationId, "numerics");
            }
        }
        if (!configurations->empty() && !runConfigurationIds.contains(value(core, "activeRunConfigurationId"))) {
            add(result, "activeRunConfigurationMissing", "error", "Choose an existing active run configuration.", "model", {}, "runConfigurations");
        }
    }

    // An empty model is where every model starts, not a problem with it: the project window shows what to do on its empty canvas.
    result.nodeCount = 0;
    bool hasVerletNode = false;
    bool duplicateSymbols = false;
    std::set<std::string> disabledNodeIds;
    // A computational-node provider's bindings to other nodes' states, as (node, state) pairs: checked
    // once every node's states are known, since a node may read one listed after it.
    std::vector<std::pair<std::string, std::string>> remoteNodeProviderBindings;
    // The states relationships' equations set (equationModel.outputs).
    std::set<std::string> relationshipStateIds;
    // What each state is (its `kind`, docs/proposals/ratesAndUpdates.md) against what reaches it: the kind a state says;
    // the states a setsValue source term or a program's setsValue output sets; and per state, how many terms add a rate to
    // it (a source term or relationship that does not say it sets a value, into a state that does not say it is an
    // Update) and how many of those are a program's. Each state's "Node · State" name and node, for the messages.
    std::unordered_map<std::string, std::string> declaredKinds;
    std::set<std::string> termValueStateIds;
    // Every reset's state, with its node, for the check that it is not an Update once every setter of a value is known.
    std::vector<std::tuple<std::string, std::string, std::string>> resetStates;
    std::set<std::string> programValueStateIds;
    std::unordered_map<std::string, int> plainRateCounts;
    std::unordered_map<std::string, int> programRateCounts;
    std::unordered_map<std::string, std::string> stateLabels;
    std::unordered_map<std::string, std::string> stateOwners;
    // Per state, what adds a rate to it and what sets its value, named as a person finds them: a node's source term (by
    // what it says), a node's program, a relationship (by its name).
    std::unordered_map<std::string, std::vector<NamedPart>> rateSources;
    std::unordered_map<std::string, std::vector<NamedPart>> valueSources;
    const auto declaredKind = [&](const std::string& stateId) {
        const auto found = declaredKinds.find(stateId);
        return found == declaredKinds.end() ? std::string{} : found->second;
    };
    source.forEachNode([&](const boost::property_tree::ptree& node) {
        ++result.nodeCount;
        const auto id = value(node, "id");
        const auto name = value(node, "name");
        registerId(id, "node", id, "Node \"" + (name.empty() ? std::string("Untitled") : name) + "\"", "node", name);
        auto& nodeSummary = nodesById[id];
        nodeSummary.name = name;
        nodeSummary.hasImplementation = static_cast<bool>(node.get_child_optional("implementation"));
        nodeSummary.states.clear();
        if (!value(node, "implementation.fmuId").empty()) fmuNodeIds.insert(id);
        else fmuNodeIds.erase(id);
        // A disabled node is inert from the engine's perspective (compileExecutionPlan skips it
        // entirely, same as if it had been deleted), so its own content isn't validated -- only
        // its ids, which must stay globally unique even while off so nothing collides whenever it
        // (or something added later) gets re-enabled.
        const bool nodeEnabled = value(node, "enabled") != "false";
        if (nodeEnabled) {
            const auto substepsValue = value(node, "numerics.substepsPerGlobalStep");
            if (!substepsValue.empty()) {
                try {
                    std::size_t consumed = 0;
                    const auto substeps = std::stoull(substepsValue, &consumed);
                    if (consumed != substepsValue.size() || !substeps || substeps > 10000) throw std::out_of_range("substeps");
                } catch (...) {
                    add(result, "nodeSubstepsInvalid", "error", "Node substeps per global step must be an integer from 1 through 10000.", "node", id, "numerics");
                }
            }
            const auto integration = value(node, "numerics.integration");
            if (!integration.empty() && integration != "explicit" && integration != "semiImplicit" && integration != "verlet") {
                add(result, "nodeIntegrationInvalid", "error", "A node's integration must be explicit, semiImplicit or verlet.", "node", id, "numerics").arguments.variant("unknown");
            } else if ((integration == "semiImplicit" || integration == "verlet") && node.get_child_optional("implementation")) {
                add(result, "nodeIntegrationInvalid", "error", "A node with a computational-node provider is integrated explicitly.", "node", id, "numerics").arguments.variant("program");
            }
            if (integration == "verlet") hasVerletNode = true;
            // How its Updates are worked out: once per step, or settled within the step, up to a number of sweeps.
            const auto updates = value(node, "updates");
            if (!updates.empty() && updates != "oncePerStep" && updates != "settle") {
                add(result, "nodeUpdatesInvalid", "error", "A node's updates are oncePerStep or settle.", "node", id, "numerics").arguments.variant("updates");
            }
            if (const auto limit = node.get_optional<std::string>("updatesLimit")) {
                try {
                    std::size_t consumed = 0;
                    const auto sweeps = std::stoull(*limit, &consumed);
                    if (consumed != limit->size() || !sweeps) throw std::out_of_range("updatesLimit");
                } catch (...) {
                    add(result, "nodeUpdatesInvalid", "error", "A node's updatesLimit is a positive whole number of sweeps.", "node", id, "numerics").arguments.variant("limit");
                }
            }
            // Whether a ring of its settling Updates is solved at once by Newton (docs/proposals/algebraicConstraints.md, Settled Updates
            // solved by Newton): "solve", or absent for swept.
            const auto settleRings = value(node, "numerics.settleRings");
            if (!settleRings.empty() && settleRings != "solve") {
                add(result, "nodeUpdatesInvalid", "error", "A node's numerics.settleRings is solve, or absent for rings swept.", "node", id, "numerics").arguments.variant("settleRings");
            }
        } else {
            disabledNodeIds.insert(id);
        }
        const auto states = node.get_child_optional("states");
        std::set<std::string> nodeStateSymbols;
        if (nodeEnabled && (!states || states->empty())) add(result, "nodeStatesEmpty", "warning", "This node has no state variables.", "node", id, "states");
        if (states) {
            nodeSummary.states.reserve(states->size());
            for (const auto& stateEntry : *states) {
                const auto& state = stateEntry.second;
                const auto stateId = value(state, "id");
                const auto symbol = value(state, "symbol");
                registerId(stateId, "node", id, "State \"" + value(state, "name") + "\"", "state", value(state, "name"));
                nodeSummary.states.push_back({stateId, symbol});
                stateIds[id].insert(stateId);
                if (activeGlobalTimeStep && isEntityId(stateId)) {
                    try { stateSymbolsById.emplace(std::stoull(stateId), symbol); } catch (...) {}
                }
                // Within this node alone, disabled or not: whether array members may be validated by kind of ends (below).
                if (!nodeStateSymbols.insert(symbol).second) duplicateSymbols = true;
                if (!nodeEnabled) continue;
                if (!isLowerCamelSymbol(symbol)) add(result, "stateSymbolInvalid", "error", "State symbol must be lower camel case.", "node", id, "states");
                stateOwners[stateId] = id;
                stateLabels[stateId] = value(node, "name") + " · " + value(state, "name");
                if (const auto kind = state.get_optional<std::string>("kind")) {
                    if (*kind == "rate" || *kind == "update" || *kind == "algebraic" || *kind == "found") declaredKinds[stateId] = *kind;
                    else add(result, "stateKindInvalid", "error", "State \"" + value(state, "name") + "\" has kind \"" + *kind +
                        "\": a state is a rate (it changes over time by what reaches it), an update (what reaches it is its next value), found (by "
                        "conditions elsewhere) or algebraic (found at every instant so that what reaches it sums to zero).", "node", id, "states")
                        .arguments.entity("state", "state", stateId, value(state, "name")).text("kind", *kind);
                }
                // A state's own absolute tolerance for the adaptive method (docs/proposals/integrators.md): a finite positive number.
                if (const auto tolerance = state.get_optional<std::string>("numerics.absoluteTolerance")) {
                    char* end = nullptr;
                    const auto parsed = std::strtod(tolerance->c_str(), &end);
                    if (tolerance->empty() || end != tolerance->c_str() + tolerance->size() || !std::isfinite(parsed) || !(parsed > 0)) {
                        add(result, "stateAbsoluteToleranceInvalid", "error", "State \"" + value(state, "name") + "\"'s absolute tolerance must be a "
                            "finite number greater than 0.", "node", id, "numerics").arguments.entity("state", "state", stateId, value(state, "name"));
                    }
                }
                // An algebraic state's start is only where its search begins (docs/proposals/algebraicConstraints.md): tuning it moves nothing.
                if (state.get_child_optional("tuning") && (state.get<std::string>("kind", "") == "algebraic" || state.get<std::string>("kind", "") == "found")) {
                    const auto label = value(node, "name") + "'s " + (value(state, "symbol").empty() ? value(state, "name") : value(state, "symbol"));
                    add(result, "algebraicStartTuned", "warning", label + " is found at every instant; its start value is only where the search begins. "
                        "Tune what it depends on instead.", "node", id, "states").arguments.entity("state", "state", stateId, label);
                }
                // A state's initial value can be a fitting target too, with the same bounds as a parameter.
                if (state.get_child_optional("tuning")) {
                    const auto minimum = state.get_optional<double>("tuning.minimum");
                    const auto maximum = state.get_optional<double>("tuning.maximum");
                    const auto initialValue = state.get_optional<double>("initialValue");
                    if (!minimum || !maximum || !initialValue || !std::isfinite(*minimum) || !std::isfinite(*maximum) ||
                        !(*minimum < *maximum) || *initialValue < *minimum || *initialValue > *maximum) {
                        add(result, "stateTuningInvalid", "error", "A tunable initial value needs minimum < maximum and the initial value within them.", "node", id, "states");
                    }
                }
                // Every state's symbol, a tunable one's too: a source term landing on it finds it.
                if (!stateSymbols[id].insert(symbol).second) {
                    add(result, "stateSymbolDuplicate", "error", "State symbol \"" + symbol + "\" is duplicated in this node.", "node", id, "states").arguments.text("symbol", symbol);
                }
            }
        }
        // Per-node: (outputStateId, [stateIds its bindings reference]) for this node's own
        // setsValue ("algebraic") source terms -- checked for a dependency cycle or self-reference
        // once the whole sourceTerms loop below finishes, mirroring compileExecutionPlan's own
        // dependency-ordering pass exactly (see executionPlan.cpp) so a user hits this validator's
        // clear error message before ever reaching that pass's defensive throw.
        std::vector<std::pair<std::string, std::vector<std::string>>> algebraicCandidates;
        if (const auto terms = node.get_child_optional("sourceTerms")) for (const auto& termEntry : *terms) {
            const auto& term = termEntry.second;
            registerId(value(term, "id"), "node", id, "Own equation", "ownEquation", "");
            std::set<std::string> sourceParameterSymbols;
            std::set<std::string> sourceParameterIds;
            if (const auto parameters = term.get_child_optional("parameters")) for (const auto& parameterEntry : *parameters) {
                const auto& parameter = parameterEntry.second;
                registerId(value(parameter, "id"), "node", id, "Source-term parameter \"" + value(parameter, "name") + "\"", "sourceTermParameter", value(parameter, "name"));
                sourceParameterIds.insert(value(parameter, "id"));
                validateSharedLink(parameter, "node", id, "sourceTerms");
                if (!nodeEnabled) continue;
                const auto symbol = value(parameter, "symbol");
                if (!isLowerCamelSymbol(symbol)) {
                    add(result, "parameterSymbolInvalid", "error", "Parameter symbol must be lower camel case.", "node", id, "sourceTerms").arguments.variant("parameter");
                } else if (!sourceParameterSymbols.insert(symbol).second) {
                    add(result, "parameterSymbolDuplicate", "error", "Source-term parameter symbols must be unique.", "node", id, "sourceTerms")
                        .arguments.variant("sourceTerm").text("symbol", symbol);
                }
                const auto mode = value(parameter, "mode");
                if (mode != "constant" && mode != "live") add(result, "parameterModeInvalid", "error", "Parameter mode must be constant or live.", "node", id, "sourceTerms");
                if (parameter.get_child_optional("tuning")) {
                    const auto minimum = parameter.get_optional<double>("tuning.minimum");
                    const auto maximum = parameter.get_optional<double>("tuning.maximum");
                    const auto initial = parameter.get_optional<double>("value");
                    if (!minimum || !maximum || !initial || !std::isfinite(*minimum) || !std::isfinite(*maximum) ||
                        !(*minimum < *maximum) || *initial < *minimum || *initial > *maximum) {
                        add(result, "parameterTuningInvalid", "error", "Tunable parameter fitting bounds require minimum < maximum and an initial value within the bounds.", "node", id, "sourceTerms");
                    }
                }
                if (mode == "live" && parameter.get_child_optional("control")) {
                    const auto minimum = parameter.get_optional<double>("control.minimum");
                    const auto maximum = parameter.get_optional<double>("control.maximum");
                    const auto step = parameter.get_optional<double>("control.step");
                    const auto initial = parameter.get_optional<double>("value");
                    if (!minimum || !maximum || !step || !initial || !std::isfinite(*minimum) || !std::isfinite(*maximum) ||
                        !std::isfinite(*step) || !(*minimum < *maximum) || !(*step > 0) || *initial < *minimum || *initial > *maximum) {
                        add(result, "parameterControlInvalid", "error", "Live parameter slider settings require minimum < maximum, step > 0 and an initial value within the bounds.", "node", id, "sourceTerms");
                    }
                }
            }
            if (!nodeEnabled) continue;
            const auto termImplementation = term.get_child_optional("implementation");
            const auto termImplementationKind = termImplementation ? value(*termImplementation, "kind") : "equation";
            {
                const bool termProgrammable = termImplementationKind == "cpp" || termImplementationKind == "python";
                const auto termOutputStateId = value(term, termProgrammable ? "implementation.output.stateId" : "expressionModel.output.stateId");
                if (!termOutputStateId.empty()) {
                    stateContributorCounts[termOutputStateId] += 1;
                    // A value when it says so or when its state says it is an Update; otherwise a rate.
                    const auto expression = value(term, "expression");
                    const NamedPart termName{"sourceTerm", value(term, "id"), termProgrammable || expression.empty() ? value(node, "name") + "'s own part"
                        : value(node, "name") + "'s own part \"" + (expression.size() > 40 ? expression.substr(0, 37) + "..." : expression) + "\""};
                    if (value(term, "setsValue") == "true") termValueStateIds.insert(termOutputStateId);
                    else if (declaredKind(termOutputStateId) != "update") plainRateCounts[termOutputStateId] += 1;
                    if (value(term, "setsValue") == "true" || declaredKind(termOutputStateId) == "update") note(valueSources[termOutputStateId], termName);
                    else note(rateSources[termOutputStateId], termName);
                    if (value(term, "setsValue") == "true") {
                        setsValueStateIds.insert(termOutputStateId);
                        std::vector<std::string> referencedStateIds;
                        // A provider may read any state it binds; an equation only the ones it uses.
                        std::optional<std::set<std::string>> usedSymbols;
                        if (!termProgrammable) {
                            usedSymbols.emplace();
                            if (const auto mathJson = term.get_child_optional("expressionModel.mathJson")) collectMathJsonSymbols(*mathJson, *usedSymbols);
                        }
                        if (const auto bindings = term.get_child_optional(termProgrammable ? "implementation.bindings" : "expressionModel.bindings")) {
                            for (const auto& bindingEntry : *bindings) {
                                const auto& binding = bindingEntry.second;
                                if (value(binding, "kind") != "state") continue;
                                if (usedSymbols && !usedSymbols->contains(value(binding, "symbol"))) continue;
                                referencedStateIds.push_back(value(binding, "stateId"));
                            }
                        }
                        algebraicCandidates.emplace_back(termOutputStateId, std::move(referencedStateIds));
                    }
                }
            }
            // A plugin's program the host has not resolved, whose fitted version is in use: its equations run and the plugin is never loaded.
            const bool fittedPluginTerm = termImplementationKind == "plugin" && termImplementation && fittedInUse(*termImplementation);
            if (termImplementationKind != "equation" && termImplementationKind != "cpp" && termImplementationKind != "python" && !fittedPluginTerm) {
                add(result, "sourceKindInvalid", "error", "A node's own part must be written as an equation, a C++ program or a Python program.", "node", id, "sourceTerms");
            }
            if (termImplementationKind == "cpp" || termImplementationKind == "python") {
                checkProgramVersion(result, *termImplementation, termImplementationKind, "node", id, "sourceTerms");
                if (value(*termImplementation, "source").empty()) {
                    add(result, "providerSourceEmpty", "error", "A node's own part written as a program needs its program's source.", "node", id, "sourceTerms")
                        .arguments.variant("ownPart");
                }
                // Unlike an edge, a source term has no other endpoint to read from, so zero
                // declared bindings is not itself an error (e.g. a constant contribution).
                // It only warrants a warning when the source still looks like the untouched,
                // generated template — a signal the author has not started implementing it —
                // and that warning clears as soon as real source is written, binding or not.
                std::set<std::string> providerKeys;
                const auto providerBindings = termImplementation->get_child_optional("bindings");
                const bool hasBindings = providerBindings && !providerBindings->empty();
                if (!hasBindings && value(*termImplementation, "source").find("TODO: read") != std::string::npos) {
                    add(result, "sourceTermImplementationIncomplete", "warning",
                        "This own part's program has no inputs and is still the generated template.",
                        "node", id, "sourceTerms");
                }
                if (providerBindings) for (const auto& bindingEntry : *providerBindings) {
                    const auto& binding = bindingEntry.second;
                    const auto key = value(binding, "key");
                    if (!isLowerCamelSymbol(key)) {
                        add(result, "providerBindingKeyInvalid", "error", "Provider input keys must be lower camel case.", "node", id, "sourceTerms");
                    } else if (!providerKeys.insert(key).second) {
                        add(result, "providerBindingKeyDuplicate", "error", "Provider input key \"" + key + "\" is duplicated.", "node", id, "sourceTerms").arguments.text("key", key);
                    }
                    if (value(binding, "kind") == "parameter") {
                        if (!sourceParameterIds.contains(value(binding, "parameterId"))) {
                            add(result, "providerBindingMissing", "error", "Provider binding references a missing source-term parameter.", "node", id, "sourceTerms")
                                .arguments.variant("sourceTermParameter");
                        }
                    } else if (value(binding, "kind") != "state" || !stateIds[id].contains(value(binding, "stateId"))) {
                        add(result, "providerBindingMissing", "error", "Provider binding references a missing local state.", "node", id, "sourceTerms").arguments.variant("localState");
                    }
                }
                const auto outputKey = value(*termImplementation, "output.key");
                const auto outputStateId = value(*termImplementation, "output.stateId");
                if (outputKey.empty() || !isLowerCamelSymbol(outputKey)) {
                    add(result, "providerOutputKeyInvalid", "error", "Provider output key must be lower camel case.", "node", id, "sourceTerms");
                }
                if (outputStateId.empty() || !stateIds[id].contains(outputStateId)) {
                    add(result, "providerOutputMissing", "error", "Provider output must reference an existing local state.", "node", id, "sourceTerms").arguments.variant("localState");
                }
                continue;
            }
            const auto state = value(term, "state");
            if (!stateSymbols[id].contains(state)) add(result, "sourceStateMissing", "error", "A node's own part lands on a state that no longer exists.", "node", id, "sourceTerms");
            if (value(term, "expression").empty()) add(result, "sourceExpressionEmpty", "error", "A node's own part needs an equation.", "node", id, "sourceTerms");
            const auto mathJson = term.get_child_optional("expressionModel.mathJson");
            std::set<std::string> termSymbols;
            if (const auto bindings = term.get_child_optional("expressionModel.bindings")) for (const auto& binding : *bindings) termSymbols.insert(value(binding.second, "symbol"));
            if (!hasMathJson(mathJson, termSymbols)) {
                add(result, "sourceExpressionInvalid", "error", "A node's own part needs an equation that can be worked out.", "node", id, "sourceTerms").arguments.variant("unreadable");
            }
            else {
                std::set<std::string> executableSymbols;
                if (const auto bindings = term.get_child_optional("expressionModel.bindings")) {
                    for (const auto& binding : *bindings) {
                        executableSymbols.insert(value(binding.second, "symbol"));
                        if (value(binding.second, "kind") == "parameter") {
                            if (!sourceParameterIds.contains(value(binding.second, "parameterId"))) {
                                add(result, "sourceBindingMissing", "error", "A node's own part reads a parameter that no longer exists.", "node", id, "sourceTerms").arguments.variant("parameter");
                            }
                        } else if (value(binding.second, "kind") == "time") {
                            // Simulation time -- always available, nothing to resolve.
                        } else if (!stateIds[id].contains(value(binding.second, "stateId"))) {
                            add(result, "sourceBindingMissing", "error", "A node's own part reads a state of the node that no longer exists.", "node", id, "sourceTerms").arguments.variant("state");
                        }
                    }
                }
                std::vector<ExpressionProblem> errors;
                validateMathJson(*mathJson, executableSymbols, errors);
                if (!errors.empty()) {
                    auto& issue = add(result, "sourceExpressionInvalid", "error", errors.front().message, "node", id, "sourceTerms");
                    issue.arguments.variant("problem");
                    problemArguments(issue.arguments, {errors.front()});
                }
            }
            if (!stateIds[id].contains(value(term, "expressionModel.output.stateId"))) {
                add(result, "sourceOutputMissing", "error", "A node's own part needs a state to land on.", "node", id, "sourceTerms");
            }
        }
        // The node's resets (docs/proposals/resetAtEvent.md): each sets a Rate state of its own node at the instant its condition becomes
        // true, reading the node's own states, its parameters and the time.
        if (const auto resets = node.get_child_optional("resets")) for (const auto& resetEntry : *resets) {
            const auto& reset = resetEntry.second;
            registerId(value(reset, "id"), "node", id, "Reset", "reset", "");
            std::set<std::string> resetParameterIds;
            std::set<std::string> resetParameterSymbols;
            if (const auto parameters = reset.get_child_optional("parameters")) for (const auto& parameterEntry : *parameters) {
                const auto& parameter = parameterEntry.second;
                registerId(value(parameter, "id"), "node", id, "Reset parameter \"" + value(parameter, "name") + "\"", "sourceTermParameter", value(parameter, "name"));
                resetParameterIds.insert(value(parameter, "id"));
                validateSharedLink(parameter, "node", id, "resets");
                if (!nodeEnabled) continue;
                const auto symbol = value(parameter, "symbol");
                if (!isLowerCamelSymbol(symbol)) {
                    add(result, "parameterSymbolInvalid", "error", "Parameter symbol must be lower camel case.", "node", id, "resets").arguments.variant("parameter");
                } else if (!resetParameterSymbols.insert(symbol).second) {
                    add(result, "parameterSymbolDuplicate", "error", "Source-term parameter symbols must be unique.", "node", id, "resets")
                        .arguments.variant("sourceTerm").text("symbol", symbol);
                }
                const auto mode = value(parameter, "mode");
                if (mode != "constant" && mode != "live") add(result, "parameterModeInvalid", "error", "Parameter mode must be constant or live.", "node", id, "resets");
            }
            if (!nodeEnabled) continue;
            auto stateId = value(reset, "stateId");
            if (stateId.empty()) {
                if (const auto nodeStates = node.get_child_optional("states")) {
                    for (const auto& stateEntry : *nodeStates) if (value(stateEntry.second, "symbol") == value(reset, "state")) stateId = value(stateEntry.second, "id");
                }
            }
            if (node.get_child_optional("implementation")) {
                add(result, "resetStateInvalid", "error", "A node whose program or FMU owns its states cannot have resets: they set its states themselves.", "node", id, "resets")
                    .arguments.variant("program");
                continue;
            }
            if (stateId.empty() || !stateIds[id].contains(stateId)) {
                add(result, "resetStateInvalid", "error", "A reset sets a state the node does not have.", "node", id, "resets").arguments.variant("missing");
                continue;
            }
            resetStates.emplace_back("node", id, stateId);
            std::set<std::string> resetSymbols;
            bool readsOtherNode = false;
            if (const auto bindings = reset.get_child_optional("bindings")) for (const auto& bindingEntry : *bindings) {
                const auto& binding = bindingEntry.second;
                resetSymbols.insert(value(binding, "symbol"));
                if (value(binding, "kind") == "parameter") {
                    if (!resetParameterIds.contains(value(binding, "parameterId"))) {
                        add(result, "sourceBindingMissing", "error", "A node's own part reads a parameter that no longer exists.", "node", id, "resets").arguments.variant("parameter");
                    }
                } else if (value(binding, "kind") != "time" && !stateIds[id].contains(value(binding, "stateId"))) {
                    readsOtherNode = true;
                }
            }
            if (readsOtherNode) {
                add(result, "resetConditionInvalid", "error", "A reset reads only its own node's states, its parameters and the time.", "node", id, "resets")
                    .arguments.variant("otherNode").entity("state", "state", stateId, stateLabels.contains(stateId) ? stateLabels.at(stateId) : stateId);
            }
            validateResetExpressions(result, reset, resetSymbols, "node", id);
        }
        validateConditions(node, "node", id, nodeEnabled, {id}, {});
        // A value set at the same instant (a setsValue term into a state that does not say its kind) may not read itself; an
        // Update may (a counter reads its value from the step's start). Rings of them are no longer refused: an Update reads
        // others from the step's start, and a settling node sweeps a ring (docs/proposals/ratesAndUpdates.md).
        for (const auto& [outputStateId, referencedStateIds] : algebraicCandidates) {
            if (declaredKind(outputStateId) == "update") continue;
            if (std::find(referencedStateIds.begin(), referencedStateIds.end(), outputStateId) != referencedStateIds.end()) {
                add(result, "setsValueSelfReference", "error",
                    "A node's own part that sets its state directly may not read that state.", "node", id, "sourceTerms").arguments.variant("ownPart");
                break;
            }
        }
        if (nodeEnabled) {
            if (const auto implementation = node.get_child_optional("implementation")) {
                const auto kind = value(*implementation, "kind");
                // An FMU the host has not resolved (the web edition has no FMUs), or a plugin's program it has not resolved (the plugin need not
                // be installed), whose fitted version is in use: its equations run and the FMU or plugin is never loaded
                // (docs/proposals/fittedParts.md, "Where live cannot run"), so it needs no program of its own, and its settings, which only
                // the plugin reads, are left as the host keeps them.
                const bool fittedPlugin = kind == "plugin" && fittedInUse(*implementation);
                const bool fittedHostPart = (kind == "fmi" && fittedInUse(*implementation)) || fittedPlugin;
                if (kind != "python" && kind != "cpp" && !fittedHostPart) {
                    add(result, "nodeProviderKindInvalid", "error",
                        "Computational-node provider implementation kind must be python or cpp.",
                        "node", id, "implementation");
                }
                if (!fittedHostPart) checkProgramVersion(result, *implementation, kind, "node", id, "implementation");
                // Its settings (docs/proposals/solverPlugins.md, recommendation 2): names with text, numbers or true or false, given to a
                // program in the older format, whose worker or artifact is made for them.
                if (const auto settings = fittedPlugin ? boost::none : implementation->get_child_optional("settings")) {
                    if (!settings->data().empty()) {
                        add(result, "nodeProgramSettingsInvalid", "error", "A node program's settings must be names, each with a value.", "node", id, "implementation");
                    } else {
                        for (const auto& [name, entry] : *settings) {
                            if (name.empty()) {
                                add(result, "nodeProgramSettingsInvalid", "error", "A node program's settings must be names, each with a value.", "node", id, "implementation");
                                break;
                            }
                            if (!entry.empty()) {
                                add(result, "nodeProgramSettingNotValue", "error", "The setting " + name + " must be text, a number or true or false.", "node", id, "implementation")
                                    .arguments.text("setting", name);
                            }
                        }
                        if (!settings->empty() && value(*implementation, "providerApiVersion") == "2") {
                            add(result, "nodeProgramSettingsVersion", "error", "Only a node program in the older format takes settings.", "node", id, "implementation");
                        }
                    }
                }
                if (value(*implementation, "source").empty() && !fittedHostPart) {
                    add(result, "providerSourceEmpty", "error", "Programmable computational-node providers require inline source.", "node", id, "implementation")
                        .arguments.variant("nodeProgram");
                }
                // A node program may say its values into Updates settle with the Updates around them (docs/proposals/updateTiming.md,
                // change 1): only one in the current format, whose evaluate() is pure; an FMU, or an older program, advances over the step.
                const auto programUpdates = value(*implementation, "updates");
                if (!programUpdates.empty() && programUpdates != "settle") {
                    add(result, "programUpdatesInvalid", "error", "A node program's values settle (\"settle\") or, left out, are a step after what they read.", "node", id, "numerics");
                } else if (programUpdates == "settle" && value(*implementation, "providerApiVersion") != "2") {
                    add(result, "programUpdatesUnsupported", "error", value(*implementation, "fmuId").empty()
                        ? "Only a node program in the current format can settle its values within the step: convert this one to the current format first, or let its values be a step after what they read."
                        : "An FMU advances over the step from what it read at its start, so its values cannot settle within the step: let them be a step after what they read.", "node", id, "numerics")
                        .arguments.variant(value(*implementation, "fmuId").empty() ? "olderProgram" : "fmu");
                }
                // Same "zero bindings is legitimate, but warn if it also still looks untouched"
                // stance as edges/source terms: a computational-node provider may legitimately
                // compute purely from parameters or time -- except a node has no parameter
                // concept to bind against, so this is really "purely from time or constants".
                std::set<std::string> nodeProviderKeys;
                const auto providerBindings = implementation->get_child_optional("bindings");
                const bool hasBindings = providerBindings && !providerBindings->empty();
                if (!hasBindings && value(*implementation, "source").find("TODO: read") != std::string::npos) {
                    add(result, "nodeProviderImplementationIncomplete", "warning",
                        "This computational-node provider has no input bindings and still contains the generated template.",
                        "node", id, "implementation");
                }
                // Collected alongside the ordinary per-binding checks below so the setsValue
                // self-reference check after the outputs loop can tell whether any of this
                // provider's own (shared, not per-output) input bindings reads a state one of its
                // setsValue outputs also targets -- see that check for why this matters.
                std::set<std::string> nodeProviderBindingStateIds;
                if (providerBindings) for (const auto& bindingEntry : *providerBindings) {
                    const auto& binding = bindingEntry.second;
                    const auto key = value(binding, "key");
                    if (!isLowerCamelSymbol(key)) {
                        add(result, "providerBindingKeyInvalid", "error", "Provider input keys must be lower camel case.", "node", id, "implementation");
                    } else if (!nodeProviderKeys.insert(key).second) {
                        add(result, "providerBindingKeyDuplicate", "error", "Provider input key \"" + key + "\" is duplicated.", "node", id, "implementation").arguments.text("key", key);
                    }
                    if (value(binding, "kind") == "parameter") {
                        // A node has no parameters of its own: its provider reads project-level shared ones.
                        if (value(binding, "sharedParameterId").empty()) {
                            add(result, "providerBindingParameterNotShared", "error",
                                "A computational-node provider binds only shared parameters, by sharedParameterId: a node has no parameters of its own.", "node", id, "implementation");
                        } else if (!sharedParameterIds.contains(value(binding, "sharedParameterId"))) {
                            add(result, "sharedParameterMissing", "error", "Provider binding \"" + key + "\" links to a shared parameter that does not exist.", "node", id, "implementation")
                                .arguments.variant("binding").text("key", key);
                        }
                    } else if (value(binding, "kind") == "value") {
                        // A value of its own, as the host writes an imported FMU's input or parameter given one (fmuResolution.cpp).
                        const auto given = binding.get_optional<double>("value");
                        if (!given || !std::isfinite(*given)) {
                            add(result, "providerBindingMissing", "error", "Provider binding \"" + key + "\" gives a value that is not a finite number.", "node", id, "implementation")
                                .arguments.variant("value").text("key", key);
                        }
                    } else if (value(binding, "kind") != "state" || value(binding, "stateId").empty()) {
                        add(result, "providerBindingMissing", "error", "Provider binding references a missing state.", "node", id, "implementation").arguments.variant("state");
                    } else if (stateIds[id].contains(value(binding, "stateId"))) {
                        nodeProviderBindingStateIds.insert(value(binding, "stateId"));
                    } else {
                        remoteNodeProviderBindings.emplace_back(id, value(binding, "stateId"));
                    }
                }
                // Unlike an edge/source term's single output, a computational-node provider
                // declares N named outputs -- each needs its own key-uniqueness check, and at
                // least one is required since zero outputs would mean the provider contributes
                // nothing at all, defeating the point of owning a node's dynamics. An output may
                // additionally carry setsValue (see docs/projectSchema.md), mirroring a source
                // term's own setsValue flag: its state becomes a genuine algebraic one rather than
                // a derivative contribution, so it's folded into the same stateContributorCounts/
                // setsValueStateIds machinery the sourceTerms loop above already populates, and
                // gets the same sole-contributor check at the bottom of this function.
                std::set<std::string> outputKeys;
                bool nodeProviderSelfReference = false;
                const auto outputs = implementation->get_child_optional("outputs");
                if (!outputs || outputs->empty()) {
                    add(result, "nodeProviderOutputsEmpty", "error", "A computational-node provider must declare at least one named output.", "node", id, "implementation");
                } else for (const auto& outputEntry : *outputs) {
                    const auto& output = outputEntry.second;
                    const auto key = value(output, "key");
                    if (key.empty() || !isLowerCamelSymbol(key)) {
                        add(result, "nodeProviderOutputKeyInvalid", "error", "Provider output key must be lower camel case.", "node", id, "implementation");
                    } else if (!outputKeys.insert(key).second) {
                        add(result, "nodeProviderOutputKeyDuplicate", "error", "Provider output key \"" + key + "\" is duplicated.", "node", id, "implementation").arguments.text("key", key);
                    }
                    const auto outputStateId = value(output, "stateId");
                    if (!stateIds[id].contains(outputStateId)) {
                        add(result, "nodeProviderOutputMissing", "error", "Provider output must reference an existing local state.", "node", id, "implementation");
                    } else {
                        stateContributorCounts[outputStateId] += 1;
                        // A version 2 program's output means what its state's kind says (docs/proposals/programSdkV2.md): into an Update
                        // state it is the state's value, read at the update instant, setsValue or not.
                        const bool version2 = value(*implementation, "providerApiVersion") == "2";
                        const bool setsValue = value(output, "setsValue") == "true" || (version2 && declaredKind(outputStateId) == "update");
                        if (setsValue) programValueStateIds.insert(outputStateId);
                        else programRateCounts[outputStateId] += 1;
                        note(setsValue ? valueSources[outputStateId] : rateSources[outputStateId], {"nodeProgram", id, value(node, "name") + "'s program"});
                        if (setsValue && !version2) {
                            setsValueStateIds.insert(outputStateId);
                            // A setsValue output reading its own target state back through one of
                            // this provider's (shared, per-node not per-output) bindings would make
                            // it a hidden, substep-count-dependent recurrence rather than a genuine
                            // algebraic value -- exactly the same reasoning as an ordinary source
                            // term's own self-reference rejection above, just checked against a
                            // shared binding list instead of one expression's own bindings.
                            if (nodeProviderBindingStateIds.contains(outputStateId)) nodeProviderSelfReference = true;
                        }
                    }
                }
                if (nodeProviderSelfReference) {
                    add(result, "setsValueSelfReference", "error",
                        "A computational-node-provider output that sets its state's value directly may not also be one of that provider's own input bindings.",
                        "node", id, "implementation").arguments.variant("nodeProgram");
                }
            }
        }
    });

    // Another node's state, read through the step's synchronization snapshot as an edge reads it: it
    // must exist, on a node that is enabled (a disabled node's states are never allocated).
    for (const auto& [nodeId, stateId] : remoteNodeProviderBindings) {
        const auto owner = std::find_if(stateIds.begin(), stateIds.end(), [&](const auto& entry) { return entry.second.contains(stateId); });
        if (owner == stateIds.end()) {
            add(result, "providerBindingMissing", "error", "Provider binding references a missing state.", "node", nodeId, "implementation").arguments.variant("state");
        } else if (disabledNodeIds.contains(owner->first)) {
            add(result, "providerBindingStateDisabled", "error", "Provider binding reads a state of a disabled node.", "node", nodeId, "implementation");
        }
    }

    // Each relationship, the model's own and then every relationship array's members, each made for the call (docs/relationshipArrays.md),
    // so the tree never holds an array's members all at once.
    // A relationship group's parameters, by id, and the group whose they are (docs/edgeGroups.md): every member of a group holds the
    // group's own parameters, under the group's ids, so that one value and one live control reach them all. Repeated in another member
    // of the same group, such an id is the same parameter, not a duplicate.
    std::unordered_map<std::string, std::string> groupParameters;
    // A relationship's parameter whose value is there but is not a number ("abc", null, an object): refused, naming the relationship and,
    // for a member of a relationship array, the array (an expanded model's member is an ordinary relationship, named by its own name).
    std::string relationshipArrayName;
    bool inRelationshipArray = false;
    const auto parameterValueNotNumber = [](const boost::property_tree::ptree& parameter) {
        const auto entry = parameter.get_child_optional("value");
        if (!entry) return false;
        if (!entry->empty()) return true;
        const auto number = parameter.get_optional<double>("value");
        return !number || !std::isfinite(*number);
    };
    const auto reportParameterValue = [&](const std::string& edgeId, const std::string& edgeName, const std::string& symbol) {
        auto& issue = inRelationshipArray
            ? add(result, "relationshipParameterValueInvalid", "error", "Relationship \"" + edgeName + "\" of the relationship array \"" + relationshipArrayName
                + "\" gives its parameter \"" + symbol + "\" a value that is not a number.", "edge", edgeId, "parameters")
            : add(result, "relationshipParameterValueInvalid", "error", "Relationship \"" + edgeName + "\" gives its parameter \"" + symbol
                + "\" a value that is not a number.", "edge", edgeId, "parameters");
        issue.arguments.variant(inRelationshipArray ? "arrayMember" : "relationship").text("relationship", edgeName).text("symbol", symbol);
        if (inRelationshipArray) issue.arguments.text("array", relationshipArrayName);
    };
    const auto validateRelationship = [&](const boost::property_tree::ptree& edge) {
        const auto id = value(edge, "id");
        registerId(id, "edge", id, "Relationship \"" + value(edge, "name") + "\"", "relationship", value(edge, "name"));
        const auto sourceNode = value(edge, "source.nodeId");
        const auto targetNode = value(edge, "target.nodeId");
        // Counts this edge's contribution(s) towards stateContributorCounts (see its declaration
        // above) for the setsValue "sole contributor" check -- a directed edge targets one state
        // (role/stateId); a bidirectional edge also reciprocates onto the other endpoint.
        const auto countEdgeContribution = [&](const std::string& role, const std::string& stateId) {
            if (stateId.empty()) return;
            // A single equation adds a rate, unless its state says it is an Update, when it is a value.
            stateContributorCounts[stateId] += 1;
            if (declaredKind(stateId) != "update") plainRateCounts[stateId] += 1;
            const NamedPart edgeName{"edge", id, "relationship \"" + value(edge, "name") + "\""};
            note(declaredKind(stateId) == "update" ? valueSources[stateId] : rateSources[stateId], edgeName);
            if (value(edge, "directionality") != "bidirectional") return;
            const auto otherNodeId = role == "target" ? sourceNode : targetNode;
            const auto otherStateField = role == "target" ? "source.stateId" : "target.stateId";
            auto otherStateId = value(edge, otherStateField);
            if (otherStateId.empty()) otherStateId = firstStateIdOf(nodesById, otherNodeId);
            if (!otherStateId.empty()) {
                stateContributorCounts[otherStateId] += 1;
                if (declaredKind(otherStateId) != "update") plainRateCounts[otherStateId] += 1;
                note(declaredKind(otherStateId) == "update" ? valueSources[otherStateId] : rateSources[otherStateId], edgeName);
            }
        };
        // An edge is inert -- and its content unvalidated -- if it's disabled itself, or either
        // endpoint node is (an edge into a disabled node can't contribute to anything either,
        // exactly as if it had been deleted alongside that node).
        const bool edgeEnabled = value(edge, "enabled") != "false" &&
            !disabledNodeIds.contains(sourceNode) && !disabledNodeIds.contains(targetNode);
        if (edgeEnabled) {
            // A node that is gone, and one that is there with no state for the relationship to act on, are told apart: the
            // second used to be reported as gone, since only nodes with states are in stateIds.
            const auto endpoint = [&](const std::string& nodeId, const std::string& role, const char* missingCode, const char* statelessCode) {
                const auto node = nodesById.find(nodeId);
                if (node == nodesById.end()) {
                    add(result, missingCode, "error", "Relationship " + role + " node no longer exists.", "edge", id, role);
                } else if (!stateIds.contains(nodeId)) {
                    const auto& name = node->second.name;
                    add(result, statelessCode, "error", "Relationship " + role + " node " + (name.empty() ? std::string("") : "\"" + name + "\" ") +
                        "has no state variables for the relationship to act on. Add a state to it, or connect another node.", "edge", id, role)
                        .arguments.entity("node", "node", nodeId, name);
                }
            };
            endpoint(sourceNode, "source", "edgeSourceMissing", "edgeSourceStateless");
            endpoint(targetNode, "target", "edgeTargetMissing", "edgeTargetStateless");
            if (!sourceNode.empty() && sourceNode == targetNode) add(result, "edgeSelfConnection", "error", "A relationship must connect two different nodes.", "edge", id, "target");
        }
        const auto sourceState = value(edge, "source.stateId");
        const auto targetState = value(edge, "target.stateId");
        if (edgeEnabled) {
            if (!sourceState.empty() && !stateIds[sourceNode].contains(sourceState)) add(result, "edgeSourceStateMissing", "error", "Relationship source state no longer exists.", "edge", id, "source");
            if (!targetState.empty() && !stateIds[targetNode].contains(targetState)) add(result, "edgeTargetStateMissing", "error", "Relationship target state no longer exists.", "edge", id, "target");
        }
        std::set<std::string> parameters;
        std::set<std::string> parameterIds;
        if (const auto parameterList = edge.get_child_optional("parameters")) for (const auto& parameterEntry : *parameterList) {
            const auto& parameter = parameterEntry.second;
            const auto groupId = value(edge, "groupId");
            const auto group = groupId.empty() ? groupParameters.end() : groupParameters.find(value(parameter, "id"));
            if (group == groupParameters.end() || group->second != groupId) {
                registerId(value(parameter, "id"), "edge", id, "Parameter \"" + value(parameter, "name") + "\"", "parameter", value(parameter, "name"));
                if (!groupId.empty()) groupParameters.emplace(value(parameter, "id"), groupId);
            }
            parameterIds.insert(value(parameter, "id"));
            validateSharedLink(parameter, "edge", id, "parameters");
            if (parameterValueNotNumber(parameter)) reportParameterValue(id, value(edge, "name"), value(parameter, "symbol"));
            if (!edgeEnabled) continue;
            const auto symbol = value(parameter, "symbol");
            if (!isLowerCamelSymbol(symbol)) {
                add(result, "parameterSymbolInvalid", "error", "Parameter symbol must be lower camel case.", "edge", id, "parameters").arguments.variant("parameter");
            } else if (!parameters.insert(symbol).second) {
                add(result, "parameterSymbolDuplicate", "error", "Parameter symbol \"" + symbol + "\" is duplicated.", "edge", id, "parameters")
                    .arguments.variant("parameter").text("symbol", symbol);
            }
            const auto mode = value(parameter, "mode");
            if (mode != "constant" && mode != "live") add(result, "parameterModeInvalid", "error", "Parameter mode must be constant or live.", "edge", id, "parameters");
            // Orthogonal to mode -- a parameter can be marked as a digital-twin fitting target
            // (its value is a candidate the optimizer varies) independent of whether it's also a
            // live-adjustable slider during a run. Presence of "tuning" is what marks it tunable.
            if (parameter.get_child_optional("tuning")) {
                const auto tuningMinimum = parameter.get_optional<double>("tuning.minimum");
                const auto tuningMaximum = parameter.get_optional<double>("tuning.maximum");
                const auto tuningInitialValue = parameter.get_optional<double>("value");
                if (!tuningMinimum || !tuningMaximum || !tuningInitialValue || !std::isfinite(*tuningMinimum) || !std::isfinite(*tuningMaximum) ||
                    !(*tuningMinimum < *tuningMaximum) || *tuningInitialValue < *tuningMinimum || *tuningInitialValue > *tuningMaximum) {
                    add(result, "parameterTuningInvalid", "error", "Tunable parameter fitting bounds require minimum < maximum and an initial value within the bounds.", "edge", id, "parameters");
                }
            }
            if (mode == "live" && parameter.get_child_optional("control")) {
                const auto minimum = parameter.get_optional<double>("control.minimum");
                const auto maximum = parameter.get_optional<double>("control.maximum");
                const auto step = parameter.get_optional<double>("control.step");
                const auto initialValue = parameter.get_optional<double>("value");
                if (!minimum || !maximum || !step || !initialValue || !std::isfinite(*minimum) || !std::isfinite(*maximum) ||
                    !std::isfinite(*step) || !std::isfinite(*initialValue) || !(*minimum < *maximum) || !(*step > 0) ||
                    *initialValue < *minimum || *initialValue > *maximum) {
                    add(result, "parameterControlInvalid", "error", "Live parameter slider settings require minimum < maximum, step > 0 and an initial value within the bounds.", "edge", id, "parameters");
                }
            }
        }
        // The relationship's resets (docs/proposals/resetAtEvent.md, stage 3): each sets a Rate state of one of its ends, reading both ends'
        // states, the relationship's parameters and the time.
        if (const auto resets = edge.get_child_optional("resets")) for (const auto& resetEntry : *resets) {
            const auto& reset = resetEntry.second;
            registerId(value(reset, "id"), "edge", id, "Reset", "reset", "");
            if (!edgeEnabled) continue;
            const auto role = value(reset, "role");
            if (role != "source" && role != "target") {
                add(result, "resetStateInvalid", "error", "A relationship's reset says which end's state it sets: source or target.", "edge", id, "resets")
                    .arguments.variant("role");
                continue;
            }
            const auto& endNode = role == "source" ? sourceNode : targetNode;
            auto stateId = value(reset, "stateId");
            const auto endDocument = nodesById.find(endNode);
            if (stateId.empty() && endDocument != nodesById.end()) {
                for (const auto& stateSummary : endDocument->second.states) if (stateSummary.symbol == value(reset, "state")) stateId = stateSummary.id;
            }
            if (endDocument != nodesById.end() && endDocument->second.hasImplementation) {
                add(result, "resetStateInvalid", "error", "A relationship's reset cannot set a state of a node whose program or FMU owns its states.", "edge", id, "resets")
                    .arguments.variant("programEnd");
                continue;
            }
            if (stateId.empty() || !stateIds[endNode].contains(stateId)) {
                add(result, "resetStateInvalid", "error", "A relationship's reset sets a state its end does not have.", "edge", id, "resets")
                    .arguments.variant("relationshipMissing");
                continue;
            }
            resetStates.emplace_back("edge", id, stateId);
            std::set<std::string> resetSymbols;
            bool readsOtherNode = false;
            if (const auto bindings = reset.get_child_optional("bindings")) for (const auto& bindingEntry : *bindings) {
                const auto& binding = bindingEntry.second;
                resetSymbols.insert(value(binding, "symbol"));
                if (value(binding, "kind") == "parameter") {
                    if (!parameterIds.contains(value(binding, "parameterId"))) {
                        add(result, "edgeBindingMissing", "error", "A reset reads a parameter the relationship does not have.", "edge", id, "resets").arguments.variant("parameter");
                    }
                } else if (value(binding, "kind") != "time") {
                    const auto bindingNode = value(binding, "nodeId");
                    if ((bindingNode != sourceNode && bindingNode != targetNode) || !stateIds[bindingNode].contains(value(binding, "stateId"))) readsOtherNode = true;
                }
            }
            if (readsOtherNode) {
                add(result, "resetConditionInvalid", "error", "A relationship's reset reads only its two ends' states, its parameters and the time.", "edge", id, "resets")
                    .arguments.variant("notEnds");
            }
            validateResetExpressions(result, reset, resetSymbols, "edge", id);
        }
        validateConditions(edge, "edge", id, edgeEnabled, {sourceNode, targetNode}, parameterIds);
        if (!edgeEnabled) return;
        // A relationship that only resets (a collision), or only holds (a rigid rod): no equation to check, and no term reaching a state.
        if (relationshipResetsOnly(edge) || relationshipHoldsOnly(edge)) return;
        // A relationship with several equations, each setting a state of one of its endpoints from
        // the bindings and the definitions (named intermediate quantities) before it.
        if (const auto outputs = edge.get_child_optional("equationModel.outputs")) {
            validateAlgebraicRelationship(result, edge, *outputs, stateIds, parameterIds, sourceNode, targetNode, id, relationshipStateIds);
            for (const auto& output : *outputs) {
                const auto stateId = value(output.second, "stateId");
                if (!stateId.empty()) note(valueSources[stateId], {"edge", id, "relationship \"" + value(edge, "name") + "\""});
            }
            return;
        }
        const auto implementation = edge.get_child_optional("implementation");
        const auto implementationKind = implementation ? value(*implementation, "kind") : "equation";
        // A plugin's program the host has not resolved, whose fitted version is in use: its equations run and the plugin is never loaded.
        const bool fittedPluginEdge = implementationKind == "plugin" && fittedInUse(*implementation);
        if (implementationKind != "equation" && implementationKind != "cpp" && implementationKind != "python" && !fittedPluginEdge) {
            add(result, "providerKindInvalid", "error", "Relationship implementation kind must be equation, cpp or python.", "edge", id, "implementation");
        }
        if (implementationKind == "cpp" || implementationKind == "python") {
            checkProgramVersion(result, *implementation, implementationKind, "edge", id, "implementation");
            if (value(*implementation, "source").empty()) {
                add(result, "providerSourceEmpty", "error", "Programmable relationships require inline source.", "edge", id, "implementation").arguments.variant("relationship");
            }
            // A relationship's provider need not read any bound value either (e.g. a constant
            // or purely time-based contribution), so zero bindings is not itself an error. It
            // only warrants a warning when the source still looks like the untouched, generated
            // template — a signal the author has not started implementing it — and that warning
            // clears as soon as real source is written, binding or not.
            std::set<std::string> providerKeys;
            const auto providerBindings = implementation->get_child_optional("bindings");
            const bool hasBindings = providerBindings && !providerBindings->empty();
            if (!hasBindings && value(*implementation, "source").find("TODO: read") != std::string::npos) {
                add(result, "providerImplementationIncomplete", "warning",
                    "This programmable relationship has no input bindings and still contains the generated template.",
                    "edge", id, "implementation");
            }
            if (providerBindings) for (const auto& bindingEntry : *providerBindings) {
                const auto& binding = bindingEntry.second;
                const auto key = value(binding, "key");
                if (!isLowerCamelSymbol(key)) {
                    add(result, "providerBindingKeyInvalid", "error", "Provider input keys must be lower camel case.", "edge", id, "implementation");
                } else if (!providerKeys.insert(key).second) {
                    add(result, "providerBindingKeyDuplicate", "error", "Provider input key \"" + key + "\" is duplicated.", "edge", id, "implementation").arguments.text("key", key);
                }
                if (value(binding, "kind") == "parameter") {
                    if (!parameterIds.contains(value(binding, "parameterId"))) {
                        add(result, "providerBindingMissing", "error", "Provider binding references a missing parameter.", "edge", id, "implementation").arguments.variant("parameter");
                    }
                } else if (value(binding, "kind") == "state") {
                    const auto bindingNode = value(binding, "nodeId");
                    const auto states = stateIds.find(bindingNode);
                    if ((bindingNode != sourceNode && bindingNode != targetNode) || states == stateIds.end() ||
                        !states->second.contains(value(binding, "stateId"))) {
                        add(result, "providerBindingMissing", "error", "Provider binding references a missing endpoint state.", "edge", id, "implementation")
                            .arguments.variant("endpointState");
                    }
                } else {
                    add(result, "providerBindingKindInvalid", "error", "Provider binding kind must be state or parameter.", "edge", id, "implementation");
                }
            }
            // A program with several outputs (implementation.outputs): each checked as the one output is, for a version 2 program on a
            // one-way relationship.
            if (const auto outputs = implementation->get_child_optional("outputs"); outputs && !outputs->empty()) {
                if (value(*implementation, "providerApiVersion") != "2") {
                    add(result, "programOutputsUnsupported", "error", "Only a program in the current program format can give a relationship several outputs.", "edge", id, "implementation")
                        .arguments.variant("olderFormat");
                }
                if (value(edge, "directionality") == "bidirectional") {
                    add(result, "programOutputsUnsupported", "error", "A two-way relationship gives one output, which reaches both ends; give a program with several outputs a one-way relationship.", "edge", id, "implementation")
                        .arguments.variant("bidirectional");
                }
                std::set<std::string> outputKeys;
                for (const auto& outputItem : *outputs) {
                    boost::property_tree::ptree single;
                    single.add_child("output", outputItem.second);
                    validateProviderOutput(result, single, stateIds, sourceNode, targetNode, id);
                    if (!outputKeys.insert(value(outputItem.second, "key")).second) {
                        add(result, "providerOutputKeyDuplicate", "error", "Provider output key \"" + value(outputItem.second, "key") + "\" is duplicated.", "edge", id, "implementation")
                            .arguments.text("key", value(outputItem.second, "key"));
                    }
                    countEdgeContribution(value(outputItem.second, "role"), value(outputItem.second, "stateId"));
                }
                return;
            }
            validateProviderOutput(result, *implementation, stateIds, sourceNode, targetNode, id);
            countEdgeContribution(value(*implementation, "output.role"), value(*implementation, "output.stateId"));
            return;
        }
        if (const auto bindings = edge.get_child_optional("equationModel.bindings")) for (const auto& bindingEntry : *bindings) {
            const auto& binding = bindingEntry.second;
            if (value(binding, "kind") == "parameter") {
                if (!parameterIds.contains(value(binding, "parameterId"))) {
                    add(result, "edgeBindingMissing", "error", "Equation binding references a missing parameter.", "edge", id, "equation").arguments.variant("parameter");
                }
            } else if (value(binding, "kind") == "time") {
                // Simulation time -- always available, nothing to resolve.
            } else {
                const auto bindingNode = value(binding, "nodeId");
                if ((bindingNode != sourceNode && bindingNode != targetNode) || !stateIds[bindingNode].contains(value(binding, "stateId"))) {
                    add(result, "edgeBindingMissing", "error", "Equation binding references a missing endpoint state.", "edge", id, "equation")
                        .arguments.variant("endpointState");
                }
            }
        }
        const auto latex = value(edge, "equationModel.latex").empty() ? value(edge, "equation") : value(edge, "equationModel.latex");
        if (latex.empty()) add(result, "edgeEquationEmpty", "error", "Relationship requires an equation.", "edge", id, "equation");
        else if (nodesById.contains(sourceNode) && nodesById.contains(targetNode)) {
            auto errors = equationErrors(edge);
            const auto mathJson = edge.get_child_optional("equationModel.mathJson");
            std::set<std::string> executableSymbols;
            if (const auto bindings = edge.get_child_optional("equationModel.bindings")) {
                for (const auto& binding : *bindings) executableSymbols.insert(value(binding.second, "symbol"));
            }
            // Named by its LaTeX, as the equation's own diagnostics in the app say what of it could not be read.
            if (!hasMathJson(mathJson, executableSymbols)) errors.push_back({"Equation requires a valid executable expression: " + latex + " could not be read.", "unreadable", latex});
            else validateMathJson(*mathJson, executableSymbols, errors);
            if (!errors.empty()) {
                std::ostringstream message;
                for (std::size_t index = 0; index < errors.size(); ++index) message << (index ? " " : "") << errors[index].message;
                problemArguments(add(result, "edgeEquationInvalid", "error", message.str(), "edge", id, "equation").arguments, errors);
            }
        }
        const auto outputState = value(edge, "equationModel.output.stateId");
        if (!outputState.empty()) {
            const auto role = value(edge, "equationModel.output.role");
            if (role != "source" && role != "target") add(result, "edgeOutputMissing", "error", "Equation output role must be source or target.", "edge", id, "output").arguments.variant("role");
            const auto& candidates = role == "source" ? stateIds[sourceNode] : stateIds[targetNode];
            if (!candidates.contains(outputState)) {
                add(result, "edgeOutputMissing", "error", "Choose an existing state updated by this equation.", "edge", id, "output").arguments.variant("existingState");
            }
            countEdgeContribution(role, outputState);
        } else if (targetState.empty()) {
            add(result, "edgeOutputMissing", "error", "Choose the state updated by this equation.", "edge", id, "output").arguments.variant("chooseState");
        }
    };
    std::size_t relationshipCount = 0;
    source.forEachEdge([&](const boost::property_tree::ptree& edge) {
        if (isSentinelRelationship(edge)) return;
        ++relationshipCount;
        validateRelationship(edge);
    });
    // Relationship arrays' members (docs/relationshipArrays.md, stage 1b). When every array only resets, as the plan then compiles them, a
    // member whose two ends are like an earlier member's (the same enabled, program and stateless flags and the same states by symbol and
    // kind) would be found valid or not exactly as that member was: it is validated whole once per such pair of ends, and every other
    // member only has its ids checked against those registered (its own are unique among the array's, first + step·k plus offsets below
    // the step, and the arrays' spans do not meet) and the states its resets set noted, so validation holds no id or state per member.
    // An array with a column of values, ids in a list, an offset not below its step or a span meeting another's has every member validated
    // whole.
    // What a member that is not validated whole is checked for, read once from its array's definition: the offsets of its parameters' and
    // resets' ids from its own, with their names, and for each reset the end and symbol of the state it sets.
    struct LightReset {
        std::uint64_t offset = 0;
        bool target = true;
        std::string symbol;
    };
    struct ArrayCheck {
        bool light = false;
        std::vector<std::pair<std::uint64_t, std::string>> parameters;
        std::vector<LightReset> resets;
    };
    std::vector<ArrayCheck> arrayChecks;
    bool hasArrays = false;
    bool allResetsOnly = true;
    source.forEachRelationshipArray([&](const boost::property_tree::ptree& array) {
        hasArrays = true;
        const auto definition = array.get_child_optional("definition");
        // As the plan compiles them (executionPlan.cpp): an array whose members hold conditions is checked member by member.
        if (!definition || !relationshipResetsOnly(*definition) || hasConditions(*definition)) allResetsOnly = false;
    });
    const bool resetsOnly = hasArrays && allResetsOnly;
    // "member+k" as k, or 0 for anything else.
    const auto memberOffset = [](const std::string& text) -> std::uint64_t {
        if (text.rfind("member+", 0) != 0 || text.size() > 23 || text.find_first_not_of("0123456789", 7) != std::string::npos || text.size() == 7) return 0;
        return std::stoull(text.substr(7));
    };
    if (resetsOnly) {
        std::vector<std::pair<std::uint64_t, std::uint64_t>> spans;
        source.forEachRelationshipArray([&](const boost::property_tree::ptree& array) {
            ArrayCheck check;
            // As readArray reads them: positive safe integers written as whole numbers, nothing else.
            const auto safeId = [&](const std::string& path) -> std::optional<std::uint64_t> {
                const auto text = array.get<std::string>(path, "");
                if (text.empty() || text.size() > 16 || text.find_first_not_of("0123456789") != std::string::npos) return std::nullopt;
                const auto id = std::stoull(text);
                if (!id || id > 9007199254740991ULL) return std::nullopt;
                return id;
            };
            const auto first = safeId("memberIds.first");
            const auto step = safeId("memberIds.step");
            std::size_t count = 0;
            if (const auto list = array.get_child_optional("members.nodes.list")) {
                const auto n = list->size();
                count = array.get<std::string>("members.pattern", "") == "orderedPairs" ? n * (n ? n - 1 : 0) : n * (n ? n - 1 : 0) / 2;
            } else if (const auto pairs = array.get_child_optional("members.pairs")) {
                count = pairs->size();
            }
            // Every id of the definition's own an offset below the step; every other id-valued field "member+k" or outside the relationship.
            std::uint64_t largest = 0;
            bool offsetsFine = step && *step;
            std::function<void(const boost::property_tree::ptree&, const std::string&)> collect = [&](const boost::property_tree::ptree& tree, const std::string& key) {
                if (tree.empty()) {
                    const auto& text = tree.data();
                    if ((key == "id" || (key.size() > 2 && key.compare(key.size() - 2, 2, "Id") == 0)) && text.rfind("member+", 0) == 0) {
                        const auto offset = memberOffset(text);
                        if (!offset || !step || offset >= *step) offsetsFine = false;
                        largest = std::max(largest, offset);
                    }
                    return;
                }
                for (const auto& [childKey, child] : tree) collect(child, childKey.empty() ? key : childKey);
            };
            const auto definition = array.get_child_optional("definition");
            if (definition) {
                collect(*definition, "");
                if (const auto parameters = definition->get_child_optional("parameters")) for (const auto& parameter : *parameters) {
                    const auto offset = memberOffset(value(parameter.second, "id"));
                    if (!offset) offsetsFine = false;
                    check.parameters.emplace_back(offset, value(parameter.second, "name"));
                }
                if (const auto resets = definition->get_child_optional("resets")) for (const auto& reset : *resets) {
                    LightReset light;
                    light.offset = memberOffset(value(reset.second, "id"));
                    // The state it sets, as validateRelationship finds it: by its stateId, or by its symbol on the end its role names.
                    const auto state = value(reset.second, "stateId");
                    if (state.rfind("source.", 0) == 0 || state.rfind("target.", 0) == 0) {
                        light.target = state[0] == 't';
                        light.symbol = state.substr(7);
                    } else if (state.empty()) {
                        light.target = value(reset.second, "role") == "target";
                        light.symbol = value(reset.second, "state");
                        if (value(reset.second, "role") != "source" && !light.target) offsetsFine = false;
                    } else {
                        offsetsFine = false;
                    }
                    if (!light.offset) offsetsFine = false;
                    check.resets.push_back(std::move(light));
                }
            }
            // Members' own values are read by validation only for a parameter that is fitted or a live control (its bounds); a column of
            // any other parameter's values (a weight each) changes nothing validating the first member of each kind of ends finds.
            bool columnsUnread = true;
            if (const auto columns = array.get_child_optional("perMember.parameters")) {
                boost::optional<const boost::property_tree::ptree&> parameters;
                if (definition) parameters = definition->get_child_optional("parameters");
                for (const auto& [symbol, unusedColumn] : *columns) {
                    if (!parameters) continue;
                    for (const auto& [unusedKey, parameter] : *parameters) {
                        if (value(parameter, "symbol") != symbol) continue;
                        if (parameter.get_child_optional("tuning") || (value(parameter, "mode") == "live" && parameter.get_child_optional("control"))) {
                            columnsUnread = false;
                        }
                    }
                }
            }
            check.light = definition && definitionIsUniform(*definition) && first && step && *first && *step && count && offsetsFine
                && columnsUnread && !array.get_child_optional("memberIds.list")
                && count - 1 <= (9007199254740991ULL - *first) / *step && largest <= 9007199254740991ULL - (*first + *step * (count - 1));
            if (check.light) {
                const std::pair<std::uint64_t, std::uint64_t> span{*first, *first + *step * (count - 1) + largest};
                for (const auto& other : spans) {
                    if (span.first <= other.second && other.first <= span.second) {
                        for (auto& earlier : arrayChecks) earlier.light = false;
                        check.light = false;
                    }
                }
                spans.push_back(span);
            }
            arrayChecks.push_back(std::move(check));
        });
        // A node with two states of one symbol: validating a reset by symbol takes the last, reading by symbol the first; such a model is
        // refused anyway, so every member is validated whole, as its relationship.
        if (duplicateSymbols) for (auto& check : arrayChecks) check.light = false;
        // Several arrays: only checked one by one when every one may be and no two spans meet, so no member's id can be another array's.
        if (arrayChecks.size() > 1 && std::any_of(arrayChecks.begin(), arrayChecks.end(), [](const ArrayCheck& check) { return !check.light; })) {
            for (auto& check : arrayChecks) check.light = false;
        }
    }
    // Each node's kind as an end (enabled, a program, stateless, its states by symbol and kind), as a small number, and its states by symbol.
    std::unordered_map<std::uint64_t, std::uint32_t> endKinds;
    std::unordered_map<std::string, std::uint32_t> endKindNumbers;
    const auto endKind = [&](std::uint64_t nodeIdNumber) -> std::uint32_t {
        if (const auto found = endKinds.find(nodeIdNumber); found != endKinds.end()) return found->second;
        const auto nodeId = std::to_string(nodeIdNumber);
        std::string key = disabledNodeIds.contains(nodeId) ? "off" : "on";
        const auto node = nodesById.find(nodeId);
        if (node == nodesById.end()) {
            key += "|gone";
        } else {
            key += node->second.hasImplementation ? "|program" : "|";
            key += stateIds.contains(nodeId) ? "|states" : "|none";
            // Each state by symbol, its declared kind, and whether something makes it an Update (a term that sets its value, a
            // relationship's several equations, a program's value): what validating a reset into it reads.
            for (const auto& state : node->second.states) {
                const bool update = termValueStateIds.contains(state.id) || relationshipStateIds.contains(state.id) || programValueStateIds.contains(state.id);
                key += "|" + state.symbol + ":" + std::string(declaredKind(state.id)) + (update ? ":update" : "");
            }
        }
        const auto number = endKindNumbers.emplace(std::move(key), static_cast<std::uint32_t>(endKindNumbers.size())).first->second;
        endKinds.emplace(nodeIdNumber, number);
        return number;
    };
    std::unordered_map<std::uint64_t, std::unordered_map<std::string, std::uint64_t>> statesBySymbol;
    if (!arrayChecks.empty()) {
        for (const auto& [nodeId, summary] : nodesById) {
            std::uint64_t nodeNumber = 0;
            try { nodeNumber = std::stoull(nodeId); } catch (...) { continue; }
            auto& bySymbol = statesBySymbol[nodeNumber];
            for (const auto& state : summary.states) {
                try { bySymbol.emplace(state.symbol, std::stoull(state.id)); } catch (...) {}
            }
        }
    }
    // The ids registered, as numbers, for the members only checked against them; a member validated whole adds its own.
    std::unordered_set<std::uint64_t> registeredIds = !arrayChecks.empty() ? allIds : std::unordered_set<std::uint64_t>{};
    const auto noteRegistered = [&](const std::string& id) {
        try { registeredIds.insert(std::stoull(id)); } catch (...) {}
    };
    std::set<std::pair<std::size_t, std::uint64_t>> validatedEnds;
    // Classes validated member by member: their first member reported something, so every member is, each in its own words; or a reset
    // of theirs sets a state that is an Update, which every member's reset is told.
    std::set<std::pair<std::size_t, std::uint64_t>> wholeEnds;
    const auto setsUpdate = [&](const ArrayCheck& check, const ArrayMemberSlot& slot) {
        for (const auto& reset : check.resets) {
            const auto end = statesBySymbol.find(reset.target ? slot.target : slot.source);
            if (end == statesBySymbol.end()) return true;
            const auto state = end->second.find(reset.symbol);
            if (state == end->second.end()) return true;
            const auto stateId = std::to_string(state->second);
            if (declaredKind(stateId) == std::string("update") || termValueStateIds.contains(stateId) || relationshipStateIds.contains(stateId)
                || programValueStateIds.contains(stateId)) return true;
        }
        return false;
    };
    std::unordered_set<std::uint64_t> arrayResetStates;
    // A member only checked by its ids still has its own values (its array's perMember columns) checked as validating it whole would:
    // for each array checked so, the members whose value of a parameter is not a number, with those parameters in the definition's order.
    std::vector<std::unordered_map<std::size_t, std::vector<std::string>>> notNumbers(arrayChecks.size());
    {
        std::size_t arrayIndex = 0;
        source.forEachRelationshipArray([&](const boost::property_tree::ptree& array) {
            const auto index = arrayIndex++;
            if (index >= arrayChecks.size() || !arrayChecks[index].light) return;
            const auto columns = array.get_child_optional("perMember.parameters");
            const auto parameters = array.get_child_optional("definition.parameters");
            if (!columns || !parameters) return;
            for (const auto& [unusedKey, parameter] : *parameters) {
                const auto symbol = value(parameter, "symbol");
                const auto column = columns->get_child_optional(boost::property_tree::ptree::path_type(symbol, '\0'));
                if (!column) continue;
                std::size_t member = 0;
                for (const auto& [unusedEntryKey, entry] : *column) {
                    if (!entry.empty()) notNumbers[index][member].push_back(symbol);
                    else if (const auto number = entry.get_value_optional<double>(); !number || !std::isfinite(*number)) notNumbers[index][member].push_back(symbol);
                    ++member;
                }
            }
        });
    }
    inRelationshipArray = true;
    std::size_t namedArray = std::numeric_limits<std::size_t>::max();
    try {
        forEachArrayMemberLazily(source, [&](const ArrayMemberSlot& slot, const std::function<const boost::property_tree::ptree&()>& made) {
            ++relationshipCount;
            if (slot.array != namedArray && slot.record) {
                namedArray = slot.array;
                relationshipArrayName = slot.record->get<std::string>("name", slot.record->get<std::string>("id", "?"));
            }
            const bool light = slot.array < arrayChecks.size() && arrayChecks[slot.array].light;
            const auto ends = light ? (static_cast<std::uint64_t>(endKind(slot.source)) << 32) | endKind(slot.target) : 0;
            const bool firstOfEnds = light && validatedEnds.emplace(slot.array, ends).second;
            if (!light || firstOfEnds || wholeEnds.contains({slot.array, ends})) {
                const auto& member = made();
                const auto issuesBefore = result.issues.size();
                validateRelationship(member);
                if (!light) return;
                if (firstOfEnds && (result.issues.size() != issuesBefore || setsUpdate(arrayChecks[slot.array], slot))) wholeEnds.emplace(slot.array, ends);
                noteRegistered(value(member, "id"));
                if (const auto parameters = member.get_child_optional("parameters")) for (const auto& parameter : *parameters) noteRegistered(value(parameter.second, "id"));
                if (const auto resets = member.get_child_optional("resets")) for (const auto& reset : *resets) {
                    noteRegistered(value(reset.second, "id"));
                    try { arrayResetStates.insert(std::stoull(value(reset.second, "stateId"))); } catch (...) {}
                }
                return;
            }
            // Only its ids against those registered (the relationship made only to name a clash), and the states its resets set, each once;
            // and its own values.
            const auto& check = arrayChecks[slot.array];
            if (const auto found = notNumbers[slot.array].find(slot.index); found != notNumbers[slot.array].end()) {
                for (const auto& symbol : found->second) reportParameterValue(std::to_string(slot.id), slot.name, symbol);
            }
            const auto clash = [&](std::uint64_t id, const std::string& label, const std::string& what, const std::string& name) {
                if (!registeredIds.contains(id)) return;
                add(result, "duplicateId", "error", label + " reuses an existing id.", "edge", std::to_string(slot.id), "id").arguments.text("what", what).text("name", name);
            };
            clash(slot.id, "Relationship \"" + slot.name + "\"", "relationship", slot.name);
            for (const auto& [offset, name] : check.parameters) clash(slot.id + offset, "Parameter \"" + name + "\"", "parameter", name);
            for (const auto& reset : check.resets) {
                clash(slot.id + reset.offset, "Reset", "reset", "");
                const auto end = statesBySymbol.find(reset.target ? slot.target : slot.source);
                if (end == statesBySymbol.end()) continue;
                const auto state = end->second.find(reset.symbol);
                if (state != end->second.end() && arrayResetStates.insert(state->second).second) {
                    resetStates.emplace_back("edge", std::to_string(slot.id), std::to_string(state->second));
                }
            }
        });
    } catch (const CodedError& error) {
        inRelationshipArray = false;
        // An array that cannot be read, named, as a model that cannot be compiled is.
        auto& issue = add(result, "modelCompileFailed", "error", error.what(), "model", "");
        issue.arguments.variant(error.code());
        issue.arguments.items.insert(issue.arguments.items.end(), error.arguments().items.begin(), error.arguments().items.end());
    }
    inRelationshipArray = false;
    result.edgeCount = relationshipCount;
    // What a state is against what reaches it (docs/proposals/ratesAndUpdates.md). A state is an Update when it says so,
    // or, saying nothing, when a setsValue source term or a relationship's several equations set it; what sets an Update
    // is summed. A program's setsValue output is the program's alone: it reports where the program got to.
    const auto labelText = [&](const std::string& stateId) { return stateLabels.contains(stateId) ? stateLabels.at(stateId) : stateId; };
    const auto label = [&](const std::string& stateId) { return NamedPart{"state", stateId, labelText(stateId)}; };
    const auto owner = [&](const std::string& stateId) { return stateOwners.contains(stateId) ? stateOwners.at(stateId) : std::string{}; };
    const auto list = listText;
    std::set<std::string> checked;
    for (const auto* setters : {&termValueStateIds, &relationshipStateIds, &programValueStateIds}) {
        for (const auto& stateId : *setters) {
            if (declaredKind(stateId) != "rate" || !checked.insert(stateId).second) continue;
            const auto& setBy = valueSources[stateId];
            const auto who = setBy.empty() ? std::string("something") : list(setBy);
            auto& issue = add(result, "valueIntoRateState", "error", labelText(stateId) + " is a rate: it changes by what is added to it over each step. "
                "But " + who + (setBy.size() == 1 ? " sets" : " set") + " its value. Make it an update, so its value is set after "
                "each step, or make " + (setBy.size() == 1 ? "that" : "those") + " add a rate instead.", "node", owner(stateId), "states");
            issue.arguments.entity("state", "state", stateId, labelText(stateId));
            listArguments(issue.arguments, "setters", setBy);
        }
    }
    std::set<std::string> updates(termValueStateIds.begin(), termValueStateIds.end());
    updates.insert(relationshipStateIds.begin(), relationshipStateIds.end());
    for (const auto& [stateId, kind] : declaredKinds) if (kind == "update") updates.insert(stateId);
    // An = or ≠ that keeps the default tolerance on what changes continuously, the time or a Rate state, almost never holds: a step does
    // not land on t = 0.3, nor a temperature on 50 (docs/proposals/equalityTolerance.md). Said once for each node, relationship and
    // relationship array, naming what it compares; a comparison given its own tolerance was set on purpose and is not looked at.
    {
        using Tree = boost::property_tree::ptree;
        // The first symbol a default = or ≠ in `expressions` reads that changes continuously, and whether it is the time.
        const auto continuousRead = [&](const Tree* bindings, const Tree* definitions, const std::vector<const Tree*>& expressions)
            -> std::optional<std::pair<std::string, bool>> {
            std::set<std::string> read;
            for (const auto* expression : expressions) if (expression) defaultEqualitySymbols(*expression, read);
            if (read.empty()) return std::nullopt;
            std::map<std::string, bool> continuous;
            if (bindings) for (const auto& entry : *bindings) {
                const auto kind = value(entry.second, "kind");
                if (kind == "parameter") continue;
                if (kind == "time") { continuous[value(entry.second, "symbol")] = true; continue; }
                const auto stateId = value(entry.second, "stateId");
                if (!updates.contains(stateId) && !programValueStateIds.contains(stateId)) continuous[value(entry.second, "symbol")] = false;
            }
            // A definition changes continuously when it reads what does, the definitions before it included.
            if (definitions) for (const auto& entry : *definitions) {
                const auto mathJson = entry.second.get_child_optional("mathJson");
                if (!mathJson) continue;
                std::set<std::string> reads;
                collectMathJsonSymbols(*mathJson, reads);
                for (const auto& symbol : reads) {
                    const auto found = continuous.find(symbol);
                    if (found == continuous.end()) continue;
                    const bool time = found->second;
                    continuous[value(entry.second, "symbol")] = time;
                    break;
                }
            }
            for (const auto& symbol : read) {
                const auto found = continuous.find(symbol);
                if (found != continuous.end()) return std::make_pair(symbol, found->second);
            }
            return std::nullopt;
        };
        const auto warn = [&](const std::pair<std::string, bool>& found, const std::string& kind, const std::string& id, const std::string& field) {
            auto& issue = add(result, "equalityOnContinuous", "warning", (found.second ? std::string("The time") : found.first) +
                " changes continuously, so = or ≠ on it almost never holds. Compare with ≤ or ≥, use a crossing, or give the comparison a "
                "tolerance of its own.", kind, id, field);
            issue.arguments.variant(found.second ? "time" : "state").text("symbol", found.first);
        };
        // A relationship's (or an array definition's) equations: one equation, or definitions and several.
        const auto relationshipRead = [&](const Tree& edge) {
            const auto model = edge.get_child_optional("equationModel");
            if (!model) return std::optional<std::pair<std::string, bool>>{};
            std::vector<const Tree*> expressions;
            if (const auto mathJson = model->get_child_optional("mathJson")) expressions.push_back(&*mathJson);
            const auto definitions = model->get_child_optional("definitions");
            if (definitions) for (const auto& entry : *definitions) if (const auto mathJson = entry.second.get_child_optional("mathJson")) expressions.push_back(&*mathJson);
            if (const auto outputs = model->get_child_optional("outputs")) {
                for (const auto& entry : *outputs) if (const auto mathJson = entry.second.get_child_optional("mathJson")) expressions.push_back(&*mathJson);
            }
            const auto bindings = model->get_child_optional("bindings");
            return continuousRead(bindings ? &*bindings : nullptr, definitions ? &*definitions : nullptr, expressions);
        };
        source.forEachNode([&](const Tree& node) {
            const auto id = value(node, "id");
            if (const auto terms = node.get_child_optional("sourceTerms")) for (const auto& entry : *terms) {
                const auto model = entry.second.get_child_optional("expressionModel");
                if (!model) continue;
                const auto mathJson = model->get_child_optional("mathJson");
                const auto bindings = model->get_child_optional("bindings");
                if (const auto found = continuousRead(bindings ? &*bindings : nullptr, nullptr, {mathJson ? &*mathJson : nullptr})) {
                    warn(*found, "node", id, "sourceTerms");
                    return;
                }
            }
            if (const auto resets = node.get_child_optional("resets")) for (const auto& entry : *resets) {
                const auto mathJson = entry.second.get_child_optional("value.mathJson");
                const auto bindings = entry.second.get_child_optional("bindings");
                if (const auto found = continuousRead(bindings ? &*bindings : nullptr, nullptr, {mathJson ? &*mathJson : nullptr})) {
                    warn(*found, "node", id, "resets");
                    return;
                }
            }
        });
        source.forEachEdge([&](const Tree& edge) {
            if (isSentinelRelationship(edge)) return;
            if (const auto found = relationshipRead(edge)) warn(*found, "edge", value(edge, "id"), "equation");
        });
        // An array's members share its definition's equations, so it is looked at once and said at its first member.
        source.forEachRelationshipArray([&](const Tree& array) {
            const auto definition = array.get_child_optional("definition");
            if (!definition) return;
            const auto found = relationshipRead(*definition);
            if (!found) return;
            const auto list = array.get_child_optional("memberIds.list");
            const auto first = list && !list->empty() ? list->front().second.data() : value(array, "memberIds.first");
            warn(*found, "edge", first, "equation");
        });
    }
    // A reset sets a Rate state only: an Update is worked out again at every global step, which would undo it.
    for (const auto& [ownerKind, ownerId, stateId] : resetStates) {
        if (!updates.contains(stateId) && !programValueStateIds.contains(stateId)) continue;
        auto& issue = add(result, "resetIntoUpdateState", "error", labelText(stateId) + " is an Update: it is worked out again at every global step, so a "
            "value set at an event would last only until then. Make " + labelText(stateId) + " a Rate with no terms; it then changes only at its resets.",
            ownerKind, ownerId, "resets");
        issue.arguments.entity("state", "state", stateId, labelText(stateId));
    }
    for (const auto& stateId : updates) {
        // An algebraic state set by something is algebraicStateSet's (the plan's compile), not a rate into an Update.
        if (declaredKind(stateId) == "rate" || declaredKind(stateId) == "algebraic" || declaredKind(stateId) == "found") continue;
        // Into a state that says it is an Update only a program's rate is a rate; into one that is an Update only because
        // something sets it, any term that does not say it sets a value is.
        const auto rates = declaredKind(stateId) == "update" ? programRateCounts[stateId] : plainRateCounts[stateId] + programRateCounts[stateId];
        if (rates > 0) {
            const auto& addedBy = rateSources[stateId];
            const auto& setBy = valueSources[stateId];
            const auto why = declaredKind(stateId) == "update" || setBy.empty() ? std::string(": its value is set after each step")
                : std::string(", because ") + list(setBy) + (setBy.size() == 1 ? " sets" : " set") + " its value after each step";
            const auto who = addedBy.empty() ? std::string("something") : list(addedBy);
            auto& issue = add(result, "rateIntoUpdateState", "error", labelText(stateId) + " is an update" + why + ". But " + who +
                (addedBy.size() == 1 ? " adds" : " add") + " a rate to it, and an update has no rate to add to. Make " +
                (addedBy.size() == 1 ? "that" : "those") + " set a value too, or give the rate to a state that is a rate.",
                "node", owner(stateId), "states");
            issue.arguments.entity("state", "state", stateId, labelText(stateId)).variant(declaredKind(stateId) == "update" || setBy.empty() ? "declared" : "setBy");
            listArguments(issue.arguments, "setters", setBy);
            listArguments(issue.arguments, "adders", addedBy);
        }
    }
    // The plan compiled here, if any, serves the stability pass below too: compiling a large model takes seconds.
    std::shared_ptr<const ExecutionPlan> compiledPlan;
    validateFittedVersions(result, source, core);
    // A fitted version is compiled here too: its equations, units and bindings are only read when it is.
    const bool usesFittedParts = modelUsesFittedParts(source);
    // Algebraic states (docs/proposals/algebraicConstraints.md): their structure is checked as the plan is compiled, each finding said by
    // its own code (analyseConstraintStructure), as is a part or a reset setting one.
    const bool hasAlgebraicStates = modelHasConditions || std::any_of(declaredKinds.begin(), declaredKinds.end(), [](const auto& entry) {
        return entry.second == "algebraic" || entry.second == "found";
    });
    if ((!relationshipStateIds.empty() || hasVerletNode || usesFittedParts || hasAlgebraicStates) && std::none_of(result.issues.begin(), result.issues.end(), [](const auto& item) { return item.severity == "error"; })) {
        try {
            compiledPlan = std::make_shared<const ExecutionPlan>(compileExecutionPlan(source));
        } catch (const VerletStructureError& error) {
            add(result, "nodeIntegrationInvalid", "error", error.what(), "node", std::to_string(error.nodeId), "numerics").arguments = error.arguments();
        } catch (const ConstraintStructureError& error) {
            add(result, error.code(), "error", error.what(), "model", "").arguments = error.arguments();
        } catch (const CodedError& error) {
            if (error.code() == "algebraicStateSet" || error.code() == "resetOnAlgebraicState" || error.code() == "constraintNotDifferentiable") {
                add(result, error.code(), "error", error.what(), "model", "").arguments = error.arguments();
            } else {
                // A model that cannot be compiled for a reason with a code of its own: that code, as the variant, and its values.
                auto& issue = add(result, "modelCompileFailed", "error", error.what(), "model", "");
                issue.arguments.variant(error.code());
                issue.arguments.items.insert(issue.arguments.items.end(), error.arguments().items.begin(), error.arguments().items.end());
            }
        } catch (const std::exception& error) {
            add(result, "modelCompileFailed", "error", error.what(), "model", "");
        }
    }
    // A block of more than a few hundred algebraic states solved together (docs/proposals/algebraicConstraints.md): said, as information.
    // Equations differentiated in time to be kept (index reduction, stage 7): said, as information, with how often and what is then held.
    if (compiledPlan && compiledPlan->indexReduction) {
        const auto& reduction = *compiledPlan->indexReduction;
        std::vector<std::string> labels;
        for (const auto& equationLabel : reduction.equationLabels) if (std::find(labels.begin(), labels.end(), equationLabel) == labels.end()) labels.push_back(equationLabel);
        std::string names;
        for (std::size_t index = 0; index < labels.size() && index < 3; ++index) {
            names += (index ? (index + 1 == std::min<std::size_t>(labels.size(), 3) ? " and " : ", ") : "") + labels[index];
        }
        if (labels.size() > 3) names += " and " + std::to_string(labels.size() - 3) + (labels.size() == 4 ? " other" : " others");
        auto& issue = add(result, "constraintIndexReduced", "note", names + (labels.size() == 1 ? " holds" : " hold") + " only values that change through "
            "their rates (index " + std::to_string(reduction.index) + "), so " + (labels.size() == 1 ? "it is" : "they are") + " differentiated in time "
            "until a value found at every instant keeps " + (labels.size() == 1 ? "it" : "them") + ", and the states are moved back onto " +
            (labels.size() == 1 ? "it" : "them") + " after every step.", "model", "");
        issue.arguments.text("equations", names).number("equationsCount", static_cast<double>(labels.size())).number("index", static_cast<double>(reduction.index));
        // Every level of each, exactly as the run keeps it, for the card to show (nothing is solved that the person cannot read).
        const auto idOf = [&](std::size_t state) { return std::to_string(compiledPlan->stateIds.at(state)); };
        for (std::size_t equation = 0; equation < reduction.chains.size(); ++equation) {
            const auto& chain = reduction.chains[equation];
            DerivedChainView view;
            view.label = reduction.equationLabels.at(equation);
            view.ownerKind = chain.source.ownerKind;
            view.ownerId = std::to_string(chain.source.ownerId);
            view.conditionId = chain.source.conditionId ? std::to_string(chain.source.conditionId) : std::string();
            view.stateId = idOf(chain.state);
            std::set<std::size_t> moved;
            for (std::size_t level = 0; level < chain.levels.size(); ++level) {
                DerivedLevelView written;
                written.mathJson = derivedMathJson(*compiledPlan, reduction, chain.levels[level]);
                written.shownMathJson = derivedMathJson(*compiledPlan, reduction, chain.shown.at(level));
                // The states the level's correction moves: those its own derived condition reads among the ones the level moves.
                for (const auto& derived : reduction.derived) {
                    if (derived.equation != equation || derived.level != level) continue;
                    const auto& moves = reduction.levelMoves.at(level);
                    for (const auto& [state, derivative] : derived.byState) {
                        if (std::find(moves.begin(), moves.end(), state) == moves.end()) continue;
                        written.moves.push_back(idOf(state));
                        moved.insert(state);
                    }
                }
                view.levels.push_back(std::move(written));
            }
            for (const auto& [state, rate] : chain.rates) view.rates.emplace_back(idOf(state), derivedMathJson(*compiledPlan, reduction, rate));
            for (const auto state : compiledPlan->startsNear) if (moved.count(state)) view.startsNear.push_back(idOf(state));
            issue.derivedChains.push_back(std::move(view));
        }
    }
    if (compiledPlan) {
        for (auto& [message, arguments] : largeConstraintBlocks(*compiledPlan, 300)) add(result, "constraintBlockLarge", "note", message, "model", "").arguments = std::move(arguments);
    }
    // A program's setsValue output is where the program got to: nothing else can set or add to that state.
    for (const auto& stateId : programValueStateIds) {
        if (stateContributorCounts[stateId] <= 1 && !relationshipStateIds.contains(stateId)) continue;
        add(result, "setsValueNotSoleContributor", "error",
            labelText(stateId) + " is set by its node's program after each step, so nothing else can reach it.", "node", owner(stateId), "states")
            .arguments.entity("state", "state", stateId, labelText(stateId));
    }
    // Pre-run phase of docs/proposals/numericalStabilityDiagnostics.md: a local, linearized
    // Explicit Euler stability check per node, against the active run configuration's step size.
    // Only attempted once every structural check above has already run, and only when there is a
    // concrete step size to check against (see activeGlobalTimeStep's own comment). It needs a
    // compiled ExecutionPlan, the one the relationship check above compiled if it did: assessNodeStability needs the
    // same resolved bindings, parameters and dependency ordering compileExecutionPlan produces, and reproducing that
    // logic against the ptree directly would duplicate it rather than reuse it. The plan goes back with a valid result
    // so the run can take it too. A document that fails to compile for any
    // reason (most already reported above as a distinct error, a few not) is caught and simply
    // skipped here -- this pass is a heuristic addition, never the reason a document is invalid.
    const auto validSoFar = std::none_of(result.issues.begin(), result.issues.end(), [](const auto& item) { return item.severity == "error"; });
    if (activeGlobalTimeStep && validSoFar) {
        try {
            if (!compiledPlan) compiledPlan = std::make_shared<const ExecutionPlan>(compileExecutionPlan(source));
            const auto& plan = *compiledPlan;
            if (activeIntegration.method != IntegrationMethod::nodeByNode) {
                addWholeModelStability(result, core, plan, stateSymbolsById, *activeGlobalTimeStep, activeIntegration);
            }
            if (activeIntegration.method == IntegrationMethod::nodeByNode) {
                struct StabilityFinding {
                    bool verlet = false;
                    std::optional<NodeStabilityAssessment> assessment;
                };
                std::vector<StabilityFinding> findings;
                std::unordered_set<EntityId> neededEdgeIds;
                std::unordered_set<EntityId> neededSourceTermIds;
                for (const auto& node : plan.nodes) {
                    const auto assessment = assessNodeStability(node, plan.initialStates, *activeGlobalTimeStep, plan.algebraicStateIndexes);
                    if (!assessment) continue;
                    if (!assessment->stable && !assessment->undampedOscillation && assessment->dominantParameter) {
                        neededEdgeIds.insert(assessment->dominantParameter->sourceId);
                        neededSourceTermIds.insert(assessment->dominantParameter->sourceId);
                    }
                    findings.push_back({node.verlet, assessment});
                }
                const auto entities = resolveStabilityEntities(source, neededEdgeIds, neededSourceTermIds);
                for (const auto& finding : findings) {
                    const auto& assessment = finding.assessment;
                    const auto nodeId = std::to_string(assessment->nodeId);
                    if (!assessment->stable) {
                        const auto resolved = assessment->dominantParameter
                            ? resolveAttributedParameter(entities, *assessment->dominantParameter) : std::nullopt;
                        std::ostringstream message;
                        message << "This node's dynamics may be unstable at its current substep count (amplification factor "
                                << assessment->maxAmplificationFactor << " > 1 per global step)";
                        if (resolved) message << " -- driven mainly by " << resolved->phrase;
                        const auto symbol = stateSymbol(stateSymbolsById, assessment->dominantStateId);
                    if (assessment->undampedOscillation) {
                        // An undamped oscillation, not a growing mode (docs/proposals/integrators.md, decision 1): a fix is one click
                        // away, on this warning and on the node's Numerics tab. Its own code, so the app can offer it.
                        std::ostringstream plain;
                        plain << "This node oscillates without damping"
                              << (symbol.empty() ? "" : " ('" + symbol + "' swings back and forth)")
                              << ", and Explicit Euler makes an undamped oscillation grow at every step size, however many substeps "
                              << "it has: in the oscillator benchmark its energy grows about nine million-fold over 1024 s. Semi-implicit "
                              << "Euler keeps that energy within 1 %: use semi-implicit for this node (Numerics tab, Integration).";
                        add(result, "numericsUndampedOscillation", "warning", plain.str(), "node", nodeId, "numerics")
                            .arguments.flag("named", !symbol.empty()).text("symbol", symbol);
                        continue;
                    }
                    const auto growthRate = roundedGrowthRate(assessment->growthRate);
                    if (assessment->unconditionallyUnstable) {
                        // The growth first, as for the whole model (docs/proposals/intendedGrowth.md): the substep count is not the cause.
                        message.str("");
                        message << growthSentence("This node", growthRate, symbol, resolved ? ", driven mainly by " + resolved->phrase : "",
                            std::string(": no substep count holds it with ") + (finding.verlet ? "Verlet" : "Explicit Euler"));
                    } else {
                        // In the words of the node's card: its Numerics tab's "Substeps per global step", and a state whose equation sets its
                        // value (an Update) rather than how fast it changes.
                        message << " -- give it at least " << *assessment->requiredSubsteps
                                << " substeps (Numerics tab, Substeps per global step)";
                        if (!symbol.empty()) message << " ('" << symbol << "' needs that many to stabilize)";
                        message << ", make " << (symbol.empty() ? "a fast state" : "'" + symbol + "'") << " an Update, or move "
                                << (symbol.empty() ? "fast dynamics" : "its dynamics") << " onto a node of their own.";
                    }
                    auto& issue = add(result, "numericsPotentiallyUnstable", "warning", message.str(), "node", nodeId, "numerics");
                    if (resolved) issue.attributedParameter = resolved->location;
                    // What drives it, when known: a relationship's parameter (its relationship named) or the node's own part's.
                    issue.arguments.variant(assessment->unconditionallyUnstable ? "nodeGrowsWhateverStep" : "nodeSubsteps")
                        .number("amplification", assessment->maxAmplificationFactor).flag("named", !symbol.empty()).text("symbol", symbol)
                        .text("driver", !resolved ? "none" : resolved->location.kind == "edge" ? "relationship" : "ownPart");
                    if (resolved) {
                        const auto& parameter = *assessment->dominantParameter;
                        std::string parameterName;
                        if (resolved->location.kind == "edge") {
                            const auto& edge = entities.edges.at(parameter.sourceId);
                            parameterName = value(*findParameter(edge, parameter.parameterId), "name");
                            issue.arguments.entity("relationship", "edge", resolved->location.ownerId, value(edge, "name"));
                        } else {
                            parameterName = value(*findParameter(entities.sourceTerms.at(parameter.sourceId), parameter.parameterId), "name");
                        }
                        issue.arguments.entity("parameter", "parameter", resolved->location.parameterId, parameterName);
                    }
                    if (assessment->unconditionallyUnstable) {
                        issue.arguments.text("method", finding.verlet ? "verlet" : "explicitEuler").flag("rated", growthRate > 0).number("growthRate", growthRate);
                    }
                    else issue.arguments.number("requiredSubsteps", static_cast<double>(*assessment->requiredSubsteps));
                } else if (assessment->stiffnessRatio && *assessment->stiffnessRatio > 1000) {
                    std::ostringstream message;
                    message << "This node is stable but stiff (fastest/slowest rate ratio " << *assessment->stiffnessRatio
                            << ") -- one state's dynamics are much faster than another's on the same node, forcing a smaller "
                            << "step than the slower dynamics alone would need.";
                    add(result, "numericsStiffModel", "warning", message.str(), "node", nodeId, "numerics").arguments.variant("node").number("ratio", *assessment->stiffnessRatio);
                }
                }
            }
            // Verlet nodes coupled both ways (docs/proposals/extrapolatedCoupling.md, Verlet nodes): each node on its own keeps its
            // energy, but read one step late across nodes the energy grows at every step. Said once per set of such nodes, on its first
            // Verlet node; the fix is the whole run's method (Runge–Kutta 4), since semi-implicit nodes grow it faster.
            if (activeIntegration.method == IntegrationMethod::nodeByNode) for (const auto& component : verletCoupledComponents(plan)) {
                const auto coupling = assessVerletCoupling(plan, component, plan.initialStates, *activeGlobalTimeStep);
                if (!coupling || !coupling->grows) continue;
                const auto nodeName = [&](EntityId id) {
                    const auto found = nodesById.find(std::to_string(id));
                    const auto name = found == nodesById.end() ? std::string{} : found->second.name;
                    return NamedPart{"node", std::to_string(id), name.empty() ? std::string("Untitled") : name};
                };
                const auto verletId = coupling->verletNodeIds.front();
                std::vector<NamedPart> others;
                for (const auto id : coupling->nodeIds) if (id != verletId) others.push_back(nodeName(id));
                const bool huge = coupling->energyGrowthPer100Swings >= 1e6;
                std::ostringstream message;
                message << "This node is coupled both ways to " << listText(others) << ". Verlet keeps the energy of a node on its own, but "
                        << "each node reads the others as they were at the start of the step, and across the nodes that adds energy at every "
                        << "step, whatever the substeps: " << (huge ? "more than a million times" : "about " + twoSignificantDigits(coupling->energyGrowthPer100Swings) + " times")
                        << " over 100 swings (" << twoSignificantDigits(100 * coupling->swingSeconds) << " s). Runge–Kutta 4 takes the nodes "
                        << "together and keeps the energy: use Runge–Kutta 4 for the run. Semi-implicit Euler grows it faster.";
                auto& issue = add(result, "numericsVerletCoupling", "warning", message.str(), "node", std::to_string(verletId), "numerics");
                listArguments(issue.arguments, "nodes", others);
                issue.arguments.flag("huge", huge).number("growth", coupling->energyGrowthPer100Swings).number("seconds", 100 * coupling->swingSeconds);
            }
        } catch (const std::exception&) {
            // Some other, already-reported structural problem (or a genuinely uncompilable
            // document this pass has no business diagnosing) -- nothing to add here.
        }
    }
    // A ring of Updates in settling nodes is valid, and swept each step until it settles or reaches its limit: said here, once
    // per ring, so its cost, and a ring that never settles, are no surprise when the run warns.
    const bool hasUpdates = !termValueStateIds.empty() || !relationshipStateIds.empty() || !programValueStateIds.empty() ||
        std::any_of(declaredKinds.begin(), declaredKinds.end(), [](const auto& entry) { return entry.second == "update"; });
    if (hasUpdates && std::none_of(result.issues.begin(), result.issues.end(), [](const auto& item) { return item.severity == "error"; })) {
        try {
            if (!compiledPlan) compiledPlan = std::make_shared<const ExecutionPlan>(compileExecutionPlan(source));
            for (const auto& group : compiledPlan->settleGroups) {
                if (!group.ring) continue;
                std::vector<NamedPart> names;
                std::string firstState;
                for (const auto stepIndex : group.steps) {
                    const auto stateId = std::to_string(compiledPlan->stateIds.at(compiledPlan->updateSteps.at(stepIndex).writes));
                    if (firstState.empty()) firstState = stateId;
                    note(names, label(stateId));
                }
                // A ring solved at once by Newton (numerics.settleRings "solve") is said as such: found together each step, not swept.
                auto& issue = group.solve
                    ? add(result, "updatesRing", "warning", "These values are set from each other in a ring: " + list(names) + ". Their nodes "
                        "solve the ring at once, so each step they are found together by Newton's method, up to " +
                        std::to_string(std::min<std::size_t>(group.limit, 50)) + " tries. If they cannot be found the run carries on and says so.",
                        "node", owner(firstState), "numerics")
                    : add(result, "updatesRing", "warning", "These values are set from each other in a ring: " + list(names) + ". Their nodes "
                        "settle within the step, so each step the ring is worked out again and again until it settles, up to " +
                        std::to_string(group.limit) + " times. If it has no settled value the run carries on and says so. To have the ring "
                        "go round once a step instead, let its nodes update once per step.", "node", owner(firstState), "numerics");
                listArguments(issue.arguments, "states", names);
                issue.arguments.number("limit", static_cast<double>(group.solve ? std::min<std::size_t>(group.limit, 50) : group.limit));
                if (group.solve) issue.arguments.variant("solved");
            }
            addNodeProgramRings(result, *compiledPlan, nodesById, fmuNodeIds, label, list);
            // A program that settles gives other numbers on an engine from before it could, which refuses the file only when the file
            // says it needs that (checkRequiredFeatures): one that does not say so is run there, with other numbers, unsaid.
            const auto required = core.get_child_optional("requires");
            const bool said = required && std::any_of(required->begin(), required->end(),
                [](const auto& entry) { return entry.second.template get_value<std::string>() == "settlingNodePrograms"; });
            if (!said) {
                std::vector<NamedPart> names;
                std::string firstNode;
                for (const auto& node : compiledPlan->nodes) {
                    if (!node.nodeProvider || !node.nodeProvider->settles) continue;
                    const auto nodeId = std::to_string(node.nodeId);
                    if (firstNode.empty()) firstNode = nodeId;
                    const auto found = nodesById.find(nodeId);
                    names.push_back({"node", nodeId, found == nodesById.end() ? std::string("A node") : found->second.name});
                }
                if (!names.empty()) {
                    auto& issue = add(result, "requiresMissing", "warning", "The program of " + list(names) + " settles its values within the "
                        "step, but the file does not list \"settlingNodePrograms\" in its requires, so a Konjugate from before it was added would run "
                        "the file with other numbers instead of refusing it. Saving the model here adds it.", "node", firstNode, "numerics");
                    listArguments(issue.arguments, "nodes", names);
                }
            }
            // A ring solved at once (numerics.settleRings "solve") gives other numbers on an engine that sweeps it: the file says
            // "solvedSettlingRings" so one that does not know it refuses the file (v2.3.5 at the run; 1.x reads no requires and sweeps).
            const bool saysSolved = required && std::any_of(required->begin(), required->end(),
                [](const auto& entry) { return entry.second.template get_value<std::string>() == "solvedSettlingRings"; });
            if (!saysSolved) {
                std::vector<NamedPart> names;
                std::string firstNode;
                for (const auto& node : compiledPlan->nodes) {
                    if (!node.settleRingsSolve) continue;
                    const auto nodeId = std::to_string(node.nodeId);
                    if (firstNode.empty()) firstNode = nodeId;
                    const auto found = nodesById.find(nodeId);
                    names.push_back({"node", nodeId, found == nodesById.end() ? std::string("A node") : found->second.name});
                }
                if (!names.empty()) {
                    auto& issue = add(result, "requiresMissing", "warning", list(names) + " solve" + (names.size() == 1 ? "s" : "") + " its rings "
                        "of Updates at once, but the file does not list \"solvedSettlingRings\" in its requires, so a Konjugate from before it was "
                        "added would sweep them, with other numbers, instead of refusing the file. Saving the model here adds it.", "node", firstNode, "numerics");
                    listArguments(issue.arguments, "nodes", names);
                    issue.arguments.variant("solvedSettlingRings");
                }
            }
        } catch (const std::exception&) {
            // Reported above, or not this check's to report.
        }
    }
    result.valid = std::none_of(result.issues.begin(), result.issues.end(), [](const auto& item) { return item.severity == "error"; });
    if (result.valid) result.plan = std::move(compiledPlan);
    return result;
}


namespace {
bool isAsciiLetter(char character) { return (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z'); }
bool isAsciiDigit(char character) { return character >= '0' && character <= '9'; }

// At `at`, `opening` (as "\\begin{") then one or more name characters (letters, and '*' when `star`) then '}': where the name
// starts and ends (the '}' is at its end), or nothing.
// A name in braces after `opening`: letters, and `*` when `star`, or digits after the first letter when `digits`.
std::optional<std::pair<std::size_t, std::size_t>> bracedName(const std::string& text, std::size_t at, std::string_view opening, bool star,
                                                               bool digits = false) {
    if (text.compare(at, opening.size(), opening) != 0) return std::nullopt;
    const auto start = at + opening.size();
    auto end = start;
    while (end < text.size() &&
           (isAsciiLetter(text[end]) || (star && text[end] == '*') || (digits && end > start && text[end] >= '0' && text[end] <= '9'))) {
        ++end;
    }
    if (end == start || end >= text.size() || text[end] != '}') return std::nullopt;
    return std::pair{start, end};
}
}

std::vector<std::string> latexTextErrors(const std::string& latex, const std::set<std::string>& knownSymbols) {
    std::vector<std::string> errors;
    // Environments: \begin{name}, each one but cases.
    for (std::size_t at = 0; at < latex.size();) {
        if (const auto name = bracedName(latex, at, "\\begin{", true)) {
            const auto environment = latex.substr(name->first, name->second - name->first);
            if (environment != "cases") errors.push_back("Unsupported LaTeX environment: " + environment + ".");
            at = name->second + 1;
        } else {
            ++at;
        }
    }

    // \operatorname{Word} is standard LaTeX for an unfamiliar function name -- a common shape for AI-generated equations even when
    // the prompt is steered toward the shorter \max/\min form. Accept it when Word names a real operator (case-insensitively) and take
    // the whole construct out before the general command and identifier scans below, so neither "operatorname" nor the operator word
    // itself is flagged again by those broader, name-agnostic checks.
    // The names include the spellings the equation parser reads as an operation (src/equationModel.mjs): atan2 for Arctan2, and
    // asinh, arcsinh and arsinh alike for Arsinh, as MathLive writes the inverse hyperbolic functions this way.
    static const std::set<std::string> operatorNames = {
        "abs", "acosh", "arccos", "arccosh", "arcosh", "arcsin", "arcsinh", "arctan", "arctan2", "arctanh", "arsinh", "artanh", "asinh", "atan2",
        "atanh", "cos", "cosh", "exp", "ln", "log", "max", "min", "negate", "sin", "sinh", "sqrt", "tan", "tanh"};
    std::string withoutOperatorname;
    withoutOperatorname.reserve(latex.size());
    for (std::size_t at = 0; at < latex.size();) {
        // \operatorname{name}, or \operatorname{\mathrm{name}} as MathLive writes a function typed by its name (arsinh).
        auto name = bracedName(latex, at, "\\operatorname{", false, true);
        auto close = name ? name->second : 0;
        if (!name) {
            name = bracedName(latex, at, "\\operatorname{\\mathrm{", false, true);
            if (name && name->second + 1 < latex.size() && latex[name->second + 1] == '}') close = name->second + 1;
            else name.reset();
        }
        if (name) {
            const auto word = latex.substr(name->first, name->second - name->first);
            auto lower = word;
            std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            if (!operatorNames.contains(lower)) errors.push_back("\\operatorname{} does not name a supported function: " + word + ".");
            withoutOperatorname += ' ';
            at = close + 1;
        } else {
            withoutOperatorname += latex[at++];
        }
    }
    // Take out the cases environment's markers and \text{...} labels ("if", "otherwise") so their words are not scanned as commands or
    // symbols below.
    std::string withoutMarkup;
    withoutMarkup.reserve(withoutOperatorname.size());
    for (std::size_t at = 0; at < withoutOperatorname.size();) {
        auto marker = bracedName(withoutOperatorname, at, "\\begin{", true);
        if (!marker) marker = bracedName(withoutOperatorname, at, "\\end{", true);
        if (marker) {
            withoutMarkup += ' ';
            at = marker->second + 1;
            continue;
        }
        if (withoutOperatorname.compare(at, 6, "\\text{") == 0) {
            const auto close = withoutOperatorname.find('}', at + 6);
            if (close != std::string::npos) {
                withoutMarkup += ' ';
                at = close + 1;
                continue;
            }
        }
        withoutMarkup += withoutOperatorname[at++];
    }

    // Commands: a backslash and the letters after it. Each unsupported one is named, as often as it appears; then each is taken out,
    // its arguments left, so both plain symbols and symbols written \mathrm{symbol} are checked.
    static const std::set<std::string> supportedCommands = {
        "arccos", "arcsin", "arctan", "cdot", "cos", "cosh", "exp", "frac", "left", "ln", "log", "max", "min", "mathrm", "right", "sin",
        "sinh", "sqrt", "tan", "tanh",
        // cases conditions
        "ge", "geq", "gt", "land", "le", "leq", "lnot", "lor", "lt", "ne", "neg", "neq", "vee", "wedge"
    };
    std::string withoutCommands;
    withoutCommands.reserve(withoutMarkup.size());
    for (std::size_t at = 0; at < withoutMarkup.size();) {
        if (withoutMarkup[at] == '\\' && at + 1 < withoutMarkup.size() && isAsciiLetter(withoutMarkup[at + 1])) {
            auto end = at + 1;
            while (end < withoutMarkup.size() && isAsciiLetter(withoutMarkup[end])) ++end;
            const auto command = withoutMarkup.substr(at + 1, end - at - 1);
            if (!supportedCommands.contains(command)) errors.push_back("Unsupported LaTeX command: \\" + command + ".");
            withoutCommands += ' ';
            at = end;
        } else {
            withoutCommands += withoutMarkup[at++];
        }
    }

    // Identifiers: a letter, then letters and digits.
    std::set<std::string> unknownSymbols;
    for (std::size_t at = 0; at < withoutCommands.size();) {
        if (!isAsciiLetter(withoutCommands[at])) {
            ++at;
            continue;
        }
        auto end = at + 1;
        while (end < withoutCommands.size() && (isAsciiLetter(withoutCommands[end]) || isAsciiDigit(withoutCommands[end]))) ++end;
        auto symbol = withoutCommands.substr(at, end - at);
        if (!knownSymbols.contains(symbol)) unknownSymbols.insert(std::move(symbol));
        at = end;
    }
    for (const auto& symbol : unknownSymbols) errors.push_back("Unknown symbol: " + symbol + ".");
    return errors;
}

bool isEntityId(const std::string& text) {
    if (text.empty() || text.size() > 16 || text[0] < '1' || text[0] > '9') return false;
    return std::all_of(text.begin(), text.end(), isAsciiDigit);
}

bool isLowerCamelSymbol(const std::string& text) {
    if (text.empty() || text[0] < 'a' || text[0] > 'z') return false;
    return std::all_of(text.begin(), text.end(), [](char c) { return isAsciiLetter(c) || isAsciiDigit(c); });
}

bool isDefinitionSymbol(const std::string& text) {
    if (text.empty() || !isAsciiLetter(text[0])) return false;
    return std::all_of(text.begin(), text.end(), [](char c) { return isAsciiLetter(c) || isAsciiDigit(c) || c == '_'; });
}

void describeWholeModelStability(const WholeModelStabilityAssessment& assessment, const std::string& symbol, const IntegrationSettings& integration,
                                 const WholeModelStabilitySink& sink) {
    describeStability(assessment, symbol, integration, sink);
}

}
