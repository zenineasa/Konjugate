/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#include "executionPlan.hpp"
#include "instantSystem.hpp"
#include "conditionPlan.hpp"
#include "indexReduction.hpp"
#include "fittedParts.hpp"
#include <cstdio>
#include "computeClock.hpp"
#include "relationshipArrays.hpp"
#include "wholeModelIntegration.hpp"
#include "messageArguments.hpp"
#include "konjugate/integrators/resets.hpp"
#include <algorithm>
#include <cerrno>
#include <cstdlib>
#include <set>
#include <chrono>
#include <cmath>
#include <cstring>
#include <functional>
#include <numbers>
#include <numeric>
#include <span>
#include <sstream>
#include <stdexcept>
#include <tuple>
#include <unordered_map>
#include <unordered_set>

// The functions every step of every run goes through start on a cache line of their own, so code added elsewhere in the engine never moves
// their loops across fetch boundaries (a 1-2% change on a small model stepped millions of times, measured 2026-12-30).
#if defined(__GNUC__) || defined(__clang__)
#define KONJUGATE_HOT_PATH __attribute__((aligned(64)))
#else
#define KONJUGATE_HOT_PATH
#endif

namespace konjugate {
namespace {

std::string value(const boost::property_tree::ptree& tree, const std::string& key) {
    return tree.get<std::string>(key, "");
}

EntityId idValue(const boost::property_tree::ptree& tree, const std::string& key) {
    const auto text = tree.get<std::string>(key, "");
    std::size_t consumed = 0;
    const auto result = std::stoull(text, &consumed);
    if (!result || result > 9007199254740991ULL || consumed != text.size()) {
        throw std::runtime_error("Model ids must be positive safe integers.");
    }
    return result;
}

// Whether a leaf of an expression is a finite number, read whole and in range, without
// throwing: a model has many symbols for every number, and an exception for each is slow to compile.
bool readsAsFiniteNumber(const std::string& input, double& result) {
    if (input.empty()) return false;
    const char* begin = input.c_str();
    char* end = nullptr;
    errno = 0;
    const auto value = std::strtod(begin, &end);
    if (end == begin || end != begin + input.size() || errno == ERANGE || !std::isfinite(value)) return false;
    result = value;
    return true;
}

// -1, 0 or 1 by the sign of x; zero (of either sign) and NaN are returned as they are, so a NaN is not hidden.
double signOf(double x) { return x > 0 ? 1.0 : x < 0 ? -1.0 : x; }

ExpressionOperation operationFromName(const std::string& name) {
    if (name == "Add") return ExpressionOperation::add;
    if (name == "Multiply") return ExpressionOperation::multiply;
    if (name == "Negate") return ExpressionOperation::negate;
    if (name == "Divide") return ExpressionOperation::divide;
    if (name == "Power") return ExpressionOperation::power;
    if (name == "Sqrt") return ExpressionOperation::squareRoot;
    if (name == "Abs") return ExpressionOperation::absolute;
    if (name == "Exp") return ExpressionOperation::exponential;
    if (name == "Ln" || name == "Log") return ExpressionOperation::logarithm;
    if (name == "Sin") return ExpressionOperation::sine;
    if (name == "Cos") return ExpressionOperation::cosine;
    if (name == "Tan") return ExpressionOperation::tangent;
    if (name == "Arcsin") return ExpressionOperation::arcsine;
    if (name == "Arccos") return ExpressionOperation::arccosine;
    if (name == "Arctan") return ExpressionOperation::arctangent;
    if (name == "Arctan2") return ExpressionOperation::arctangent2;
    if (name == "Tanh") return ExpressionOperation::hyperbolicTangent;
    if (name == "Sinh") return ExpressionOperation::hyperbolicSine;
    if (name == "Cosh") return ExpressionOperation::hyperbolicCosine;
    if (name == "Arsinh") return ExpressionOperation::inverseHyperbolicSine;
    if (name == "Arcosh") return ExpressionOperation::inverseHyperbolicCosine;
    if (name == "Artanh") return ExpressionOperation::inverseHyperbolicTangent;
    if (name == "Sign") return ExpressionOperation::sign;
    if (name == "Floor") return ExpressionOperation::floor;
    if (name == "Ceil") return ExpressionOperation::ceiling;
    if (name == "Erf") return ExpressionOperation::errorFunction;
    if (name == "Min") return ExpressionOperation::minimum;
    if (name == "Max") return ExpressionOperation::maximum;
    if (name == "Which") return ExpressionOperation::conditional;
    if (name == "Less") return ExpressionOperation::less;
    if (name == "LessEqual") return ExpressionOperation::lessEqual;
    if (name == "Greater") return ExpressionOperation::greater;
    if (name == "GreaterEqual") return ExpressionOperation::greaterEqual;
    if (name == "Equal") return ExpressionOperation::equal;
    if (name == "NotEqual") return ExpressionOperation::notEqual;
    if (name == "And") return ExpressionOperation::logicalAnd;
    if (name == "Or") return ExpressionOperation::logicalOr;
    if (name == "Not") return ExpressionOperation::logicalNot;
    throw std::runtime_error("Unsupported executable operation: " + name + ".");
}

CompiledExpression compileExpression(const boost::property_tree::ptree& tree) {
    if (tree.empty()) {
        CompiledExpression expression;
        // "True"/"False" appear as bare symbols in MathJSON -- "True" is the otherwise branch of
        // a cases expression.
        if (tree.data() == "True" || tree.data() == "False") {
            expression.operation = ExpressionOperation::literal;
            expression.literal = tree.data() == "True" ? 1.0 : 0.0;
            return expression;
        }
        double number = 0;
        if (readsAsFiniteNumber(tree.data(), number)) {
            expression.operation = ExpressionOperation::literal;
            expression.literal = number;
        } else {
            expression.operation = ExpressionOperation::symbol;
            expression.symbol = tree.data();
        }
        return expression;
    }
    auto item = tree.begin();
    if (item == tree.end()) throw std::runtime_error("Expression array is empty.");
    const auto name = item->second.data();
    std::vector<CompiledExpression> arguments;
    for (++item; item != tree.end(); ++item) arguments.push_back(compileExpression(item->second));
    // The operations written in terms of others: each argument is still worked out once per use, in the order written.
    const auto node = [](ExpressionOperation operation, std::vector<CompiledExpression> operands) {
        CompiledExpression result;
        result.operation = operation;
        result.arguments = std::move(operands);
        return result;
    };
    const auto one = [] {
        CompiledExpression result;
        result.operation = ExpressionOperation::literal;
        result.literal = 1.0;
        return result;
    };
    const auto needs = [&](std::size_t count) {
        if (arguments.size() != count) throw std::runtime_error("Unsupported or malformed executable operation: " + name + ".");
    };
    if (name == "Sec") { needs(1); return node(ExpressionOperation::divide, {one(), node(ExpressionOperation::cosine, {arguments[0]})}); }
    if (name == "Csc") { needs(1); return node(ExpressionOperation::divide, {one(), node(ExpressionOperation::sine, {arguments[0]})}); }
    if (name == "Cot") {
        needs(1);
        return node(ExpressionOperation::divide, {node(ExpressionOperation::cosine, {arguments[0]}), node(ExpressionOperation::sine, {arguments[0]})});
    }
    // Log of one argument is the natural logarithm; of two, the logarithm of the first to the base of the second.
    if (name == "Log" && arguments.size() == 2) {
        return node(ExpressionOperation::divide, {node(ExpressionOperation::logarithm, {arguments[0]}), node(ExpressionOperation::logarithm, {arguments[1]})});
    }
    // Max and Min of more than two, from the left: max(max(a, b), c).
    if ((name == "Max" || name == "Min") && arguments.size() > 2) {
        const auto operation = name == "Max" ? ExpressionOperation::maximum : ExpressionOperation::minimum;
        auto result = node(operation, {arguments[0], arguments[1]});
        for (std::size_t index = 2; index < arguments.size(); ++index) result = node(operation, {std::move(result), arguments[index]});
        return result;
    }
    // An = or ≠ with its own tolerance: two sides and the tolerance, a number at least 0.
    if (name == "EqualWithin" || name == "NotEqualWithin") {
        needs(3);
        const auto& tolerance = arguments[2];
        if (tolerance.operation != ExpressionOperation::literal || !std::isfinite(tolerance.literal) || tolerance.literal < 0) {
            throw std::runtime_error("The tolerance of an equality must be a number of at least 0.");
        }
        auto result = node(name == "EqualWithin" ? ExpressionOperation::equal : ExpressionOperation::notEqual, {arguments[0], arguments[1]});
        result.literal = tolerance.literal;
        return result;
    }
    CompiledExpression expression;
    expression.operation = operationFromName(name);
    if (expression.operation == ExpressionOperation::equal || expression.operation == ExpressionOperation::notEqual) expression.literal = defaultEqualityTolerance;
    expression.arguments = std::move(arguments);
    return expression;
}

std::vector<CompiledBinding> compileBindings(const boost::property_tree::ptree& bindings,
                                             EntityId outputNodeId,
                                             bool sourceTerm,
                                             const std::unordered_map<EntityId, std::size_t>& stateIndexes,
                                             const std::unordered_map<EntityId, std::size_t>& localStateIndexes,
                                             const std::string& identifierField = "symbol") {
    std::vector<CompiledBinding> result;
    for (const auto& bindingItem : bindings) {
        const auto& binding = bindingItem.second;
        CompiledBinding compiled;
        compiled.symbol = value(binding, identifierField);
        if (value(binding, "kind") == "parameter") {
            compiled.source = BindingSource::parameter;
            compiled.valueId = idValue(binding, "parameterId");
        } else if (value(binding, "kind") == "time") {
            compiled.source = BindingSource::simulationTime;
        } else {
            compiled.valueId = idValue(binding, "stateId");
            compiled.source = sourceTerm || idValue(binding, "nodeId") == outputNodeId
                ? BindingSource::localState : BindingSource::synchronizationSnapshot;
            compiled.valueIndex = compiled.source == BindingSource::localState
                ? localStateIndexes.at(compiled.valueId) : stateIndexes.at(compiled.valueId);
        }
        result.push_back(std::move(compiled));
    }
    return result;
}

// Project-level shared parameters (top-level "sharedParameters"), keyed by id. A relationship or
// source-term parameter carrying `sharedParameterId` takes its value and live/constant mode from
// the shared definition, and is controlled by the shared id, so one edit or one live control
// value drives every linked parameter. The linked parameter's own value and mode are left in the
// file only so an unlinked copy would still make sense; they are ignored here.
using SharedParameters = std::unordered_map<EntityId, const boost::property_tree::ptree*>;

SharedParameters collectSharedParameters(const boost::property_tree::ptree& document) {
    SharedParameters shared;
    if (const auto entries = document.get_child_optional("sharedParameters")) {
        for (const auto& entry : *entries) shared.emplace(idValue(entry.second, "id"), &entry.second);
    }
    return shared;
}

// A shared parameter's stored schedule ("schedule": { "interpolation": "linear" | "hold",
// "samples": [[time, value], ...] }), or null when it has none. Samples must be finite with strictly
// increasing times; modelValidator.cpp reports the same rules as validation errors.
std::shared_ptr<const ParameterSchedule> compileStoredSchedule(const boost::property_tree::ptree& definition) {
    const auto stored = definition.get_child_optional("schedule");
    if (!stored) return nullptr;
    auto schedule = std::make_shared<ParameterSchedule>();
    schedule->parameterId = idValue(definition, "id");
    schedule->mode = ParameterSchedule::Mode::piecewise;
    // Stored schedules govern from the very beginning, beneath every recorded intervention.
    schedule->startTime = -std::numeric_limits<double>::infinity();
    const auto interpolation = stored->get<std::string>("interpolation", "linear");
    if (interpolation != "linear" && interpolation != "hold") throw std::runtime_error("A parameter schedule's interpolation must be linear or hold.");
    schedule->hold = interpolation == "hold";
    if (const auto samples = stored->get_child_optional("samples")) {
        for (const auto& sampleItem : *samples) {
            std::vector<double> pair;
            for (const auto& component : sampleItem.second) pair.push_back(component.second.get_value<double>());
            if (pair.size() != 2 || !std::isfinite(pair[0]) || !std::isfinite(pair[1])) {
                throw std::runtime_error("A parameter schedule sample must be a pair of finite numbers [time, value].");
            }
            if (!schedule->samples.empty() && !(pair[0] > schedule->samples.back().first)) {
                throw std::runtime_error("A parameter schedule's sample times must be strictly increasing.");
            }
            schedule->samples.emplace_back(pair[0], pair[1]);
        }
    }
    if (schedule->samples.empty()) throw std::runtime_error("A parameter schedule needs at least one sample.");
    return schedule;
}

CompiledParameter compileParameter(const boost::property_tree::ptree& parameter, const SharedParameters& shared,
                                   std::unordered_map<EntityId, std::shared_ptr<const ParameterSchedule>>& schedules) {
    const auto id = idValue(parameter, "id");
    if (parameter.get_child_optional("sharedParameterId")) {
        const auto sharedId = idValue(parameter, "sharedParameterId");
        const auto found = shared.find(sharedId);
        if (found == shared.end()) throw std::runtime_error("A parameter links to a shared parameter that does not exist.");
        const auto& definition = *found->second;
        auto cached = schedules.find(sharedId);
        if (cached == schedules.end()) cached = schedules.emplace(sharedId, compileStoredSchedule(definition)).first;
        CompiledParameter compiled{id, definition.get<double>("value", 0), value(definition, "mode") == "live", sharedId};
        compiled.schedule = cached->second;
        return compiled;
    }
    return {id, parameter.get<double>("value", 0), value(parameter, "mode") == "live", id};
}

void bindExpressionSymbols(CompiledExpression& expression, const std::vector<CompiledBinding>& bindings) {
    if (expression.operation == ExpressionOperation::symbol) {
        const auto found = std::find_if(bindings.begin(), bindings.end(), [&](const auto& binding) {
            return binding.symbol == expression.symbol;
        });
        if (found == bindings.end()) throw std::runtime_error("Unknown executable symbol: " + expression.symbol + ".");
        expression.symbolIndex = static_cast<std::size_t>(std::distance(bindings.begin(), found));
    }
    for (auto& argument : expression.arguments) bindExpressionSymbols(argument, bindings);
}

// Binds an expression's symbols against the names seen so far (an algebraic relationship's bindings, then the
// definitions before it), each at its first place, by a hash, so a relationship with many definitions binds in linear
// time.
void bindExpressionNames(CompiledExpression& expression, const std::unordered_map<std::string, std::size_t>& names) {
    if (expression.operation == ExpressionOperation::symbol) {
        const auto found = names.find(expression.symbol);
        if (found == names.end()) throw std::runtime_error("Unknown executable symbol: " + expression.symbol + ".");
        expression.symbolIndex = found->second;
    }
    for (auto& argument : expression.arguments) bindExpressionNames(argument, names);
}

void collectSymbolIndexes(const CompiledExpression& expression, std::set<std::size_t>& indexes) {
    if (expression.operation == ExpressionOperation::symbol) indexes.insert(expression.symbolIndex);
    for (const auto& argument : expression.arguments) collectSymbolIndexes(argument, indexes);
}

// The symbols an expression reads whatever its choices take: a choice's (Which's) first condition is always worked
// out, its values and later conditions only when reached.
void collectUnconditionalSymbolIndexes(const CompiledExpression& expression, std::set<std::size_t>& indexes) {
    if (expression.operation == ExpressionOperation::symbol) indexes.insert(expression.symbolIndex);
    if (expression.operation == ExpressionOperation::conditional) {
        if (!expression.arguments.empty()) collectUnconditionalSymbolIndexes(expression.arguments.front(), indexes);
        return;
    }
    for (const auto& argument : expression.arguments) collectUnconditionalSymbolIndexes(argument, indexes);
}

bool expressionReadsSymbol(const CompiledExpression& expression, std::size_t symbolIndex) {
    if (expression.operation == ExpressionOperation::symbol && expression.symbolIndex == symbolIndex) return true;
    return std::any_of(expression.arguments.begin(), expression.arguments.end(), [&](const auto& argument) {
        return expressionReadsSymbol(argument, symbolIndex);
    });
}

// The local states a task reads: every one a provider binds, but only those an equation uses (the
// node editor binds all of a node's states to each source term, used or not).
std::vector<EntityId> localStatesRead(const ContributionTask& task) {
    std::vector<EntityId> stateIds;
    for (std::size_t index = 0; index < task.bindings.size(); ++index) {
        const auto& binding = task.bindings[index];
        if (binding.source != BindingSource::localState) continue;
        if (task.implementation == ContributionImplementation::equation && !expressionReadsSymbol(task.expression, index)) continue;
        stateIds.push_back(binding.valueId);
    }
    return stateIds;
}

namespace {

// A program's source as its provider is built from (providerRuntime.cpp): a plugin's resolved entry file by its path (`sourceIsEntryPath`,
// which only the app's plugin resolver sets: src/pluginResolver.mjs), every other source as its text. The provider reads a one-line source
// naming a file as that file, so a one-line text is given a line end of its own, which changes no program, and is never taken for a path.
std::string programSource(const boost::property_tree::ptree& implementation) {
    auto source = implementation.get<std::string>("source", "");
    if (implementation.get<bool>("sourceIsEntryPath", false)) return source;
    if (!source.empty() && source.find('\n') == std::string::npos) source += '\n';
    return source;
}

bool isJsonNumberLiteral(const std::string& text) {
    std::size_t at = 0;
    const auto digits = [&] { const auto from = at; while (at < text.size() && text[at] >= '0' && text[at] <= '9') ++at; return at > from; };
    if (at < text.size() && text[at] == '-') ++at;
    if (at < text.size() && text[at] == '0') ++at;
    else if (!digits()) return false;
    if (at < text.size() && text[at] == '.') { ++at; if (!digits()) return false; }
    if (at < text.size() && (text[at] == 'e' || text[at] == 'E')) {
        ++at;
        if (at < text.size() && (text[at] == '+' || text[at] == '-')) ++at;
        if (!digits()) return false;
    }
    return at == text.size();
}

void appendJsonText(std::string& out, const std::string& text) {
    out += '"';
    for (const char character : text) {
        switch (character) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(character) < 0x20) {
                    constexpr const char* hex = "0123456789abcdef";
                    out += "\\u00";
                    out += hex[(static_cast<unsigned char>(character) >> 4) & 0xF];
                    out += hex[static_cast<unsigned char>(character) & 0xF];
                } else {
                    out += character;
                }
        }
    }
    out += '"';
}

} // namespace
} // namespace

std::string nodeProgramSettingsJson(const boost::property_tree::ptree& implementation) {
    const auto settings = implementation.get_child_optional("settings");
    if (!settings || (settings->empty() && settings->data().empty())) return {};
    if (!settings->data().empty()) throw std::runtime_error("A node program's settings must be an object of names and values.");
    // `textSettings`: the settings to give as text however they read (a plugin's, declared as text: src/pluginResolver.mjs). Every other
    // value is guessed from how it reads, the JSON's own types being lost in the tree.
    std::set<std::string> asText;
    if (const auto listed = implementation.get_child_optional("textSettings")) {
        for (const auto& [unused, key] : *listed) asText.insert(key.data());
    }
    std::string json = "{";
    bool first = true;
    for (const auto& [name, entry] : *settings) {
        if (name.empty()) throw std::runtime_error("A node program's settings must be an object of names and values.");
        if (!entry.empty()) throw std::runtime_error("A node program's setting " + name + " must be text, a number or true or false.");
        if (!first) json += ',';
        first = false;
        appendJsonText(json, name);
        json += ':';
        const auto& text = entry.data();
        if (!asText.contains(name) && (text == "true" || text == "false" || isJsonNumberLiteral(text))) json += text;
        else appendJsonText(json, text);
    }
    json += '}';
    return json;
}

namespace {

std::string programProcessKeyPrefix(ContributionImplementation implementation, std::uint32_t version) {
    const bool python = implementation == ContributionImplementation::pythonProvider;
    if (version == 2) return python ? "py2:" : "cpp2:";
    return python ? "py:" : "cpp:";
}

void bindTask(ContributionTask& task) {
    for (auto& binding : task.bindings) {
        if (binding.source != BindingSource::parameter) continue;
        const auto found = std::find_if(task.parameters.begin(), task.parameters.end(), [&](const auto& parameter) {
            return parameter.id == binding.valueId;
        });
        if (found == task.parameters.end()) throw std::runtime_error("An executable parameter binding is unresolved.");
        binding.parameterIndex = static_cast<std::size_t>(std::distance(task.parameters.begin(), found));
    }
    if (task.implementation == ContributionImplementation::equation) bindExpressionSymbols(task.expression, task.bindings);
    else task.providerProcessKeyCache = programProcessKeyPrefix(task.implementation, task.programVersion) + task.providerSource;
}

// What the engine knows of a model to describe and check version 2 programs: every node's name, every state's unit and every
// parameter's (a shared parameter's for one linked to it).
struct ProgramContext {
    std::unordered_map<EntityId, std::string> nodeNames;
    std::unordered_map<EntityId, std::string> stateUnits;
    std::unordered_map<EntityId, std::string> parameterUnits;
    std::unordered_map<EntityId, std::string> stateLabels;
    std::unordered_map<EntityId, std::string> parameterLabels;
    // A relationship array's members' parameters, without a member made or an entry per member: every member's parameter k is its
    // definition's "member+k", with that one's unit and label, so a member's id (first + step · index) and whether it is there say it.
    struct ArrayParameters {
        EntityId first = 0;
        EntityId step = 0;
        std::vector<char> present;
        // The offset k, unit and label of each of the definition's parameters.
        std::vector<std::tuple<EntityId, std::string, std::string>> parameters;
    };
    std::vector<ArrayParameters> arrays;

    // The unit (or label) of parameter `id` when it is an array member's, else nullptr. Later arrays first, as each array's members were
    // written over what came before them.
    const std::string* arrayParameter(EntityId id, bool label) const {
        for (auto array = arrays.rbegin(); array != arrays.rend(); ++array) {
            if (!array->step || id <= array->first) continue;
            for (const auto& [offset, unit, name] : array->parameters) {
                if (id < array->first + offset) continue;
                const auto from = id - offset - array->first;
                if (from % array->step) continue;
                const auto index = from / array->step;
                if (index < array->present.size() && array->present[index]) return label ? &name : &unit;
            }
        }
        return nullptr;
    }
};

ProgramContext scanProgramContext(const ModelSource& source) {
    ProgramContext context;
    std::unordered_map<EntityId, std::string> sharedUnits;
    const auto& core = source.core();
    if (const auto shared = core.get_child_optional("sharedParameters")) {
        for (const auto& item : *shared) sharedUnits[idValue(item.second, "id")] = value(item.second, "unit");
    }
    const auto parameterUnit = [&](const boost::property_tree::ptree& parameter) {
        const auto linked = parameter.get_optional<EntityId>("sharedParameterId");
        if (linked && sharedUnits.contains(*linked)) return sharedUnits.at(*linked);
        return value(parameter, "unit");
    };
    for (const auto& [id, unit] : sharedUnits) context.parameterUnits[id] = unit;
    const auto parameterLabel = [](const boost::property_tree::ptree& parameter) {
        const auto name = value(parameter, "name");
        return "the parameter " + (name.empty() ? value(parameter, "symbol") : name);
    };
    if (const auto shared = core.get_child_optional("sharedParameters")) {
        for (const auto& item : *shared) context.parameterLabels[idValue(item.second, "id")] = parameterLabel(item.second);
    }
    source.forEachNode([&](const boost::property_tree::ptree& node) {
        context.nodeNames[idValue(node, "id")] = value(node, "name");
        if (const auto states = node.get_child_optional("states")) for (const auto& state : *states) {
            const auto stateId = idValue(state.second, "id");
            context.stateUnits[stateId] = value(state.second, "unit");
            const auto symbol = value(state.second, "symbol");
            context.stateLabels[stateId] = value(node, "name") + "." + (symbol.empty() ? value(state.second, "name") : symbol);
        }
        if (const auto terms = node.get_child_optional("sourceTerms")) for (const auto& term : *terms) {
            if (const auto parameters = term.second.get_child_optional("parameters")) {
                for (const auto& parameter : *parameters) {
                    context.parameterUnits[idValue(parameter.second, "id")] = parameterUnit(parameter.second);
                    context.parameterLabels[idValue(parameter.second, "id")] = parameterLabel(parameter.second);
                }
            }
        }
    });
    const auto relationshipParameters = [&](const boost::property_tree::ptree& edge) {
        if (const auto parameters = edge.get_child_optional("parameters")) {
            for (const auto& parameter : *parameters) {
                context.parameterUnits[idValue(parameter.second, "id")] = parameterUnit(parameter.second);
                context.parameterLabels[idValue(parameter.second, "id")] = parameterLabel(parameter.second);
            }
        }
    };
    source.forEachEdge([&](const boost::property_tree::ptree& edge) {
        if (!isSentinelRelationship(edge)) relationshipParameters(edge);
    });
    // An array of a uniform definition with arithmetic ids: its members' parameters said by the definition's (ProgramContext::arrays);
    // any other array's members made, each, as before.
    std::vector<bool> whole;
    forEachArrayMemberLazily(source, [&](const ArrayMemberSlot& slot, const std::function<const boost::property_tree::ptree&()>& made) {
        const auto& record = *slot.record;
        if (slot.array >= whole.size()) {
            whole.resize(slot.array + 1, true);
            context.arrays.resize(slot.array + 1);
            auto& array = context.arrays[slot.array];
            const auto definition = record.get_child_optional("definition");
            bool arithmetic = definition && definitionIsUniform(*definition) && !record.get_child_optional("memberIds.list");
            if (arithmetic) {
                array.first = record.get<EntityId>("memberIds.first", 0);
                array.step = record.get<EntityId>("memberIds.step", 0);
                if (const auto parameters = definition->get_child_optional("parameters")) for (const auto& [unusedKey, parameter] : *parameters) {
                    const auto id = value(parameter, "id");
                    EntityId offset = 0;
                    if (id.rfind("member+", 0) == 0 && id.size() > 7 && id.size() <= 23 && id.find_first_not_of("0123456789", 7) == std::string::npos) {
                        offset = std::stoull(id.substr(7));
                    }
                    if (!offset || offset >= array.step) arithmetic = false;
                    array.parameters.emplace_back(offset, parameterUnit(parameter), parameterLabel(parameter));
                }
                arithmetic = arithmetic && array.step;
            }
            if (arithmetic) {
                array.present.assign(relationshipArrayMemberCount(record), 0);
                whole[slot.array] = false;
            } else {
                array = ProgramContext::ArrayParameters{};
            }
        }
        if (whole[slot.array]) relationshipParameters(made());
        else if (slot.index < context.arrays[slot.array].present.size()) context.arrays[slot.array].present[slot.index] = 1;
    });
    return context;
}

// A program's SDK version from its implementation: absent or 1 is version 1; 2 is version 2; any other is refused by name.
std::uint32_t programVersionOf(const boost::property_tree::ptree& implementation) {
    const auto text = value(implementation, "providerApiVersion");
    if (text.empty() || text == "1") return 1;
    if (text == "2") return 2;
    throw std::runtime_error("This program is written for version " + text + " of the program SDK, which this Konjugate does not have; update Konjugate.");
}

// The units a version 2 program's bindings are measured in.
void bindProgramUnits(std::vector<CompiledBinding>& bindings, const ProgramContext& context) {
    for (auto& binding : bindings) {
        const auto lookup = [&](const std::unordered_map<EntityId, std::string>& map) {
            const auto found = map.find(binding.valueId);
            return found != map.end() ? found->second : std::string();
        };
        if (binding.source == BindingSource::simulationTime) {
            binding.unit = "s";
            binding.label = "the time";
        } else if (binding.source == BindingSource::parameter) {
            const auto* unit = context.arrayParameter(binding.valueId, false);
            const auto* label = context.arrayParameter(binding.valueId, true);
            binding.unit = unit ? *unit : lookup(context.parameterUnits);
            binding.label = label ? *label : lookup(context.parameterLabels);
        } else {
            binding.unit = lookup(context.stateUnits);
            binding.label = lookup(context.stateLabels);
        }
    }
}

// An expression's value, each symbol's from `read`: the symbols' values as they stand, or an algebraic relationship's
// with each definition worked out when first read.
template <typename Read>
double evaluateWith(const CompiledExpression& expression, Read& read) {
    const auto& arguments = expression.arguments;
    const auto argument = [&](std::size_t index) {
        if (index >= arguments.size()) throw std::runtime_error("Executable expression has too few arguments.");
        return evaluateWith(arguments[index], read);
    };
    switch (expression.operation) {
        case ExpressionOperation::literal: return expression.literal;
        case ExpressionOperation::symbol: return read(expression.symbolIndex);
        case ExpressionOperation::add: {
            double result = 0;
            for (const auto& item : arguments) result += evaluateWith(item, read);
            return result;
        }
        case ExpressionOperation::multiply: {
            double result = 1;
            for (const auto& item : arguments) result *= evaluateWith(item, read);
            return result;
        }
        case ExpressionOperation::negate: return -argument(0);
        case ExpressionOperation::divide: return argument(0) / argument(1);
        case ExpressionOperation::power: return std::pow(argument(0), argument(1));
        case ExpressionOperation::squareRoot: return std::sqrt(argument(0));
        case ExpressionOperation::absolute: return std::abs(argument(0));
        case ExpressionOperation::exponential: return std::exp(argument(0));
        case ExpressionOperation::logarithm: return std::log(argument(0));
        case ExpressionOperation::sine: return std::sin(argument(0));
        case ExpressionOperation::cosine: return std::cos(argument(0));
        case ExpressionOperation::tangent: return std::tan(argument(0));
        case ExpressionOperation::arcsine: return std::asin(argument(0));
        case ExpressionOperation::arccosine: return std::acos(argument(0));
        case ExpressionOperation::arctangent: return std::atan(argument(0));
        case ExpressionOperation::arctangent2: return std::atan2(argument(0), argument(1));
        case ExpressionOperation::hyperbolicTangent: return std::tanh(argument(0));
        case ExpressionOperation::hyperbolicSine: return std::sinh(argument(0));
        case ExpressionOperation::hyperbolicCosine: return std::cosh(argument(0));
        case ExpressionOperation::inverseHyperbolicSine: return std::asinh(argument(0));
        case ExpressionOperation::inverseHyperbolicCosine: return std::acosh(argument(0));
        case ExpressionOperation::inverseHyperbolicTangent: return std::atanh(argument(0));
        case ExpressionOperation::sign: return signOf(argument(0));
        case ExpressionOperation::floor: return std::floor(argument(0));
        case ExpressionOperation::ceiling: return std::ceil(argument(0));
        case ExpressionOperation::errorFunction: return std::erf(argument(0));
        case ExpressionOperation::minimum: return std::min(argument(0), argument(1));
        case ExpressionOperation::maximum: return std::max(argument(0), argument(1));
        case ExpressionOperation::conditional: {
            // (condition, value) pairs, first true condition wins; only the chosen value is
            // evaluated. The validator requires a final "True" (otherwise) branch.
            for (std::size_t index = 0; index + 1 < arguments.size(); index += 2) {
                if (evaluateWith(arguments[index], read) != 0.0) return evaluateWith(arguments[index + 1], read);
            }
            throw std::runtime_error("No branch of a cases expression matched.");
        }
        case ExpressionOperation::less:
        case ExpressionOperation::lessEqual:
        case ExpressionOperation::greater:
        case ExpressionOperation::greaterEqual:
        case ExpressionOperation::equal:
        case ExpressionOperation::notEqual: {
            // Chained, as MathJSON writes 0 < x < 1: every adjacent pair must hold.
            if (arguments.size() < 2) throw std::runtime_error("Executable expression has too few arguments.");
            double left = evaluateWith(arguments[0], read);
            for (std::size_t index = 1; index < arguments.size(); ++index) {
                const double right = evaluateWith(arguments[index], read);
                bool holds = false;
                switch (expression.operation) {
                    case ExpressionOperation::less: holds = left < right; break;
                    case ExpressionOperation::lessEqual: holds = left <= right; break;
                    case ExpressionOperation::greater: holds = left > right; break;
                    case ExpressionOperation::greaterEqual: holds = left >= right; break;
                    case ExpressionOperation::equal: holds = equalWithin(left, right, expression.literal); break;
                    default: holds = !equalWithin(left, right, expression.literal); break;
                }
                if (!holds) return 0.0;
                left = right;
            }
            return 1.0;
        }
        case ExpressionOperation::logicalAnd: {
            for (const auto& item : arguments) if (evaluateWith(item, read) == 0.0) return 0.0;
            return 1.0;
        }
        case ExpressionOperation::logicalOr: {
            for (const auto& item : arguments) if (evaluateWith(item, read) != 0.0) return 1.0;
            return 0.0;
        }
        case ExpressionOperation::logicalNot: return argument(0) == 0.0 ? 1.0 : 0.0;
    }
    throw std::runtime_error("Executable expression operation is invalid.");
}

// Why a fail instruction throws: its index.
constexpr const char* programFailures[] = {
    "Executable expression has too few arguments.",
    "No branch of a cases expression matched.",
    "Executable expression operation is invalid.",
    "Executable symbol binding is invalid."
};

// Writes an expression's program: each operation after its arguments, in the order the tree walks them. A sum starts
// from 0 and a product from 1, adding or multiplying each argument in turn as the walk does, so even a sum of one
// negative zero comes out the same. An operation short of arguments fails only if reached, as in the tree.
struct ProgramWriter {
    ExpressionProgram& program;
    std::size_t depth = 0;

    std::size_t add(InstructionCode code, int effect, std::uint32_t index = 0, double value = 0) {
        program.instructions.push_back({code, index, value});
        depth = static_cast<std::size_t>(static_cast<std::ptrdiff_t>(depth) + effect);
        program.depth = std::max(program.depth, depth);
        return program.instructions.size() - 1;
    }
    // Points the jump at `jump` to the next instruction written.
    void land(std::size_t jump) {
        if (program.instructions.size() > std::numeric_limits<std::uint32_t>::max()) throw std::runtime_error("An expression is too long to compile.");
        program.instructions[jump].index = static_cast<std::uint32_t>(program.instructions.size());
    }
    bool has(const CompiledExpression& expression, std::size_t count) {
        if (expression.arguments.size() >= count) return true;
        add(InstructionCode::fail, 1, 0);
        return false;
    }
    void unary(const CompiledExpression& expression, InstructionCode code) {
        if (!has(expression, 1)) return;
        write(expression.arguments[0]);
        add(code, 0);
    }
    void binary(const CompiledExpression& expression, InstructionCode code) {
        if (!has(expression, 2)) return;
        write(expression.arguments[0]);
        write(expression.arguments[1]);
        add(code, -1);
    }

    void write(const CompiledExpression& expression) {
        const auto& arguments = expression.arguments;
        const auto base = depth;
        switch (expression.operation) {
            case ExpressionOperation::literal: add(InstructionCode::literal, 1, 0, expression.literal); return;
            case ExpressionOperation::symbol:
                if (expression.symbolIndex > std::numeric_limits<std::uint32_t>::max()) add(InstructionCode::fail, 1, 3);
                else add(InstructionCode::symbol, 1, static_cast<std::uint32_t>(expression.symbolIndex));
                return;
            case ExpressionOperation::add:
            case ExpressionOperation::multiply: {
                const bool sum = expression.operation == ExpressionOperation::add;
                add(InstructionCode::literal, 1, 0, sum ? 0.0 : 1.0);
                for (const auto& item : arguments) {
                    write(item);
                    add(sum ? InstructionCode::add : InstructionCode::multiply, -1);
                }
                return;
            }
            case ExpressionOperation::negate: unary(expression, InstructionCode::negate); return;
            case ExpressionOperation::divide: binary(expression, InstructionCode::divide); return;
            case ExpressionOperation::power: binary(expression, InstructionCode::power); return;
            case ExpressionOperation::squareRoot: unary(expression, InstructionCode::squareRoot); return;
            case ExpressionOperation::absolute: unary(expression, InstructionCode::absolute); return;
            case ExpressionOperation::exponential: unary(expression, InstructionCode::exponential); return;
            case ExpressionOperation::logarithm: unary(expression, InstructionCode::logarithm); return;
            case ExpressionOperation::sine: unary(expression, InstructionCode::sine); return;
            case ExpressionOperation::cosine: unary(expression, InstructionCode::cosine); return;
            case ExpressionOperation::tangent: unary(expression, InstructionCode::tangent); return;
            case ExpressionOperation::arcsine: unary(expression, InstructionCode::arcsine); return;
            case ExpressionOperation::arccosine: unary(expression, InstructionCode::arccosine); return;
            case ExpressionOperation::arctangent: unary(expression, InstructionCode::arctangent); return;
            case ExpressionOperation::arctangent2: binary(expression, InstructionCode::arctangent2); return;
            case ExpressionOperation::hyperbolicTangent: unary(expression, InstructionCode::hyperbolicTangent); return;
            case ExpressionOperation::hyperbolicSine: unary(expression, InstructionCode::hyperbolicSine); return;
            case ExpressionOperation::hyperbolicCosine: unary(expression, InstructionCode::hyperbolicCosine); return;
            case ExpressionOperation::inverseHyperbolicSine: unary(expression, InstructionCode::inverseHyperbolicSine); return;
            case ExpressionOperation::inverseHyperbolicCosine: unary(expression, InstructionCode::inverseHyperbolicCosine); return;
            case ExpressionOperation::inverseHyperbolicTangent: unary(expression, InstructionCode::inverseHyperbolicTangent); return;
            case ExpressionOperation::sign: unary(expression, InstructionCode::sign); return;
            case ExpressionOperation::floor: unary(expression, InstructionCode::floor); return;
            case ExpressionOperation::ceiling: unary(expression, InstructionCode::ceiling); return;
            case ExpressionOperation::errorFunction: unary(expression, InstructionCode::errorFunction); return;
            case ExpressionOperation::minimum: binary(expression, InstructionCode::minimum); return;
            case ExpressionOperation::maximum: binary(expression, InstructionCode::maximum); return;
            case ExpressionOperation::conditional: {
                // Each condition, then its value if it holds; past the last pair, no branch matched.
                std::vector<std::size_t> ends;
                for (std::size_t index = 0; index + 1 < arguments.size(); index += 2) {
                    write(arguments[index]);
                    const auto skip = add(InstructionCode::jumpIfZero, -1);
                    write(arguments[index + 1]);
                    ends.push_back(add(InstructionCode::jump, 0));
                    depth = base;
                    land(skip);
                }
                add(InstructionCode::fail, 1, 1);
                for (const auto end : ends) land(end);
                depth = base + 1;
                return;
            }
            case ExpressionOperation::less:
            case ExpressionOperation::lessEqual:
            case ExpressionOperation::greater:
            case ExpressionOperation::greaterEqual:
            case ExpressionOperation::equal:
            case ExpressionOperation::notEqual: {
                if (!has(expression, 2)) return;
                // Each pair in turn, going on from its right; the first that fails settles the chain.
                const auto comparison = static_cast<std::uint32_t>(static_cast<int>(expression.operation) - static_cast<int>(ExpressionOperation::less));
                std::vector<std::size_t> fails;
                write(arguments[0]);
                for (std::size_t index = 1; index < arguments.size(); ++index) {
                    write(arguments[index]);
                    add(InstructionCode::compare, 0, comparison, expression.literal);
                    fails.push_back(add(InstructionCode::jumpIfZero, -1));
                }
                add(InstructionCode::pop, -1);
                add(InstructionCode::literal, 1, 0, 1.0);
                const auto end = add(InstructionCode::jump, 0);
                depth = base + 1;
                for (const auto fail : fails) land(fail);
                add(InstructionCode::pop, -1);
                add(InstructionCode::literal, 1, 0, 0.0);
                land(end);
                return;
            }
            case ExpressionOperation::logicalAnd:
            case ExpressionOperation::logicalOr: {
                // The first argument false (for And) or true (for Or) settles it.
                const bool all = expression.operation == ExpressionOperation::logicalAnd;
                std::vector<std::size_t> settled;
                for (const auto& item : arguments) {
                    write(item);
                    settled.push_back(add(all ? InstructionCode::jumpIfZero : InstructionCode::jumpIfNonzero, -1));
                }
                add(InstructionCode::literal, 1, 0, all ? 1.0 : 0.0);
                const auto end = add(InstructionCode::jump, 0);
                depth = base;
                for (const auto jump : settled) land(jump);
                add(InstructionCode::literal, 1, 0, all ? 0.0 : 1.0);
                land(end);
                return;
            }
            case ExpressionOperation::logicalNot: unary(expression, InstructionCode::logicalNot); return;
        }
        add(InstructionCode::fail, 1, 2);
    }
};

ExpressionProgram expressionProgram(const CompiledExpression& expression) {
    ExpressionProgram program;
    ProgramWriter writer{program};
    writer.write(expression);
    return program;
}

// An algebraic relationship's expression as a program reading each symbol as what it is: a state from the states as they
// stand, a parameter or the time as resolved for the instant, a definition worked out when first read.
ExpressionProgram relationshipProgram(const CompiledExpression& expression, const AlgebraicRelationship& relationship) {
    auto program = expressionProgram(expression);
    const auto bindingCount = relationship.bindings.size();
    for (auto& instruction : program.instructions) {
        if (instruction.code != InstructionCode::symbol) continue;
        const std::size_t index = instruction.index;
        if (index >= bindingCount + relationship.definitions.size()) {
            instruction = {InstructionCode::fail, 3, 0};
        } else if (index >= bindingCount) {
            instruction = {InstructionCode::definition, static_cast<std::uint32_t>(index - bindingCount), 0};
        } else if (relationship.stateReads[index] == std::numeric_limits<std::size_t>::max()) {
            instruction = {InstructionCode::resolved, instruction.index, 0};
        } else if (relationship.stateReads[index] <= std::numeric_limits<std::uint32_t>::max()) {
            instruction = {InstructionCode::state, static_cast<std::uint32_t>(relationship.stateReads[index]), 0};
        }
    }
    return program;
}

// Runs a program, each symbol's value from `read`. Reading a symbol may run other programs (an algebraic relationship's
// definitions, worked out when first read): each run keeps its own stack.
template <typename Read>
double runInstructions(const ExpressionInstruction* instructions, std::size_t count, std::size_t depth, Read& read) {
    constexpr std::size_t onFrame = 64;
    double frame[onFrame];
    std::vector<double> large;
    double* stack = frame;
    if (depth > onFrame) {
        large.resize(depth);
        stack = large.data();
    }
    std::size_t top = 0;
    for (std::size_t at = 0; at < count; ++at) {
        const auto& instruction = instructions[at];
        switch (instruction.code) {
            case InstructionCode::literal: stack[top++] = instruction.value; break;
            case InstructionCode::symbol: { const double value = read(instruction.index); stack[top++] = value; break; }
            case InstructionCode::state:
            case InstructionCode::resolved:
            case InstructionCode::definition:
                if constexpr (requires { read.definition(std::size_t{}); }) {
                    double value = 0;
                    if (instruction.code == InstructionCode::state) value = read.state(instruction.index);
                    else if (instruction.code == InstructionCode::resolved) value = read.resolved(instruction.index);
                    else value = read.definition(instruction.index);
                    stack[top++] = value;
                    break;
                } else {
                    throw std::runtime_error("Executable symbol binding is invalid.");
                }
            case InstructionCode::add: --top; stack[top - 1] += stack[top]; break;
            case InstructionCode::multiply: --top; stack[top - 1] *= stack[top]; break;
            case InstructionCode::negate: stack[top - 1] = -stack[top - 1]; break;
            case InstructionCode::divide: --top; stack[top - 1] = stack[top - 1] / stack[top]; break;
            case InstructionCode::power: --top; stack[top - 1] = std::pow(stack[top - 1], stack[top]); break;
            case InstructionCode::squareRoot: stack[top - 1] = std::sqrt(stack[top - 1]); break;
            case InstructionCode::absolute: stack[top - 1] = std::abs(stack[top - 1]); break;
            case InstructionCode::exponential: stack[top - 1] = std::exp(stack[top - 1]); break;
            case InstructionCode::logarithm: stack[top - 1] = std::log(stack[top - 1]); break;
            case InstructionCode::sine: stack[top - 1] = std::sin(stack[top - 1]); break;
            case InstructionCode::cosine: stack[top - 1] = std::cos(stack[top - 1]); break;
            case InstructionCode::tangent: stack[top - 1] = std::tan(stack[top - 1]); break;
            case InstructionCode::arcsine: stack[top - 1] = std::asin(stack[top - 1]); break;
            case InstructionCode::arccosine: stack[top - 1] = std::acos(stack[top - 1]); break;
            case InstructionCode::arctangent: stack[top - 1] = std::atan(stack[top - 1]); break;
            case InstructionCode::arctangent2: --top; stack[top - 1] = std::atan2(stack[top - 1], stack[top]); break;
            case InstructionCode::hyperbolicTangent: stack[top - 1] = std::tanh(stack[top - 1]); break;
            case InstructionCode::hyperbolicSine: stack[top - 1] = std::sinh(stack[top - 1]); break;
            case InstructionCode::hyperbolicCosine: stack[top - 1] = std::cosh(stack[top - 1]); break;
            case InstructionCode::inverseHyperbolicSine: stack[top - 1] = std::asinh(stack[top - 1]); break;
            case InstructionCode::inverseHyperbolicCosine: stack[top - 1] = std::acosh(stack[top - 1]); break;
            case InstructionCode::inverseHyperbolicTangent: stack[top - 1] = std::atanh(stack[top - 1]); break;
            case InstructionCode::sign: stack[top - 1] = signOf(stack[top - 1]); break;
            case InstructionCode::floor: stack[top - 1] = std::floor(stack[top - 1]); break;
            case InstructionCode::ceiling: stack[top - 1] = std::ceil(stack[top - 1]); break;
            case InstructionCode::errorFunction: stack[top - 1] = std::erf(stack[top - 1]); break;
            case InstructionCode::minimum: --top; stack[top - 1] = std::min(stack[top - 1], stack[top]); break;
            case InstructionCode::maximum: --top; stack[top - 1] = std::max(stack[top - 1], stack[top]); break;
            case InstructionCode::compare: {
                const double left = stack[top - 2];
                const double right = stack[top - 1];
                bool holds = false;
                switch (instruction.index) {
                    case 0: holds = left < right; break;
                    case 1: holds = left <= right; break;
                    case 2: holds = left > right; break;
                    case 3: holds = left >= right; break;
                    case 4: holds = equalWithin(left, right, instruction.value); break;
                    default: holds = !equalWithin(left, right, instruction.value); break;
                }
                stack[top - 2] = right;
                stack[top - 1] = holds ? 1.0 : 0.0;
                break;
            }
            case InstructionCode::logicalNot: stack[top - 1] = stack[top - 1] == 0.0 ? 1.0 : 0.0; break;
            case InstructionCode::jump: at = instruction.index - 1; break;
            case InstructionCode::jumpIfZero: if (stack[--top] == 0.0) at = instruction.index - 1; break;
            case InstructionCode::jumpIfNonzero: if (stack[--top] != 0.0) at = instruction.index - 1; break;
            case InstructionCode::pop: --top; break;
            case InstructionCode::fail: throw std::runtime_error(programFailures[std::min<std::size_t>(instruction.index, 3)]);
        }
    }
    return stack[0];
}

template <typename Read>
double runProgram(const ExpressionProgram& program, Read& read) {
    return runInstructions(program.instructions.data(), program.instructions.size(), program.depth, read);
}

// Runs a term's program as a kernel runs it (KernelInstruction): each operation as runInstructions does it, reading states from the
// plan's, parameters from the term's resolved values, and latches checked as the kernel's reads checked them.
double runKernelSteps(const KernelInstruction* steps, std::size_t count, std::size_t depth, const double* states, const double* parameters,
                      double time, const std::vector<double>* latches) {
    constexpr std::size_t onFrame = 64;
    double frame[onFrame];
    std::vector<double> large;
    double* stack = frame;
    if (depth > onFrame) {
        large.resize(depth);
        stack = large.data();
    }
    std::size_t top = 0;
    for (std::size_t at = 0; at < count; ++at) {
        const auto& step = steps[at];
        switch (step.code) {
            case KernelCode::literal: stack[top++] = step.value; break;
            case KernelCode::state: stack[top++] = states[step.index]; break;
            case KernelCode::parameter: stack[top++] = parameters[step.index]; break;
            case KernelCode::time: stack[top++] = time; break;
            case KernelCode::latch: stack[top++] = latches->at(step.index); break;
            case KernelCode::addLiteral: stack[top - 1] += step.value; break;
            case KernelCode::addState: stack[top - 1] += states[step.index]; break;
            case KernelCode::addParameter: stack[top - 1] += parameters[step.index]; break;
            case KernelCode::subtractLiteral: stack[top - 1] += -step.value; break;
            case KernelCode::subtractState: stack[top - 1] += -states[step.index]; break;
            case KernelCode::subtractParameter: stack[top - 1] += -parameters[step.index]; break;
            case KernelCode::multiplyLiteral: stack[top - 1] *= step.value; break;
            case KernelCode::multiplyState: stack[top - 1] *= states[step.index]; break;
            case KernelCode::multiplyParameter: stack[top - 1] *= parameters[step.index]; break;
            case KernelCode::divideLiteral: stack[top - 1] = stack[top - 1] / step.value; break;
            case KernelCode::divideState: stack[top - 1] = stack[top - 1] / states[step.index]; break;
            case KernelCode::divideParameter: stack[top - 1] = stack[top - 1] / parameters[step.index]; break;
            case KernelCode::add: --top; stack[top - 1] += stack[top]; break;
            case KernelCode::multiply: --top; stack[top - 1] *= stack[top]; break;
            case KernelCode::negate: stack[top - 1] = -stack[top - 1]; break;
            case KernelCode::divide: --top; stack[top - 1] = stack[top - 1] / stack[top]; break;
            case KernelCode::power: --top; stack[top - 1] = std::pow(stack[top - 1], stack[top]); break;
            case KernelCode::squareRoot: stack[top - 1] = std::sqrt(stack[top - 1]); break;
            case KernelCode::absolute: stack[top - 1] = std::abs(stack[top - 1]); break;
            case KernelCode::exponential: stack[top - 1] = std::exp(stack[top - 1]); break;
            case KernelCode::logarithm: stack[top - 1] = std::log(stack[top - 1]); break;
            case KernelCode::sine: stack[top - 1] = std::sin(stack[top - 1]); break;
            case KernelCode::cosine: stack[top - 1] = std::cos(stack[top - 1]); break;
            case KernelCode::tangent: stack[top - 1] = std::tan(stack[top - 1]); break;
            case KernelCode::arcsine: stack[top - 1] = std::asin(stack[top - 1]); break;
            case KernelCode::arccosine: stack[top - 1] = std::acos(stack[top - 1]); break;
            case KernelCode::arctangent: stack[top - 1] = std::atan(stack[top - 1]); break;
            case KernelCode::arctangent2: --top; stack[top - 1] = std::atan2(stack[top - 1], stack[top]); break;
            case KernelCode::hyperbolicTangent: stack[top - 1] = std::tanh(stack[top - 1]); break;
            case KernelCode::hyperbolicSine: stack[top - 1] = std::sinh(stack[top - 1]); break;
            case KernelCode::hyperbolicCosine: stack[top - 1] = std::cosh(stack[top - 1]); break;
            case KernelCode::inverseHyperbolicSine: stack[top - 1] = std::asinh(stack[top - 1]); break;
            case KernelCode::inverseHyperbolicCosine: stack[top - 1] = std::acosh(stack[top - 1]); break;
            case KernelCode::inverseHyperbolicTangent: stack[top - 1] = std::atanh(stack[top - 1]); break;
            case KernelCode::sign: stack[top - 1] = signOf(stack[top - 1]); break;
            case KernelCode::floor: stack[top - 1] = std::floor(stack[top - 1]); break;
            case KernelCode::ceiling: stack[top - 1] = std::ceil(stack[top - 1]); break;
            case KernelCode::errorFunction: stack[top - 1] = std::erf(stack[top - 1]); break;
            case KernelCode::minimum: --top; stack[top - 1] = std::min(stack[top - 1], stack[top]); break;
            case KernelCode::maximum: --top; stack[top - 1] = std::max(stack[top - 1], stack[top]); break;
            case KernelCode::compare: {
                const double left = stack[top - 2];
                const double right = stack[top - 1];
                bool holds = false;
                switch (step.index) {
                    case 0: holds = left < right; break;
                    case 1: holds = left <= right; break;
                    case 2: holds = left > right; break;
                    case 3: holds = left >= right; break;
                    case 4: holds = equalWithin(left, right, step.value); break;
                    default: holds = !equalWithin(left, right, step.value); break;
                }
                stack[top - 2] = right;
                stack[top - 1] = holds ? 1.0 : 0.0;
                break;
            }
            case KernelCode::logicalNot: stack[top - 1] = stack[top - 1] == 0.0 ? 1.0 : 0.0; break;
            case KernelCode::jump: at = step.index - 1; break;
            case KernelCode::jumpIfZero: if (stack[--top] == 0.0) at = step.index - 1; break;
            case KernelCode::jumpIfNonzero: if (stack[--top] != 0.0) at = step.index - 1; break;
            case KernelCode::pop: --top; break;
            case KernelCode::fail: throw std::runtime_error(programFailures[std::min<std::size_t>(step.index, 3)]);
        }
    }
    return stack[0];
}

// An expression's value: by its program when it has one, otherwise by walking its tree.
template <typename Read>
double evaluateCompiled(const CompiledExpression& expression, const ExpressionProgram& program, Read& read) {
    return program.instructions.empty() ? evaluateWith(expression, read) : runProgram(program, read);
}

// A task's equation's value from its symbols' values.
KONJUGATE_HOT_PATH double evaluateTask(const ContributionTask& task, const std::vector<double>& symbols) {
    const auto read = [&](std::size_t index) {
        if (index >= symbols.size()) throw std::runtime_error("Executable symbol binding is invalid.");
        return symbols[index];
    };
    return evaluateCompiled(task.expression, task.program, read);
}

}

double CompiledExpression::evaluate(const std::vector<double>& symbols) const {
    const auto read = [&](std::size_t index) {
        if (index >= symbols.size()) throw std::runtime_error("Executable symbol binding is invalid.");
        return symbols[index];
    };
    return evaluateWith(*this, read);
}

std::size_t CompiledExpression::operationCount() const noexcept {
    std::size_t count = 1;
    for (const auto& argument : arguments) count += argument.operationCount();
    return count;
}

namespace {
// A term's value as recorded: negated for a two-way relationship's far end, refused when not finite (defined below).
double finalizeContribution(const ContributionTask& task, double contribution);

// A term's program as the kernel runs it (KernelInstruction), each symbol read through `inputs` (the kernel's for the term), into `out`;
// false, with nothing added, for a program with an instruction a kernel's program never has (it then runs as compiled). A read followed
// by add, multiply or divide, or by negate and add, is one instruction, unless a jump lands inside the pair.
bool appendKernelSteps(const ExpressionInstruction* instructions, std::size_t count, const NodeStageKernel::Input* inputs, std::size_t inputCount,
                       std::vector<KernelInstruction>& out) {
    std::vector<KernelInstruction> plain;
    plain.reserve(count);
    std::vector<unsigned char> target(count + 1, 0);
    for (std::size_t at = 0; at < count; ++at) {
        const auto& instruction = instructions[at];
        KernelInstruction step{KernelCode::literal, instruction.index, instruction.value};
        switch (instruction.code) {
            case InstructionCode::literal: step = {KernelCode::literal, 0, instruction.value}; break;
            case InstructionCode::symbol: {
                if (instruction.index >= inputCount) return false;
                const auto& input = inputs[instruction.index];
                switch (input.source) {
                    case NodeStageKernel::Source::state: step = {KernelCode::state, input.index, 0}; break;
                    case NodeStageKernel::Source::parameter: step = {KernelCode::parameter, input.index, 0}; break;
                    case NodeStageKernel::Source::time: step = {KernelCode::time, 0, 0}; break;
                    case NodeStageKernel::Source::latch: step = {KernelCode::latch, input.index, 0}; break;
                }
                break;
            }
            case InstructionCode::state: case InstructionCode::resolved: case InstructionCode::definition: return false;
#define KONJUGATE_KERNEL_CODE(name) case InstructionCode::name: step.code = KernelCode::name; break;
            KONJUGATE_KERNEL_CODE(add) KONJUGATE_KERNEL_CODE(multiply) KONJUGATE_KERNEL_CODE(negate) KONJUGATE_KERNEL_CODE(divide)
            KONJUGATE_KERNEL_CODE(power) KONJUGATE_KERNEL_CODE(squareRoot) KONJUGATE_KERNEL_CODE(absolute) KONJUGATE_KERNEL_CODE(exponential)
            KONJUGATE_KERNEL_CODE(logarithm) KONJUGATE_KERNEL_CODE(sine) KONJUGATE_KERNEL_CODE(cosine) KONJUGATE_KERNEL_CODE(tangent)
            KONJUGATE_KERNEL_CODE(arcsine) KONJUGATE_KERNEL_CODE(arccosine) KONJUGATE_KERNEL_CODE(arctangent) KONJUGATE_KERNEL_CODE(arctangent2)
            KONJUGATE_KERNEL_CODE(hyperbolicTangent) KONJUGATE_KERNEL_CODE(hyperbolicSine) KONJUGATE_KERNEL_CODE(hyperbolicCosine)
            KONJUGATE_KERNEL_CODE(inverseHyperbolicSine) KONJUGATE_KERNEL_CODE(inverseHyperbolicCosine) KONJUGATE_KERNEL_CODE(inverseHyperbolicTangent)
            KONJUGATE_KERNEL_CODE(sign) KONJUGATE_KERNEL_CODE(floor) KONJUGATE_KERNEL_CODE(ceiling) KONJUGATE_KERNEL_CODE(errorFunction)
            KONJUGATE_KERNEL_CODE(minimum) KONJUGATE_KERNEL_CODE(maximum) KONJUGATE_KERNEL_CODE(compare) KONJUGATE_KERNEL_CODE(logicalNot)
            KONJUGATE_KERNEL_CODE(jump) KONJUGATE_KERNEL_CODE(jumpIfZero) KONJUGATE_KERNEL_CODE(jumpIfNonzero) KONJUGATE_KERNEL_CODE(pop)
            KONJUGATE_KERNEL_CODE(fail)
#undef KONJUGATE_KERNEL_CODE
        }
        if (step.code == KernelCode::jump || step.code == KernelCode::jumpIfZero || step.code == KernelCode::jumpIfNonzero) {
            if (instruction.index > count) return false;
            target[instruction.index] = 1;
        }
        plain.push_back(step);
    }
    // The fused forms of a read: of a literal, a state or a parameter (the time and latches are read as they are).
    const auto fused = [](KernelCode read, KernelCode literal, KernelCode state, KernelCode parameter) {
        return read == KernelCode::literal ? literal : read == KernelCode::state ? state : parameter;
    };
    const auto fusable = [](KernelCode code) { return code == KernelCode::literal || code == KernelCode::state || code == KernelCode::parameter; };
    std::vector<std::uint32_t> position(count + 1, 0);
    const auto first = out.size();
    for (std::size_t at = 0; at < count;) {
        position[at] = static_cast<std::uint32_t>(out.size() - first);
        auto step = plain[at];
        std::size_t taken = 1;
        if (fusable(step.code) && at + 1 < count && !target[at + 1]) {
            const auto next = plain[at + 1].code;
            if (next == KernelCode::add) step.code = fused(step.code, KernelCode::addLiteral, KernelCode::addState, KernelCode::addParameter), taken = 2;
            else if (next == KernelCode::multiply) step.code = fused(step.code, KernelCode::multiplyLiteral, KernelCode::multiplyState, KernelCode::multiplyParameter), taken = 2;
            else if (next == KernelCode::divide) step.code = fused(step.code, KernelCode::divideLiteral, KernelCode::divideState, KernelCode::divideParameter), taken = 2;
            else if (next == KernelCode::negate && at + 2 < count && !target[at + 2] && plain[at + 2].code == KernelCode::add) {
                step.code = fused(step.code, KernelCode::subtractLiteral, KernelCode::subtractState, KernelCode::subtractParameter);
                taken = 3;
            }
        }
        for (std::size_t inside = 1; inside < taken; ++inside) position[at + inside] = position[at];
        out.push_back(step);
        at += taken;
    }
    position[count] = static_cast<std::uint32_t>(out.size() - first);
    for (auto step = out.begin() + static_cast<std::ptrdiff_t>(first); step != out.end(); ++step) {
        if (step->code == KernelCode::jump || step->code == KernelCode::jumpIfZero || step->code == KernelCode::jumpIfNonzero) step->index = position[step->index];
    }
    return true;
}
}

std::optional<NodeStageKernel> compileNodeStageKernel(const NodeExecutionPlan& stage, std::size_t stateCount) {
    if (stage.nodeProvider) return std::nullopt;
    constexpr auto most = std::numeric_limits<std::uint32_t>::max();
    NodeStageKernel kernel;
    kernel.firstInput.reserve(stage.contributions.size());
    for (const auto& task : stage.contributions) {
        if (task.implementation != ContributionImplementation::equation || task.program.instructions.empty()) return std::nullopt;
        const auto symbols = task.bindings.size() + task.latchSlots.size();
        for (const auto& instruction : task.program.instructions) {
            if (instruction.code == InstructionCode::symbol && instruction.index >= symbols) return std::nullopt;
        }
        if (kernel.inputs.size() + symbols >= most || stage.contributions.size() >= most) return std::nullopt;
        kernel.firstInput.push_back(static_cast<std::uint32_t>(kernel.inputs.size()));
        // Every binding is checked as the general path checks it when it gathers the symbols, used or not.
        for (const auto& binding : task.bindings) {
            NodeStageKernel::Input input;
            if (binding.source == BindingSource::parameter) {
                if (binding.parameterIndex >= task.parameters.size()) return std::nullopt;
                input = {NodeStageKernel::Source::parameter, static_cast<std::uint32_t>(binding.parameterIndex)};
                kernel.hasParameters = true;
            } else if (binding.source == BindingSource::simulationTime) {
                input = {NodeStageKernel::Source::time, 0};
            } else {
                // A node's own state i is the plan's state stateIndexes[i], which is where the general path copies it from.
                const auto state = binding.source == BindingSource::localState
                    ? (binding.valueIndex < stage.stateIndexes.size() ? stage.stateIndexes[binding.valueIndex] : stateCount) : binding.valueIndex;
                if (state >= stateCount || state >= most) return std::nullopt;
                input = {NodeStageKernel::Source::state, static_cast<std::uint32_t>(state)};
            }
            kernel.inputs.push_back(input);
        }
        for (const auto slot : task.latchSlots) {
            if (slot >= most) return std::nullopt;
            kernel.inputs.push_back({NodeStageKernel::Source::latch, static_cast<std::uint32_t>(slot)});
            kernel.readsLatches = true;
        }
        kernel.sharedTermSlots.push_back(task.sharedTermSlot);
        if (task.sharedTermSlot != most) kernel.readsSharedTerms = true;
        if (kernel.instructions.size() + task.program.instructions.size() >= most || task.program.depth >= most) return std::nullopt;
        NodeStageKernel::Term compiled{static_cast<std::uint32_t>(kernel.instructions.size()), static_cast<std::uint32_t>(task.program.instructions.size()),
            static_cast<std::uint32_t>(task.program.depth), task.negateOutput};
        compiled.firstStep = static_cast<std::uint32_t>(kernel.steps.size());
        if (appendKernelSteps(task.program.instructions.data(), task.program.instructions.size(), kernel.inputs.data() + kernel.firstInput.back(), symbols,
                              kernel.steps)) {
            compiled.stepCount = static_cast<std::uint32_t>(kernel.steps.size() - compiled.firstStep);
        }
        kernel.terms.push_back(compiled);
        kernel.instructions.insert(kernel.instructions.end(), task.program.instructions.begin(), task.program.instructions.end());
    }
    // reduceContributions' order: by sequence, stably; each state's first term sets its sum.
    std::vector<std::uint32_t> order(stage.contributions.size());
    for (std::size_t term = 0; term < order.size(); ++term) order[term] = static_cast<std::uint32_t>(term);
    std::stable_sort(order.begin(), order.end(), [&](std::uint32_t left, std::uint32_t right) {
        return stage.contributions[left].sequence < stage.contributions[right].sequence;
    });
    for (const auto term : order) {
        const auto state = stage.contributions[term].outputStateIndex;
        const auto found = std::find(kernel.outputStates.begin(), kernel.outputStates.end(), state);
        const bool first = found == kernel.outputStates.end();
        if (first) kernel.outputStates.push_back(state);
        const auto slot = static_cast<std::uint32_t>(first ? kernel.outputStates.size() - 1 : std::distance(kernel.outputStates.begin(), found));
        kernel.sums.push_back({term, slot, first});
    }
    const auto scheduled = [](const ContributionTask& task) {
        return std::any_of(task.parameters.begin(), task.parameters.end(), [](const CompiledParameter& parameter) { return static_cast<bool>(parameter.schedule); });
    };
    if (kernel.hasParameters && std::none_of(stage.contributions.begin(), stage.contributions.end(), scheduled)) {
        kernel.plainParameters = true;
        kernel.plainParameterValues.resize(stage.contributions.size());
        for (std::size_t term = 0; term < stage.contributions.size(); ++term) {
            const auto& parameters = stage.contributions[term].parameters;
            auto& values = kernel.plainParameterValues[term];
            values.resize(parameters.size());
            for (std::size_t index = 0; index < parameters.size(); ++index) values[index] = parameters[index].value;
        }
    }
    return kernel;
}

namespace {
std::vector<double>& threadTermValues() {
    thread_local std::vector<double> values;
    return values;
}
}

std::size_t evaluateNodeStageKernel(const NodeStageKernel& kernel, const NodeExecutionPlan& stage, const StateValues& stageStates,
                                    const NodeParameterValues& parameters, double stageTime, const std::vector<double>* latches,
                                    std::vector<std::pair<std::size_t, double>>& derivatives,
                                    const std::vector<double>* sharedTermValues,
                                    std::vector<double>* termValues) {
    if (kernel.readsLatches && !latches) throw std::runtime_error("A latched condition was evaluated without its latches.");
    const auto termCount = stage.contributions.size();
    // Each term's value in task order (so a failing term is the one the general path would meet first), then summed in the
    // reduction's order. In the caller's buffer when it gives one, else the thread's: on macOS each reach for a thread_local is a call of
    // its own, and a stage evaluates every node's kernel.
    auto& values = termValues ? *termValues : threadTermValues();
    values.resize(termCount);
    const auto* states = stageStates.data();
    // A term's value as finalizeContribution gives it, from the kernel's copy of its sign; its task is read only to report a value that is
    // not finite, which finalizeContribution then refuses as it always did.
    const auto finalize = [&](std::size_t term, const NodeStageKernel::Term& compiled, double contribution) {
        const double value = compiled.negate ? -contribution : contribution;
        return std::isfinite(value) ? value : finalizeContribution(stage.contributions[term], contribution);
    };
    for (std::size_t term = 0; term < termCount; ++term) {
        const auto& compiled = kernel.terms[term];
        const auto sharedSlot = kernel.sharedTermSlots[term];
        if (sharedTermValues && sharedSlot < sharedTermValues->size()) {
            values[term] = finalize(term, compiled, (*sharedTermValues)[sharedSlot]);
            continue;
        }
        if (compiled.stepCount) {
            values[term] = finalize(term, compiled, runKernelSteps(kernel.steps.data() + compiled.firstStep, compiled.stepCount, compiled.depth, states,
                kernel.hasParameters ? parameters[term].data() : nullptr, stageTime, latches));
            continue;
        }
        const auto* inputs = kernel.inputs.data() + kernel.firstInput[term];
        const auto read = [&](std::size_t index) -> double {
            const auto& input = inputs[index];
            switch (input.source) {
                case NodeStageKernel::Source::state: return states[input.index];
                case NodeStageKernel::Source::parameter: return parameters[term][input.index];
                case NodeStageKernel::Source::time: return stageTime;
                case NodeStageKernel::Source::latch: return latches->at(input.index);
            }
            return 0;
        };
        values[term] = finalize(term, compiled,
            runInstructions(kernel.instructions.data() + compiled.firstInstruction, compiled.instructionCount, compiled.depth, read));
    }
    derivatives.resize(kernel.outputStates.size());
    for (const auto& sum : kernel.sums) {
        auto& derivative = derivatives[sum.slot];
        if (sum.first) derivative = {kernel.outputStates[sum.slot], values[sum.term]};
        else derivative.second += values[sum.term];
    }
    return termCount;
}

namespace {
double resolveParameterValue(const CompiledParameter& parameter, const EntityValues& liveParameterValues,
                              const std::vector<ParameterSchedule>& activeSchedules, double simulationTime);
}

bool batchableProgram(const ExpressionInstruction* instructions, std::size_t count, std::size_t inputs) {
    if (count == 0) return false;
    for (std::size_t at = 0; at < count; ++at) {
        // Exactly the instructions evaluateTermBatch runs; any other (a jump, a comparison or Not, which only conditions have, or one
        // added later) leaves the term to its kernel.
        switch (instructions[at].code) {
            case InstructionCode::symbol: if (instructions[at].index >= inputs) return false; break;
            case InstructionCode::literal: case InstructionCode::add: case InstructionCode::multiply: case InstructionCode::divide:
            case InstructionCode::power: case InstructionCode::arctangent2: case InstructionCode::minimum: case InstructionCode::maximum:
            case InstructionCode::negate: case InstructionCode::squareRoot: case InstructionCode::absolute: case InstructionCode::exponential:
            case InstructionCode::logarithm: case InstructionCode::sine: case InstructionCode::cosine: case InstructionCode::tangent:
            case InstructionCode::arcsine: case InstructionCode::arccosine: case InstructionCode::arctangent: case InstructionCode::hyperbolicTangent:
            case InstructionCode::hyperbolicSine: case InstructionCode::hyperbolicCosine: case InstructionCode::inverseHyperbolicSine:
            case InstructionCode::inverseHyperbolicCosine: case InstructionCode::inverseHyperbolicTangent: case InstructionCode::sign:
            case InstructionCode::floor: case InstructionCode::ceiling: case InstructionCode::errorFunction:
                break;
            default: return false;
        }
    }
    return true;
}

void evaluateTermBatch(const TermBatch& batch, const StateValues& stageStates, const EntityValues& liveParameterValues,
                       const std::vector<ParameterSchedule>& activeSchedules, double stageTime, double* values) {
    // The members a chunk at a time, so its stack stays in the processor's nearest cache; each instruction is one loop over the chunk,
    // every loop the scalar operation runInstructions does, each result stored before the next instruction reads it.
    constexpr std::size_t chunk = 256;
    thread_local std::vector<double> threadStack;
    auto& stackStorage = threadStack;  // found once: on macOS each reach for a thread_local is a call of its own
    stackStorage.resize(std::max<std::size_t>(1, batch.depth) * chunk);
    const auto* states = stageStates.data();
    const bool plainParameters = activeSchedules.empty() && liveParameterValues.empty();
    const bool plainColumn = plainParameters && !batch.parameterValues.empty();
    for (std::size_t start = 0; start < batch.members; start += chunk) {
        const auto count = std::min(chunk, batch.members - start);
        double* stack = stackStorage.data();
        std::size_t top = 0;
        // The bottom level is the members' values themselves, where the program's result ends: no copy after it.
        double* bottom = values + start;
        const auto level = [&](std::size_t index) { return index ? stack + index * chunk : bottom; };
        for (const auto& instruction : batch.instructions) {
            switch (instruction.code) {
                case InstructionCode::literal: {
                    auto* out = level(top++);
                    if (instruction.index == std::numeric_limits<std::uint32_t>::max()) {
                        for (std::size_t m = 0; m < count; ++m) out[m] = instruction.value;
                    } else {
                        const auto* constants = batch.constants.data() + static_cast<std::size_t>(instruction.index) * batch.members + start;
                        for (std::size_t m = 0; m < count; ++m) out[m] = constants[m];
                    }
                    break;
                }
                case InstructionCode::symbol: {
                    auto* out = level(top++);
                    const auto input = instruction.index;
                    const auto offset = static_cast<std::size_t>(batch.column[input]) * batch.members + start;
                    switch (batch.sources[input]) {
                        case NodeStageKernel::Source::state: {
                            const auto* indexes = batch.states.data() + offset;
                            for (std::size_t m = 0; m < count; ++m) out[m] = states[indexes[m]];
                            break;
                        }
                        case NodeStageKernel::Source::parameter: {
                            // As resolveParameterValuesInto resolves them, its shortcut included: the plain values' column when no
                            // member has a schedule.
                            if (plainColumn) {
                                const auto* plain = batch.parameterValues.data() + offset;
                                for (std::size_t m = 0; m < count; ++m) out[m] = plain[m];
                                break;
                            }
                            const auto* parameters = batch.parameters.data() + offset;
                            for (std::size_t m = 0; m < count; ++m) {
                                const auto& parameter = parameters[m];
                                out[m] = plainParameters
                                    ? (parameter.schedule ? evaluateParameterSchedule(*parameter.schedule, stageTime) : parameter.value)
                                    : resolveParameterValue(parameter, liveParameterValues, activeSchedules, stageTime);
                            }
                            break;
                        }
                        case NodeStageKernel::Source::time:
                            for (std::size_t m = 0; m < count; ++m) out[m] = stageTime;
                            break;
                        case NodeStageKernel::Source::latch:
                            throw std::runtime_error("A batched term reads a latch.");
                    }
                    break;
                }
                case InstructionCode::add: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] += b[m]; break; }
                case InstructionCode::multiply: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] *= b[m]; break; }
                case InstructionCode::divide: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] = a[m] / b[m]; break; }
                case InstructionCode::power: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] = std::pow(a[m], b[m]); break; }
                case InstructionCode::arctangent2: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] = std::atan2(a[m], b[m]); break; }
                case InstructionCode::minimum: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] = std::min(a[m], b[m]); break; }
                case InstructionCode::maximum: { --top; auto* a = level(top - 1); const auto* b = level(top); for (std::size_t m = 0; m < count; ++m) a[m] = std::max(a[m], b[m]); break; }
                default: {
                    auto* a = level(top - 1);
                    const auto unary = [&](auto operation) { for (std::size_t m = 0; m < count; ++m) a[m] = operation(a[m]); };
                    switch (instruction.code) {
                        case InstructionCode::negate: unary([](double x) { return -x; }); break;
                        case InstructionCode::squareRoot: unary([](double x) { return std::sqrt(x); }); break;
                        case InstructionCode::absolute: unary([](double x) { return std::abs(x); }); break;
                        case InstructionCode::exponential: unary([](double x) { return std::exp(x); }); break;
                        case InstructionCode::logarithm: unary([](double x) { return std::log(x); }); break;
                        case InstructionCode::sine: unary([](double x) { return std::sin(x); }); break;
                        case InstructionCode::cosine: unary([](double x) { return std::cos(x); }); break;
                        case InstructionCode::tangent: unary([](double x) { return std::tan(x); }); break;
                        case InstructionCode::arcsine: unary([](double x) { return std::asin(x); }); break;
                        case InstructionCode::arccosine: unary([](double x) { return std::acos(x); }); break;
                        case InstructionCode::arctangent: unary([](double x) { return std::atan(x); }); break;
                        case InstructionCode::hyperbolicTangent: unary([](double x) { return std::tanh(x); }); break;
                        case InstructionCode::hyperbolicSine: unary([](double x) { return std::sinh(x); }); break;
                        case InstructionCode::hyperbolicCosine: unary([](double x) { return std::cosh(x); }); break;
                        case InstructionCode::inverseHyperbolicSine: unary([](double x) { return std::asinh(x); }); break;
                        case InstructionCode::inverseHyperbolicCosine: unary([](double x) { return std::acosh(x); }); break;
                        case InstructionCode::inverseHyperbolicTangent: unary([](double x) { return std::atanh(x); }); break;
                        case InstructionCode::sign: unary([](double x) { return signOf(x); }); break;
                        case InstructionCode::floor: unary([](double x) { return std::floor(x); }); break;
                        case InstructionCode::ceiling: unary([](double x) { return std::ceil(x); }); break;
                        case InstructionCode::errorFunction: unary([](double x) { return std::erf(x); }); break;
                        default: throw std::runtime_error("A batched term's program has an instruction a batch does not run.");
                    }
                    break;
                }
            }
        }
    }
}

namespace {

void compileAlgebraicRelationship(ExecutionPlan& plan, const boost::property_tree::ptree& edge, const boost::property_tree::ptree& outputs,
                                  const SharedParameters& sharedParameters,
                                  std::unordered_map<EntityId, std::shared_ptr<const ParameterSchedule>>& storedSchedules) {
    if (value(edge, "directionality") == "bidirectional") throw std::runtime_error("A relationship with several equations is directed.");
    if (!value(edge, "implementation.kind").empty() && value(edge, "implementation.kind") != "equation") {
        throw std::runtime_error("A relationship with several equations is written as equations.");
    }
    AlgebraicRelationship relationship;
    relationship.edgeId = idValue(edge, "id");
    const std::unordered_map<EntityId, std::size_t> noLocalStates;
    if (const auto bindings = edge.get_child_optional("equationModel.bindings")) {
        // No node is the output's own: every state is read from the plan's whole state vector.
        relationship.bindings = compileBindings(*bindings, 0, false, plan.stateIndexes, noLocalStates);
    }
    if (const auto parameters = edge.get_child_optional("parameters")) {
        for (const auto& parameterItem : *parameters) relationship.parameters.push_back(compileParameter(parameterItem.second, sharedParameters, storedSchedules));
    }
    for (auto& binding : relationship.bindings) {
        if (binding.source != BindingSource::parameter) continue;
        const auto found = std::find_if(relationship.parameters.begin(), relationship.parameters.end(), [&](const auto& parameter) { return parameter.id == binding.valueId; });
        if (found == relationship.parameters.end()) throw std::runtime_error("An executable parameter binding is unresolved.");
        binding.parameterIndex = static_cast<std::size_t>(std::distance(relationship.parameters.begin(), found));
    }
    std::unordered_map<std::string, std::size_t> names;
    std::size_t nameCount = 0;
    for (const auto& binding : relationship.bindings) names.emplace(binding.symbol, nameCount++);
    if (const auto definitions = edge.get_child_optional("equationModel.definitions")) {
        for (const auto& definitionItem : *definitions) {
            auto expression = compileExpression(definitionItem.second.get_child("mathJson"));
            // A definition reads the bindings and the definitions before it.
            bindExpressionNames(expression, names);
            names.emplace(value(definitionItem.second, "symbol"), nameCount++);
            relationship.definitions.push_back(std::move(expression));
        }
    }
    const auto bindingCount = relationship.bindings.size();
    // Where each binding is read from: a state's place in the plan's states, or its symbol's value for the instant.
    for (const auto& binding : relationship.bindings) {
        const bool constant = binding.source == BindingSource::parameter || binding.source == BindingSource::simulationTime;
        relationship.stateReads.push_back(constant ? std::numeric_limits<std::size_t>::max() : binding.valueIndex);
    }
    // The definitions each definition reads whatever its choices (Which) take; the others only if the branch reading them
    // is taken. Each output's closure over them is found by a walk, so a long chain of definitions costs in proportion to
    // what each output needs rather than to its square.
    relationship.unconditionalDefinitions.resize(relationship.definitions.size());
    for (std::size_t index = 0; index < relationship.definitions.size(); ++index) {
        std::set<std::size_t> always;
        collectUnconditionalSymbolIndexes(relationship.definitions[index], always);
        for (const auto symbol : always) if (symbol >= bindingCount) relationship.unconditionalDefinitions[index].push_back(symbol - bindingCount);
    }
    // The definitions `roots` reach through `edges`, in ascending order; `seen` marks each with `stamp` once.
    std::vector<std::size_t> seen(relationship.definitions.size(), 0);
    std::size_t stamp = 0;
    const auto closure = [&](const std::set<std::size_t>& symbols, const std::vector<std::vector<std::size_t>>& edges) {
        ++stamp;
        std::vector<std::size_t> found;
        std::vector<std::size_t> pending;
        for (const auto symbol : symbols) {
            if (symbol < bindingCount || seen[symbol - bindingCount] == stamp) continue;
            seen[symbol - bindingCount] = stamp;
            pending.push_back(symbol - bindingCount);
        }
        while (!pending.empty()) {
            const auto at = pending.back();
            pending.pop_back();
            found.push_back(at);
            for (const auto next : edges[at]) {
                if (seen[next] == stamp) continue;
                seen[next] = stamp;
                pending.push_back(next);
            }
        }
        std::sort(found.begin(), found.end());
        return found;
    };
    const auto relationshipIndex = plan.algebraicRelationships.size();
    const auto sourceNodeId = idValue(edge, "source.nodeId");
    const auto targetNodeId = idValue(edge, "target.nodeId");
    for (const auto& outputItem : outputs) {
        const auto& output = outputItem.second;
        if (value(output, "setsValue") != "true") throw std::runtime_error("Each equation of a relationship with several equations sets its state's value.");
        AlgebraicOutput compiled;
        compiled.relationship = relationshipIndex;
        compiled.outputStateId = idValue(output, "stateId");
        const auto node = value(output, "role") == "source" ? sourceNodeId : targetNodeId;
        const auto found = plan.stateIndexes.find(compiled.outputStateId);
        if (found == plan.stateIndexes.end() || plan.stateNodes.at(compiled.outputStateId) != node) {
            throw std::runtime_error("A relationship's equation sets a state that is not its endpoint's.");
        }
        compiled.outputStateIndex = found->second;
        compiled.expression = compileExpression(output.get_child("mathJson"));
        bindExpressionNames(compiled.expression, names);
        std::set<std::size_t> alwaysSymbols;
        collectUnconditionalSymbolIndexes(compiled.expression, alwaysSymbols);
        compiled.eagerDefinitions = closure(alwaysSymbols, relationship.unconditionalDefinitions);
        plan.algebraicOutputs.push_back(std::move(compiled));
    }
    plan.algebraicRelationships.push_back(std::move(relationship));
}

// For each output, in plan.algebraicOutputs' order, the states in `written` it reads: those its equation and the
// definitions it needs use. Those are found for each definition once, in order, from the states it reads and those the
// earlier definitions it reads need (a relationship's outputs share most of their definitions, which may be thousands):
// only the states in `written`, which are few.
std::vector<std::vector<std::size_t>> algebraicOutputReads(const ExecutionPlan& plan, const std::unordered_set<std::size_t>& written) {
    // Per relationship, a bit for each binding reading a written state; per definition, the bits of those it
    // reads directly or through the definitions it reads. A definition reads only those before it, so each one's bits
    // are known when it is reached; most relationships read no written state and need none.
    struct Reads {
        std::vector<std::size_t> bitOfSymbol;
        std::vector<std::size_t> stateOfBit;
        std::size_t words = 0;
        std::vector<std::uint64_t> definitionBits;
    };
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    std::vector<Reads> relationshipReads(plan.algebraicRelationships.size());
    // ORs into `bits` (`words` long) those of the symbols `expression` reads.
    const auto readBits = [&](const CompiledExpression& expression, const AlgebraicRelationship& relationship, const Reads& reads, std::uint64_t* bits) {
        std::set<std::size_t> symbols;
        collectSymbolIndexes(expression, symbols);
        for (const auto symbol : symbols) {
            if (symbol < relationship.bindings.size()) {
                const auto bit = reads.bitOfSymbol[symbol];
                if (bit != none) bits[bit / 64] |= std::uint64_t{1} << (bit % 64);
                continue;
            }
            const auto* through = reads.definitionBits.data() + (symbol - relationship.bindings.size()) * reads.words;
            for (std::size_t word = 0; word < reads.words; ++word) bits[word] |= through[word];
        }
    };
    for (std::size_t index = 0; index < plan.algebraicRelationships.size(); ++index) {
        const auto& relationship = plan.algebraicRelationships[index];
        auto& reads = relationshipReads[index];
        reads.bitOfSymbol.assign(relationship.bindings.size(), none);
        for (std::size_t symbol = 0; symbol < relationship.bindings.size(); ++symbol) {
            const auto& binding = relationship.bindings[symbol];
            if (binding.source != BindingSource::synchronizationSnapshot && binding.source != BindingSource::localState) continue;
            if (!written.contains(binding.valueIndex)) continue;
            reads.bitOfSymbol[symbol] = reads.stateOfBit.size();
            reads.stateOfBit.push_back(binding.valueIndex);
        }
        reads.words = (reads.stateOfBit.size() + 63) / 64;
        if (!reads.words) continue;
        reads.definitionBits.assign(relationship.definitions.size() * reads.words, 0);
        for (std::size_t definition = 0; definition < relationship.definitions.size(); ++definition) {
            readBits(relationship.definitions[definition], relationship, reads, reads.definitionBits.data() + definition * reads.words);
        }
    }
    std::vector<std::vector<std::size_t>> result(plan.algebraicOutputs.size());
    std::vector<std::uint64_t> bits;
    for (std::size_t index = 0; index < plan.algebraicOutputs.size(); ++index) {
        const auto& output = plan.algebraicOutputs[index];
        const auto& reads = relationshipReads[output.relationship];
        if (!reads.words) continue;
        bits.assign(reads.words, 0);
        readBits(output.expression, plan.algebraicRelationships[output.relationship], reads, bits.data());
        for (std::size_t bit = 0; bit < reads.stateOfBit.size(); ++bit) if (bits[bit / 64] >> (bit % 64) & 1) result[index].push_back(reads.stateOfBit[bit]);
    }
    return result;
}

// Orders the outputs so every output setting a state comes before any output reading it, where they form no ring (the
// order applyUpdates settles them in, and the order they were evaluated in before a ring was allowed). Outputs in or
// after a ring keep their document order; the update phase sweeps a ring rather than ordering it.
void orderAlgebraicOutputs(ExecutionPlan& plan) {
    if (plan.algebraicOutputs.empty()) return;
    std::unordered_map<std::size_t, std::vector<std::size_t>> writers;
    for (std::size_t index = 0; index < plan.algebraicOutputs.size(); ++index) writers[plan.algebraicOutputs[index].outputStateIndex].push_back(index);
    std::unordered_set<std::size_t> written;
    for (const auto& [state, writing] : writers) written.insert(state);
    const auto outputReads = algebraicOutputReads(plan, written);
    const auto count = plan.algebraicOutputs.size();
    std::vector<std::vector<std::size_t>> after(count);
    std::vector<std::size_t> waiting(count, 0);
    for (std::size_t index = 0; index < count; ++index) {
        const auto& statesRead = outputReads[index];
        if (statesRead.empty()) continue;
        std::set<std::size_t> dependencies;
        for (const auto read : statesRead) {
            const auto& writing = writers.at(read);
            dependencies.insert(writing.begin(), writing.end());
        }
        for (const auto dependency : dependencies) {
            after[dependency].push_back(index);
            ++waiting[index];
        }
    }
    std::vector<std::size_t> ready;
    for (std::size_t index = count; index-- > 0;) if (!waiting[index]) ready.push_back(index);
    std::vector<AlgebraicOutput> ordered;
    ordered.reserve(count);
    while (!ready.empty()) {
        const auto index = ready.back();
        ready.pop_back();
        ordered.push_back(std::move(plan.algebraicOutputs[index]));
        for (auto next = after[index].rbegin(); next != after[index].rend(); ++next) if (!--waiting[*next]) ready.push_back(*next);
    }
    // A ring leaves its outputs, and those after it, waiting: they follow in document order.
    if (ordered.size() != count) {
        std::vector<AlgebraicOutput> rest;
        for (std::size_t index = 0; index < count; ++index) if (waiting[index]) rest.push_back(std::move(plan.algebraicOutputs[index]));
        for (auto& output : rest) ordered.push_back(std::move(output));
    }
    plan.algebraicOutputs = std::move(ordered);
    std::set<std::size_t> states;
    for (const auto& output : plan.algebraicOutputs) states.insert(output.outputStateIndex);
    plan.algebraicStateIndexes.assign(states.begin(), states.end());
}

// Builds the update phase (docs/proposals/ratesAndUpdates.md): every term setting an Update state, as one step each,
// with the state it sets and the states it reads that the phase sets; the steps of nodes worked out once per step; and
// those of settling nodes in groups in dependency order -- each strongly connected set of steps one group, a ring if it
// has more than one step or a step reading what it sets, the groups ordered so every group setting a state comes before
// any group reading it, ties going to the lowest step. Relationship outputs come first, in the order orderAlgebraicOutputs
// gave them, so where they form no ring they are worked out in exactly that order.
void buildUpdatePhase(ExecutionPlan& plan) {
    plan.updateSteps.clear();
    plan.oncePerStepSteps.clear();
    plan.settleGroups.clear();
    plan.settleStateIndexes.clear();
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    std::vector<std::size_t> nodeOfState(plan.initialStates.size(), none);
    for (std::size_t node = 0; node < plan.nodes.size(); ++node) for (const auto index : plan.nodes[node].stateIndexes) nodeOfState[index] = node;
    std::unordered_set<std::size_t> written;
    for (const auto& output : plan.algebraicOutputs) written.insert(output.outputStateIndex);
    for (const auto& node : plan.nodes) {
        for (const auto* tasks : {&node.algebraicTasks, &node.valueTerms}) for (const auto& task : *tasks) written.insert(node.stateIndexes.at(task.outputStateIndex));
        // A node program that settles sets its Update states in the phase.
        if (node.nodeProvider && node.nodeProvider->settles) {
            for (const auto& output : node.nodeProvider->outputs) if (output.setsValue) written.insert(node.stateIndexes.at(output.stateIndex));
        }
    }
    // What a step's reads are kept among: the states the phase sets, and those a node program sets after it (applyProgramUpdates),
    // which no step writes, so they order nothing here; they are kept so that validation can follow a ring through a node program
    // (nodeProgramInRing).
    auto readable = written;
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider) continue;
        for (const auto& output : node.nodeProvider->outputs) if (output.setsValue) readable.insert(node.stateIndexes.at(output.stateIndex));
    }
    // A term's reads among those states: every state a program binds, only those an equation uses.
    const auto readsOf = [&](const NodeExecutionPlan& node, const ContributionTask& task) {
        std::vector<std::size_t> reads;
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (task.implementation == ContributionImplementation::equation && !expressionReadsSymbol(task.expression, index)) continue;
            std::size_t state = none;
            if (binding.source == BindingSource::localState) state = node.stateIndexes.at(binding.valueIndex);
            else if (binding.source == BindingSource::synchronizationSnapshot) state = binding.valueIndex;
            if (state != none && readable.contains(state)) reads.push_back(state);
        }
        return reads;
    };
    const auto outputReads = algebraicOutputReads(plan, readable);
    for (std::size_t index = 0; index < plan.algebraicOutputs.size(); ++index) {
        const auto state = plan.algebraicOutputs[index].outputStateIndex;
        plan.updateSteps.push_back({UpdateStepKind::relationshipOutput, nodeOfState.at(state), index, state, outputReads[index]});
    }
    for (std::size_t node = 0; node < plan.nodes.size(); ++node) {
        const auto& compiled = plan.nodes[node];
        for (std::size_t index = 0; index < compiled.algebraicTasks.size(); ++index) {
            const auto& task = compiled.algebraicTasks[index];
            plan.updateSteps.push_back({UpdateStepKind::ownTerm, node, index, compiled.stateIndexes.at(task.outputStateIndex), readsOf(compiled, task)});
        }
        for (std::size_t index = 0; index < compiled.valueTerms.size(); ++index) {
            const auto& task = compiled.valueTerms[index];
            plan.updateSteps.push_back({UpdateStepKind::valueTerm, node, index, compiled.stateIndexes.at(task.outputStateIndex), readsOf(compiled, task)});
        }
        // A node program that settles: a step for each of its outputs into an Update state, each reading every state it binds.
        if (compiled.nodeProvider && compiled.nodeProvider->settles) {
            std::vector<std::size_t> reads;
            for (const auto& binding : compiled.nodeProvider->bindings) {
                std::size_t state = none;
                if (binding.source == BindingSource::localState) state = compiled.stateIndexes.at(binding.valueIndex);
                else if (binding.source == BindingSource::synchronizationSnapshot) state = binding.valueIndex;
                if (state != none && readable.contains(state)) reads.push_back(state);
            }
            const auto& outputs = compiled.nodeProvider->outputs;
            for (std::size_t index = 0; index < outputs.size(); ++index) {
                if (!outputs[index].setsValue) continue;
                plan.updateSteps.push_back({UpdateStepKind::programOutput, node, index, compiled.stateIndexes.at(outputs[index].stateIndex), reads});
            }
        }
    }
    {
        std::set<std::size_t> states(written.begin(), written.end());
        plan.algebraicStateIndexes.assign(states.begin(), states.end());
    }
    // Once per step, or settled with the node's others; a node program that settles settles whatever its node says.
    std::vector<std::size_t> settling;
    for (std::size_t index = 0; index < plan.updateSteps.size(); ++index) {
        if (plan.nodes.at(plan.updateSteps[index].node).settles || plan.updateSteps[index].kind == UpdateStepKind::programOutput) settling.push_back(index);
        else plan.oncePerStepSteps.push_back(index);
    }
    if (settling.empty()) return;
    {
        std::set<std::size_t> states;
        for (const auto index : settling) states.insert(plan.updateSteps[index].writes);
        plan.settleStateIndexes.assign(states.begin(), states.end());
    }
    // The settling steps as a graph: from each step to every settling step reading the state it sets.
    const auto count = settling.size();
    std::unordered_map<std::size_t, std::vector<std::size_t>> settlingWriters;
    for (std::size_t local = 0; local < count; ++local) settlingWriters[plan.updateSteps[settling[local]].writes].push_back(local);
    std::vector<std::vector<std::size_t>> after(count);
    std::vector<bool> readsItself(count, false);
    for (std::size_t local = 0; local < count; ++local) {
        std::set<std::size_t> from;
        for (const auto state : plan.updateSteps[settling[local]].reads) {
            const auto found = settlingWriters.find(state);
            if (found != settlingWriters.end()) from.insert(found->second.begin(), found->second.end());
        }
        for (const auto writer : from) {
            if (writer == local) readsItself[local] = true;
            else after[writer].push_back(local);
        }
    }
    // Strongly connected sets (Tarjan's algorithm, iterative: a robot's chains of thousands of steps must not run out of stack).
    std::vector<std::size_t> order(count, none);
    std::vector<std::size_t> low(count, 0);
    std::vector<std::size_t> component(count, none);
    std::vector<bool> onStack(count, false);
    std::vector<std::size_t> stack;
    std::vector<std::vector<std::size_t>> components;
    std::size_t visited = 0;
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
                components.emplace_back();
                std::size_t member = none;
                do {
                    member = stack.back();
                    stack.pop_back();
                    onStack[member] = false;
                    component[member] = components.size() - 1;
                    components.back().push_back(member);
                } while (member != at);
            }
            const auto finished = at;
            calls.pop_back();
            if (!calls.empty()) low[calls.back().first] = std::min(low[calls.back().first], low[finished]);
        }
    }
    // The sets in dependency order, the one with the lowest step first among those ready.
    const auto sets = components.size();
    std::vector<std::size_t> lowest(sets, none);
    for (std::size_t local = 0; local < count; ++local) lowest[component[local]] = std::min(lowest[component[local]], local);
    std::vector<std::set<std::size_t>> successors(sets);
    std::vector<std::size_t> waiting(sets, 0);
    for (std::size_t local = 0; local < count; ++local) {
        for (const auto to : after[local]) {
            if (component[to] != component[local] && successors[component[local]].insert(component[to]).second) ++waiting[component[to]];
        }
    }
    std::set<std::pair<std::size_t, std::size_t>> ready;
    for (std::size_t set = 0; set < sets; ++set) if (!waiting[set]) ready.emplace(lowest[set], set);
    while (!ready.empty()) {
        const auto set = ready.begin()->second;
        ready.erase(ready.begin());
        SettleGroup group;
        group.limit = 0;
        std::vector<std::size_t> members = components[set];
        std::sort(members.begin(), members.end());
        for (const auto local : members) {
            group.steps.push_back(settling[local]);
            const auto& owner = plan.nodes.at(plan.updateSteps[settling[local]].node);
            group.limit = std::max(group.limit, owner.settleLimit);
            if (owner.settleRingsSolve) group.solve = true;
        }
        group.ring = members.size() > 1 || readsItself[members.front()];
        if (!group.ring) {
            group.limit = 1;
            group.solve = false;
        }
        plan.settleGroups.push_back(std::move(group));
        for (const auto next : successors[set]) if (!--waiting[next]) ready.emplace(lowest[next], next);
    }
}

}

namespace {

// The state at the other end of a bidirectional relationship, which takes its value negated: the edge's own source or
// target stateId when it names one of that node's states, else the node's first state, so an older saved edge without
// one still resolves sensibly. otherNodeStateIds are that node's states, in order; zero when it has none.
EntityId bidirectionalOtherStateId(const boost::property_tree::ptree& edge, const std::string& outputRole, const std::vector<EntityId>& otherNodeStateIds) {
    if (otherNodeStateIds.empty()) return 0;
    const auto otherStateText = value(edge, outputRole == "target" ? "source.stateId" : "target.stateId");
    if (!otherStateText.empty()) {
        std::size_t consumed = 0;
        const auto parsed = std::stoull(otherStateText, &consumed);
        if (parsed && consumed == otherStateText.size() &&
            std::find(otherNodeStateIds.begin(), otherNodeStateIds.end(), parsed) != otherNodeStateIds.end()) {
            return parsed;
        }
    }
    return otherNodeStateIds.front();
}

// What a document says of its states' kinds (docs/proposals/ratesAndUpdates.md). explicitUpdates: the states whose
// `kind` is "update", into which every term is a value. legacy: no state says its kind -- a document written before
// kinds existed -- whose values set at the same instant are Updates every node settles, so it gives the numbers it gave.
struct StateKinds {
    std::unordered_set<EntityId> explicitUpdates;
    // The states whose `kind` is "algebraic" (docs/proposals/algebraicConstraints.md): every part reaching one is summed into its residual.
    // A found state (kind "found", Conditions and found states) is an unknown too, here, and in `found`: no part reaches it, and the
    // conditions are kept on it (conditionPlan.hpp).
    std::unordered_set<EntityId> algebraic;
    std::unordered_set<EntityId> found;
    bool legacy = true;
};

// A node's states' kinds into `kinds`: any state saying its kind makes the document not legacy; an Update is noted by id. A node, disabled
// or not, without a states field is refused here, before it is compiled, as reading every node's kinds first always refused it.
void noteStateKinds(StateKinds& kinds, const boost::property_tree::ptree& node) {
    for (const auto& stateItem : node.get_child("states")) {
        const auto kind = value(stateItem.second, "kind");
        if (kind.empty()) continue;
        kinds.legacy = false;
        if (kind == "update") kinds.explicitUpdates.insert(idValue(stateItem.second, "id"));
        if (kind == "algebraic") kinds.algebraic.insert(idValue(stateItem.second, "id"));
        if (kind == "found") {
            kinds.algebraic.insert(idValue(stateItem.second, "id"));
            kinds.found.insert(idValue(stateItem.second, "id"));
        }
    }
}

}

namespace {

// A Verlet node's two parts (NodeExecutionPlan::verlet): the states before the first one whose rate reads a state listed
// before it, and the rest. Only states with a rate count, and only what equations read: an Update holds its value through
// the step, and a term written as a program is held through the substep, so neither ties one state to another within it.
// Each rate may read only states of the other part; the first that does not is refused, in words.
void assignVerletParts(NodeExecutionPlan& node, const std::unordered_map<EntityId, std::string>& names) {
    if (node.nodeProvider) {
        throw VerletStructureError(node.nodeId, "A node with a computational-node provider is integrated explicitly.", MessageArguments().variant("program"));
    }
    const auto count = node.stateIds.size();
    std::unordered_map<EntityId, std::size_t> localIndexes;
    for (std::size_t index = 0; index < count; ++index) localIndexes[node.stateIds[index]] = index;
    std::vector<bool> hasRate(count, false);
    for (const auto& task : node.contributions) hasRate[task.outputStateIndex] = true;
    // Per state, the states with a rate its equations read, in the order the node lists them.
    std::vector<std::vector<std::size_t>> reads(count);
    for (const auto& task : node.contributions) {
        if (task.implementation != ContributionImplementation::equation) continue;
        for (const auto stateId : localStatesRead(task)) {
            const auto found = localIndexes.find(stateId);
            if (found == localIndexes.end() || !hasRate[found->second]) continue;
            auto& list = reads[task.outputStateIndex];
            if (std::find(list.begin(), list.end(), found->second) == list.end()) list.push_back(found->second);
        }
    }
    for (auto& list : reads) std::sort(list.begin(), list.end());
    std::size_t split = count;
    for (std::size_t index = 0; index < count && split == count; ++index) {
        if (!reads[index].empty() && reads[index].front() < index) split = index;
    }
    node.verletKicked.assign(count, false);
    for (std::size_t index = 0; index < split; ++index) node.verletKicked[index] = hasRate[index];
    const auto name = [&](EntityId id) {
        const auto found = names.find(id);
        return found == names.end() || found->second.empty() ? std::to_string(id) : found->second;
    };
    for (std::size_t index = 0; index < count; ++index) {
        for (const auto read : reads[index]) {
            if (read != index && node.verletKicked[read] != node.verletKicked[index]) continue;
            const auto splitText = split == count ? std::string("none of its states reads one listed before it, so they are all one part")
                : "the second part starts at " + name(node.stateIds[split]) + ", the first state whose rate reads one listed before it";
            const auto problem = read == index ? "the rate of " + name(node.stateIds[index]) + " reads " + name(node.stateIds[index]) + " itself"
                : "the rate of " + name(node.stateIds[index]) + " reads " + name(node.stateIds[read]) + ", in the same part";
            // Its values: the node, the state whose rate reads one of its own part (itself, or another), and where the parts split.
            MessageArguments arguments;
            arguments.variant("verletStructure").entity("node", "node", std::to_string(node.nodeId), name(node.nodeId))
                .entity("state", "state", std::to_string(node.stateIds[index]), name(node.stateIds[index])).flag("itself", read == index)
                .entity("read", "state", std::to_string(node.stateIds[read]), name(node.stateIds[read])).flag("split", split != count);
            if (split != count) arguments.entity("splitState", "state", std::to_string(node.stateIds[split]), name(node.stateIds[split]));
            throw VerletStructureError(node.nodeId, "Node \"" + name(node.nodeId) + "\" cannot be integrated with Verlet: " + problem +
                ". Verlet splits a node's states, in their listed order, in two parts and moves each from the other, so a state's "
                "rate may read only states of the other part, as a position's reads its speed and a speed's reads positions (here " +
                splitText + "). Reorder the states, or choose semi-implicit Euler for this node, or Runge–Kutta 4 for the whole model "
                "in the Run settings.", std::move(arguments));
        }
    }
}

// How a subsystem asks its nodes' Updates to be worked out (docs/proposals/ratesAndUpdates.md, over a subsystem): whether it
// says (settle or oncePerStep, docs/proposals/updateTiming.md) and whether it settles them, the sweeps it gives a ring if it
// says so, and the subsystem it is in.
struct SubsystemUpdates {
    bool says = false;
    bool settles = false;
    std::optional<std::size_t> limit;
    // numerics.settleRings "solve" (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton).
    bool solvesRings = false;
    EntityId parent = 0;
    bool hasParent = false;
};

std::unordered_map<EntityId, SubsystemUpdates> readSubsystemUpdates(const boost::property_tree::ptree& document) {
    std::unordered_map<EntityId, SubsystemUpdates> subsystems;
    const auto records = document.get_child_optional("subsystems");
    if (!records) return subsystems;
    // A file in which no subsystem says how its Updates are worked out is read exactly as before, its subsystems unread.
    const auto saysUpdates = std::any_of(records->begin(), records->end(), [](const auto& item) {
        return static_cast<bool>(item.second.get_child_optional("updates")) || static_cast<bool>(item.second.get_child_optional("updatesLimit")) ||
            static_cast<bool>(item.second.get_child_optional("numerics.settleRings"));
    });
    if (!saysUpdates) return subsystems;
    for (const auto& item : *records) {
        const auto& record = item.second;
        SubsystemUpdates entry;
        const auto updates = value(record, "updates");
        if (!updates.empty() && updates != "oncePerStep" && updates != "settle") throw std::runtime_error("A subsystem's updates must be oncePerStep or settle.");
        entry.says = !updates.empty();
        entry.settles = updates == "settle";
        const auto rings = value(record, "numerics.settleRings");
        if (!rings.empty() && rings != "solve") throw std::runtime_error("A subsystem's numerics.settleRings must be solve.");
        entry.solvesRings = rings == "solve";
        if (record.get_child_optional("updatesLimit")) {
            entry.limit = record.get<std::size_t>("updatesLimit");
            if (!*entry.limit) throw std::runtime_error("A subsystem's updatesLimit must be a positive whole number.");
        }
        const auto parent = value(record, "parentSubsystemId");
        if (!parent.empty() && parent != "null") {
            entry.parent = idValue(record, "parentSubsystemId");
            entry.hasParent = true;
        }
        subsystems[idValue(record, "id")] = entry;
    }
    return subsystems;
}

}

// A relationship that only resets (docs/proposals/resetAtEvent.md, stage 3): resets, and no equation, program or several equations, as
// a collision between two bodies is. It adds no term.
bool relationshipResetsOnly(const boost::property_tree::ptree& edge) {
    const auto resets = edge.get_child_optional("resets");
    if (!resets || resets->empty()) return false;
    const auto kind = value(edge, "implementation.kind");
    if (!kind.empty() && kind != "equation") return false;
    if (edge.get_child_optional("equationModel.outputs")) return false;
    return value(edge, "equationModel.latex").empty() && value(edge, "equation").empty();
}

// A reset's kick (docs/proposals/resetAtEvent.md, Additive kicks): when its value is its own state plus or minus a term that does not read
// the state, x + Δ, Δ + x or x − Δ (an Add of two operands, one of them the symbol its bindings give the state), the term Δ (−Δ for x − Δ,
// as the reader writes it); none otherwise, and the reset sets its state (2x, k·x, x + 0.1·x).
boost::optional<const boost::property_tree::ptree&> resetKick(const boost::property_tree::ptree& reset, EntityId stateId) {
    std::string symbol;
    if (const auto bindings = reset.get_child_optional("bindings")) for (const auto& binding : *bindings) {
        if (value(binding.second, "kind") != "parameter" && value(binding.second, "kind") != "time" && idValue(binding.second, "stateId") == stateId) symbol = value(binding.second, "symbol");
    }
    const auto mathJson = reset.get_child_optional("value.mathJson");
    if (symbol.empty() || !mathJson || mathJson->size() != 3) return boost::none;
    auto item = mathJson->begin();
    if (item->second.data() != "Add" || !item->second.empty()) return boost::none;
    const auto& first = (++item)->second;
    const auto& second = (++item)->second;
    const auto isState = [&](const boost::property_tree::ptree& operand) { return operand.empty() && operand.data() == symbol; };
    const std::function<bool(const boost::property_tree::ptree&)> reads = [&](const boost::property_tree::ptree& operand) {
        if (isState(operand)) return true;
        for (const auto& child : operand) if (reads(child.second)) return true;
        return false;
    };
    if (isState(first) && !reads(second)) return second;
    if (isState(second) && !reads(first)) return first;
    return boost::none;
}

// ---- Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators) ----

namespace {

int crossingDirection(const std::string& head) {
    if (head == "RisesThrough") return 1;
    if (head == "FallsThrough") return -1;
    if (head == "Crosses") return 2;
    return 0;
}

std::string headOf(const boost::property_tree::ptree& expression) {
    if (expression.empty()) return {};
    const auto& first = expression.begin()->second;
    return first.empty() ? first.data() : std::string();
}

std::size_t crossingsIn(const boost::property_tree::ptree& expression) {
    std::size_t count = crossingDirection(headOf(expression)) ? 1 : 0;
    bool head = true;
    for (const auto& item : expression) {
        if (head) { head = false; continue; }
        count += crossingsIn(item.second);
    }
    return count;
}

}

ResetCrossingSplit splitResetCrossing(const boost::property_tree::ptree& condition) {
    ResetCrossingSplit split;
    split.guard = condition;
    const auto total = crossingsIn(condition);
    if (!total) return split;
    if (total > 1) {
        split.problem = "twoCrossings";
        return split;
    }
    const auto check = [&](const boost::property_tree::ptree& crossing) {
        split.crossing = &crossing;
        split.direction = crossingDirection(headOf(crossing));
        if (crossing.size() != 3) split.problem = "crossingChain";
    };
    if (crossingDirection(headOf(condition))) {
        check(condition);
        split.guard = boost::property_tree::ptree("True");
        return split;
    }
    if (headOf(condition) == "And") {
        boost::property_tree::ptree guard;
        std::size_t kept = 0;
        bool head = true;
        for (const auto& item : condition) {
            if (head) { head = false; continue; }
            if (crossingDirection(headOf(item.second))) check(item.second);
            else {
                guard.push_back(std::make_pair(std::string(), item.second));
                ++kept;
            }
        }
        if (split.crossing) {
            if (kept == 1) split.guard = guard.begin()->second;
            else {
                boost::property_tree::ptree joined;
                joined.push_back(std::make_pair(std::string(), boost::property_tree::ptree("And")));
                for (const auto& item : guard) joined.push_back(item);
                split.guard = joined;
            }
            return split;
        }
    }
    split.problem = "crossingPlacement";
    return split;
}

unsigned char crossingSide(double g) { return integrators::crossingSide(g); }

bool crossingFires(int direction, unsigned char before, unsigned char after) { return integrators::crossingFires(direction, before, after); }

// A reset's crossing compiled: its guard as the condition task, and its event function g = a - b as a task of the same bindings.
void compileResetCrossing(const boost::property_tree::ptree& reset, CompiledReset& entry, ContributionTask& condition, ContributionTask& crossing) {
    const auto split = splitResetCrossing(reset.get_child("when.mathJson"));
    if (!split.problem.empty()) {
        throw CodedError("resetConditionInvalid", "A reset's crossing (rises through, falls through, crosses) is one comparison of two sides, joined to "
            "the rest of its condition by and only.", MessageArguments().variant(split.problem));
    }
    condition.expression = compileExpression(split.guard);
    crossing.expression = CompiledExpression{};
    crossing.expression.operation = ExpressionOperation::literal;
    crossing.expression.literal = 0.0;
    if (!split.crossing) return;
    entry.crossing = split.direction;
    auto side = split.crossing->begin();
    const auto& a = (++side)->second;
    const auto& b = (++side)->second;
    boost::property_tree::ptree negated;
    negated.push_back(std::make_pair(std::string(), boost::property_tree::ptree("Negate")));
    negated.push_back(std::make_pair(std::string(), b));
    boost::property_tree::ptree difference;
    difference.push_back(std::make_pair(std::string(), boost::property_tree::ptree("Add")));
    difference.push_back(std::make_pair(std::string(), a));
    difference.push_back(std::make_pair(std::string(), negated));
    crossing.expression = compileExpression(difference);
}

namespace {

double resolveParameterValue(const CompiledParameter& parameter, const EntityValues& liveParameterValues,
                              const std::vector<ParameterSchedule>& activeSchedules, double simulationTime);

// A relationship's reset as compiled: its entry and its three tasks.
struct MemberReset {
    CompiledReset entry;
    ContributionTask condition;
    ContributionTask value;
    ContributionTask crossing;
};

// A member whose resets compile otherwise than its array's first member's (a binding that names a fixed state its own reset sets, say):
// the array is then compiled member by member, as the relationships it stands for.
struct ArrayTemplateMismatch {};

bool readsState(const CompiledBinding& binding) {
    return binding.source != BindingSource::parameter && binding.source != BindingSource::simulationTime;
}

void appendMemberParameters(ResetArray& array, const std::vector<CompiledParameter>& parameters);

// A member of a relationship array that only resets, its resets just compiled as the relationship it stands for, added to the array: the
// first member's resets become the array's (its template), and every member keeps its id, name, slots and parameters. A member whose resets
// are not its template's but for their states (a definition is the same for every member) is a fault here.
void addResetArrayMember(ResetArray& array, EntityId memberId, const std::string& name, std::vector<MemberReset>& compiled) {
    if (array.resets.empty()) {
        array.firstMemberId = memberId;
        std::size_t offset = 0;
        for (auto& reset : compiled) {
            std::vector<std::size_t> positions;
            for (std::size_t index = 0; index < reset.condition.bindings.size(); ++index) if (readsState(reset.condition.bindings[index])) positions.push_back(index);
            array.slotOffsets.push_back(offset);
            offset += 2 + positions.size();
            array.statePositions.push_back(std::move(positions));
        }
        array.slotsPerMember = offset;
        array.parametersPerMember = compiled.front().condition.parameters.size();
        for (auto& reset : compiled) {
            array.resets.push_back(reset.entry);
            array.conditions.push_back(reset.condition);
            array.values.push_back(reset.value);
            array.crossings.push_back(reset.crossing);
        }
    }
    if (compiled.size() != array.resets.size()) throw ArrayTemplateMismatch();
    for (std::size_t reset = 0; reset < compiled.size(); ++reset) {
        const auto& bindings = compiled[reset].condition.bindings;
        const auto& template_ = array.conditions[reset].bindings;
        if (bindings.size() != template_.size() || compiled[reset].condition.parameters.size() != array.parametersPerMember) {
            throw ArrayTemplateMismatch();
        }
        for (std::size_t index = 0; index < bindings.size(); ++index) {
            if (bindings[index].source != template_[index].source || bindings[index].parameterIndex != template_[index].parameterIndex) {
                throw ArrayTemplateMismatch();
            }
        }
        const auto& entry = compiled[reset].entry;
        if (entry.crossing != array.resets[reset].crossing || entry.adds != array.resets[reset].adds || entry.crosses != array.resets[reset].crosses) {
            throw ArrayTemplateMismatch();
        }
        // The same programs (a kick that strips another of two named states, say, is not), and an id that moves with the member's.
        const auto sameProgram = [](const ContributionTask& a, const ContributionTask& b) {
            const auto& x = a.program.instructions;
            const auto& y = b.program.instructions;
            return x.size() == y.size() && std::equal(x.begin(), x.end(), y.begin(), [](const ExpressionInstruction& i, const ExpressionInstruction& j) {
                // The constants by their bits, not by ==: the same program has the same constants, so -0 and +0 differ and a NaN matches itself.
                // NOLINTNEXTLINE(bugprone-suspicious-memory-comparison): deliberate, as just said; a double has no padding to compare.
                return i.code == j.code && i.index == j.index && std::memcmp(&i.value, &j.value, sizeof i.value) == 0;
            });
        };
        if (!sameProgram(compiled[reset].condition, array.conditions[reset]) || !sameProgram(compiled[reset].value, array.values[reset])
            || !sameProgram(compiled[reset].crossing, array.crossings[reset])
            || entry.resetId - memberId != array.resets[reset].resetId - array.firstMemberId) {
            throw ArrayTemplateMismatch();
        }
        array.slots.push_back(static_cast<std::uint32_t>(entry.localState));
        array.slots.push_back(static_cast<std::uint32_t>(entry.node));
        for (const auto position : array.statePositions[reset]) array.slots.push_back(static_cast<std::uint32_t>(bindings[position].valueIndex));
    }
    appendMemberParameters(array, compiled.front().condition.parameters);
    array.memberIds.push_back(memberId);
    array.memberNames.push_back(name);
}

// A member's parameters added to its array's: kept once while every member's resolve as the first's.
void appendMemberParameters(ResetArray& array, const std::vector<CompiledParameter>& parameters) {
    const auto resolvesAlike = [](const CompiledParameter& a, const CompiledParameter& b) {
        return a.value == b.value && std::signbit(a.value) == std::signbit(b.value) && a.live == b.live && a.schedule == b.schedule
            && (a.controlId ? a.controlId : a.id) == (b.controlId ? b.controlId : b.id);
    };
    if (array.memberIds.empty()) {
        array.parameters.assign(parameters.begin(), parameters.end());
    } else if (array.parametersShared && !std::equal(parameters.begin(), parameters.end(), array.parameters.begin(), resolvesAlike)) {
        // A member's own: every member's kept from here on, the first's for those before.
        const std::vector<CompiledParameter> first(array.parameters);
        array.parameters.clear();
        for (std::size_t member = 0; member < array.memberIds.size(); ++member) array.parameters.insert(array.parameters.end(), first.begin(), first.end());
        array.parametersShared = false;
    }
    if (!array.parametersShared && !array.memberIds.empty()) array.parameters.insert(array.parameters.end(), parameters.begin(), parameters.end());
}

// What a member after the first is read from, its relationship never made: for each of the definition's resets, the end and symbol of the
// state it sets and of each state its bindings read, found from the first member's; and the first member's parameters, whose ids (and
// controls, when they are their own) move with the member's id.
struct ArrayEnds {
    bool usable = false;
    std::vector<std::pair<bool, std::string>> sets;
    std::vector<std::vector<std::pair<bool, std::string>>> reads;
    std::vector<CompiledParameter> parameters;
    // For each of `parameters`, its column of members' own values (perMember.parameters, by its symbol), or empty: a member's value is
    // read from its place there as its relationship would read it, the column's entry put as the parameter's value.
    std::vector<std::vector<const boost::property_tree::ptree*>> columns;
    EntityId step = 0;
};

}

std::size_t NodeResets::size() const noexcept {
    std::size_t count = resets.size();
    for (const auto& array : arrays) count += array.members() * array.resets.size();
    return count;
}

NodeResets::Place NodeResets::place(std::size_t index) const {
    if (index < resets.size()) return {static_cast<std::size_t>(-1), 0, index};
    index -= resets.size();
    for (std::size_t at = 0; at < arrays.size(); ++at) {
        const auto count = arrays[at].members() * arrays[at].resets.size();
        if (index < count) return {at, index / arrays[at].resets.size(), index % arrays[at].resets.size()};
        index -= count;
    }
    throw std::out_of_range("No reset has this place.");
}

CompiledReset NodeResets::entry(std::size_t index) const {
    const auto at = place(index);
    if (at.array == static_cast<std::size_t>(-1)) return resets[at.reset];
    const auto& array = arrays[at.array];
    auto made = array.resets[at.reset];
    const auto* slots = array.slotsOf(at.member, at.reset);
    made.localState = slots[0];
    made.node = slots[1];
    made.ownerId = array.memberIds[at.member];
    made.resetId = made.resetId - array.firstMemberId + array.memberIds[at.member];
    made.nodeName = array.memberNames[at.member];
    if (slots[0] < stateIdAt.size()) {
        made.stateId = stateIdAt[slots[0]];
        made.stateName = stateNameAt[slots[0]];
    }
    return made;
}

const CompiledReset& NodeResets::kindAt(std::size_t index) const {
    const auto at = place(index);
    return at.array == static_cast<std::size_t>(-1) ? resets[at.reset] : arrays[at.array].resets[at.reset];
}

int NodeResets::crossingAt(std::size_t index) const {
    const auto at = place(index);
    return at.array == static_cast<std::size_t>(-1) ? resets[at.reset].crossing : arrays[at.array].resets[at.reset].crossing;
}

std::size_t NodeResets::localStateAt(std::size_t index) const {
    const auto at = place(index);
    return at.array == static_cast<std::size_t>(-1) ? resets[at.reset].localState : arrays[at.array].slotsOf(at.member, at.reset)[0];
}

std::size_t NodeResets::nodeAt(std::size_t index) const {
    const auto at = place(index);
    return at.array == static_cast<std::size_t>(-1) ? resets[at.reset].node : arrays[at.array].slotsOf(at.member, at.reset)[1];
}

void resolveArrayMemberParameters(const ResetArray& array, std::size_t member, const EntityValues& liveParameterValues,
                                  const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<double>& out) {
    out.resize(array.parametersPerMember);
    const auto* parameters = array.parametersOf(member);
    for (std::size_t index = 0; index < array.parametersPerMember; ++index) out[index] = resolveParameterValue(parameters[index], liveParameterValues, activeSchedules, time);
}

double evaluateArrayResetTask(const ResetArray& array, std::size_t member, std::size_t reset, const ContributionTask& task, const StateValues& states,
                              const std::vector<double>& parameterValues, double time) {
    // As evaluateResetTasks reads a task's symbols: a parameter's resolved value, the time, or the state its binding reads.
    thread_local std::vector<double> threadSymbols;
    auto& symbols = threadSymbols;  // found once: on macOS each reach for a thread_local is a call of its own
    symbols.resize(task.bindings.size());
    const auto* read = array.slotsOf(member, reset) + 2;
    std::size_t state = 0;
    for (std::size_t index = 0; index < task.bindings.size(); ++index) {
        const auto& binding = task.bindings[index];
        if (binding.source == BindingSource::parameter) symbols[index] = parameterValues.at(binding.parameterIndex);
        else if (binding.source == BindingSource::simulationTime) symbols[index] = time;
        else symbols[index] = states.at(read[state++]);
    }
    return evaluateTask(task, symbols);
}

void evaluateAllResetTasks(const NodeResets& resets, ResetTaskKind kind, const StateValues& localStates, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<unsigned char>* only,
                           std::vector<double>& out) {
    const auto& plain = kind == ResetTaskKind::condition ? resets.conditions : kind == ResetTaskKind::value ? resets.values : resets.crossings;
    out.assign(resets.size(), 0.0);
    std::vector<double> part;
    if (only) {
        const std::vector<unsigned char> plainOnly(only->begin(), only->begin() + static_cast<std::ptrdiff_t>(plain.size()));
        if (std::any_of(plainOnly.begin(), plainOnly.end(), [](unsigned char flag) { return flag != 0; })) {
            evaluateResetTasks(plain, localStates, liveParameterValues, activeSchedules, time, &plainOnly, part);
        }
    } else if (!plain.empty()) {
        evaluateResetTasks(plain, localStates, liveParameterValues, activeSchedules, time, nullptr, part);
    }
    for (std::size_t index = 0; index < part.size() && index < plain.size(); ++index) if (!only || (*only)[index]) out[index] = part[index];
    std::size_t offset = plain.size();
    std::vector<double> parameters;
    std::vector<double> uniqueValues;
    for (const auto& array : resets.arrays) {
        const auto& tasks = kind == ResetTaskKind::condition ? array.conditions : kind == ResetTaskKind::value ? array.values : array.crossings;
        const auto count = tasks.size();
        if (kind == ResetTaskKind::condition && !only && !array.uniqueConditions.empty()) {
            uniqueValues.resize(array.uniqueConditions.size());
            if (array.parametersShared) resolveArrayMemberParameters(array, 0, liveParameterValues, activeSchedules, time, parameters);
            for (std::size_t u = 0; u < array.uniqueConditions.size(); ++u) {
                const auto& entry = array.uniqueConditions[u];
                if (!array.parametersShared) resolveArrayMemberParameters(array, entry.sampleMember, liveParameterValues, activeSchedules, time, parameters);
                uniqueValues[u] = evaluateArrayResetTask(array, entry.sampleMember, entry.reset, array.conditions[entry.reset], localStates, parameters, time);
            }
            for (std::size_t member = 0; member < array.members(); ++member, offset += count) {
                bool resolved = false;
                for (std::size_t reset = 0; reset < count; ++reset) {
                    const auto u = array.memberCondition[member * count + reset];
                    if (u != std::numeric_limits<std::uint32_t>::max()) {
                        out[offset + reset] = uniqueValues[u];
                        continue;
                    }
                    if (!resolved) {
                        resolveArrayMemberParameters(array, member, liveParameterValues, activeSchedules, time, parameters);
                        resolved = true;
                    }
                    out[offset + reset] = evaluateArrayResetTask(array, member, reset, tasks[reset], localStates, parameters, time);
                }
            }
            continue;
        }
        if (kind == ResetTaskKind::crossing && !array.uniqueCrossings.empty()) {
            uniqueValues.resize(array.uniqueCrossings.size());
            if (array.parametersShared) resolveArrayMemberParameters(array, 0, liveParameterValues, activeSchedules, time, parameters);
            for (std::size_t u = 0; u < array.uniqueCrossings.size(); ++u) {
                const auto& entry = array.uniqueCrossings[u];
                if (!array.parametersShared) resolveArrayMemberParameters(array, entry.sampleMember, liveParameterValues, activeSchedules, time, parameters);
                uniqueValues[u] = evaluateArrayResetTask(array, entry.sampleMember, entry.reset, array.crossings[entry.reset], localStates, parameters, time);
            }
            for (std::size_t member = 0; member < array.members(); ++member, offset += count) {
                bool resolved = false;
                for (std::size_t reset = 0; reset < count; ++reset) {
                    if (only && !(*only)[offset + reset]) continue;
                    const auto u = array.memberCrossing[member * count + reset];
                    if (u != std::numeric_limits<std::uint32_t>::max()) {
                        out[offset + reset] = uniqueValues[u];
                        continue;
                    }
                    if (!resolved) {
                        resolveArrayMemberParameters(array, member, liveParameterValues, activeSchedules, time, parameters);
                        resolved = true;
                    }
                    out[offset + reset] = evaluateArrayResetTask(array, member, reset, tasks[reset], localStates, parameters, time);
                }
            }
            continue;
        }
        for (std::size_t member = 0; member < array.members(); ++member, offset += count) {
            bool resolved = false;
            for (std::size_t reset = 0; reset < count; ++reset) {
                if (only && !(*only)[offset + reset]) continue;
                if (!resolved) {
                    resolveArrayMemberParameters(array, member, liveParameterValues, activeSchedules, time, parameters);
                    resolved = true;
                }
                out[offset + reset] = evaluateArrayResetTask(array, member, reset, tasks[reset], localStates, parameters, time);
            }
        }
    }
}

namespace {

template <typename Append>
void appendCanonicalExpression(const CompiledExpression& expression, const ContributionTask& task, const std::vector<std::uint32_t>& stateSlots,
                               const CompiledParameter* parameters, Append& append) {
    append(static_cast<std::uint8_t>(expression.operation));
    if (expression.operation == ExpressionOperation::literal || expression.operation == ExpressionOperation::equal ||
        expression.operation == ExpressionOperation::notEqual) {
        std::uint64_t bits = 0;
        std::memcpy(&bits, &expression.literal, sizeof bits);
        append(bits);
        return;
    }
    if (expression.operation == ExpressionOperation::symbol) {
        if (expression.symbolIndex < task.bindings.size()) {
            const auto& binding = task.bindings[expression.symbolIndex];
            if (binding.source == BindingSource::simulationTime) {
                append('T');
            } else if (binding.source == BindingSource::parameter) {
                append('P');
                const auto& parameter = parameters[binding.parameterIndex];
                std::uint64_t bits = 0;
                std::memcpy(&bits, &parameter.value, sizeof bits);
                append(bits);
                append(static_cast<std::uint8_t>(parameter.live ? 1 : 0));
                append(reinterpret_cast<std::uintptr_t>(parameter.schedule.get()));
                // The id the parameter's value is moved by stays in the key, even for a constant one: an input stream (a live session's
                // appendInputSamples) drives a parameter by this id whether or not it is live, and may begin after the plan is compiled,
                // so two members' constants of one value are one only while they are one parameter. An array's own parameter made live or
                // fitted is linked to one shared parameter (withArrayLiveLinked, withArrayTuningLinked), and is then shared.
                append(parameter.controlId ? parameter.controlId : parameter.id);
            } else {
                append('S');
                append(stateSlots[expression.symbolIndex]);
            }
        } else {
            append('L');
            append(task.latchSlots.at(expression.symbolIndex - task.bindings.size()));
        }
        return;
    }
    append(static_cast<std::uint32_t>(expression.arguments.size()));
    for (const auto& argument : expression.arguments) appendCanonicalExpression(argument, task, stateSlots, parameters, append);
}

void markExpressionUsedSymbols(const CompiledExpression& expression, std::vector<unsigned char>& used) {
    if (expression.operation == ExpressionOperation::symbol && expression.symbolIndex < used.size()) used[expression.symbolIndex] = 1;
    for (const auto& argument : expression.arguments) markExpressionUsedSymbols(argument, used);
}

void buildResetArrayPerNodeTables(ResetArray& array, const std::vector<std::uint32_t>& stateNodeIndexes) {
    const auto memberCount = array.members();
    const auto resetCount = array.resets.size();
    const auto total = memberCount * resetCount;
    constexpr auto none = std::numeric_limits<std::uint32_t>::max();
    array.uniqueConditions.clear();
    array.memberCondition.assign(total, none);
    array.uniqueCrossings.clear();
    array.memberCrossing.assign(total, none);
    array.crossingTargetStart.clear();
    array.crossingTargets.clear();
    array.conditionTargetStart.clear();
    array.conditionTargets.clear();
    array.perMemberNonCrossings.clear();
    array.perMemberCrossings.clear();
    array.hasNonCrossings = false;
    if (!total) return;

    std::unordered_map<std::string, std::uint32_t> condMap;
    std::unordered_map<std::string, std::uint32_t> crossMap;
    std::vector<std::vector<std::uint32_t>> condTargets;
    std::vector<std::vector<std::uint32_t>> crossTargets;
    std::vector<std::vector<std::uint32_t>> bindingSlotByReset(resetCount);
    for (std::size_t reset = 0; reset < resetCount; ++reset) {
        const auto& task = array.conditions[reset];
        bindingSlotByReset[reset].assign(task.bindings.size(), none);
        std::uint32_t pos = 0;
        for (std::size_t b = 0; b < task.bindings.size(); ++b) {
            if (readsState(task.bindings[b])) bindingSlotByReset[reset][b] = pos++;
        }
    }
    std::vector<std::uint32_t> stateSlots;
    for (std::size_t member = 0; member < memberCount; ++member) {
        const auto* params = array.parametersOf(member);
        for (std::size_t reset = 0; reset < resetCount; ++reset) {
            const auto flat = static_cast<std::uint32_t>(member * resetCount + reset);
            const auto* read = array.slotsOf(member, reset) + 2;
            const auto& mapPos = bindingSlotByReset[reset];
            stateSlots.assign(mapPos.size(), 0);
            for (std::size_t b = 0; b < mapPos.size(); ++b) if (mapPos[b] != none) stateSlots[b] = read[mapPos[b]];
            if (auto key = oneEndedTaskKey({&array.conditions[reset]}, {stateSlots}, {params}, stateNodeIndexes)) {
                auto [it, inserted] = condMap.emplace(std::move(*key), static_cast<std::uint32_t>(array.uniqueConditions.size()));
                if (inserted) {
                    array.uniqueConditions.push_back({reset, member});
                    condTargets.emplace_back();
                }
                array.memberCondition[flat] = it->second;
                condTargets[it->second].push_back(flat);
            }
            if (array.resets[reset].crossing) {
                if (auto key = oneEndedTaskKey({&array.crossings[reset]}, {stateSlots}, {params}, stateNodeIndexes)) {
                    auto [it, inserted] = crossMap.emplace(std::move(*key), static_cast<std::uint32_t>(array.uniqueCrossings.size()));
                    if (inserted) {
                        array.uniqueCrossings.push_back({reset, member});
                        crossTargets.emplace_back();
                    }
                    array.memberCrossing[flat] = it->second;
                    crossTargets[it->second].push_back(flat);
                } else {
                    array.perMemberCrossings.push_back(flat);
                }
            } else {
                array.hasNonCrossings = true;
                if (array.memberCondition[flat] == none) array.perMemberNonCrossings.push_back(flat);
            }
        }
    }
    array.crossingTargetStart.reserve(crossTargets.size() + 1);
    array.crossingTargetStart.push_back(0);
    for (const auto& list : crossTargets) {
        array.crossingTargets.insert(array.crossingTargets.end(), list.begin(), list.end());
        array.crossingTargetStart.push_back(static_cast<std::uint32_t>(array.crossingTargets.size()));
    }
    array.conditionTargetStart.reserve(condTargets.size() + 1);
    array.conditionTargetStart.push_back(0);
    for (const auto& list : condTargets) {
        array.conditionTargets.insert(array.conditionTargets.end(), list.begin(), list.end());
        array.conditionTargetStart.push_back(static_cast<std::uint32_t>(array.conditionTargets.size()));
    }
}

// Recommendation 20 under Euler, node by node: a relationship array's equation terms that equal another of their node's share its value at
// each evaluation (nodeSharedGroup); those that read only other nodes' states (the step's snapshot) and no time, latch or parameter a
// control or schedule moves are evaluated once a step for every node (stepSharedTerms, sharedTermSlot; the run uses them only while no
// schedule is active). Only groups of two or more.
void assignArrayTermSharing(ExecutionPlan& plan) {
    constexpr auto none = std::numeric_limits<std::uint32_t>::max();
    struct Place {
        std::size_t node = 0;
        std::size_t task = 0;
    };
    std::unordered_map<std::string, std::vector<Place>> acrossNodes;
    std::vector<std::string> acrossOrder;
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        auto& node = plan.nodes[nodeIndex];
        std::unordered_map<std::string, std::vector<std::size_t>> withinNode;
        std::vector<std::string> withinOrder;
        for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
            auto& task = node.contributions[taskIndex];
            task.nodeSharedGroup = none;
            task.sharedTermSlot = none;
            if (!task.relationshipArrayId || task.implementation != ContributionImplementation::equation) continue;
            std::vector<std::uint32_t> slots(task.bindings.size(), 0);
            std::vector<unsigned char> used(task.bindings.size(), 0);
            markExpressionUsedSymbols(task.expression, used);
            bool local = false;
            bool varies = !task.latchSlots.empty();
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& bound = task.bindings[binding];
                if (bound.source == BindingSource::localState) slots[binding] = static_cast<std::uint32_t>(node.stateIndexes.at(bound.valueIndex));
                else if (bound.source == BindingSource::synchronizationSnapshot) slots[binding] = static_cast<std::uint32_t>(bound.valueIndex);
                if (!used[binding]) continue;
                if (bound.source == BindingSource::localState) local = true;
                else if (bound.source == BindingSource::simulationTime) varies = true;
                else if (bound.source == BindingSource::parameter) {
                    const auto& parameter = task.parameters.at(bound.parameterIndex);
                    if (parameter.live || parameter.schedule) varies = true;
                }
            }
            auto key = oneEndedTaskKey({&task}, {slots}, {task.parameters.data()}, plan.stateNodeIndexes);
            if (!key) continue;
            if (!local && !varies) {
                auto [found, inserted] = acrossNodes.try_emplace(*key);
                if (inserted) acrossOrder.push_back(*key);
                found->second.push_back({nodeIndex, taskIndex});
            } else {
                auto [found, inserted] = withinNode.try_emplace(std::move(*key));
                if (inserted) withinOrder.push_back(found->first);
                found->second.push_back(taskIndex);
            }
        }
        std::uint32_t group = 0;
        for (const auto& key : withinOrder) {
            const auto& tasks = withinNode.at(key);
            if (tasks.size() < 2) continue;
            for (const auto taskIndex : tasks) node.contributions[taskIndex].nodeSharedGroup = group;
            ++group;
        }
    }
    plan.stepSharedTerms.clear();
    for (const auto& key : acrossOrder) {
        const auto& places = acrossNodes.at(key);
        if (places.size() < 2) continue;
        const auto slot = static_cast<std::uint32_t>(plan.stepSharedTerms.size());
        auto canonical = plan.nodes[places.front().node].contributions[places.front().task];
        // Read from the whole vector: a binding to its node's own state (one the expression does not use) by its place there.
        for (auto& bound : canonical.bindings) {
            if (bound.source != BindingSource::localState) continue;
            bound.source = BindingSource::synchronizationSnapshot;
            bound.valueIndex = plan.nodes[places.front().node].stateIndexes.at(bound.valueIndex);
        }
        canonical.sharedTermSlot = none;
        canonical.nodeSharedGroup = none;
        plan.stepSharedTerms.push_back(std::move(canonical));
        for (const auto& place : places) plan.nodes[place.node].contributions[place.task].sharedTermSlot = slot;
    }
}

}  // namespace

std::optional<std::string> oneEndedTaskKey(
    const std::vector<const ContributionTask*>& tasks,
    const std::vector<std::vector<std::uint32_t>>& stateSlotsPerTask,
    const std::vector<const CompiledParameter*>& parametersPerTask,
    const std::vector<std::uint32_t>& stateNodeIndexes,
    std::uint64_t extraTag) {
    constexpr auto none = std::numeric_limits<std::uint32_t>::max();
    std::uint32_t distinctNode = none;
    for (std::size_t t = 0; t < tasks.size(); ++t) {
        const auto& task = *tasks[t];
        std::vector<unsigned char> used(task.bindings.size(), 0);
        markExpressionUsedSymbols(task.expression, used);
        for (std::size_t b = 0; b < task.bindings.size(); ++b) {
            if (!used[b] || !readsState(task.bindings[b])) continue;
            const auto state = stateSlotsPerTask[t][b];
            const auto owner = state < stateNodeIndexes.size() ? stateNodeIndexes[state] : none;
            if (owner == none) return std::nullopt;
            if (distinctNode == none) distinctNode = owner;
            else if (owner != distinctNode) return std::nullopt;
        }
    }
    // Room for it at once: worked out for each of an array's members (a million at the 1,000-neuron array), it is otherwise grown a few
    // bytes at a time, which is a third of its cost. A program's instruction takes at most 27 bytes; an expression is written out whole.
    std::string key;
    std::size_t room = sizeof extraTag + sizeof(std::uint32_t);
    for (const auto* task : tasks) room += 5 + (task->program.instructions.empty() ? 256 : 27 * task->program.instructions.size());
    key.reserve(room);
    const auto append = [&](auto value) {
        const char* bytes = reinterpret_cast<const char*>(&value);
        key.append(bytes, sizeof value);
    };
    append(extraTag);
    append(static_cast<std::uint32_t>(tasks.size()));
    for (std::size_t t = 0; t < tasks.size(); ++t) {
        const auto& task = *tasks[t];
        const auto& slots = stateSlotsPerTask[t];
        const auto* params = parametersPerTask[t];
        if (!task.program.instructions.empty()) {
            append(static_cast<std::uint8_t>(1));
            append(static_cast<std::uint32_t>(task.program.instructions.size()));
            for (const auto& inst : task.program.instructions) {
                append(static_cast<std::uint8_t>(inst.code));
                if (inst.code == InstructionCode::symbol) {
                    if (inst.index < task.bindings.size()) {
                        const auto& binding = task.bindings[inst.index];
                        if (binding.source == BindingSource::simulationTime) {
                            append('T');
                        } else if (binding.source == BindingSource::parameter) {
                            append('P');
                            const auto& parameter = params[binding.parameterIndex];
                            std::uint64_t bits = 0;
                            std::memcpy(&bits, &parameter.value, sizeof bits);
                            append(bits);
                            append(static_cast<std::uint8_t>(parameter.live ? 1 : 0));
                            append(reinterpret_cast<std::uintptr_t>(parameter.schedule.get()));
                            append(parameter.controlId ? parameter.controlId : parameter.id);
                        } else {
                            append('S');
                            append(slots[inst.index]);
                        }
                    } else {
                        append('L');
                        append(task.latchSlots.at(inst.index - task.bindings.size()));
                    }
                } else {
                    append(inst.index);
                    std::uint64_t bits = 0;
                    std::memcpy(&bits, &inst.value, sizeof bits);
                    append(bits);
                }
            }
        } else {
            append(static_cast<std::uint8_t>(0));
            appendCanonicalExpression(task.expression, task, slots, params, append);
        }
    }
    return key;
}

namespace {

// The name of the node a node program runs on, from its owner in words ("node PlantA").
std::string eventNodeName(const NodeProviderTask& task) {
    return task.programOwner.rfind("node ", 0) == 0 ? task.programOwner.substr(5) : task.programOwner;
}

// A node with events (an FMU integrated by Konjugate) owns its states: its program gives their rates, or works their values out at the
// stages, so no relationship, source term or Update may add to them or set them (docs/proposals/modelExchange.md).
// The id of the plan's state at `state` (its place in the state vector).
EntityId idOfState(const ExecutionPlan& plan, std::size_t state) {
    for (const auto& node : plan.nodes) {
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) if (node.stateIndexes[local] == state) return node.stateIds[local];
    }
    return 0;
}

// An algebraic state's name in words ("Junction's voltage"), from the plan.
std::string constraintStateName(const ExecutionPlan& plan, EntityId stateId) {
    const auto found = plan.stateRingLabels.find(stateId);
    return found != plan.stateRingLabels.end() ? found->second : std::string("A state");
}

// What may not set an algebraic state (docs/proposals/algebraicConstraints.md): it is found at every instant, so a term setting its value,
// an Update's relationship equation, a node program's output and a reset are refused, naming it.
CodedError constraintSetError(const ExecutionPlan& plan, EntityId stateId, const std::string& what) {
    const auto name = constraintStateName(plan, stateId);
    std::string message;
    if (what == "reset") {
        message = name + " is found at every instant, so a reset cannot set it. Reset a state it depends on instead.";
        return CodedError("resetOnAlgebraicState", message, MessageArguments().entity("state", "state", std::to_string(stateId), name));
    }
    if (what == "olderProgram") {
        message = name + " is found at every instant so that its equation holds; a program in the older format is held through the step, so its "
            "output cannot be part of that equation. Convert the program to the current format.";
    } else {
        message = name + " is found at every instant so that its equation holds, so nothing can set its value; " +
            (what == "program" ? "a program's output may only add to its equation." : "a part may only add to its equation.");
    }
    return CodedError("algebraicStateSet", message, MessageArguments().entity("state", "state", std::to_string(stateId), name).variant(what));
}

void refuseSettersOfConstraintStates(const ExecutionPlan& plan) {
    std::vector<unsigned char> constrained(plan.initialStates.size(), 0);
    for (const auto state : plan.constraintStates) constrained[state] = 1;
    const auto check = [&](std::size_t state, const std::string& what) {
        if (state < constrained.size() && constrained[state]) throw constraintSetError(plan, idOfState(plan, state), what);
    };
    for (const auto& output : plan.algebraicOutputs) check(output.outputStateIndex, "relationship");
    for (const auto& node : plan.nodes) {
        for (const auto& task : node.valueTerms) check(node.stateIndexes.at(task.outputStateIndex), "relationship");
        for (const auto& task : node.algebraicTasks) check(node.stateIndexes.at(task.outputStateIndex), "term");
        // A version 2 program's output onto one is a part of its residual (residual); one setting its value, an older program's (held through
        // the step, so it cannot follow the state) and a node with events' are refused.
        if (node.nodeProvider) {
            for (const auto& output : node.nodeProvider->outputs) {
                if (output.residual || output.stateIndex >= node.stateIndexes.size()) continue;
                check(node.stateIndexes[output.stateIndex], node.nodeProvider->programVersion == 1 && !node.nodeProvider->withEvents && !output.setsValue ? "olderProgram" : "program");
            }
        }
        if (node.resets) {
            for (std::size_t index = 0; index < node.resets->size(); ++index) {
                const auto local = node.resets->localStateAt(index);
                if (local < node.stateIndexes.size() && constrained[node.stateIndexes[local]]) {
                    throw constraintSetError(plan, idOfState(plan, node.stateIndexes[local]), "reset");
                }
            }
        }
    }
    if (plan.relationshipResets) {
        for (std::size_t index = 0; index < plan.relationshipResets->size(); ++index) {
            const auto node = plan.relationshipResets->nodeAt(index);
            const auto local = plan.relationshipResets->localStateAt(index);
            if (node < plan.nodes.size() && local < plan.nodes[node].stateIndexes.size() && constrained[plan.nodes[node].stateIndexes[local]]) {
                throw constraintSetError(plan, idOfState(plan, plan.nodes[node].stateIndexes[local]), "reset");
            }
        }
    }
}

void refuseTermsOnEventNodeStates(const ExecutionPlan& plan) {
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        const auto& task = *node.nodeProvider;
        const auto owned = [&](std::size_t local) {
            return std::any_of(task.outputs.begin(), task.outputs.end(), [&](const auto& output) { return output.stateIndex == local; });
        };
        for (const auto* tasks : {&node.contributions, &node.algebraicTasks, &node.valueTerms}) {
            for (const auto& term : *tasks) {
                if (!owned(term.outputStateIndex)) continue;
                const auto name = eventNodeName(task);
                throw CodedError("modelExchangeStateTerm", "The states of '" + name + "' are worked out by its FMU, integrated by Konjugate (Model Exchange): "
                    "no relationship or term may change them. Remove the term, or run the FMU in Co-Simulation.",
                    MessageArguments().entity("node", "node", std::to_string(node.nodeId), name));
            }
        }
    }
}

}

std::vector<std::size_t> stageValueOrder(const ExecutionPlan& plan, bool* ring) {
    if (ring) *ring = false;
    struct Entry {
        std::size_t node = 0;
        std::size_t output = 0;
    };
    std::vector<Entry> entries;
    std::unordered_map<std::size_t, std::size_t> entryOfState;
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        for (std::size_t output = 0; output < node.nodeProvider->outputs.size(); ++output) {
            if (!node.nodeProvider->outputs[output].stageValue) continue;
            entryOfState[node.stateIndexes.at(node.nodeProvider->outputs[output].stateIndex)] = entries.size();
            entries.push_back({index, output});
        }
    }
    if (entries.empty()) return {};
    // Each output after the outputs it reads at the same instant, through the inputs it depends on.
    std::vector<std::vector<std::size_t>> after(entries.size());
    std::vector<std::size_t> waiting(entries.size(), 0);
    for (std::size_t entry = 0; entry < entries.size(); ++entry) {
        const auto& node = plan.nodes[entries[entry].node];
        const auto& task = *node.nodeProvider;
        const auto& output = task.outputs[entries[entry].output];
        std::set<std::size_t> read;
        for (const auto& binding : task.bindings) {
            if (output.declaresDependencies && std::find(output.dependsOn.begin(), output.dependsOn.end(), binding.symbol) == output.dependsOn.end()) continue;
            std::size_t state = std::numeric_limits<std::size_t>::max();
            if (binding.source == BindingSource::localState) state = node.stateIndexes.at(binding.valueIndex);
            else if (binding.source == BindingSource::synchronizationSnapshot) state = binding.valueIndex;
            const auto found = entryOfState.find(state);
            if (found != entryOfState.end() && read.insert(found->second).second) {
                after[found->second].push_back(entry);
                ++waiting[entry];
            }
        }
    }
    std::vector<std::size_t> ready;
    for (std::size_t entry = entries.size(); entry-- > 0;) if (!waiting[entry]) ready.push_back(entry);
    std::vector<std::size_t> order;
    std::vector<unsigned char> placed(entries.size(), 0);
    while (!ready.empty()) {
        const auto entry = ready.back();
        ready.pop_back();
        placed[entry] = 1;
        if (order.empty() || order.back() != entries[entry].node) order.push_back(entries[entry].node);
        for (const auto next : after[entry]) if (--waiting[next] == 0) ready.push_back(next);
    }
    if (std::find(placed.begin(), placed.end(), 0) != placed.end()) {
        // A ring: solved at every stage by the instant system (docs/proposals/algebraicConstraints.md), in its order.
        if (ring) *ring = true;
        const auto system = compileInstantSystem(plan);
        return system ? system->nodeOrder : order;
    }
    return order;
}

void applyStageValues(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                      const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator) {
    if (plan.stageValueNodes.empty()) return;
    if (!providerEvaluator) throw std::runtime_error("A node program requires an initialized provider runtime.");
    for (const auto index : plan.stageValueNodes) {
        const auto& node = plan.nodes[index];
        const auto& task = *node.nodeProvider;
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) localStates[local] = states.at(node.stateIndexes[local]);
        const auto inputs = programInputs(task.bindings, localStates, states,
            resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
        const auto outputs = providerEvaluator->evaluateNode(task, inputs, time, 0);
        for (std::size_t position = 0; position < outputs.size(); ++position) {
            const auto& [key, value] = outputs[position];
            const auto slot = nodeProviderOutputSlot(task, key, position);
            if (slot == task.outputs.size() || !task.outputs[slot].stageValue) continue;
            if (!std::isfinite(value)) {
                throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                    MessageArguments().entity("node", "node", std::to_string(task.nodeId), "").text("output", key));
            }
            states.at(node.stateIndexes.at(task.outputs[slot].stateIndex)) = value;
        }
    }
}

ExecutionPlan compileExecutionPlan(const boost::property_tree::ptree& document) {
    return compileExecutionPlan(PtreeModelSource(document));
}

ExecutionPlan compileExecutionPlan(const ModelSource& original) {
    const auto& core = original.core();
    checkRequiredFeatures(core);
    // Parts whose fitted version is in use are read as their equations (docs/proposals/fittedParts.md). A file with one lists
    // "fittedParts" in its requires, so an engine from before refuses it; one that does not is still run as it says, and validation
    // warns (fittedRequiresMissing), as for settlingNodePrograms.
    std::optional<FittedPartsSource> fittedSource;
    if (modelUsesFittedParts(original)) fittedSource.emplace(original);
    const ModelSource& source = fittedSource ? static_cast<const ModelSource&>(*fittedSource) : original;
    // Only a version 2 program reads the model's names, units and labels: worked out the first time one does, not for every model.
    std::optional<ProgramContext> programContextStore;
    const auto programContext = [&]() -> const ProgramContext& {
        if (!programContextStore) programContextStore = scanProgramContext(source);
        return *programContextStore;
    };
    const auto sharedParameters = collectSharedParameters(core);
    // Each state's kind, gathered as the nodes are compiled rather than by a pass of its own over every node (for a model read chunk by
    // chunk, one more reading of every node chunk): what the node pass asks of it is whether one of the node's own states is an Update,
    // known once the node's own states are; whether the document is legacy (no state says its kind), which every node's settling
    // depends on, is applied to them all after the pass.
    StateKinds stateKinds;
    // The conditions of the enabled nodes and relationships (conditionPlan.hpp), kept on found states once every part is compiled.
    std::vector<PendingCondition> pendingConditions;
    const auto subsystemUpdates = readSubsystemUpdates(core);
    std::unordered_map<EntityId, std::shared_ptr<const ParameterSchedule>> storedSchedules;
    ExecutionPlan plan;
    plan.hasCompiledAbsoluteTolerances = true;
    std::unordered_map<EntityId, std::size_t> nodeIndexes;
    // The names of Verlet nodes and their states, for saying in words why one cannot be integrated so.
    std::unordered_map<EntityId, std::string> verletNames;
    // Compact per-node metadata kept across chunks so node property trees can be dropped after each chunk.
    struct StateCompilationSummary {
        EntityId id = 0;
        std::string symbol;
        std::string name;
    };
    struct NodeCompilationSummary {
        std::string name;
        bool hasImplementation = false;
        std::vector<StateCompilationSummary> states;
    };
    std::unordered_map<EntityId, NodeCompilationSummary> nodeSummaries;
    // A disabled node contributes no state and no contribution tasks -- exactly as if it, and
    // every edge touching it, had been deleted from the model. Tracked so the edge loop below
    // can skip edges into a disabled node too, since their endpoint's state was never allocated.
    std::unordered_set<EntityId> disabledNodeIds;
    source.forEachNode([&](const boost::property_tree::ptree& node) {
        const auto rawNodeId = idValue(node, "id");
        noteStateKinds(stateKinds, node);
        {
            NodeCompilationSummary summary;
            summary.name = value(node, "name");
            summary.hasImplementation = static_cast<bool>(node.get_child_optional("implementation"));
            if (const auto states = node.get_child_optional("states")) {
                summary.states.reserve(states->size());
                for (const auto& stateItem : *states) {
                    const auto stateId = idValue(stateItem.second, "id");
                    if (const auto tol = stateItem.second.get_optional<std::string>("numerics.absoluteTolerance")) {
                        plan.stateAbsoluteToleranceTexts.emplace_back(stateId, *tol);
                    }
                    summary.states.push_back({stateId, value(stateItem.second, "symbol"), value(stateItem.second, "name")});
                    // An algebraic state's name, known before its node's terms are compiled, so one setting it is refused by that name.
                    if (stateKinds.algebraic.contains(stateId)) {
                        const auto& said = summary.states.back();
                        const auto& symbol = said.symbol.empty() ? said.name : said.symbol;
                        plan.stateRingLabels[stateId] = summary.name.empty() ? symbol : summary.name + "'s " + symbol;
                    }
                }
            }
            nodeSummaries[rawNodeId] = std::move(summary);
        }
        if (value(node, "enabled") == "false") {
            disabledNodeIds.insert(rawNodeId);
            return;
        }
        noteConditions(pendingConditions, node, false);
        NodeExecutionPlan compiledNode;
        compiledNode.nodeId = rawNodeId;
        compiledNode.substeps = node.get<std::size_t>("numerics.substepsPerGlobalStep", 1);
        const auto integration = node.get<std::string>("numerics.integration", "explicit");
        if (integration != "explicit" && integration != "semiImplicit" && integration != "verlet") {
            throw std::runtime_error("A node's numerics.integration must be explicit, semiImplicit or verlet.");
        }
        compiledNode.semiImplicit = integration == "semiImplicit";
        compiledNode.verlet = integration == "verlet";
        if (compiledNode.verlet) {
            verletNames[compiledNode.nodeId] = value(node, "name");
            for (const auto& stateItem : node.get_child("states")) verletNames[idValue(stateItem.second, "id")] = value(stateItem.second, "name");
        }
        // How its Updates are worked out: settled within the step, or once per step; a legacy document settles them all.
        const auto updates = value(node, "updates");
        if (!updates.empty() && updates != "oncePerStep" && updates != "settle") throw std::runtime_error("A node's updates must be oncePerStep or settle.");
        // A legacy document settles every node's Updates: applied once every node's states are read, after this pass.
        compiledNode.settles = updates == "settle";
        // Whether a ring of its settling Updates is solved at once by Newton: the node's own numerics.settleRings, else that of a settling
        // subsystem whose settling reaches it (below).
        const auto settleRings = node.get<std::string>("numerics.settleRings", "");
        if (!settleRings.empty() && settleRings != "solve") throw std::runtime_error("A node's numerics.settleRings must be solve.");
        compiledNode.settleRingsSolve = settleRings == "solve";
        // The nearest that says decides (docs/proposals/updateTiming.md): the node, then the subsystem it is in, then the one
        // around that; a node nothing says anything for is once per step. Its limit is the largest the node or a settling
        // subsystem whose settling reaches it gives -- each saying settle, out to the first saying oncePerStep -- 1000 when none
        // gives one. A node in no subsystem that says is as it says.
        std::optional<std::size_t> limit;
        if (node.get_child_optional("updatesLimit")) limit = node.get<std::size_t>("updatesLimit");
        if (limit && !*limit) throw std::runtime_error("A node's updatesLimit must be a positive whole number.");
        if (!subsystemUpdates.empty() && !value(node, "subsystemId").empty() && value(node, "subsystemId") != "null") {
            bool decided = !updates.empty();
            auto at = subsystemUpdates.find(idValue(node, "subsystemId"));
            for (std::size_t depth = 0; at != subsystemUpdates.end() && depth <= subsystemUpdates.size(); ++depth) {
                // Once per step from here out: its contents are once per step unless they say otherwise, and no settling around reaches them.
                if (at->second.says && !at->second.settles) break;
                if (at->second.settles) {
                    if (!decided) {
                        compiledNode.settles = true;
                        decided = true;
                    }
                    if (at->second.limit) limit = std::max(limit.value_or(0), *at->second.limit);
                    if (at->second.solvesRings) compiledNode.settleRingsSolve = true;
                }
                if (!at->second.hasParent) break;
                at = subsystemUpdates.find(at->second.parent);
            }
        }
        compiledNode.settleLimit = limit.value_or(1000);
        if (!compiledNode.substeps || compiledNode.substeps > 10000) {
            throw std::runtime_error("Node substepsPerGlobalStep must be an integer from 1 through 10000.");
        }
        for (const auto& stateItem : node.get_child("states")) {
            const auto stateId = idValue(stateItem.second, "id");
            compiledNode.stateIds.push_back(stateId);
            compiledNode.stateIndexes.push_back(plan.initialStates.size());
            plan.stateIndexes[stateId] = plan.initialStates.size();
            plan.initialStates.push_back(stateItem.second.get<double>("initialValue", 0));
            // initialValueFixed: false (stage 7, written only when false): a Rate state the start may move onto the derived conditions.
            if (const auto fixed = stateItem.second.get_optional<std::string>("initialValueFixed"); fixed && *fixed == "false") {
                plan.startsNear.push_back(plan.initialStates.size() - 1);
            }
            plan.stateNodes[stateId] = compiledNode.nodeId;
            plan.stateIds.push_back(stateId);
        }
        std::unordered_map<EntityId, std::size_t> localStateIndexes;
        for (std::size_t index = 0; index < compiledNode.stateIds.size(); ++index) {
            localStateIndexes[compiledNode.stateIds[index]] = index;
        }
        std::size_t sequence = 0;
        std::vector<ContributionTask> algebraicCandidates;
        for (const auto& termItem : node.get_child("sourceTerms")) {
            const auto& term = termItem.second;
            const auto termImplementationKind = value(term, "implementation.kind");
            const auto termProgrammable = termImplementationKind == "cpp" || termImplementationKind == "python";
            const bool termSetsValue = value(term, "setsValue") == "true";
            ContributionTask task;
            task.sequence = sequence++;
            task.sourceId = idValue(term, "id");
            task.outputStateId = idValue(term, termProgrammable ? "implementation.output.stateId" : "expressionModel.output.stateId");
            task.outputStateIndex = localStateIndexes.at(task.outputStateId);
            task.bindings = compileBindings(term.get_child(termProgrammable ? "implementation.bindings" : "expressionModel.bindings"),
                compiledNode.nodeId, true, plan.stateIndexes, localStateIndexes, termProgrammable ? "key" : "symbol");
            if (const auto parameters = term.get_child_optional("parameters")) for (const auto& parameterItem : *parameters) {
                const auto& parameter = parameterItem.second;
                task.parameters.push_back(compileParameter(parameter, sharedParameters, storedSchedules));
            }
            if (termProgrammable) {
                task.implementation = termImplementationKind == "cpp"
                    ? ContributionImplementation::cppProvider : ContributionImplementation::pythonProvider;
                task.providerSource = programSource(term.get_child("implementation"));
                task.providerOutputKey = value(term, "implementation.output.key");
                task.programVersion = programVersionOf(term.get_child("implementation"));
                if (task.programVersion == 2) {
                    task.programOwner = "node " + value(node, "name") + "'s own part";
                    task.programSeed = term.get<std::uint64_t>("implementation.seed", 0);
                    task.outputUnit = programContext().stateUnits.contains(task.outputStateId) ? programContext().stateUnits.at(task.outputStateId) : "";
                    task.outputLabel = programContext().stateLabels.contains(task.outputStateId) ? programContext().stateLabels.at(task.outputStateId) : "";
                    task.programOwnerKind = 1;
                    bindProgramUnits(task.bindings, programContext());
                    compiledNode.hasVersion2Programs = true;
                }
            } else {
                task.expression = compileExpression(term.get_child("expressionModel.mathJson"));
            }
            bindTask(task);
            compiledNode.estimatedOperationsPerSubstep += termProgrammable ? task.bindings.size() + 1 : task.expression.operationCount();
            // A part of an algebraic state's residual (docs/proposals/algebraicConstraints.md): summed into it, never integrated. It cannot
            // set the state's value, which is found, not set.
            if (stateKinds.algebraic.contains(task.outputStateId)) {
                if (termSetsValue) throw constraintSetError(plan, task.outputStateId, "term");
                // A version 1 program's part is named as a version 2 program's is, for the finding that it is held (constraintThroughHeldPart).
                if (task.implementation != ContributionImplementation::equation && task.programVersion != 2) {
                    task.programOwner = "node " + value(node, "name") + "'s own part";
                    task.programOwnerKind = 1;
                }
                plan.residualTasks[compiledNode.nodeId].push_back(std::move(task));
                continue;
            }
            // A term is a value when it says it sets one, or when its state's kind is "update".
            if (termSetsValue || stateKinds.explicitUpdates.contains(task.outputStateId)) algebraicCandidates.push_back(std::move(task));
            else compiledNode.contributions.push_back(std::move(task));
        }
        // Algebraic ("sets the value") source terms are recomputed fresh every substep, never
        // integrated -- see NodeExecutionPlan::algebraicTasks. One may itself bind another
        // algebraic task's own output state (e.g. "y = 2x, z = y + 1"), so they must be stored in
        // dependency order for applyAlgebraicTasks() to evaluate correctly in one pass. Binding
        // one's own output state is rejected outright (not just left for the generic cycle
        // check below) -- that would readmit exactly the hidden-recurrence, solver-specific
        // feedback this mechanism exists to eliminate, not a legitimate algebraic dependency.
        if (!algebraicCandidates.empty()) {
            // Several terms may set one state (they sum): a term reading it comes after every one.
            std::unordered_map<EntityId, std::vector<std::size_t>> algebraicIndexesByStateId;
            for (std::size_t index = 0; index < algebraicCandidates.size(); ++index) {
                algebraicIndexesByStateId[algebraicCandidates[index].outputStateId].push_back(index);
            }
            std::vector<std::vector<EntityId>> statesRead;
            for (const auto& task : algebraicCandidates) {
                statesRead.push_back(localStatesRead(task));
                // An Update may read its own value from the step's start (a counter); a value set at the same instant,
                // as a document without kinds means it, may not.
                if (!stateKinds.explicitUpdates.contains(task.outputStateId) &&
                    std::find(statesRead.back().begin(), statesRead.back().end(), task.outputStateId) != statesRead.back().end()) {
                    throw std::runtime_error(
                        "A node's own part that sets its state directly may not read that state.");
                }
            }
            std::vector<int> visitState(algebraicCandidates.size(), 0); // 0=unvisited, 1=visiting, 2=done
            std::vector<std::size_t> algebraicOrder;
            algebraicOrder.reserve(algebraicCandidates.size());
            std::function<void(std::size_t)> visit = [&](std::size_t index) {
                if (visitState[index] == 2) return;
                // A ring of a node's own terms is no longer refused: the update phase sweeps it. Here it keeps the order
                // it is found in.
                if (visitState[index] == 1) return;
                visitState[index] = 1;
                for (const auto stateId : statesRead[index]) {
                    if (stateId == algebraicCandidates[index].outputStateId) continue;
                    const auto found = algebraicIndexesByStateId.find(stateId);
                    if (found != algebraicIndexesByStateId.end()) for (const auto writer : found->second) visit(writer);
                }
                visitState[index] = 2;
                algebraicOrder.push_back(index);
            };
            for (std::size_t index = 0; index < algebraicCandidates.size(); ++index) visit(index);
            compiledNode.algebraicTasks.reserve(algebraicOrder.size());
            for (const auto index : algebraicOrder) compiledNode.algebraicTasks.push_back(std::move(algebraicCandidates[index]));
        }
        // The node's resets (docs/proposals/resetAtEvent.md): each on one of its own Rate states, its condition and its value reading the
        // node's own states, its parameters and the time. Only a model with a reset has any, and its file says `requires: ["resets"]`.
        if (const auto resets = node.get_child_optional("resets"); resets && !resets->empty()) {
            if (node.get_child_optional("implementation")) {
                throw CodedError("resetStateInvalid", "A node whose program or FMU owns its states cannot have resets.",
                    MessageArguments().variant("program").entity("node", "node", std::to_string(compiledNode.nodeId), value(node, "name")));
            }
            auto compiled = std::make_shared<NodeResets>();
            std::unordered_map<std::string, EntityId> stateIdsBySymbol;
            std::unordered_map<EntityId, std::string> stateNames;
            for (const auto& stateItem : node.get_child("states")) {
                stateIdsBySymbol[value(stateItem.second, "symbol")] = idValue(stateItem.second, "id");
                stateNames[idValue(stateItem.second, "id")] = value(stateItem.second, "name");
            }
            for (const auto& resetItem : *resets) {
                const auto& reset = resetItem.second;
                CompiledReset entry;
                entry.resetId = idValue(reset, "id");
                if (reset.get_child_optional("stateId")) entry.stateId = idValue(reset, "stateId");
                else if (const auto found = stateIdsBySymbol.find(value(reset, "state")); found != stateIdsBySymbol.end()) entry.stateId = found->second;
                const auto local = localStateIndexes.find(entry.stateId);
                if (local == localStateIndexes.end()) {
                    throw CodedError("resetStateInvalid", "A reset of node " + value(node, "name") + " sets a state the node does not have.",
                        MessageArguments().variant("missing").entity("node", "node", std::to_string(compiledNode.nodeId), value(node, "name")));
                }
                if (stateKinds.explicitUpdates.contains(entry.stateId)) {
                    throw CodedError("resetIntoUpdateState", stateNames[entry.stateId] + " is an Update: it is worked out again at every global "
                        "step, so a value set at an event would last only until then.",
                        MessageArguments().entity("state", "state", std::to_string(entry.stateId), stateNames[entry.stateId]));
                }
                entry.localState = local->second;
                entry.crosses = value(reset, "fires") == "crosses";
                entry.nodeName = value(node, "name");
                entry.stateName = stateNames[entry.stateId];
                ContributionTask condition;
                condition.sourceId = entry.resetId;
                condition.outputStateId = entry.stateId;
                condition.outputStateIndex = entry.localState;
                if (const auto bindings = reset.get_child_optional("bindings")) {
                    condition.bindings = compileBindings(*bindings, compiledNode.nodeId, true, plan.stateIndexes, localStateIndexes, "symbol");
                }
                if (const auto parameters = reset.get_child_optional("parameters")) for (const auto& parameterItem : *parameters) {
                    condition.parameters.push_back(compileParameter(parameterItem.second, sharedParameters, storedSchedules));
                }
                ContributionTask newValue = condition;
                ContributionTask crossing = condition;
                compileResetCrossing(reset, entry, condition, crossing);
                const auto kick = resetKick(reset, entry.stateId);
                entry.adds = static_cast<bool>(kick);
                newValue.expression = compileExpression(kick ? *kick : reset.get_child("value.mathJson"));
                for (auto* task : {&condition, &newValue, &crossing}) {
                    bindTask(*task);
                    task->program = compileExpressionProgram(task->expression);
                }
                compiled->hasCrossings = compiled->hasCrossings || entry.crossing != 0;
                compiled->resets.push_back(std::move(entry));
                compiled->conditions.push_back(std::move(condition));
                compiled->crossings.push_back(std::move(crossing));
                compiled->values.push_back(std::move(newValue));
            }
            compiledNode.resets = std::move(compiled);
        }
        if (const auto implementation = node.get_child_optional("implementation")) {
            const auto kind = value(*implementation, "kind");
            if (kind != "python" && kind != "cpp") {
                throw std::runtime_error("A computational-node provider implementation kind must be python or cpp.");
            }
            NodeProviderTask providerTask;
            providerTask.implementation = kind == "cpp"
                ? ContributionImplementation::cppProvider : ContributionImplementation::pythonProvider;
            providerTask.nodeId = compiledNode.nodeId;
            providerTask.providerSource = programSource(*implementation);
            // A binding to one of this node's own states reads it as it advances, like a source term;
            // one to another node's state reads it from the step's synchronization snapshot, like an
            // edge does. That other node's states may not be indexed yet (nodes compile in document
            // order), so its index is resolved once every node is compiled, below.
            if (const auto bindingsNode = implementation->get_child_optional("bindings")) {
                for (const auto& bindingItem : *bindingsNode) {
                    const auto& binding = bindingItem.second;
                    CompiledBinding compiled;
                    compiled.symbol = value(binding, "key");
                    if (value(binding, "kind") == "parameter") {
                        // A shared parameter, compiled as a parameter linked to it is, so its
                        // schedule and live control apply; one entry however many bindings read it.
                        if (!binding.get_child_optional("sharedParameterId")) {
                            throw std::runtime_error("A computational-node provider binds only shared parameters, by sharedParameterId.");
                        }
                        compiled.source = BindingSource::parameter;
                        compiled.valueId = idValue(binding, "sharedParameterId");
                        auto existing = std::find_if(providerTask.parameters.begin(), providerTask.parameters.end(),
                            [&](const auto& parameter) { return parameter.controlId == compiled.valueId; });
                        if (existing == providerTask.parameters.end()) {
                            boost::property_tree::ptree link;
                            link.put("id", compiled.valueId);
                            link.put("sharedParameterId", compiled.valueId);
                            providerTask.parameters.push_back(compileParameter(link, sharedParameters, storedSchedules));
                            existing = std::prev(providerTask.parameters.end());
                        }
                        compiled.parameterIndex = static_cast<std::size_t>(std::distance(providerTask.parameters.begin(), existing));
                    } else if (value(binding, "kind") == "value") {
                        // A value of its own (an imported FMU's input or parameter given one, fmuResolution.cpp): a parameter
                        // of this provider that stays what it is, its control id one no parameter has, so no live control,
                        // schedule, intervention or fitting run reaches it. The value comes with the run, not in the compiled
                        // program, so changing it does not build the provider again.
                        const auto given = binding.get_optional<double>("value");
                        if (!given || !std::isfinite(*given)) {
                            throw std::runtime_error("A computational-node provider's value binding \"" + compiled.symbol + "\" must give a finite number.");
                        }
                        compiled.source = BindingSource::parameter;
                        compiled.parameterIndex = providerTask.parameters.size();
                        providerTask.parameters.push_back(CompiledParameter{0, *given, false, std::numeric_limits<EntityId>::max()});
                    } else if (value(binding, "kind") == "time") {
                        compiled.source = BindingSource::simulationTime;
                    } else {
                        compiled.valueId = idValue(binding, "stateId");
                        const auto local = localStateIndexes.find(compiled.valueId);
                        compiled.source = local != localStateIndexes.end() ? BindingSource::localState : BindingSource::synchronizationSnapshot;
                        if (local != localStateIndexes.end()) compiled.valueIndex = local->second;
                    }
                    providerTask.bindings.push_back(std::move(compiled));
                }
            }
            for (const auto& outputItem : implementation->get_child("outputs")) {
                const auto& outputEntry = outputItem.second;
                NodeProviderOutputBinding output;
                output.key = value(outputEntry, "key");
                output.stateId = idValue(outputEntry, "stateId");
                output.stateIndex = localStateIndexes.at(output.stateId);
                output.setsValue = value(outputEntry, "setsValue") == "true";
                output.stageValue = value(outputEntry, "stageValue") == "true";
                output.discrete = value(outputEntry, "discrete") == "true";
                if (const auto depends = outputEntry.get_child_optional("dependsOn")) {
                    output.declaresDependencies = true;
                    for (const auto& item : *depends) output.dependsOn.push_back(item.second.get_value<std::string>());
                }
                providerTask.outputs.push_back(std::move(output));
            }
            // A node with events (an FMU integrated by Konjugate, docs/proposals/modelExchange.md): an in-process C++ program in the older
            // format, whose outputs are rates of its own states or values worked out at the stages, never values set by a step.
            providerTask.withEvents = value(*implementation, "withEvents") == "true";
            for (const auto& output : providerTask.outputs) {
                if (output.stageValue && (!providerTask.withEvents || output.setsValue)) {
                    throw std::runtime_error("Only a node integrated by Konjugate (Model Exchange) works out values at the stages.");
                }
                if (!output.stageValue) continue;
                for (const auto& binding : providerTask.bindings) {
                    if (binding.source == BindingSource::localState && binding.valueId == output.stateId) {
                        throw std::runtime_error("A node's output worked out at the stages may not also be one of its own inputs.");
                    }
                }
            }
            if (providerTask.withEvents && (providerTask.implementation != ContributionImplementation::cppProvider ||
                std::any_of(providerTask.outputs.begin(), providerTask.outputs.end(), [](const auto& output) { return output.setsValue; }))) {
                throw std::runtime_error("A node integrated by Konjugate (Model Exchange) runs a C++ program that sets no value by a step.");
            }
            // Same reasoning, and same defensive necessity (main.cpp's run command compiles
            // without validating), as the algebraic-source-term self-reference throw above: a
            // setsValue output reading its own target state back through one of this provider's
            // own (shared, not per-output) bindings would make it a hidden, substep-count-dependent
            // recurrence rather than a genuine algebraic value.
            for (const auto& output : providerTask.outputs) {
                if (!output.setsValue) continue;
                for (const auto& binding : providerTask.bindings) {
                    if (binding.source == BindingSource::localState && binding.valueId == output.stateId) {
                        throw std::runtime_error(
                            "A computational-node-provider output that sets its state's value directly may not also be one of that provider's own input bindings.");
                    }
                }
            }
            providerTask.programVersion = programVersionOf(*implementation);
            if (providerTask.withEvents && providerTask.programVersion != 1) {
                throw std::runtime_error("A node integrated by Konjugate (Model Exchange) runs a program in the older format.");
            }
            // Told of every accepted step as a version 2 program with memory advances (advanceNodePrograms, advancePlanPrograms).
            if (providerTask.withEvents) compiledNode.hasVersion2Programs = true;
            // Whether its outputs into Update states settle with the Updates around them (docs/proposals/updateTiming.md, change 1):
            // only a program in the current format can, as only its evaluate() is pure.
            const auto programUpdates = value(*implementation, "updates");
            if (!programUpdates.empty() && programUpdates != "settle") throw std::runtime_error("A node program's updates must be settle, or left out.");
            providerTask.settles = programUpdates == "settle";
            if (providerTask.settles && providerTask.programVersion != 2) {
                throw std::runtime_error("Only a node program in the current format can settle its values within the step.");
            }
            // Named for every program: a version 2 program's memory names it, and so does a refusal to go on from a checkpoint.
            providerTask.programOwner = "node " + value(node, "name");
            if (providerTask.programVersion == 2) {
                providerTask.programSeed = implementation->get<std::uint64_t>("seed", 0);
                bindProgramUnits(providerTask.bindings, programContext());
                // A version 2 program's output into an Update state is a value, read at the update instant; into a Rate state, a rate.
                for (auto& output : providerTask.outputs) {
                    output.setsValue = output.setsValue || stateKinds.explicitUpdates.contains(output.stateId);
                    output.unit = programContext().stateUnits.contains(output.stateId) ? programContext().stateUnits.at(output.stateId) : "";
                    output.label = programContext().stateLabels.contains(output.stateId) ? programContext().stateLabels.at(output.stateId) : "";
                    // Onto an algebraic state, an output that sets no value is a part of its residual, in the residual's unit (its parts'), not
                    // the state's: no unit is asked of it.
                    if (!output.setsValue && stateKinds.algebraic.contains(output.stateId)) {
                        output.residual = true;
                        output.unit.clear();
                    }
                }
                // One giving only rates has nothing to settle: it is as if it did not say so.
                providerTask.settles = providerTask.settles &&
                    std::any_of(providerTask.outputs.begin(), providerTask.outputs.end(), [](const auto& output) { return output.setsValue; });
                compiledNode.hasVersion2Programs = true;
            }
            providerTask.providerSettings = nodeProgramSettingsJson(*implementation);
            if (!providerTask.providerSettings.empty() && providerTask.programVersion != 1) {
                throw std::runtime_error("Only a node program in the older format takes settings.");
            }
            providerTask.providerProcessKeyCache = programProcessKeyPrefix(providerTask.implementation, providerTask.programVersion) + providerTask.providerSource;
            if (!providerTask.providerSettings.empty()) providerTask.providerProcessKeyCache += "\nsettings:" + providerTask.providerSettings;
            indexNodeProviderOutputs(providerTask);
            compiledNode.estimatedOperationsPerSubstep += providerTask.bindings.size() + providerTask.outputs.size() + 1;
            compiledNode.nodeProvider = std::move(providerTask);
        }
        nodeIndexes[compiledNode.nodeId] = plan.nodes.size();
        plan.nodes.push_back(std::move(compiledNode));
    });
    if (stateKinds.legacy) for (auto& compiledNode : plan.nodes) compiledNode.settles = true;

    for (auto& compiledNode : plan.nodes) {
        if (!compiledNode.nodeProvider) continue;
        for (auto& binding : compiledNode.nodeProvider->bindings) {
            if (binding.source != BindingSource::synchronizationSnapshot) continue;
            const auto found = plan.stateIndexes.find(binding.valueId);
            if (found == plan.stateIndexes.end()) {
                throw std::runtime_error("A computational-node provider binding references a state of a missing or disabled node.");
            }
            binding.valueIndex = found->second;
        }
    }
    bool stageValueRing = false;
    plan.stageValueNodes = stageValueOrder(plan, &stageValueRing);
    // A ring of them (docs/proposals/algebraicConstraints.md, stage 1): the instant system, solved by Newton at every stage; its nodes'
    // gradients left to differences. A model without one keeps no instant system and today's path.
    if (stageValueRing) {
        plan.instantSystem = compileInstantSystem(plan);
        if (plan.instantSystem) {
            plan.stageValueNodes = plan.instantSystem->nodeOrder;
            for (const auto& block : plan.instantSystem->blocks) {
                if (!block.newton) continue;
                for (const auto node : block.nodes) plan.nodes[node].nodeProvider->inLoop = true;
            }
        }
    }

    std::shared_ptr<NodeResets> relationshipResets;
    // An array member's resets, while one is compiled for its array (below), rather than the plan's.
    std::vector<MemberReset>* memberResets = nullptr;
    EntityId currentRelationshipArrayId = 0;
    // Each relationship, the model's own and then every relationship array's members, each made for the call and compiled (docs/relationshipArrays.md),
    // so the tree never holds an array's members all at once.
    const auto compileRelationship = [&](const boost::property_tree::ptree& edge) {
        // Same rule as a disabled node: skip a disabled edge, or one whose endpoint is disabled
        // (that endpoint's state was never allocated above, so its output/binding lookups below
        // would otherwise throw).
        if (value(edge, "enabled") == "false" ||
            disabledNodeIds.contains(idValue(edge, "source.nodeId")) ||
            disabledNodeIds.contains(idValue(edge, "target.nodeId"))) {
            return;
        }
        // Its conditions (docs/proposals/algebraicConstraints.md, Conditions and found states), kept on found states once every part is.
        noteConditions(pendingConditions, edge, true);
        // The relationship's resets (docs/proposals/resetAtEvent.md, stage 3): each sets a Rate state of one of its ends, reading both ends'
        // states, the relationship's parameters and the time from the plan's whole state vector. A relationship with resets and no equation
        // (a collision) adds no term.
        if (const auto resets = edge.get_child_optional("resets"); resets && !resets->empty()) {
            if (!relationshipResets) relationshipResets = std::make_shared<NodeResets>();
            const std::unordered_map<EntityId, std::size_t> noLocalStates;
            for (const auto& resetItem : *resets) {
                const auto& reset = resetItem.second;
                const auto role = value(reset, "role");
                CompiledReset entry;
                entry.resetId = idValue(reset, "id");
                entry.relationship = true;
                entry.ownerId = idValue(edge, "id");
                entry.nodeName = value(edge, "name");
                const auto messageArguments = [&](const std::string& variant) {
                    return MessageArguments().variant(variant).entity("node", "relationship", std::to_string(entry.ownerId), entry.nodeName);
                };
                if (role != "source" && role != "target") {
                    throw CodedError("resetStateInvalid", "A reset of relationship " + entry.nodeName + " must say which end's state it sets.", messageArguments("role"));
                }
                const auto endNodeId = idValue(edge, role + ".nodeId");
                const auto endFound = nodeSummaries.find(endNodeId);
                const NodeCompilationSummary* endNode = endFound == nodeSummaries.end() ? nullptr : &endFound->second;
                if (reset.get_child_optional("stateId")) entry.stateId = idValue(reset, "stateId");
                else if (endNode) for (const auto& stateItem : endNode->states) {
                    if (stateItem.symbol == value(reset, "state")) entry.stateId = stateItem.id;
                }
                const auto owner = plan.stateNodes.find(entry.stateId);
                if (!endNode || owner == plan.stateNodes.end() || owner->second != endNodeId) {
                    throw CodedError("resetStateInvalid", "A reset of relationship " + entry.nodeName + " sets a state its end does not have.",
                        messageArguments("relationshipMissing"));
                }
                if (endNode->hasImplementation) {
                    throw CodedError("resetStateInvalid", "A relationship's reset cannot set a state of a node whose program or FMU owns its states.",
                        messageArguments("programEnd"));
                }
                for (const auto& stateItem : endNode->states) {
                    if (stateItem.id == entry.stateId) entry.stateName = stateItem.name;
                }
                if (stateKinds.explicitUpdates.contains(entry.stateId)) {
                    throw CodedError("resetIntoUpdateState", entry.stateName + " is an Update: it is worked out again at every global "
                        "step, so a value set at an event would last only until then.",
                        MessageArguments().entity("state", "state", std::to_string(entry.stateId), entry.stateName));
                }
                entry.localState = plan.stateIndexes.at(entry.stateId);
                entry.node = nodeIndexes.at(endNodeId);
                entry.crosses = value(reset, "fires") == "crosses";
                ContributionTask condition;
                condition.sourceId = entry.resetId;
                condition.outputStateId = entry.stateId;
                condition.outputStateIndex = entry.localState;
                if (const auto bindings = reset.get_child_optional("bindings")) {
                    condition.bindings = compileBindings(*bindings, 0, false, plan.stateIndexes, noLocalStates, "symbol");
                }
                if (const auto parameters = edge.get_child_optional("parameters")) for (const auto& parameterItem : *parameters) {
                    condition.parameters.push_back(compileParameter(parameterItem.second, sharedParameters, storedSchedules));
                }
                ContributionTask newValue = condition;
                ContributionTask crossing = condition;
                compileResetCrossing(reset, entry, condition, crossing);
                const auto kick = resetKick(reset, entry.stateId);
                entry.adds = static_cast<bool>(kick);
                newValue.expression = compileExpression(kick ? *kick : reset.get_child("value.mathJson"));
                for (auto* task : {&condition, &newValue, &crossing}) {
                    bindTask(*task);
                    task->program = compileExpressionProgram(task->expression);
                }
                relationshipResets->hasCrossings = relationshipResets->hasCrossings || entry.crossing != 0;
                if (memberResets) {
                    memberResets->push_back({std::move(entry), std::move(condition), std::move(newValue), std::move(crossing)});
                    continue;
                }
                relationshipResets->resets.push_back(std::move(entry));
                relationshipResets->conditions.push_back(std::move(condition));
                relationshipResets->crossings.push_back(std::move(crossing));
                relationshipResets->values.push_back(std::move(newValue));
            }
            if (relationshipResetsOnly(edge)) return;
        }
        // A relationship that only holds (a rigid rod): its conditions, and no term.
        if (relationshipHoldsOnly(edge)) return;
        const auto implementationKind = value(edge, "implementation.kind");
        // An algebraic relationship (equationModel.outputs): compiled apart from the nodes' tasks, as it
        // is evaluated for the whole plan at each synchronization instant.
        if (const auto outputs = edge.get_child_optional("equationModel.outputs")) {
            compileAlgebraicRelationship(plan, edge, *outputs, sharedParameters, storedSchedules);
            return;
        }
        const auto programmable = implementationKind == "cpp" || implementationKind == "python";
        const auto outputRole = value(edge, programmable ? "implementation.output.role" : "equationModel.output.role");
        const auto severalOutputs = programmable && edge.get_child_optional("implementation.outputs") && !edge.get_child("implementation.outputs").empty();
        const auto outputStateId = severalOutputs ? EntityId{0} : idValue(edge, programmable ? "implementation.output.stateId" : "equationModel.output.stateId");
        const auto outputNodeId = severalOutputs ? EntityId{0} : plan.stateNodes.at(outputStateId);

        auto buildContribution = [&](EntityId contributionNodeId, EntityId contributionStateId, bool negate, const std::string& outputKey) {
            auto& contributionNode = plan.nodes.at(nodeIndexes.at(contributionNodeId));
            std::unordered_map<EntityId, std::size_t> localStateIndexes;
            for (std::size_t index = 0; index < contributionNode.stateIds.size(); ++index) {
                localStateIndexes[contributionNode.stateIds[index]] = index;
            }
            ContributionTask task;
            task.sequence = contributionNode.contributions.size();
            task.sourceId = idValue(edge, "id");
            task.relationshipArrayId = currentRelationshipArrayId;
            task.outputStateId = contributionStateId;
            task.outputStateIndex = localStateIndexes.at(contributionStateId);
            task.negateOutput = negate;
            task.bindings = compileBindings(edge.get_child(programmable ? "implementation.bindings" : "equationModel.bindings"),
                contributionNodeId, false, plan.stateIndexes, localStateIndexes, programmable ? "key" : "symbol");
            for (const auto& parameterItem : edge.get_child("parameters")) {
                const auto& parameter = parameterItem.second;
                task.parameters.push_back(compileParameter(parameter, sharedParameters, storedSchedules));
            }
            if (programmable) {
                task.implementation = implementationKind == "cpp"
                    ? ContributionImplementation::cppProvider : ContributionImplementation::pythonProvider;
                task.providerSource = programSource(edge.get_child("implementation"));
                task.providerOutputKey = outputKey;
                task.programVersion = programVersionOf(edge.get_child("implementation"));
                if (task.programVersion == 2) {
                    const auto nodeName = [&](const std::string& end) {
                        const auto found = programContext().nodeNames.find(idValue(edge, end + ".nodeId"));
                        return found != programContext().nodeNames.end() ? found->second : std::string("?");
                    };
                    task.programOwner = "relationship " + nodeName("source") + " → " + nodeName("target");
                    task.programSeed = edge.get<std::uint64_t>("implementation.seed", 0);
                    task.outputUnit = programContext().stateUnits.contains(contributionStateId) ? programContext().stateUnits.at(contributionStateId) : "";
                    task.outputLabel = programContext().stateLabels.contains(contributionStateId) ? programContext().stateLabels.at(contributionStateId) : "";
                    task.programOwnerKind = 2;
                    bindProgramUnits(task.bindings, programContext());
                    contributionNode.hasVersion2Programs = true;
                }
            } else {
                task.expression = compileExpression(edge.get_child("equationModel.mathJson"));
            }
            bindTask(task);
            // Into an algebraic state, the term is a part of its residual.
            if (stateKinds.algebraic.contains(contributionStateId)) {
                if (task.implementation != ContributionImplementation::equation && task.programVersion != 2) {
                    const auto nodeName = [&](const std::string& end) {
                        const auto found = programContext().nodeNames.find(idValue(edge, end + ".nodeId"));
                        return found != programContext().nodeNames.end() ? found->second : std::string("?");
                    };
                    task.programOwner = "relationship " + nodeName("source") + " → " + nodeName("target");
                    task.programOwnerKind = 2;
                }
                plan.residualTasks[contributionNode.nodeId].push_back(std::move(task));
                return;
            }
            // Into a state whose kind is "update", the term is a value, worked out after the step.
            if (stateKinds.explicitUpdates.contains(contributionStateId)) {
                contributionNode.valueTerms.push_back(std::move(task));
                return;
            }
            contributionNode.estimatedOperationsPerSubstep += programmable ? task.bindings.size() + 1 : task.expression.operationCount();
            contributionNode.contributions.push_back(std::move(task));
        };

        // A version 2 program with several outputs (implementation.outputs, docs/projectSchema.md): one term per output, each reaching its
        // state, all of them the one program's (a two-way relationship has one output, validated).
        if (const auto outputs = programmable ? edge.get_child_optional("implementation.outputs") : boost::none; outputs && !outputs->empty()) {
            for (const auto& outputItem : *outputs) {
                const auto stateId = idValue(outputItem.second, "stateId");
                const auto found = plan.stateNodes.find(stateId);
                if (found == plan.stateNodes.end()) throw std::runtime_error("A relationship program's output reaches a state that is not in the model.");
                buildContribution(found->second, stateId, false, value(outputItem.second, "key"));
            }
            return;
        }
        buildContribution(outputNodeId, outputStateId, false, value(edge, "implementation.output.key"));

        if (value(edge, "directionality") == "bidirectional") {
            // A bidirectional edge applies the same computed value to both connected nodes, with the sign flipped for the
            // other side -- what leaves one enters the other (see bidirectionalOtherStateId for which state that is).
            const auto otherNodeId = outputRole == "target" ? idValue(edge, "source.nodeId") : idValue(edge, "target.nodeId");
            const auto& otherNode = plan.nodes.at(nodeIndexes.at(otherNodeId));
            if (otherNode.stateIds.empty()) {
                throw std::runtime_error("A two-way relationship's other end has no states.");
            }
            const auto otherStateId = bidirectionalOtherStateId(edge, outputRole, otherNode.stateIds);
            buildContribution(otherNodeId, otherStateId, true, value(edge, "implementation.output.key"));
        }
    };
    source.forEachEdge([&](const boost::property_tree::ptree& edge) {
        if (!isSentinelRelationship(edge)) compileRelationship(edge);
    });
    // Relationship arrays (docs/relationshipArrays.md, stage 1b): when every array's members only reset, each array's resets are compiled
    // once and its members keep only what differs (ResetArray); otherwise every member is compiled as the relationship it stands for.
    bool compileOnce = true;
    source.forEachRelationshipArray([&](const boost::property_tree::ptree& arrayRecord) {
        plan.relationshipArrays.push_back({idValue(arrayRecord, "id"), arrayRecord.get<std::string>("name", arrayRecord.get<std::string>("id", "?"))});
        const auto definition = arrayRecord.get_child_optional("definition");
        if (!definition || !relationshipResetsOnly(*definition) || hasConditions(*definition)) compileOnce = false;
    });
    compileOnce = compileOnce && !plan.relationshipArrays.empty();
    bool compiledOnce = false;
    if (compileOnce) {
        if (!relationshipResets) relationshipResets = std::make_shared<NodeResets>();
        std::size_t currentArray = static_cast<std::size_t>(-1);
        std::vector<MemberReset> compiled;
        memberResets = &compiled;
        // Each node's states' places by symbol, and every place's state id, to read a member's slots from its ends.
        std::unordered_map<EntityId, std::unordered_map<std::string, std::size_t>> placesBySymbol;
        std::unordered_map<std::size_t, std::pair<EntityId, std::string>> stateAtPlace;
        for (const auto& [nodeId, summary] : nodeSummaries) {
            for (const auto& state : summary.states) {
                const auto found = plan.stateIndexes.find(state.id);
                if (found == plan.stateIndexes.end()) continue;
                placesBySymbol[nodeId].emplace(state.symbol, found->second);
                stateAtPlace.emplace(found->second, std::make_pair(nodeId, state.symbol));
            }
        }
        ArrayEnds ends;
        try {
            forEachArrayMemberLazily(source, [&](const ArrayMemberSlot& slot, const std::function<const boost::property_tree::ptree&()>& made) {
                if (slot.array != currentArray) {
                    relationshipResets->arrays.emplace_back();
                    currentArray = slot.array;
                    ends = ArrayEnds{};
                }
                const auto& record = *slot.record;
                auto& array = relationshipResets->arrays.back();
                if (array.resets.empty() || !ends.usable) {
                    const auto& member = made();
                    compiled.clear();
                    compileRelationship(member);
                    if (compiled.empty()) return;
                    const bool first = array.resets.empty();
                    addResetArrayMember(array, slot.id, slot.name, compiled);
                    // Read from its ends only in a uniform array whose ids are first + step·k (listed ids make every member, as the docs say).
                    if (!first || !record.get_child_optional("definition") || !definitionIsUniform(record.get_child("definition"))
                        || record.get_child_optional("memberIds.list")) return;
                    // From the first member: which end and symbol each state its resets set and read is.
                    const auto endOf = [&](std::size_t place) -> std::optional<std::pair<bool, std::string>> {
                        const auto found = stateAtPlace.find(place);
                        if (found == stateAtPlace.end() || (found->second.first != slot.source && found->second.first != slot.target)) return std::nullopt;
                        return std::make_pair(found->second.first == slot.target, found->second.second);
                    };
                    ends.usable = true;
                    ends.step = record.get<EntityId>("memberIds.step", 0);
                    for (std::size_t reset = 0; reset < compiled.size() && ends.usable; ++reset) {
                        const auto sets = endOf(compiled[reset].entry.localState);
                        if (!sets) ends.usable = false;
                        else ends.sets.push_back(*sets);
                        std::vector<std::pair<bool, std::string>> reads;
                        for (const auto position : array.statePositions[reset]) {
                            const auto read = endOf(compiled[reset].condition.bindings[position].valueIndex);
                            if (!read) ends.usable = false;
                            else reads.push_back(*read);
                        }
                        ends.reads.push_back(std::move(reads));
                    }
                    ends.parameters = compiled.front().condition.parameters;
                    for (const auto& parameter : ends.parameters) {
                        if (!ends.step || parameter.id <= slot.id || parameter.id - slot.id >= ends.step) ends.usable = false;
                    }
                    // Members' own values (a weight each, say): each parameter's column, found by its symbol as the member's relationship
                    // is given it (the last column of that symbol), for one not linked to a shared parameter, whose own value is not read.
                    ends.columns.assign(ends.parameters.size(), {});
                    if (slot.ownValues && ends.usable) {
                        const auto definitionParameters = record.get_child_optional("definition.parameters");
                        const auto columns = record.get_child_optional("perMember.parameters");
                        if (!definitionParameters || !columns || definitionParameters->size() != ends.parameters.size()) {
                            ends.usable = false;
                            return;
                        }
                        std::size_t place = 0;
                        for (const auto& [unusedKey, parameter] : *definitionParameters) {
                            if (!parameter.get_child_optional("sharedParameterId")) {
                                const auto symbol = parameter.get<std::string>("symbol", "");
                                const boost::property_tree::ptree* found = nullptr;
                                for (const auto& [columnSymbol, column] : *columns) if (columnSymbol == symbol) found = &column;
                                if (found) {
                                    auto& values = ends.columns[place];
                                    values.reserve(found->size());
                                    for (const auto& [unusedEntryKey, entry] : *found) values.push_back(&entry);
                                }
                            }
                            ++place;
                        }
                    }
                    return;
                }
                // A member after the first: skipped as its relationship would be, else its slots read from its ends.
                if (value(record, "definition.enabled") == "false" || disabledNodeIds.contains(slot.source) || disabledNodeIds.contains(slot.target)) return;
                const auto placeOf = [&](const std::pair<bool, std::string>& end) {
                    return placesBySymbol.at(end.first ? slot.target : slot.source).at(end.second);
                };
                for (std::size_t reset = 0; reset < array.resets.size(); ++reset) {
                    array.slots.push_back(static_cast<std::uint32_t>(placeOf(ends.sets[reset])));
                    array.slots.push_back(static_cast<std::uint32_t>(nodeIndexes.at(ends.sets[reset].first ? slot.target : slot.source)));
                    for (const auto& read : ends.reads[reset]) array.slots.push_back(static_cast<std::uint32_t>(placeOf(read)));
                }
                std::vector<CompiledParameter> parameters(ends.parameters);
                for (std::size_t place = 0; place < parameters.size(); ++place) {
                    auto& parameter = parameters[place];
                    const auto own = parameter.controlId == parameter.id;
                    parameter.id = parameter.id - array.firstMemberId + slot.id;
                    if (own) parameter.controlId = parameter.id;
                    // As compileParameter reads the value its relationship would be given: the entry's, or 0 when it is not a number.
                    const auto& column = ends.columns[place];
                    if (!column.empty()) parameter.value = slot.index < column.size() ? column[slot.index]->get_value<double>(0.0) : 0.0;
                }
                appendMemberParameters(array, parameters);
                array.memberIds.push_back(slot.id);
                array.memberNames.push_back(slot.name);
            });
            compiledOnce = true;
        } catch (const ArrayTemplateMismatch&) {
            relationshipResets->arrays.clear();
        }
        memberResets = nullptr;
        std::erase_if(relationshipResets->arrays, [](const ResetArray& array) { return array.members() == 0; });
    }
    if (!compiledOnce && !plan.relationshipArrays.empty()) {
        forEachArrayMemberIndexed(source, [&](const boost::property_tree::ptree& member, std::size_t arrayIndex) {
            currentRelationshipArrayId = plan.relationshipArrays.at(arrayIndex).id;
            compileRelationship(member);
        });
        currentRelationshipArrayId = 0;
    }
    plan.stateNodeIndexes.assign(plan.initialStates.size(), std::numeric_limits<std::uint32_t>::max());
    for (std::size_t nodeIdx = 0; nodeIdx < plan.nodes.size(); ++nodeIdx) {
        for (const auto stateIdx : plan.nodes[nodeIdx].stateIndexes) {
            if (stateIdx < plan.stateNodeIndexes.size()) plan.stateNodeIndexes[stateIdx] = static_cast<std::uint32_t>(nodeIdx);
        }
    }
    // As the relationships the arrays stand for would leave it: none when no reset is left (every member disabled, say).
    if (relationshipResets && relationshipResets->resets.empty() && relationshipResets->arrays.empty()) relationshipResets.reset();
    if (relationshipResets && !relationshipResets->arrays.empty()) {
        relationshipResets->stateIdAt.assign(plan.initialStates.size(), 0);
        relationshipResets->stateNameAt.assign(plan.initialStates.size(), std::string());
        relationshipResets->stateNodeAt = plan.stateNodeIndexes;
        for (const auto& [nodeId, summary] : nodeSummaries) {
            static_cast<void>(nodeId);
            for (const auto& state : summary.states) {
                const auto found = plan.stateIndexes.find(state.id);
                if (found == plan.stateIndexes.end() || found->second >= relationshipResets->stateIdAt.size()) continue;
                relationshipResets->stateIdAt[found->second] = found->first;
                relationshipResets->stateNameAt[found->second] = state.name;
            }
        }
        for (auto& array : relationshipResets->arrays) buildResetArrayPerNodeTables(array, plan.stateNodeIndexes);
    }
    if (!plan.relationshipArrays.empty()) assignArrayTermSharing(plan);
    for (auto& node : plan.nodes) if (node.verlet) assignVerletParts(node, verletNames);
    orderAlgebraicOutputs(plan);
    buildUpdatePhase(plan);
    // Named in findings: the states of an Update ring, and of a model with algebraic states (docs/proposals/algebraicConstraints.md).
    if (!stateKinds.algebraic.empty() || std::any_of(plan.settleGroups.begin(), plan.settleGroups.end(), [](const auto& group) { return group.ring; })) {
        for (const auto& [nodeId, summary] : nodeSummaries) {
            static_cast<void>(nodeId);
            for (const auto& state : summary.states) {
                const auto& symbol = state.symbol.empty() ? state.name : state.symbol;
                plan.stateRingLabels[state.id] = summary.name.empty() ? symbol : summary.name + "'s " + symbol;
            }
        }
    }
    std::sort(plan.stateIds.begin(), plan.stateIds.end());
    plan.taskSubmissionOrder = planTaskSubmissionOrder(plan.nodes);
    const auto scheduled = [](const std::vector<ContributionTask>& tasks) {
        return std::any_of(tasks.begin(), tasks.end(), [](const auto& task) {
            return std::any_of(task.parameters.begin(), task.parameters.end(), [](const auto& parameter) { return parameter.schedule != nullptr; });
        });
    };
    // Each equation as a program, now that its symbols are bound and nothing changes them.
    for (auto& node : plan.nodes) {
        for (auto* tasks : {&node.contributions, &node.algebraicTasks, &node.valueTerms}) {
            for (auto& task : *tasks) if (task.implementation == ContributionImplementation::equation) task.program = expressionProgram(task.expression);
        }
    }
    for (auto& [nodeId, tasks] : plan.residualTasks) {
        static_cast<void>(nodeId);
        for (auto& task : tasks) if (task.implementation == ContributionImplementation::equation) task.program = expressionProgram(task.expression);
    }
    for (auto& relationship : plan.algebraicRelationships) {
        relationship.definitionPrograms.clear();
        relationship.definitionPrograms.reserve(relationship.definitions.size());
        for (const auto& definition : relationship.definitions) relationship.definitionPrograms.push_back(relationshipProgram(definition, relationship));
    }
    for (auto& output : plan.algebraicOutputs) output.program = relationshipProgram(output.expression, plan.algebraicRelationships[output.relationship]);
    plan.relationshipResets = std::move(relationshipResets);
    for (auto& node : plan.nodes) {
        node.hasParameterSchedules = scheduled(node.contributions) || scheduled(node.algebraicTasks) || (node.nodeProvider &&
            std::any_of(node.nodeProvider->parameters.begin(), node.nodeProvider->parameters.end(), [](const auto& parameter) { return parameter.schedule != nullptr; }));
    }
    // The fitted parts' ranges, each varied input read as its part reads it (a disabled node's part has none).
    if (fittedSource) {
        const std::unordered_map<EntityId, std::size_t> noLocalStates;
        for (const auto& start : fittedSource->startValues()) {
            const auto found = plan.stateIndexes.find(start.stateId);
            if (found == plan.stateIndexes.end()) continue;
            ContributionTask task;
            task.outputStateId = start.stateId;
            task.outputStateIndex = found->second;
            task.bindings = compileBindings(start.bindings, 0, false, plan.stateIndexes, noLocalStates);
            for (const auto& [unused, parameter] : start.parameters) task.parameters.push_back(compileParameter(parameter, sharedParameters, storedSchedules));
            task.expression = compileExpression(start.mathJson);
            bindTask(task);
            task.program = expressionProgram(task.expression);
            plan.fittedStartTasks.push_back(std::move(task));
        }
        for (const auto& check : fittedSource->rangeChecks()) {
            if (check.ownerKind != "relationship" && disabledNodeIds.contains(check.ownerId)) continue;
            CompiledFittedRange range;
            range.ownerId = check.ownerId;
            range.ownerKind = check.ownerKind;
            range.ownerName = check.ownerName;
            range.policy = check.policy == "stop" ? CompiledFittedRange::Policy::stop
                : check.policy == "refuse" ? CompiledFittedRange::Policy::refuse : CompiledFittedRange::Policy::warn;
            bool readable = true;
            for (const auto& input : check.inputs) {
                CompiledFittedRangeInput compiled;
                compiled.key = input.key;
                compiled.scale = input.scale;
                compiled.offset = input.offset;
                compiled.minimum = input.minimum;
                compiled.maximum = input.maximum;
                compiled.value = input.value;
                if (input.source == FittedRangeInput::Source::state) {
                    const auto found = plan.stateIndexes.find(input.stateId);
                    if (found == plan.stateIndexes.end()) {
                        readable = false;
                        break;
                    }
                    compiled.stateIndex = found->second;
                } else if (input.source == FittedRangeInput::Source::time) {
                    compiled.source = CompiledFittedRangeInput::Source::time;
                } else if (input.source == FittedRangeInput::Source::value) {
                    compiled.source = CompiledFittedRangeInput::Source::value;
                } else {
                    compiled.source = CompiledFittedRangeInput::Source::parameter;
                    if (input.source == FittedRangeInput::Source::sharedParameter) {
                        boost::property_tree::ptree link;
                        link.put("id", input.parameterId);
                        link.put("sharedParameterId", input.parameterId);
                        compiled.parameter = compileParameter(link, sharedParameters, storedSchedules);
                    } else {
                        const auto own = std::find_if(check.ownParameters.begin(), check.ownParameters.end(),
                            [&](const auto& parameter) { return idValue(parameter, "id") == input.parameterId; });
                        if (own == check.ownParameters.end()) throw std::runtime_error("A fitted part's parameter binding is unresolved.");
                        compiled.parameter = compileParameter(*own, sharedParameters, storedSchedules);
                    }
                }
                range.inputs.push_back(std::move(compiled));
            }
            if (readable && !range.inputs.empty()) plan.fittedRanges.push_back(std::move(range));
        }
    }
    refuseTermsOnEventNodeStates(plan);
    // Algebraic states (docs/proposals/algebraicConstraints.md, stage 2): nothing may set one, and the instant system that finds them is
    // compiled with every part known, with the nodes with events' outputs it holds. A model without one is left exactly as it was.
    if (!stateKinds.algebraic.empty() || !pendingConditions.empty()) {
        for (const auto stateId : stateKinds.algebraic) {
            const auto found = plan.stateIndexes.find(stateId);
            if (found != plan.stateIndexes.end()) plan.constraintStates.push_back(found->second);
        }
        std::sort(plan.constraintStates.begin(), plan.constraintStates.end());
        // Index reduction (indexReduction.hpp, stage 7): a balance or a condition reaching no unknown is differentiated until it does. Only
        // an equation that was refused before is touched, so a model that ran before keeps its plan.
        IndexReducer reducer(plan);
        reduceBalances(plan, reducer, stateKinds.found);
        // Found states and conditions (conditionPlan.hpp): checked by owner, each condition's residual kept on a found state. A model with
        // neither keeps the plan it had.
        if (!stateKinds.found.empty() || !pendingConditions.empty()) {
            planConditions(plan, pendingConditions, stateKinds.found, [&](const PendingCondition& condition, const NodeExecutionPlan& home, EntityId homeStateId) {
                std::unordered_map<EntityId, std::size_t> localStateIndexes;
                for (std::size_t index = 0; index < home.stateIds.size(); ++index) localStateIndexes[home.stateIds[index]] = index;
                ContributionTask task;
                task.sourceId = condition.id;
                task.outputStateId = homeStateId;
                task.outputStateIndex = localStateIndexes.at(homeStateId);
                // A node's condition reads its own states, whose bindings may leave the node unsaid; read in the home node's own terms when
                // the state is the home node's, else from the whole state vector, as a relationship's term reads its other end.
                boost::property_tree::ptree bindings;
                if (const auto said = condition.tree.get_child_optional("bindings")) bindings = *said;
                for (auto& item : bindings) {
                    const auto kind = value(item.second, "kind");
                    if (kind != "parameter" && kind != "time" && value(item.second, "nodeId").empty()) item.second.put("nodeId", condition.ownerId);
                }
                task.bindings = compileBindings(bindings, home.nodeId, false, plan.stateIndexes, localStateIndexes, "symbol");
                for (const auto& parameterItem : condition.ownerParameters) task.parameters.push_back(compileParameter(parameterItem.second, sharedParameters, storedSchedules));
                if (const auto parameters = condition.tree.get_child_optional("parameters")) {
                    for (const auto& parameterItem : *parameters) task.parameters.push_back(compileParameter(parameterItem.second, sharedParameters, storedSchedules));
                }
                task.expression = compileExpression(conditionResidualTree(condition.tree));
                bindTask(task);
                task.program = expressionProgram(task.expression);
                return task;
            }, &reducer);
        }
        plan.indexReduction = reducer.finish();
        refuseSettersOfConstraintStates(plan);
        plan.instantSystem = compileInstantSystem(plan);
        // A version 2 program that is a part of a residual advances after accepted steps and ticks with its clock as any other does.
        for (auto& node : plan.nodes) {
            const auto parts = plan.residualTasks.find(node.nodeId);
            if (parts == plan.residualTasks.end()) continue;
            for (const auto& task : parts->second) if (task.programVersion == 2) node.residualPrograms.push_back(task);
        }
        if (plan.instantSystem) {
            plan.stageValueNodes.clear();
            for (const auto node : plan.instantSystem->nodeOrder) if (plan.nodes[node].nodeProvider) plan.stageValueNodes.push_back(node);
            for (const auto& block : plan.instantSystem->blocks) {
                if (!block.newton) continue;
                for (const auto node : block.nodes) if (plan.nodes[node].nodeProvider) plan.nodes[node].nodeProvider->inLoop = true;
            }
        }
    }
    return plan;
}

std::vector<std::size_t> planTaskSubmissionOrder(const std::vector<NodeExecutionPlan>& nodes) {
    std::vector<std::size_t> order(nodes.size());
    std::iota(order.begin(), order.end(), 0);
    std::stable_sort(order.begin(), order.end(), [&nodes](std::size_t left, std::size_t right) {
        const auto leftWork = nodes[left].estimatedOperationsPerSubstep * nodes[left].substeps;
        const auto rightWork = nodes[right].estimatedOperationsPerSubstep * nodes[right].substeps;
        return leftWork > rightWork;
    });
    return order;
}

const std::string& providerProcessKey(const ContributionTask& task) {
    return task.providerProcessKeyCache;
}

void indexNodeProviderOutputs(NodeProviderTask& task) {
    task.outputSlots.clear();
    task.outputSlots.reserve(task.outputs.size());
    // emplace keeps the first: a key bound twice names its first output, as a search from the start finds it.
    for (std::size_t slot = 0; slot < task.outputs.size(); ++slot) task.outputSlots.emplace(task.outputs[slot].key, slot);
    task.outputKeysDistinct = task.outputSlots.size() == task.outputs.size();
    task.indexedOutputs = task.outputs.size();
}

std::size_t nodeProviderOutputSlot(const NodeProviderTask& task, const std::string& key, std::size_t position) {
    const auto& outputs = task.outputs;
    if (task.indexedOutputs != outputs.size()) {
        return static_cast<std::size_t>(std::find_if(outputs.begin(), outputs.end(), [&](const auto& output) { return output.key == key; }) - outputs.begin());
    }
    if (task.outputKeysDistinct && position < outputs.size() && outputs[position].key == key) return position;
    const auto found = task.outputSlots.find(key);
    return found != task.outputSlots.end() ? found->second : outputs.size();
}

namespace {

KONJUGATE_HOT_PATH double finalizeContribution(const ContributionTask& task, double contribution) {
    if (task.negateOutput) contribution = -contribution;
    if (!std::isfinite(contribution)) {
        throw CodedError("contributionNonFinite", "A contribution task produced a non-finite derivative.",
            MessageArguments().entity("source", "part", std::to_string(task.sourceId), "").entity("state", "state", std::to_string(task.outputStateId), ""));
    }
    return contribution;
}

}

std::vector<EvaluatedContribution> evaluateContributionTasks(
    const NodeExecutionPlan& node,
    const StateValues& localStates,
    const StateValues& synchronizationSnapshot,
    const NodeParameterValues& parameterValues,
    double simulationTime,
    double stepSize,
    ProviderEvaluator* providerEvaluator,
    std::vector<std::pair<std::size_t, double>>* algebraicNodeProviderWrites,
    const std::vector<double>* nodeProviderParameterValues,
    const std::vector<double>* latches) {
    std::vector<EvaluatedContribution> evaluated;
    std::vector<std::vector<double>> symbolsByTask;
    evaluateContributionTasksInto(node, localStates, synchronizationSnapshot, parameterValues, simulationTime, stepSize, providerEvaluator,
        algebraicNodeProviderWrites, nodeProviderParameterValues, latches, evaluated, symbolsByTask);
    return evaluated;
}

KONJUGATE_HOT_PATH void evaluateContributionTasksInto(
    const NodeExecutionPlan& node,
    const StateValues& localStates,
    const StateValues& synchronizationSnapshot,
    const NodeParameterValues& parameterValues,
    double simulationTime,
    double stepSize,
    ProviderEvaluator* providerEvaluator,
    std::vector<std::pair<std::size_t, double>>* algebraicNodeProviderWrites,
    const std::vector<double>* nodeProviderParameterValues,
    const std::vector<double>* latches,
    std::vector<EvaluatedContribution>& evaluated,
    std::vector<std::vector<double>>& symbolsByTask,
    const std::vector<double>* sharedTermValues) {
    evaluated.clear();
    evaluated.reserve(node.contributions.size());

    // Provider tasks are collected by process key rather than evaluated immediately, so every
    // instance of a shared provider in this node can go out in a single evaluateBatch call
    // instead of one round trip per contribution. A real node typically has only a handful of
    // provider tasks (often exactly one), so this groups by a linear scan over key pointers
    // rather than an unordered_map: providerProcessKey() returns a reference into each task's
    // own precomputed cache, so grouping this way never hashes or copies that (potentially
    // long, since it is derived from the provider's whole inline source) string at all.
    std::vector<std::pair<const std::string*, std::vector<std::size_t>>> providerGroups;
    // Resized, never shrunk: each task's buffer keeps its capacity from one call to the next.
    if (symbolsByTask.size() < node.contributions.size()) symbolsByTask.resize(node.contributions.size());
    // The values of the node's groups of equal terms worked out in this evaluation (stamped with it), the thread's, found only once a call
    // meets a term in a group: on macOS each reach for a thread_local is a call of its own, and most nodes have no such group.
    struct GroupScratch {
        std::vector<double> values;
        std::vector<std::uint64_t> stamps;
        std::uint64_t evaluations = 0;
    };
    // Declared inside a function called only then: passing the declaration of a thread_local reaches for it too.
    const auto threadGroups = []() -> GroupScratch& {
        thread_local GroupScratch scratch;
        return scratch;
    };
    GroupScratch* groups = nullptr;
    std::uint64_t evaluation = 0;

    for (std::size_t taskIndex = 0; taskIndex < node.contributions.size(); ++taskIndex) {
        const auto& task = node.contributions[taskIndex];
        if (sharedTermValues && task.sharedTermSlot < sharedTermValues->size()) {
            evaluated.push_back({task.sequence, task.outputStateIndex, finalizeContribution(task, (*sharedTermValues)[task.sharedTermSlot])});
            continue;
        }
        // A term equal to one of the node's already worked out in this evaluation: its value, read (recommendation 20).
        const bool grouped = task.nodeSharedGroup != std::numeric_limits<std::uint32_t>::max() && task.implementation == ContributionImplementation::equation;
        if (grouped) {
            if (!groups) {
                groups = &threadGroups();
                evaluation = ++groups->evaluations;
            }
            if (groups->values.size() <= task.nodeSharedGroup) {
                groups->values.resize(task.nodeSharedGroup + 1, 0.0);
                groups->stamps.resize(task.nodeSharedGroup + 1, 0);
            }
            if (groups->stamps[task.nodeSharedGroup] == evaluation) {
                evaluated.push_back({task.sequence, task.outputStateIndex, finalizeContribution(task, groups->values[task.nodeSharedGroup])});
                continue;
            }
        }
        auto& symbols = symbolsByTask[taskIndex];
        symbols.resize(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) {
                symbols[index] = parameterValues.at(taskIndex).at(binding.parameterIndex);
            } else if (binding.source == BindingSource::localState) symbols[index] = localStates.at(binding.valueIndex);
            else if (binding.source == BindingSource::simulationTime) symbols[index] = simulationTime;
            else symbols[index] = synchronizationSnapshot.at(binding.valueIndex);
        }
        // A latched condition's comparisons read their latches (event location), after the bindings.
        if (!task.latchSlots.empty()) {
            if (!latches) throw std::runtime_error("A latched condition was evaluated without its latches.");
            for (const auto slot : task.latchSlots) symbols.push_back(latches->at(slot));
        }

        if (task.implementation == ContributionImplementation::equation) {
            const auto value = evaluateTask(task, symbols);
            if (grouped) {
                groups->values[task.nodeSharedGroup] = value;
                groups->stamps[task.nodeSharedGroup] = evaluation;
            }
            const auto contribution = finalizeContribution(task, value);
            evaluated.push_back({task.sequence, task.outputStateIndex, contribution});
        } else {
            const auto& key = providerProcessKey(task);
            const auto found = std::find_if(providerGroups.begin(), providerGroups.end(),
                [&](const auto& group) { return *group.first == key; });
            if (found != providerGroups.end()) found->second.push_back(taskIndex);
            else providerGroups.emplace_back(&key, std::vector<std::size_t>{taskIndex});
        }
    }

    for (const auto& [key, taskIndexes] : providerGroups) {
        if (!providerEvaluator) throw std::runtime_error("A programmable relationship requires an initialized provider runtime.");

        std::vector<const ContributionTask*> tasks;
        std::vector<std::span<const double>> inputs;
        tasks.reserve(taskIndexes.size());
        inputs.reserve(taskIndexes.size());
        for (const auto taskIndex : taskIndexes) {
            tasks.push_back(&node.contributions[taskIndex]);
            inputs.emplace_back(symbolsByTask[taskIndex]);
        }

        const auto results = providerEvaluator->evaluateBatch(tasks, inputs, simulationTime, stepSize);
        if (results.size() != tasks.size()) {
            throw std::runtime_error("A provider batch evaluation returned the wrong number of results.");
        }
        for (std::size_t index = 0; index < tasks.size(); ++index) {
            const auto& task = *tasks[index];
            const auto contribution = finalizeContribution(task, results[index]);
            evaluated.push_back({task.sequence, task.outputStateIndex, contribution});
        }
    }

    // A node program that settles and gives no rate has nothing to give a substep: its values are worked out in the update phase,
    // once a pass or sweep (applyUpdates).
    const bool settlesAll = node.nodeProvider && node.nodeProvider->settles &&
        std::all_of(node.nodeProvider->outputs.begin(), node.nodeProvider->outputs.end(), [](const auto& output) { return output.setsValue; });
    if (node.nodeProvider && !settlesAll) {
        const auto& task = *node.nodeProvider;
        std::vector<double> inputs(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) {
                if (!nodeProviderParameterValues) throw std::runtime_error("A computational-node provider's parameter was evaluated without its values.");
                inputs[index] = nodeProviderParameterValues->at(binding.parameterIndex);
            } else if (binding.source == BindingSource::simulationTime) {
                inputs[index] = simulationTime;
            } else {
                inputs[index] = binding.source == BindingSource::localState
                    ? localStates.at(binding.valueIndex) : synchronizationSnapshot.at(binding.valueIndex);
            }
        }
        if (!providerEvaluator) throw std::runtime_error("A computational-node provider requires an initialized provider runtime.");
        const auto outputs = providerEvaluator->evaluateNode(task, inputs, simulationTime, stepSize);
        for (std::size_t position = 0; position < outputs.size(); ++position) {
            const auto& [outputKey, outputValue] = outputs[position];
            const auto slot = nodeProviderOutputSlot(task, outputKey, position);
            if (slot == task.outputs.size()) {
                throw std::runtime_error("A computational-node provider returned an undeclared output key '" + outputKey + "'.");
            }
            const auto found = task.outputs.begin() + static_cast<std::ptrdiff_t>(slot);
            // A version 2 program's output into an Update state is read at the update instant (applyProgramUpdates), not here.
            if (found->setsValue && task.programVersion == 2) continue;
            // A node with events' output worked out at the stages is written before the nodes reading it (applyStageValues), not here.
            if (found->stageValue || found->residual) continue;
            if (!std::isfinite(outputValue)) {
                throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                    MessageArguments().entity("node", "node", std::to_string(task.nodeId), "").text("output", outputKey));
            }
            if (found->setsValue) {
                // A plain replacement, exactly like applyAlgebraicTasks -- see
                // NodeProviderOutputBinding::setsValue and this function's declaration comment.
                if (!algebraicNodeProviderWrites) {
                    throw std::runtime_error("A setsValue computational-node-provider output requires the caller to accept algebraic writes.");
                }
                algebraicNodeProviderWrites->emplace_back(found->stateIndex, outputValue);
            } else {
                const auto sequence = node.contributions.size() + static_cast<std::size_t>(std::distance(task.outputs.begin(), found));
                evaluated.push_back({sequence, found->stateIndex, outputValue});
            }
        }
    }
}

namespace {
// splitmix64: a well-mixed 64-bit value from any 64-bit input, so noise needs no stored state.
std::uint64_t mixBits(std::uint64_t value) {
    value += 0x9E3779B97F4A7C15ULL;
    value = (value ^ (value >> 30U)) * 0xBF58476D1CE4E5B9ULL;
    value = (value ^ (value >> 27U)) * 0x94D049BB133111EBULL;
    return value ^ (value >> 31U);
}

// A waveform at a time inside its window, as a fraction of its amplitude in [-1, 1].
double waveformUnitValue(const ParameterSchedule& schedule, double elapsed) {
    if (schedule.shape == ParameterSchedule::Shape::noise) {
        // The nth value drawn since the start: the same seed and index always give the same number, so the signal is a
        // function of time alone -- the same at any step size, and unchanged by restoring a checkpoint.
        const auto index = static_cast<std::uint64_t>(std::floor(elapsed * schedule.frequency));
        const auto bits = mixBits(schedule.seed ^ mixBits(index)) >> 11U;
        return static_cast<double>(bits) * (2.0 / 9007199254740992.0) - 1.0;
    }
    const double cycles = elapsed * schedule.frequency + schedule.phaseDegrees / 360.0;
    const double fraction = cycles - std::floor(cycles);
    switch (schedule.shape) {
    case ParameterSchedule::Shape::sine:
        return std::sin(2.0 * std::numbers::pi * cycles);
    case ParameterSchedule::Shape::square:
        return fraction < (schedule.dutyCycle > 0 ? schedule.dutyCycle : 0.5) ? 1.0 : -1.0;
    case ParameterSchedule::Shape::triangle:
        if (fraction < 0.25) return 4.0 * fraction;
        return fraction < 0.75 ? 2.0 - 4.0 * fraction : 4.0 * fraction - 4.0;
    case ParameterSchedule::Shape::sawtooth: {
        const double shifted = fraction + 0.5 - std::floor(fraction + 0.5);
        return 2.0 * shifted - 1.0;
    }
    case ParameterSchedule::Shape::noise:
        break;
    }
    return 0;
}
}

double evaluateParameterSchedule(const ParameterSchedule& schedule, double simulationTime) {
    switch (schedule.mode) {
    case ParameterSchedule::Mode::waveform: {
        const double elapsed = simulationTime - schedule.startTime;
        if (elapsed < 0 || (schedule.duration > 0 && elapsed >= schedule.duration)) return schedule.baseValue;
        return schedule.baseValue + schedule.amplitude * waveformUnitValue(schedule, elapsed);
    }
    case ParameterSchedule::Mode::step:
        return schedule.targetValue;
    case ParameterSchedule::Mode::ramp: {
        const auto elapsed = simulationTime - schedule.startTime;
        if (schedule.duration <= 0 || elapsed >= schedule.duration) return schedule.targetValue;
        if (elapsed <= 0) return schedule.baseValue;
        const auto fraction = elapsed / schedule.duration;
        return schedule.baseValue + fraction * (schedule.targetValue - schedule.baseValue);
    }
    case ParameterSchedule::Mode::pulse: {
        const auto elapsed = simulationTime - schedule.startTime;
        return (elapsed >= 0 && elapsed < schedule.duration) ? schedule.targetValue : schedule.baseValue;
    }
    case ParameterSchedule::Mode::piecewise: {
        if (schedule.samples.empty()) return schedule.baseValue;
        if (simulationTime <= schedule.samples.front().first) return schedule.samples.front().second;
        if (simulationTime >= schedule.samples.back().first) return schedule.samples.back().second;
        // The first sample later than simulationTime (a binary search: a stored schedule may hold a
        // year of daily samples, resolved every substep). Its predecessor is at or before it.
        const auto upper = std::upper_bound(schedule.samples.begin(), schedule.samples.end(), simulationTime,
            [](double time, const auto& sample) { return time < sample.first; });
        const auto [lowerTime, lowerValue] = *(upper - 1);
        if (schedule.hold) return lowerValue;
        const auto [upperTime, upperValue] = *upper;
        const auto fraction = upperTime > lowerTime ? (simulationTime - lowerTime) / (upperTime - lowerTime) : 0.0;
        return lowerValue + fraction * (upperValue - lowerValue);
    }
    }
    return schedule.targetValue;
}

namespace {
// controlId defaults to 0 for a CompiledParameter built directly (tests, tools) rather than through
// compileParameter; those are controlled by their own id.
EntityId controlIdOf(const CompiledParameter& parameter) { return parameter.controlId ? parameter.controlId : parameter.id; }

// Among every schedule recorded for this parameter, the one whose startTime is the latest that
// has already arrived governs -- a later intervention layered onto an earlier one takes over the
// instant it begins, matching how a real operator's most recent decision supersedes an earlier
// one already in effect. Falls through to the flat live-override map, then the compiled constant,
// exactly as before schedules existed, when no schedule for this parameter has started yet.
double resolveParameterValue(const CompiledParameter& parameter, const EntityValues& liveParameterValues,
                              const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    // A stored schedule replaces the constant: the parameter's own value at this time.
    // What was really done comes first: an input stream that has begun gives the value, live or not.
    for (const auto& schedule : activeSchedules) {
        if (schedule.input && schedule.parameterId == controlIdOf(parameter) && schedule.startTime <= simulationTime) {
            return evaluateParameterSchedule(schedule, simulationTime);
        }
    }
    const double ownValue = parameter.schedule ? evaluateParameterSchedule(*parameter.schedule, simulationTime) : parameter.value;
    if (!parameter.live) return ownValue;
    const ParameterSchedule* active = nullptr;
    for (const auto& schedule : activeSchedules) {
        if (schedule.input || schedule.parameterId != controlIdOf(parameter) || schedule.startTime > simulationTime) continue;
        if (!active || schedule.startTime > active->startTime) active = &schedule;
    }
    if (active) return evaluateParameterSchedule(*active, simulationTime);
    const auto override = liveParameterValues.find(controlIdOf(parameter));
    return override != liveParameterValues.end() ? override->second : ownValue;
}
}

namespace {
std::string fittedNumber(double value) {
    char buffer[32];
    std::snprintf(buffer, sizeof buffer, "%.6g", value);
    return buffer;
}
}

std::vector<FittedRangeExcursion> fittedRangeExcursions(const ExecutionPlan& plan, const std::vector<double>& states, const EntityValues& liveParameterValues,
                                                         const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    std::vector<FittedRangeExcursion> found;
    for (std::size_t range = 0; range < plan.fittedRanges.size(); ++range) {
        const auto& inputs = plan.fittedRanges[range].inputs;
        for (std::size_t index = 0; index < inputs.size(); ++index) {
            const auto& input = inputs[index];
            double bound = input.value;
            if (input.source == CompiledFittedRangeInput::Source::state) bound = states.at(input.stateIndex);
            else if (input.source == CompiledFittedRangeInput::Source::time) bound = simulationTime;
            else if (input.source == CompiledFittedRangeInput::Source::parameter) bound = resolveParameterValue(input.parameter, liveParameterValues, activeSchedules, simulationTime);
            const double value = bound * input.scale + input.offset;
            // Not a number is outside every range.
            if (!(value >= input.minimum && value <= input.maximum)) found.push_back({range, index, value});
        }
    }
    return found;
}

bool applyFittedStartValues(const ExecutionPlan& plan, std::vector<double>& states, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    for (const auto& task : plan.fittedStartTasks) {
        std::vector<double> symbols(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) symbols[index] = resolveParameterValue(task.parameters.at(binding.parameterIndex), liveParameterValues, activeSchedules, simulationTime);
            else if (binding.source == BindingSource::simulationTime) symbols[index] = simulationTime;
            else symbols[index] = states.at(binding.valueIndex);
        }
        states.at(task.outputStateIndex) = evaluateTask(task, symbols);
    }
    return !plan.fittedStartTasks.empty();
}

std::string fittedRangeExcursionText(const ExecutionPlan& plan, const FittedRangeExcursion& excursion, double simulationTime) {
    const auto& range = plan.fittedRanges.at(excursion.range);
    const auto& input = range.inputs.at(excursion.input);
    const auto owner = range.ownerKind == "relationship" ? "relationship " + range.ownerName
        : range.ownerKind == "part" ? "node " + range.ownerName + "'s own part" : "node " + range.ownerName;
    return "Input ‘" + input.key + "’ of the fitted version of " + owner + " is " + fittedNumber(excursion.value) + " at t = " + fittedNumber(simulationTime)
        + " s, outside the range it was fitted over, " + fittedNumber(input.minimum) + " to " + fittedNumber(input.maximum) + ".";
}

NodeParameterValues resolveParameterValues(const std::vector<ContributionTask>& tasks, const EntityValues& liveParameterValues,
                                            const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    NodeParameterValues resolved;
    resolveParameterValuesInto(tasks, liveParameterValues, activeSchedules, simulationTime, resolved);
    return resolved;
}

KONJUGATE_HOT_PATH void resolveParameterValuesInto(const std::vector<ContributionTask>& tasks, const EntityValues& liveParameterValues,
                                const std::vector<ParameterSchedule>& activeSchedules, double simulationTime, NodeParameterValues& resolved) {
    // Resized, never shrunk below what it has held: each task's vector keeps its capacity from one call to the next.
    if (resolved.size() < tasks.size()) resolved.resize(tasks.size());
    // Nothing changed by hand and no schedule under way, as in most runs: each parameter is its own value, or its own schedule's at this
    // time, as resolveParameterValue would find after looking through the schedules and the live values for nothing. It is asked for every
    // node at every substep and stage, so the looking cost a tenth of a run.
    if (activeSchedules.empty() && liveParameterValues.empty()) {
        for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
            const auto& parameters = tasks[taskIndex].parameters;
            auto& values = resolved[taskIndex];
            values.resize(parameters.size());
            for (std::size_t index = 0; index < parameters.size(); ++index) {
                const auto& parameter = parameters[index];
                values[index] = parameter.schedule ? evaluateParameterSchedule(*parameter.schedule, simulationTime) : parameter.value;
            }
        }
        return;
    }
    for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
        const auto& parameters = tasks[taskIndex].parameters;
        auto& values = resolved[taskIndex];
        values.resize(parameters.size());
        for (std::size_t index = 0; index < parameters.size(); ++index) {
            values[index] = resolveParameterValue(parameters[index], liveParameterValues, activeSchedules, simulationTime);
        }
    }
}

std::vector<double> resolveNodeProviderParameterValues(const NodeProviderTask& task, const EntityValues& liveParameterValues,
                                                       const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    std::vector<double> values;
    values.reserve(task.parameters.size());
    for (const auto& parameter : task.parameters) values.push_back(resolveParameterValue(parameter, liveParameterValues, activeSchedules, simulationTime));
    return values;
}

NodeParameterValues resolveParameterValues(const NodeExecutionPlan& node, const EntityValues& liveParameterValues,
                                            const std::vector<ParameterSchedule>& activeSchedules, double simulationTime) {
    return resolveParameterValues(node.contributions, liveParameterValues, activeSchedules, simulationTime);
}

ProgramCallContext& programCallContext() noexcept {
    static ProgramCallContext context;
    return context;
}

std::vector<double> programInputs(const std::vector<CompiledBinding>& bindings, const StateValues& localStates, const StateValues& snapshot,
                                  const std::vector<double>& parameterValues, double time) {
    std::vector<double> inputs(bindings.size());
    for (std::size_t index = 0; index < bindings.size(); ++index) {
        const auto& binding = bindings[index];
        if (binding.source == BindingSource::parameter) inputs[index] = parameterValues.at(binding.parameterIndex);
        else if (binding.source == BindingSource::simulationTime) inputs[index] = time;
        else if (binding.source == BindingSource::localState) inputs[index] = localStates.at(binding.valueIndex);
        else inputs[index] = snapshot.at(binding.valueIndex);
    }
    return inputs;
}

std::vector<double> resolveTaskParameterValues(const std::vector<CompiledParameter>& parameters, const EntityValues& liveParameterValues,
                                               const std::vector<ParameterSchedule>& activeSchedules, double time) {
    std::vector<double> values;
    values.reserve(parameters.size());
    for (const auto& parameter : parameters) values.push_back(resolveParameterValue(parameter, liveParameterValues, activeSchedules, time));
    return values;
}

namespace {

// Every version 2 program of a node, once each (a two-way relationship's far end is the same program), with what `want` asks of it:
// those `which` says, the node's own program being apart when it settles.
template <typename Want, typename Visit>
void forEachNodeProgram(const NodeExecutionPlan& node, AdvancedPrograms which, Want&& want, Visit&& visit) {
    if (which == AdvancedPrograms::others) for (const auto* tasks : {&node.contributions, &node.algebraicTasks, &node.valueTerms, &node.residualPrograms}) {
        for (const auto& task : *tasks) {
            if (task.programVersion != 2 || task.negateOutput || !want(task.sourceId)) continue;
            visit(task.sourceId, task.bindings, task.parameters);
        }
    }
    // A node with events is told of each accepted step the same way (NodeWithEvents::acceptedStep, through advancePrograms).
    if (node.nodeProvider && (node.nodeProvider->programVersion == 2 || node.nodeProvider->withEvents) &&
        node.nodeProvider->settles == (which == AdvancedPrograms::settling) && want(node.nodeId)) {
        visit(node.nodeId, node.nodeProvider->bindings, node.nodeProvider->parameters);
    }
}

}

void advanceNodePrograms(const NodeExecutionPlan& node, const StateValues& localStates, const StateValues& snapshot,
                         const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                         double size, ProviderEvaluator* providerEvaluator) {
    if (!node.hasVersion2Programs || !providerEvaluator) return;
    std::vector<ProgramAdvanceCall> calls;
    // A node program that settles advances after the step's Updates instead (advancePlanPrograms).
    forEachNodeProgram(node, AdvancedPrograms::others, [&](EntityId owner) { return providerEvaluator->programAdvancesEachStep(owner); },
        [&](EntityId owner, const std::vector<CompiledBinding>& bindings, const std::vector<CompiledParameter>& parameters) {
            calls.push_back({owner, programInputs(bindings, localStates, snapshot,
                resolveTaskParameterValues(parameters, liveParameterValues, activeSchedules, time), time)});
        });
    if (!calls.empty()) providerEvaluator->advancePrograms(calls, time, size);
}

bool clockTicksAt(double period, double time) noexcept {
    if (!(period > 0)) return false;
    const double ticks = time / period;
    const double whole = std::round(ticks);
    return std::abs(ticks - whole) <= 1e-9 * std::max(1.0, std::abs(whole));
}

void advancePlanPrograms(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, double size, bool clocked,
                         ProviderEvaluator* providerEvaluator, const std::vector<unsigned char>& include, AdvancedPrograms which) {
    if (!providerEvaluator) return;
    // Clocked programs grouped by period, so each batch is told its own period as the step.
    std::vector<std::pair<double, std::vector<ProgramAdvanceCall>>> batches;
    for (std::size_t nodeIndex = 0; nodeIndex < plan.nodes.size(); ++nodeIndex) {
        const auto& node = plan.nodes[nodeIndex];
        if (!node.hasVersion2Programs || (!include.empty() && !include[nodeIndex])) continue;
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = states.at(node.stateIndexes[index]);
        const auto want = [&](EntityId owner) {
            if (!clocked) return providerEvaluator->programAdvancesEachStep(owner);
            return clockTicksAt(providerEvaluator->programClockPeriod(owner), time);
        };
        forEachNodeProgram(node, which, want, [&](EntityId owner, const std::vector<CompiledBinding>& bindings, const std::vector<CompiledParameter>& parameters) {
            const double step = clocked ? providerEvaluator->programClockPeriod(owner) : size;
            auto found = std::find_if(batches.begin(), batches.end(), [&](const auto& batch) { return batch.first == step; });
            if (found == batches.end()) found = batches.insert(batches.end(), {step, {}});
            found->second.push_back({owner, programInputs(bindings, localStates, states,
                resolveTaskParameterValues(parameters, liveParameterValues, activeSchedules, time), time)});
        });
    }
    for (const auto& [step, calls] : batches) providerEvaluator->advancePrograms(calls, time, step);
}

bool planHasProgramUpdates(const ExecutionPlan& plan) {
    return std::any_of(plan.nodes.begin(), plan.nodes.end(), [](const auto& node) {
        return node.nodeProvider && node.nodeProvider->programVersion == 2 && !node.nodeProvider->settles &&
            std::any_of(node.nodeProvider->outputs.begin(), node.nodeProvider->outputs.end(), [](const auto& output) { return output.setsValue; });
    });
}

void applyProgramUpdates(const ExecutionPlan& plan, const StateValues& readStates, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator) {
    for (const auto& node : plan.nodes) {
        // A program that settles has its Update states set in the update phase instead (applyUpdates).
        if (!node.nodeProvider || node.nodeProvider->programVersion != 2 || node.nodeProvider->settles) continue;
        const auto& task = *node.nodeProvider;
        if (std::none_of(task.outputs.begin(), task.outputs.end(), [](const auto& output) { return output.setsValue; })) continue;
        if (!providerEvaluator) throw std::runtime_error("A node program requires an initialized provider runtime.");
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = readStates.at(node.stateIndexes[index]);
        const auto inputs = programInputs(task.bindings, localStates, readStates,
            resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
        const auto outputs = providerEvaluator->evaluateNode(task, inputs, time, 0);
        for (std::size_t position = 0; position < outputs.size(); ++position) {
            const auto& [key, value] = outputs[position];
            const auto slot = nodeProviderOutputSlot(task, key, position);
            if (slot == task.outputs.size() || !task.outputs[slot].setsValue) continue;
            states.at(node.stateIndexes.at(task.outputs[slot].stateIndex)) = value;
        }
    }
}

bool applyInitialNodeOutputs(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator) {
    if (!providerEvaluator) return false;
    // The nodes in dependency order: one reading another's value-setting output starts after it, so it starts with that output's
    // value at the start whatever the order of the nodes in the file; in a ring, in the plan's order.
    std::vector<const NodeExecutionPlan*> pending;
    for (const auto& node : plan.nodes) {
        if (node.nodeProvider && node.nodeProvider->programVersion != 2 && node.nodeProvider->implementation == ContributionImplementation::cppProvider) pending.push_back(&node);
    }
    const auto setBy = [](const NodeExecutionPlan& node, std::size_t stateIndex) {
        return std::any_of(node.nodeProvider->outputs.begin(), node.nodeProvider->outputs.end(),
            [&](const auto& output) { return (output.setsValue || output.stageValue) && node.stateIndexes.at(output.stateIndex) == stateIndex; });
    };
    const auto waits = [&](const NodeExecutionPlan& node) {
        return std::any_of(node.nodeProvider->bindings.begin(), node.nodeProvider->bindings.end(), [&](const auto& binding) {
            return binding.source == BindingSource::synchronizationSnapshot && std::any_of(pending.begin(), pending.end(),
                [&](const auto* other) { return other != &node && setBy(*other, binding.valueIndex); });
        });
    };
    bool written = false;
    while (!pending.empty()) {
        auto next = std::find_if(pending.begin(), pending.end(), [&](const auto* node) { return !waits(*node); });
        if (next == pending.end()) next = pending.begin();
        const auto& node = **next;
        pending.erase(next);
        const auto& task = *node.nodeProvider;
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = states.at(node.stateIndexes[index]);
        const auto inputs = programInputs(task.bindings, localStates, states,
            resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
        const auto outputs = providerEvaluator->initialNodeOutputs(task, inputs, time);
        if (!outputs) continue;
        for (std::size_t position = 0; position < outputs->size(); ++position) {
            const auto& [key, value] = (*outputs)[position];
            const auto slot = nodeProviderOutputSlot(task, key, position);
            if (slot == task.outputs.size()) continue;
            const auto output = task.outputs.begin() + static_cast<std::ptrdiff_t>(slot);
            // A node with events (an FMU integrated by Konjugate) gives its states' starts under their rates' keys, as the FMU has them
            // after its initialization, and its outputs worked out at the stages.
            if (!output->setsValue && !task.withEvents) continue;
            if (!std::isfinite(value)) {
                throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                    MessageArguments().entity("node", "node", std::to_string(task.nodeId), "").text("output", key));
            }
            states.at(node.stateIndexes.at(output->stateIndex)) = value;
            written = true;
        }
    }
    return written;
}

std::vector<std::pair<std::size_t, double>> reduceContributions(
    std::vector<EvaluatedContribution> contributions) {
    std::vector<std::pair<std::size_t, double>> derivatives;
    reduceContributionsInto(contributions, derivatives);
    return derivatives;
}

KONJUGATE_HOT_PATH void reduceContributionsInto(std::vector<EvaluatedContribution>& contributions, std::vector<std::pair<std::size_t, double>>& derivatives) {
    const auto bySequence = [](const auto& left, const auto& right) { return left.sequence < right.sequence; };
    // Usually already in order: then the sort, and the buffer a stable sort may allocate, are skipped. The order is the same either way.
    if (!std::is_sorted(contributions.begin(), contributions.end(), bySequence)) {
        std::stable_sort(contributions.begin(), contributions.end(), bySequence);
    }
    derivatives.clear();
    for (const auto& contribution : contributions) {
        const auto found = std::find_if(derivatives.begin(), derivatives.end(), [&](const auto& derivative) {
            return derivative.first == contribution.outputStateIndex;
        });
        if (found == derivatives.end()) {
            derivatives.emplace_back(contribution.outputStateIndex, contribution.value);
        } else {
            found->second += contribution.value;
        }
    }
}

namespace {

// A value term's value from its symbols' values at evaluationTime: its equation's, or its program's.
double algebraicTaskValue(const ContributionTask& task, const std::vector<double>& symbols, double evaluationTime, double stepSize,
                          ProviderEvaluator* providerEvaluator) {
    double value = 0;
    if (task.implementation == ContributionImplementation::equation) {
        value = evaluateTask(task, symbols);
    } else {
        if (!providerEvaluator) throw std::runtime_error("A node's own part written as a program requires an initialized provider runtime.");
        const std::vector<const ContributionTask*> batchTasks{&task};
        const std::vector<std::span<const double>> inputs{symbols};
        // The provider sees the same instant as the states it reads.
        const auto results = providerEvaluator->evaluateBatch(batchTasks, inputs, evaluationTime, stepSize);
        if (results.size() != 1) throw std::runtime_error("A provider batch evaluation returned the wrong number of results.");
        value = results.front();
    }
    if (!std::isfinite(value)) throw std::runtime_error("A node's own part produced a value that is not a finite number.");
    return value;
}

}

void applyAlgebraicTasks(const std::vector<ContributionTask>& algebraicTasks, StateValues& localStates,
                         const NodeParameterValues& parameterValues, double evaluationTime, double stepSize,
                         ProviderEvaluator* providerEvaluator) {
    // Each state the tasks set is their sum: nothing is carried over from before.
    for (const auto& task : algebraicTasks) localStates.at(task.outputStateIndex) = 0;
    for (std::size_t taskIndex = 0; taskIndex < algebraicTasks.size(); ++taskIndex) {
        const auto& task = algebraicTasks[taskIndex];
        std::vector<double> symbols(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) {
                symbols[index] = parameterValues.at(taskIndex).at(binding.parameterIndex);
            } else if (binding.source == BindingSource::localState) {
                symbols[index] = localStates.at(binding.valueIndex);
            } else if (binding.source == BindingSource::simulationTime) {
                symbols[index] = evaluationTime;
            } else {
                // Structurally unreachable: compileBindings() forces every source term's
                // bindings to BindingSource::localState unconditionally (an algebraic task is
                // always a source term), so this should never fire. Fail loudly rather than
                // silently reading a stale cross-node snapshot if that invariant is ever broken.
                throw std::runtime_error("An algebraic task unexpectedly referenced the cross-node synchronization snapshot.");
            }
        }

        localStates.at(task.outputStateIndex) += algebraicTaskValue(task, symbols, evaluationTime, stepSize, providerEvaluator);
    }
}

void settleAlgebraicStates(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                           double time, double stepSize, ProviderEvaluator* providerEvaluator,
                           const std::vector<ParameterSchedule>& activeSchedules) {
    for (const auto& node : plan.nodes) {
        if (node.algebraicTasks.empty()) continue;
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = states.at(node.stateIndexes[index]);
        const auto parameterValues = resolveParameterValues(node.algebraicTasks, liveParameterValues, activeSchedules, time);
        applyAlgebraicTasks(node.algebraicTasks, localStates, parameterValues, time, stepSize / static_cast<double>(node.substeps), providerEvaluator);
        for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) states.at(node.stateIndexes[index]) = localStates[index];
    }
}

namespace {

// Störmer–Verlet over one global step's substeps (NodeExecutionPlan::verlet). Each substep of size h from t: the first part
// moves by h/2 with its rates read at t, the second by h with its rates read at t + h/2 from the first part's new values,
// and the first by h/2 again with its rates read at t + h from the second part's new values. Within the global step
// nothing a rate reads changes between one substep's end and the next one's start, so the rates read at a substep's end
// are the next substep's rates at its start, evaluated once. Other nodes are read from the snapshot throughout, as under
// Euler: across nodes the step stays first order. A term written as a program is held: evaluated once at the substep's
// start, with the states then, and added to its state's rate through the substep.
StateValues integrateVerletNode(const NodeExecutionPlan& node, StateValues localStates, const StateValues& synchronizationSnapshot,
                                const EntityValues& liveParameterValues, double simulationTime, double nodeTimeStep,
                                ProviderEvaluator* providerEvaluator, const std::vector<ParameterSchedule>& activeSchedules,
                                bool hasSchedules, const std::function<bool(double, StateValues&)>& afterSubstep = {}) {
    NodeExecutionPlan kickTasks;
    NodeExecutionPlan driftTasks;
    NodeExecutionPlan heldTasks;
    std::vector<std::size_t> kicked;
    std::vector<std::size_t> drifted;
    for (const auto& task : node.contributions) {
        const bool first = node.verletKicked.at(task.outputStateIndex);
        auto& indexes = first ? kicked : drifted;
        if (std::find(indexes.begin(), indexes.end(), task.outputStateIndex) == indexes.end()) indexes.push_back(task.outputStateIndex);
        (task.implementation != ContributionImplementation::equation ? heldTasks : first ? kickTasks : driftTasks).contributions.push_back(task);
    }
    const auto resolve = [&](const NodeExecutionPlan& group, double time) {
        return resolveParameterValues(group.contributions, liveParameterValues, activeSchedules, time);
    };
    const auto rates = [&](const NodeExecutionPlan& group, const NodeParameterValues& parameters, double time) {
        std::vector<double> result(localStates.size(), 0.0);
        if (group.contributions.empty()) return result;
        const auto evaluated = evaluateContributionTasks(group, localStates, synchronizationSnapshot, parameters, time, nodeTimeStep, providerEvaluator);
        for (const auto& [index, rate] : reduceContributions(evaluated)) result.at(index) = rate;
        return result;
    };
    auto kickParameters = resolve(kickTasks, simulationTime);
    auto driftParameters = resolve(driftTasks, simulationTime + 0.5 * nodeTimeStep);
    auto heldParameters = resolve(heldTasks, simulationTime);
    const auto half = 0.5 * nodeTimeStep;
    std::vector<double> kick;
    for (std::size_t substep = 0; substep < node.substeps; ++substep) {
        const double start = simulationTime + static_cast<double>(substep) * nodeTimeStep;
        const double middle = start + half;
        const double end = simulationTime + static_cast<double>(substep + 1) * nodeTimeStep;
        if (hasSchedules && substep > 0) heldParameters = resolve(heldTasks, start);
        const auto held = rates(heldTasks, heldParameters, start);
        if (substep == 0) kick = rates(kickTasks, kickParameters, start);
        for (const auto index : kicked) localStates[index] += half * (kick[index] + held[index]);
        if (hasSchedules && substep > 0) driftParameters = resolve(driftTasks, middle);
        const auto drift = rates(driftTasks, driftParameters, middle);
        for (const auto index : drifted) localStates[index] += nodeTimeStep * (drift[index] + held[index]);
        if (hasSchedules) kickParameters = resolve(kickTasks, end);
        kick = rates(kickTasks, kickParameters, end);
        for (const auto index : kicked) localStates[index] += half * (kick[index] + held[index]);
        advanceNodePrograms(node, localStates, synchronizationSnapshot, liveParameterValues, activeSchedules, end, nodeTimeStep, providerEvaluator);
        // The node's resets at the substep's end: the first part's rates are read again from the states they set.
        if (afterSubstep && afterSubstep(end, localStates)) kick = rates(kickTasks, kickParameters, end);
    }
    return localStates;
}

}

void shareMeasuredTime(const std::vector<std::uint64_t>& weights, const std::vector<bool>& included, std::uint64_t total,
                       std::vector<std::uint64_t>& shares) {
    std::size_t entries = 0;
    double weightSum = 0;
    for (std::size_t index = 0; index < weights.size(); ++index) {
        if (!included[index]) continue;
        ++entries;
        weightSum += static_cast<double>(weights[index]);
    }
    if (entries == 0) return;
    const bool byWeight = weightSum > 0;
    const double whole = byWeight ? weightSum : static_cast<double>(entries);
    // Each share: the time up to the end of this entry, rounded down, less that up to the one before, so the rounding spreads over the
    // entries rather than piling onto one; what the last rounding leaves (a nanosecond or so) goes to the last.
    double reachedWeight = 0;
    std::uint64_t assigned = 0;
    std::size_t last = 0;
    for (std::size_t index = 0; index < weights.size(); ++index) {
        if (!included[index]) continue;
        reachedWeight += byWeight ? static_cast<double>(weights[index]) : 1.0;
        const auto reached = std::min(total, static_cast<std::uint64_t>(static_cast<double>(total) * (reachedWeight / whole)));
        shares[index] = reached > assigned ? reached - assigned : 0;
        assigned += shares[index];
        last = index;
    }
    shares[last] += total - assigned;
}

void evaluateResetTasks(const std::vector<ContributionTask>& tasks, const StateValues& localStates, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<unsigned char>* only,
                        std::vector<double>& out) {
    out.resize(tasks.size(), 0.0);
    const auto parameters = resolveParameterValues(tasks, liveParameterValues, activeSchedules, time);
    std::vector<double> symbols;
    for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
        if (only && !(*only)[taskIndex]) continue;
        const auto& task = tasks[taskIndex];
        symbols.resize(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) symbols[index] = parameters.at(taskIndex).at(binding.parameterIndex);
            else if (binding.source == BindingSource::simulationTime) symbols[index] = time;
            else symbols[index] = localStates.at(binding.valueIndex);
        }
        out[taskIndex] = evaluateTask(task, symbols);
    }
}

void readNodeResetConditions(const NodeResets& resets, const StateValues& localStates, const EntityValues& liveParameterValues,
                             const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& held) {
    std::vector<double> values;
    evaluateAllResetTasks(resets, ResetTaskKind::condition, localStates, liveParameterValues, activeSchedules, time, nullptr, values);
    held.resize(values.size());
    for (std::size_t index = 0; index < values.size(); ++index) held[index] = values[index] != 0.0 ? 1 : 0;
}

namespace {

std::string resetTimeText(double time) {
    std::ostringstream text;
    text.precision(10);
    text << time;
    return text.str();
}

}

void throwResetsCascade(const CompiledReset& reset, double time, std::size_t rounds) {
    throw CodedError("resetsCascade", "Resets set each other without end at " + resetTimeText(time) + " s: " + reset.nodeName + "'s reset of " +
        reset.stateName + " fired " + std::to_string(rounds) + " times without time passing. A reset's new value must not make its own "
        "condition become true again.",
        MessageArguments().entity("node", reset.relationship ? "relationship" : "node", reset.relationship ? std::to_string(reset.ownerId) : "", reset.nodeName).entity("state", "state", std::to_string(reset.stateId), reset.stateName)
            .number("time", time).number("rounds", static_cast<double>(rounds)).text("resetId", std::to_string(reset.resetId)));
}

void throwResetValueNotFinite(const CompiledReset& reset, double time) {
    throw CodedError("resetValueNotFinite", reset.nodeName + "'s reset of " + reset.stateName + " gave a value that is not a finite number at " +
        resetTimeText(time) + " s, so the run stopped there.",
        MessageArguments().entity("node", reset.relationship ? "relationship" : "node", reset.relationship ? std::to_string(reset.ownerId) : "", reset.nodeName).entity("state", "state", std::to_string(reset.stateId), reset.stateName)
            .number("time", time).text("resetId", std::to_string(reset.resetId)));
}

void readResetCrossingSides(const NodeResets& resets, const StateValues& localStates, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& sides) {
    sides.assign(resets.size(), 2);
    if (!resets.hasCrossings) return;
    std::vector<unsigned char> only(resets.size(), 0);
    for (std::size_t index = 0; index < only.size(); ++index) only[index] = resets.crossingAt(index) ? 1 : 0;
    std::vector<double> values;
    evaluateAllResetTasks(resets, ResetTaskKind::crossing, localStates, liveParameterValues, activeSchedules, time, &only, values);
    for (std::size_t index = 0; index < only.size(); ++index) if (only[index]) sides[index] = crossingSide(values[index]);
}

bool applyNodeResets(const NodeResets& resets, StateValues& localStates, const EntityValues& liveParameterValues,
                     const std::vector<ParameterSchedule>& activeSchedules, double time, std::vector<unsigned char>& held,
                     std::vector<ResetFiringRecord>& firings, std::vector<unsigned char>* sides) {
    std::vector<std::size_t> states;
    std::vector<unsigned char> crosses;
    std::vector<unsigned char> adds;
    std::vector<unsigned char> crossing;
    for (const auto& reset : resets.resets) {
        states.push_back(reset.localState);
        crosses.push_back(reset.crosses ? 1 : 0);
        adds.push_back(reset.adds ? 1 : 0);
        crossing.push_back(reset.crossing ? 1 : 0);
    }
    integrators::Resets apply(
        [&](double when, const std::vector<double>& values, std::vector<unsigned char>& out) {
            readNodeResetConditions(resets, values, liveParameterValues, activeSchedules, when, out);
        },
        [&](double when, const std::vector<double>& values, const std::vector<unsigned char>& firing, std::vector<double>& out) {
            evaluateResetTasks(resets.values, values, liveParameterValues, activeSchedules, when, &firing, out);
        },
        std::move(states), std::move(crosses), std::move(adds), std::move(crossing));
    apply.held = held;
    // Crossings since the last substep's end, along the flow: each crossing's side then, after its resets, against its side now, before them.
    std::vector<unsigned char> now;
    if (resets.hasCrossings && sides) {
        readResetCrossingSides(resets, localStates, liveParameterValues, activeSchedules, time, now);
        sides->resize(now.size(), 2);
        for (std::size_t index = 0; index < now.size(); ++index) {
            if (resets.resets[index].crossing) apply.crossed[index] = crossingFires(resets.resets[index].crossing, (*sides)[index], now[index]) ? 1 : 0;
        }
    }
    const bool changed = apply.apply(time, localStates, [](double, std::vector<double>&) {});
    held = apply.held;
    // Each crossing's side after this instant's resets: a jump moves it without crossing.
    if (resets.hasCrossings && sides) {
        if (changed) readResetCrossingSides(resets, localStates, liveParameterValues, activeSchedules, time, *sides);
        else *sides = now;
    }
    for (const auto& firing : apply.fired) firings.push_back({firing.time, firing.reset, firing.round, firing.before, firing.after});
    if (apply.conflict) firings.push_back({apply.conflictTime, apply.conflictTaken, 0, 0, 0, true, apply.conflictDropped});
    if (apply.kickInstants) firings.push_back({apply.kicksTime, apply.kicksReset, 0, 0, 0, false, 0, apply.kicksCount, apply.kickInstants});
    if (apply.endless) throwResetsCascade(resets.resets.at(apply.culprit), time, apply.roundLimit);
    if (apply.notFinite) throwResetValueNotFinite(resets.resets.at(apply.culprit), time);
    return changed;
}

NodeIntegrationResult integrateNode(const NodeExecutionPlan& node,
                                    const StateValues& synchronizationSnapshot,
                                    const EntityValues& liveParameterValues,
                                    double simulationTime,
                                    double synchronizationStep,
                                    ProviderEvaluator* providerEvaluator,
                                    const std::vector<ParameterSchedule>& activeSchedules,
                                    double synchronizationEndTime,
                                    bool timeNode,
                                    const std::vector<double>* stepSharedValues) {
    NodeIntegrationResult result;
    integrateNodeInto(node, synchronizationSnapshot, liveParameterValues, simulationTime, synchronizationStep, providerEvaluator, activeSchedules,
        synchronizationEndTime, timeNode, stepSharedValues, result);
    return result;
}

bool solvesAtSubsteps(const ExecutionPlan& plan, std::size_t index) {
    return plan.instantSystem && index < plan.instantSystem->nodeLocalBlocks.size() && !plan.instantSystem->nodeLocalBlocks[index].empty() &&
        plan.nodes[index].substeps > 1;
}

// The substeps of integrateNodeInto, with the hook between them only where one is given: passing the node's states to it from inside the
// loop made every other model's loop reload them (they could change behind each call).
template <bool Hooked>
KONJUGATE_HOT_PATH void integrateNodeSubsteps(const NodeExecutionPlan& node,
                       const StateValues& synchronizationSnapshot,
                       const EntityValues& liveParameterValues,
                       double simulationTime,
                       double synchronizationStep,
                       ProviderEvaluator* providerEvaluator,
                       const std::vector<ParameterSchedule>& activeSchedules,
                       double synchronizationEndTime,
                       bool timeNode,
                       const std::vector<double>* stepSharedValues,
                       NodeIntegrationResult& result,
                       const std::function<void(double, StateValues&)>* afterSubstep) {
    if constexpr (!Hooked) static_cast<void>(afterSubstep);
    // The node's Update states are not worked out here: through the step they hold their values from its start, and the
    // update phase (applyUpdates) sets them after it, from the Rate states this leaves (docs/proposals/ratesAndUpdates.md).
    static_cast<void>(synchronizationEndTime);
    const auto startedAt = timeNode ? computeClockNanoseconds() : std::uint64_t{0};
    const auto elapsedSince = [&] { return timeNode ? computeClockSince(startedAt) : std::uint64_t{0}; };
    // The result's own vectors are worked in, so a caller that keeps its result from one step to the next allocates nothing for them.
    StateValues& localStates = result.states;
    localStates.resize(node.stateIndexes.size());
    for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) {
        localStates[index] = synchronizationSnapshot.at(node.stateIndexes[index]);
    }
    const auto nodeTimeStep = synchronizationStep / static_cast<double>(node.substeps);
    // Re-resolving every substep only matters for a ramp/pulse mid-transition (ordinary live
    // overrides and step schedules are already constant across one global step, same as before
    // schedules existed) -- gated on activeSchedules being non-empty so a node with no pending
    // intervention pays zero extra allocation cost even at node.substeps in the hundreds/thousands
    // (multi-rate models like HFT order routing per docs/proposals/fintechToolbox.md).
    const auto hasSchedules = !activeSchedules.empty() || node.hasParameterSchedules;
    // The node's resets (docs/proposals/resetAtEvent.md, Methods): checked at the end of each substep and applied there, every condition
    // read at the step's start without firing (an edge at the global step's instant is the run's, before this).
    std::vector<unsigned char> resetHeld;
    auto& resetFirings = result.resets;
    resetFirings.clear();
    // Each crossing's side at the step's start, after the instant's jumps (docs/proposals/resetAtEvent.md, Addendum: crossing operators).
    std::vector<unsigned char> resetSides;
    if (node.resets) readNodeResetConditions(*node.resets, localStates, liveParameterValues, activeSchedules, simulationTime, resetHeld);
    if (node.resets && node.resets->hasCrossings) readResetCrossingSides(*node.resets, localStates, liveParameterValues, activeSchedules, simulationTime, resetSides);
    // The states before the last substep's resets, kept when they fired there.
    auto& beforeResets = result.beforeResets;
    beforeResets.clear();
    StateValues before;
    const auto resetAfter = [&](double end, StateValues& values) {
        before = values;
        const auto fired = resetFirings.size();
        const bool changed = applyNodeResets(*node.resets, values, liveParameterValues, activeSchedules, end, resetHeld, resetFirings,
            node.resets->hasCrossings ? &resetSides : nullptr);
        if (resetFirings.size() > fired) beforeResets = before;
        else beforeResets.clear();
        return changed;
    };
    if (node.verlet) {
        auto reached = integrateVerletNode(node, std::move(localStates), synchronizationSnapshot, liveParameterValues, simulationTime,
            nodeTimeStep, providerEvaluator, activeSchedules, hasSchedules,
            node.resets ? std::function<bool(double, StateValues&)>(resetAfter) : std::function<bool(double, StateValues&)>());
        result.states = std::move(reached);
        result.computeNanoseconds = elapsedSince();
        return;
    }
    // What the substeps work in, kept per thread from one call to the next (a node is often integrated one substep a call), so a
    // substep allocates nothing once each has grown: the same values in the same order as when each made its own.
    struct SubstepScratch {
        NodeParameterValues parameterValues;
        NodeParameterValues stateParameters;
        std::vector<EvaluatedContribution> evaluated;
        std::vector<std::vector<double>> symbolsByTask;
        std::vector<std::pair<std::size_t, double>> derivatives;
        std::vector<std::pair<std::size_t, double>> algebraicNodeProviderWrites;
    };
    // The thread's, reached once a call through a function: on macOS each reach for a thread_local is a call of its own, and a function-local
    // one's declaration and each use reached for it separately.
    auto& scratch = []() -> SubstepScratch& {
        thread_local SubstepScratch threadScratch;
        return threadScratch;
    }();
    auto& parameterValues = scratch.parameterValues;
    resolveParameterValuesInto(node.contributions, liveParameterValues, activeSchedules, simulationTime, parameterValues);
    // Semi-implicit: the node's contributions, one group per state it updates, in the node's order.
    std::vector<NodeExecutionPlan> semiImplicitTasks;
    if (node.semiImplicit) {
        if (node.nodeProvider) throw std::runtime_error("A node with a computational-node provider is integrated explicitly.");
        semiImplicitTasks.resize(node.stateIndexes.size());
        for (const auto& task : node.contributions) semiImplicitTasks.at(task.outputStateIndex).contributions.push_back(task);
    }
    auto& evaluated = scratch.evaluated;
    auto& symbolsByTask = scratch.symbolsByTask;
    auto& derivatives = scratch.derivatives;
    auto& algebraicNodeProviderWrites = scratch.algebraicNodeProviderWrites;
    auto& stateParameters = scratch.stateParameters;
    for (std::size_t substep = 0; substep < node.substeps; ++substep) {
        const double substepTime = simulationTime + static_cast<double>(substep) * nodeTimeStep;
        // The node's own blocks of algebraic states found again at the end of the substep before (the global step's end is the run's).
        if constexpr (Hooked) {
            if (substep > 0) (*afterSubstep)(substepTime, localStates);
        }
        if (hasSchedules && substep > 0) {
            resolveParameterValuesInto(node.contributions, liveParameterValues, activeSchedules, substepTime, parameterValues);
        }
        algebraicNodeProviderWrites.clear();
        // The provider's parameters at this substep's start, as its other inputs are read then.
        const auto providerParameterValues = node.nodeProvider && !node.nodeProvider->parameters.empty()
            ? resolveNodeProviderParameterValues(*node.nodeProvider, liveParameterValues, activeSchedules, substepTime) : std::vector<double>{};
        if (node.semiImplicit) {
            // Each state in the node's order, from contributions evaluated with the states updated before it.
            for (std::size_t stateIndex = 0; stateIndex < node.stateIndexes.size(); ++stateIndex) {
                const auto& stateTasks = semiImplicitTasks[stateIndex];
                if (stateTasks.contributions.empty()) continue;
                resolveParameterValuesInto(stateTasks.contributions, liveParameterValues, activeSchedules, substepTime, stateParameters);
                evaluateContributionTasksInto(stateTasks, localStates, synchronizationSnapshot, stateParameters, substepTime, nodeTimeStep, providerEvaluator,
                    nullptr, nullptr, nullptr, evaluated, symbolsByTask, stepSharedValues);
                reduceContributionsInto(evaluated, derivatives);
                for (const auto& derivative : derivatives) localStates.at(derivative.first) += nodeTimeStep * derivative.second;
            }
            advanceNodePrograms(node, localStates, synchronizationSnapshot, liveParameterValues, activeSchedules,
                simulationTime + static_cast<double>(substep + 1) * nodeTimeStep, nodeTimeStep, providerEvaluator);
            if (node.resets) resetAfter(simulationTime + static_cast<double>(substep + 1) * nodeTimeStep, localStates);
            continue;
        }
        evaluateContributionTasksInto(
            node, localStates, synchronizationSnapshot, parameterValues,
            substepTime, nodeTimeStep, providerEvaluator, &algebraicNodeProviderWrites, &providerParameterValues, nullptr,
            evaluated, symbolsByTask, stepSharedValues);
        // Same plain-replacement treatment as applyAlgebraicTasks, applied here rather than inside
        // evaluateContributionTasks itself -- see that function's declaration comment. Order versus
        // the Euler integration below never matters: a setsValue nodeProvider output's state index
        // can never also appear in `derivatives` (validated as its state's sole contributor), so the
        // two loops always touch disjoint state indices.
        for (const auto& [stateIndex, algebraicValue] : algebraicNodeProviderWrites) localStates.at(stateIndex) = algebraicValue;
        reduceContributionsInto(evaluated, derivatives);
        for (const auto& derivative : derivatives) localStates.at(derivative.first) += nodeTimeStep * derivative.second;
        // advance() for the node's version 2 programs with memory, once per substep, with its end and size.
        advanceNodePrograms(node, localStates, synchronizationSnapshot, liveParameterValues, activeSchedules,
            simulationTime + static_cast<double>(substep + 1) * nodeTimeStep, nodeTimeStep, providerEvaluator);
        if (node.resets) resetAfter(simulationTime + static_cast<double>(substep + 1) * nodeTimeStep, localStates);
        // A node with events (an FMU in Model Exchange): its events at the substep's end, after completedIntegratorStep, as resets are
        // applied there (docs/proposals/modelExchange.md, Per method).
        if (node.nodeProvider && node.nodeProvider->withEvents && providerEvaluator) {
            nodeEventsAtSubstepEnd(node, localStates, synchronizationSnapshot, liveParameterValues, activeSchedules,
                simulationTime + static_cast<double>(substep + 1) * nodeTimeStep, providerEvaluator);
        }
    }
    result.computeNanoseconds = elapsedSince();
}

void integrateNodeInto(const NodeExecutionPlan& node,
                       const StateValues& synchronizationSnapshot,
                       const EntityValues& liveParameterValues,
                       double simulationTime,
                       double synchronizationStep,
                       ProviderEvaluator* providerEvaluator,
                       const std::vector<ParameterSchedule>& activeSchedules,
                       double synchronizationEndTime,
                       bool timeNode,
                       const std::vector<double>* stepSharedValues,
                       NodeIntegrationResult& result,
                       const std::function<void(double, StateValues&)>* afterSubstep) {
    if (afterSubstep) integrateNodeSubsteps<true>(node, synchronizationSnapshot, liveParameterValues, simulationTime, synchronizationStep, providerEvaluator, activeSchedules, synchronizationEndTime, timeNode, stepSharedValues, result, afterSubstep);
    else integrateNodeSubsteps<false>(node, synchronizationSnapshot, liveParameterValues, simulationTime, synchronizationStep, providerEvaluator, activeSchedules, synchronizationEndTime, timeNode, stepSharedValues, result, afterSubstep);
}

bool writeNodeEventStates(const NodeProviderTask& task, const NodeEventResult& result, const std::function<void(std::size_t, double)>& write) {
    if (!result.statesChanged) return false;
    for (std::size_t position = 0; position < result.outputs.size(); ++position) {
        const auto& [key, value] = result.outputs[position];
        const auto slot = nodeProviderOutputSlot(task, key, position);
        if (slot == task.outputs.size() || task.outputs[slot].stageValue || task.outputs[slot].setsValue) continue;
        if (!std::isfinite(value)) {
            throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                MessageArguments().entity("node", "node", std::to_string(task.nodeId), "").text("output", key));
        }
        write(task.outputs[slot].stateIndex, value);
    }
    return true;
}

bool nodeEventsAtSubstepEnd(const NodeExecutionPlan& node, StateValues& localStates, const StateValues& snapshot, const EntityValues& liveParameterValues,
                            const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator) {
    const auto& task = *node.nodeProvider;
    const auto inputs = programInputs(task.bindings, localStates, snapshot, resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
    const auto result = providerEvaluator->nodeSubstepEnd(task.nodeId, inputs, time);
    return writeNodeEventStates(task, result, [&](std::size_t local, double value) { localStates.at(local) = value; });
}

namespace {

// Reads an algebraic relationship's symbols for the instant: a state binding from the states as they stand (an equation
// reached later may read one settled since an earlier one), a parameter or the time as resolved for the instant, and a
// definition as worked out when first read: with the definitions it reads whatever its choices take, in ascending
// order, so working one out recurses only as deep as its choices are nested, never down a long chain of definitions.
const ExpressionProgram noProgram;

struct DefinitionReader {
    const AlgebraicRelationship& relationship;
    const StateValues& states;
    std::vector<double>& symbols;
    // Per definition: 0 not worked out, 1 worked out, 2 waiting its turn.
    std::vector<char>& done;
    std::size_t& worked;
    // Lists kept for the instant: those found waiting (each read's at its end), and those still to look through.
    std::vector<std::size_t>& found;
    std::vector<std::size_t>& pending;

    double operator()(std::size_t index) {
        if (index >= symbols.size()) throw std::runtime_error("Executable symbol binding is invalid.");
        const auto bindingCount = relationship.bindings.size();
        if (index < bindingCount) {
            const auto state = relationship.stateReads[index];
            return state == noState ? symbols[index] : states[state];
        }
        if (done[index - bindingCount] != 1) workOut(index - bindingCount);
        return symbols[index];
    }
    // As a relationship's program reads them (see relationshipProgram).
    double state(std::size_t index) const { return states[index]; }
    double resolved(std::size_t index) const { return symbols[index]; }
    double definition(std::size_t definition) {
        if (done[definition] != 1) workOut(definition);
        return symbols[relationship.bindings.size() + definition];
    }

    void workOutOne(std::size_t definition) {
        symbols[relationship.bindings.size() + definition] =
            evaluateCompiled(relationship.definitions[definition], relationship.definitionPrograms.empty() ? noProgram : relationship.definitionPrograms[definition], *this);
        done[definition] = 1;
        ++worked;
    }

    void workOut(std::size_t definition) {
        // Every definition read here is below this one, and every one waiting from a read further out is above it:
        // this read's list (at the end of `found`) never meets that one's. `pending` is empty between reads.
        const auto start = found.size();
        pending.push_back(definition);
        done[definition] = 2;
        while (!pending.empty()) {
            const auto at = pending.back();
            pending.pop_back();
            found.push_back(at);
            for (const auto next : relationship.unconditionalDefinitions[at]) {
                if (done[next] != 0) continue;
                done[next] = 2;
                pending.push_back(next);
            }
        }
        std::sort(found.begin() + static_cast<std::ptrdiff_t>(start), found.end());
        const auto end = found.size();
        for (auto at = start; at < end; ++at) workOutOne(found[at]);
        found.resize(start);
    }

    static constexpr std::size_t noState = std::numeric_limits<std::size_t>::max();
};

}

namespace {

// A ring of settling Updates solved at once (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton): its states u, each
// the part steps outside the ring gave it (`base`) plus the ring's own steps' sum G(u), found by Newton's method on u - base - G(u) = 0 from
// the values the ring starts from (base + `part`), once, at the update instant, where sweeping would iterate u = base + G(u). The matrix
// I - dG/du by central differences of the steps reading each state (step cbrt(eps) max(|u|, 1), as the instant system differences a
// program's part), solved densely up to stiffDenseLimit states and sparsely above (solveConstraintSystem); each correction shortened by
// halves while it does not reduce the residual. Converged when no state's last correction exceeds one part in 1e12 of max(1, |u|), the
// sweep's own test; at most 50 iterations, or the ring's sweep limit when smaller. A ring that does not converge, or whose matrix is singular,
// keeps its last iterate and is said as not settled (ringDidNotSettle), as a swept ring is.
template <typename Evaluate>
[[gnu::noinline, gnu::cold]] void solveUpdateRing(const ExecutionPlan& plan, const SettleGroup& group, std::size_t groupIndex, const std::vector<std::size_t>& ringStates,
                     std::unordered_map<std::size_t, double>& base, std::unordered_map<std::size_t, double>& part, StateValues& states,
                     std::size_t& epoch, Evaluate& evaluate, UpdateOutcome& outcome, UpdateRingStatistics* statistics) {
    if (statistics) ++statistics->solves;
    const auto n = ringStates.size();
    std::unordered_map<std::size_t, std::size_t> column;
    for (std::size_t index = 0; index < n; ++index) column[ringStates[index]] = index;
    // The ring's steps reading each of its states, by their place in the group.
    std::vector<std::vector<std::size_t>> readers(n);
    for (std::size_t at = 0; at < group.steps.size(); ++at) {
        for (const auto read : plan.updateSteps[group.steps[at]].reads) {
            const auto found = column.find(read);
            if (found == column.end()) continue;
            auto& list = readers[found->second];
            if (list.empty() || list.back() != at) list.push_back(at);
        }
    }
    std::vector<double> values(n);
    for (std::size_t index = 0; index < n; ++index) values[index] = base[ringStates[index]] + part[ringStates[index]];
    const auto put = [&](const std::vector<double>& at) { for (std::size_t index = 0; index < n; ++index) states.at(ringStates[index]) = at[index]; };
    // r = u - base - G(u), every step of the ring evaluated at `at`.
    const auto residualAt = [&](const std::vector<double>& at, std::vector<double>& residual) {
        put(at);
        ++epoch;
        residual.assign(n, 0.0);
        for (const auto stepIndex : group.steps) {
            const auto& step = plan.updateSteps[stepIndex];
            residual[column.at(step.writes)] -= evaluate(step, states);
        }
        for (std::size_t index = 0; index < n; ++index) residual[index] += at[index] - base[ringStates[index]];
    };
    const auto size = [&](const std::vector<double>& vector, const std::vector<double>& at) {
        double largest = 0;
        for (std::size_t index = 0; index < n; ++index) {
            const double measured = std::abs(vector[index]) / std::max(1.0, std::abs(at[index]));
            if (!(measured <= largest)) largest = measured;
        }
        return largest;
    };
    const auto limit = std::min<std::size_t>(group.limit, 50);
    std::vector<double> residual;
    residualAt(values, residual);
    UnsettledRing unsettled{groupIndex, ringStates.front(), 0, true, false};
    bool converged = size(residual, values) == 0.0;
    std::vector<RowDerivative> entries;
    std::vector<double> plus, trial, trialResidual;
    for (std::size_t iteration = 0; iteration < limit && !converged; ++iteration) {
        if (statistics) ++statistics->iterations;
        // I - dG/du, column by column through the steps reading that state.
        entries.clear();
        for (std::size_t row = 0; row < n; ++row) entries.push_back({row, row, 1.0});
        for (std::size_t j = 0; j < n; ++j) {
            const double step = std::cbrt(std::numeric_limits<double>::epsilon()) * std::max(std::abs(values[j]), 1.0);
            plus.assign(readers[j].size(), 0.0);
            for (const double sign : {1.0, -1.0}) {
                auto at = values;
                at[j] += sign * step;
                put(at);
                ++epoch;
                for (std::size_t reader = 0; reader < readers[j].size(); ++reader) {
                    const auto& updateStep = plan.updateSteps[group.steps[readers[j][reader]]];
                    plus[reader] += sign * evaluate(updateStep, states);
                }
            }
            for (std::size_t reader = 0; reader < readers[j].size(); ++reader) {
                const auto& updateStep = plan.updateSteps[group.steps[readers[j][reader]]];
                entries.push_back({column.at(updateStep.writes), j, -plus[reader] / (2.0 * step)});
            }
        }
        std::vector<double> correction(residual);
        for (auto& entry : correction) entry = -entry;
        if (!solveConstraintSystem(n, entries, correction, 1)) {
            unsettled.singular = true;
            break;
        }
        // Shortened by halves while the residual does not fall (at most ten times).
        const double before = size(residual, values);
        double fraction = 1.0;
        for (std::size_t halving = 0;; ++halving) {
            trial = values;
            for (std::size_t index = 0; index < n; ++index) trial[index] += fraction * correction[index];
            residualAt(trial, trialResidual);
            const double after = size(trialResidual, trial);
            if ((std::isfinite(after) && after < before) || halving == 10) break;
            fraction *= 0.5;
        }
        double largest = 0;
        std::size_t largestAt = 0;
        for (std::size_t index = 0; index < n; ++index) {
            const double moved = std::abs(trial[index] - values[index]);
            if (!(moved / std::max(1.0, std::abs(trial[index])) <= largest)) { largest = moved / std::max(1.0, std::abs(trial[index])); largestAt = index; }
        }
        unsettled.stateIndex = ringStates[largestAt];
        unsettled.change = std::abs(trial[largestAt] - values[largestAt]);
        values = trial;
        residual = trialResidual;
        converged = largest <= 1e-12;
    }
    put(values);
    for (std::size_t index = 0; index < n; ++index) part[ringStates[index]] = values[index] - base[ringStates[index]];
    if (!converged) {
        ++outcome.ringsUnsettled;
        outcome.unsettledRings.push_back(unsettled);
    }
}

}

KONJUGATE_HOT_PATH UpdateOutcome applyUpdates(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, double simulationTime, bool afterStep,
                           double stepSize, ProviderEvaluator* providerEvaluator, UpdateRingStatistics* ringStatistics) {
    UpdateOutcome outcome;
    if (plan.updateSteps.empty()) return outcome;
    // Each relationship's parameters, resolved for the instant, and its definitions, kept while the values read do not
    // change (an epoch): worked out once however many of its equations need them. Within a pass that is sound because
    // the steps are in dependency order -- when an equation needing a definition is reached, every state the definition
    // reads is already set -- and a new epoch begins wherever the values read change (a new pass, a ring's next sweep).
    std::vector<std::vector<double>> symbolValues(plan.algebraicRelationships.size());
    std::vector<std::vector<char>> worked(plan.algebraicRelationships.size());
    std::vector<std::size_t> resolvedIn(plan.algebraicRelationships.size(), 0);
    std::size_t epoch = 0;
    std::vector<std::size_t> found;
    std::vector<std::size_t> pending;
    // A node program that settles is evaluated once a pass or sweep (an epoch) for all its outputs, as a relationship's definitions
    // are worked out once for all its equations: its steps all read the same states, so within a pass they are all after every
    // one of them is set, and a ring's sweep reads only the sweep before.
    // What it gave, and for each of its outputs (the first bound to each key) where that key first came in it (noOutput: it did not).
    static constexpr std::size_t noOutput = std::numeric_limits<std::size_t>::max();
    struct ProgramOutputs {
        std::size_t epoch = 0;
        std::vector<std::pair<std::string, double>> given;
        std::vector<std::size_t> givenAt;
    };
    std::unordered_map<std::size_t, ProgramOutputs> programOutputs;
    const auto evaluate = [&](const UpdateStep& step, const StateValues& read) -> double {
        if (step.kind == UpdateStepKind::programOutput) {
            const auto& node = plan.nodes[step.node];
            const auto& task = *node.nodeProvider;
            auto& cached = programOutputs[step.node];
            if (cached.given.empty() || cached.epoch != epoch) {
                if (!providerEvaluator) throw std::runtime_error("A node program requires an initialized provider runtime.");
                StateValues localStates(node.stateIndexes.size());
                for (std::size_t index = 0; index < node.stateIndexes.size(); ++index) localStates[index] = read.at(node.stateIndexes[index]);
                const auto inputs = programInputs(task.bindings, localStates, read,
                    resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, simulationTime), simulationTime);
                cached.given.clear(); // left empty if the program fails, as before
                cached.given = providerEvaluator->evaluateNode(task, inputs, simulationTime, 0);
                cached.givenAt.assign(task.outputs.size(), noOutput);
                for (std::size_t position = 0; position < cached.given.size(); ++position) {
                    const auto slot = nodeProviderOutputSlot(task, cached.given[position].first, position);
                    if (slot < task.outputs.size() && cached.givenAt[slot] == noOutput) cached.givenAt[slot] = position;
                }
                cached.epoch = epoch;
            }
            const auto& key = task.outputs.at(step.index).key;
            const auto at = cached.givenAt[nodeProviderOutputSlot(task, key, step.index)];
            if (at == noOutput) throw std::runtime_error("The program on node " + std::to_string(node.nodeId) + " gave no output " + key + ".");
            return cached.given[at].second;
        }
        if (step.kind == UpdateStepKind::relationshipOutput) {
            const auto& output = plan.algebraicOutputs[step.index];
            const auto& relationship = plan.algebraicRelationships[output.relationship];
            auto& symbols = symbolValues[output.relationship];
            auto& done = worked[output.relationship];
            if (resolvedIn[output.relationship] != epoch) {
                symbols.assign(relationship.bindings.size() + relationship.definitions.size(), 0.0);
                done.assign(relationship.definitions.size(), 0);
                for (std::size_t index = 0; index < relationship.bindings.size(); ++index) {
                    const auto& binding = relationship.bindings[index];
                    if (binding.source == BindingSource::parameter) {
                        symbols[index] = resolveParameterValue(relationship.parameters.at(binding.parameterIndex), liveParameterValues, activeSchedules, simulationTime);
                    } else if (binding.source == BindingSource::simulationTime) {
                        symbols[index] = simulationTime;
                    }
                }
                resolvedIn[output.relationship] = epoch;
            }
            // The definitions it reads whatever its choices take, in ascending order; any other when a branch taken reads it.
            DefinitionReader reader{relationship, read, symbols, done, outcome.definitionsWorked, found, pending};
            for (const auto definition : output.eagerDefinitions) if (done[definition] != 1) reader.workOutOne(definition);
            const auto result = evaluateCompiled(output.expression, output.program, reader);
            if (!std::isfinite(result)) {
                throw CodedError("relationshipNonFinite", "The relationship " + std::to_string(relationship.edgeId) + " produced a non-finite value for state " +
                    std::to_string(output.outputStateId) + " at " + std::to_string(simulationTime) + " s.",
                    MessageArguments().entity("relationship", "edge", std::to_string(relationship.edgeId), "")
                        .entity("state", "state", std::to_string(output.outputStateId), "").number("time", simulationTime));
            }
            return result;
        }
        const auto& node = plan.nodes[step.node];
        const auto& task = step.kind == UpdateStepKind::ownTerm ? node.algebraicTasks[step.index] : node.valueTerms[step.index];
        std::vector<double> symbols(task.bindings.size());
        for (std::size_t index = 0; index < task.bindings.size(); ++index) {
            const auto& binding = task.bindings[index];
            if (binding.source == BindingSource::parameter) {
                symbols[index] = resolveParameterValue(task.parameters.at(binding.parameterIndex), liveParameterValues, activeSchedules, simulationTime);
            } else if (binding.source == BindingSource::simulationTime) {
                symbols[index] = simulationTime;
            } else if (binding.source == BindingSource::localState) {
                symbols[index] = read.at(node.stateIndexes.at(binding.valueIndex));
            } else {
                symbols[index] = read.at(binding.valueIndex);
            }
        }
        const auto value = algebraicTaskValue(task, symbols, simulationTime, stepSize / static_cast<double>(node.substeps), providerEvaluator);
        // A relationship's term at the far end of a bidirectional relationship is negated, as a rate there would be.
        return step.kind == UpdateStepKind::valueTerm ? finalizeContribution(task, value) : value;
    };
    // Once per step: every Update reads the same values -- Rate states at the step's end, Update states at its start --
    // and all are set at once, so their order never matters.
    if (afterStep && !plan.oncePerStepSteps.empty()) {
        const StateValues read = states;
        ++epoch;
        for (const auto index : plan.oncePerStepSteps) states.at(plan.updateSteps[index].writes) = 0;
        for (const auto index : plan.oncePerStepSteps) {
            const auto& step = plan.updateSteps[index];
            states.at(step.writes) += evaluate(step, read);
        }
    }
    if (plan.settleGroups.empty()) return outcome;
    // Settling: each state the settling steps set is the sum of its steps, worked out group by group in dependency order,
    // each reading the latest values. A ring's states start from their values as they stood.
    const StateValues prior = states;
    for (const auto index : plan.settleStateIndexes) states.at(index) = 0;
    ++epoch;
    for (std::size_t groupIndex = 0; groupIndex < plan.settleGroups.size(); ++groupIndex) {
        const auto& group = plan.settleGroups[groupIndex];
        if (!group.ring) {
            const auto& step = plan.updateSteps[group.steps.front()];
            states.at(step.writes) += evaluate(step, states);
            continue;
        }
        // A ring: swept, every sweep reading only the previous sweep's values, until nothing changes or its limit. What
        // steps outside the ring have already added to its states (`base`) is kept; the ring's own part is swept.
        std::vector<std::size_t> ringStates;
        for (const auto index : group.steps) ringStates.push_back(plan.updateSteps[index].writes);
        std::sort(ringStates.begin(), ringStates.end());
        ringStates.erase(std::unique(ringStates.begin(), ringStates.end()), ringStates.end());
        std::unordered_map<std::size_t, double> base;
        std::unordered_map<std::size_t, double> part;
        for (const auto state : ringStates) {
            base[state] = states.at(state);
            part[state] = prior.at(state) - states.at(state);
        }
        if (group.solve) [[unlikely]] {
            solveUpdateRing(plan, group, groupIndex, ringStates, base, part, states, epoch, evaluate, outcome, ringStatistics);
            ++epoch;
            continue;
        }
        bool settled = false;
        UnsettledRing largest{groupIndex, ringStates.front(), 0};
        for (std::size_t sweep = 0; sweep < group.limit && !settled; ++sweep) {
            for (const auto state : ringStates) states.at(state) = base[state] + part[state];
            const StateValues read = states;
            ++epoch;
            std::unordered_map<std::size_t, double> next;
            for (const auto state : ringStates) next[state] = 0;
            for (const auto index : group.steps) {
                const auto& step = plan.updateSteps[index];
                next[step.writes] += evaluate(step, read);
            }
            settled = true;
            largest.change = 0;
            for (const auto state : ringStates) {
                const auto change = std::abs(next[state] - part[state]);
                if (!(change <= 1e-12 * std::max(1.0, std::abs(base[state] + next[state])))) settled = false;
                if (!(change <= largest.change)) largest = {groupIndex, state, change};
            }
            part = std::move(next);
        }
        for (const auto state : ringStates) states.at(state) = base[state] + part[state];
        // What follows reads the values the ring was left with, not those its last sweep read: a program or a relationship with
        // outputs both in the ring and after it is worked out again for the latter.
        ++epoch;
        if (!settled) {
            ++outcome.ringsUnsettled;
            outcome.unsettledRings.push_back(largest);
        }
    }
    return outcome;
}

std::size_t evaluateAlgebraicRelationships(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                                           const std::vector<ParameterSchedule>& activeSchedules, double simulationTime,
                                           double stepSize, ProviderEvaluator* providerEvaluator) {
    return applyUpdates(plan, states, liveParameterValues, activeSchedules, simulationTime, false, stepSize, providerEvaluator).definitionsWorked;
}


namespace {

// The tasks recorded, in their order: node by node, its Rate terms, its relationships' terms into its Update states, its own
// Update terms; each only when written as an equation, and skipping relationship-array members whose array is in `omittedArrayIds`.
template <typename Visit>
void forEachRecordedTask(const ExecutionPlan& plan, const std::unordered_set<EntityId>& omittedArrayIds, Visit&& visit) {
    for (const auto& node : plan.nodes) {
        for (const auto* tasks : {&node.contributions, &node.valueTerms, &node.algebraicTasks}) {
            for (const auto& task : *tasks) {
                if (task.implementation != ContributionImplementation::equation) continue;
                if (!omittedArrayIds.empty() && task.relationshipArrayId != 0 && omittedArrayIds.contains(task.relationshipArrayId)) continue;
                visit(node, task);
            }
        }
    }
}

}

std::vector<RecordedPart> recordedParts(const ExecutionPlan& plan, const std::unordered_set<EntityId>& omittedArrayIds) {
    std::vector<RecordedPart> parts;
    forEachRecordedTask(plan, omittedArrayIds, [&](const NodeExecutionPlan& node, const ContributionTask& task) {
        const auto stateId = task.outputStateId ? task.outputStateId : node.stateIds.at(task.outputStateIndex);
        parts.push_back({task.sourceId, stateId, task.negateOutput});
    });
    return parts;
}

std::vector<RelationshipArrayInfo> omittedArrayParts(const ExecutionPlan& plan, bool recordArrayParts) {
    if (recordArrayParts || plan.relationshipArrays.empty()) return {};
    std::size_t arrayPartCount = 0;
    std::unordered_map<EntityId, std::size_t> partCounts;
    forEachRecordedTask(plan, {}, [&](const NodeExecutionPlan&, const ContributionTask& task) {
        if (task.relationshipArrayId == 0) return;
        ++arrayPartCount;
        ++partCounts[task.relationshipArrayId];
    });
    if (arrayPartCount <= arrayPartsThreshold) return {};
    // Leave out arrays largest-first (deterministic tie-break by id) until remaining array parts total at most `arrayPartsThreshold`.
    std::vector<RelationshipArrayInfo> candidates;
    for (const auto& array : plan.relationshipArrays) {
        if (partCounts.contains(array.id)) candidates.push_back(array);
    }
    std::sort(candidates.begin(), candidates.end(), [&](const RelationshipArrayInfo& left, const RelationshipArrayInfo& right) {
        const auto leftCount = partCounts.at(left.id);
        const auto rightCount = partCounts.at(right.id);
        if (leftCount != rightCount) return leftCount > rightCount;
        return left.id < right.id;
    });
    std::unordered_set<EntityId> omittedIds;
    std::size_t remaining = arrayPartCount;
    for (const auto& candidate : candidates) {
        if (remaining <= arrayPartsThreshold) break;
        omittedIds.insert(candidate.id);
        remaining -= partCounts.at(candidate.id);
    }
    std::vector<RelationshipArrayInfo> omitted;
    for (const auto& array : plan.relationshipArrays) {
        if (omittedIds.contains(array.id)) omitted.push_back(array);
    }
    return omitted;
}

std::vector<double> evaluateRecordedParts(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                                          const std::vector<ParameterSchedule>& activeSchedules, double simulationTime,
                                          const std::unordered_set<EntityId>& omittedArrayIds) {
    std::vector<double> values;
    std::vector<double> symbols;
    forEachRecordedTask(plan, omittedArrayIds, [&](const NodeExecutionPlan& node, const ContributionTask& task) {
        try {
            symbols.assign(task.bindings.size(), 0);
            for (std::size_t index = 0; index < task.bindings.size(); ++index) {
                const auto& binding = task.bindings[index];
                if (binding.source == BindingSource::parameter) {
                    symbols[index] = resolveParameterValue(task.parameters.at(binding.parameterIndex), liveParameterValues, activeSchedules, simulationTime);
                } else if (binding.source == BindingSource::simulationTime) {
                    symbols[index] = simulationTime;
                } else if (binding.source == BindingSource::localState) {
                    symbols[index] = states.at(node.stateIndexes.at(binding.valueIndex));
                } else {
                    symbols[index] = states.at(binding.valueIndex);
                }
            }
            const auto value = evaluateTask(task, symbols);
            values.push_back(task.negateOutput ? -value : value);
        } catch (const std::exception&) {
            values.push_back(std::numeric_limits<double>::quiet_NaN());
        }
    });
    return values;
}


ExpressionProgram compileExpressionProgram(const CompiledExpression& expression) {
    return expressionProgram(expression);
}

void evaluateSharedTerms(const std::vector<ContributionTask>& terms, const StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, const std::vector<double>* latches,
                         std::vector<double>& values) {
    values.resize(terms.size());
    if (terms.empty()) return;
    thread_local std::vector<double> threadSymbols;
    auto& symbols = threadSymbols;  // found once: on macOS each reach for a thread_local is a call of its own
    const auto parameters = resolveParameterValues(terms, liveParameterValues, activeSchedules, time);
    for (std::size_t index = 0; index < terms.size(); ++index) {
        const auto& task = terms[index];
        symbols.resize(task.bindings.size());
        for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
            const auto& bound = task.bindings[binding];
            if (bound.source == BindingSource::parameter) symbols[binding] = parameters[index][bound.parameterIndex];
            else if (bound.source == BindingSource::simulationTime) symbols[binding] = time;
            else symbols[binding] = states.at(bound.valueIndex);
        }
        if (!task.latchSlots.empty()) {
            if (!latches) throw std::runtime_error("A latched condition was evaluated without its latches.");
            for (const auto slot : task.latchSlots) symbols.push_back(latches->at(slot));
        }
        values[index] = evaluateTask(task, symbols);
    }
}

double evaluateExpressionProgram(const CompiledExpression& expression, const ExpressionProgram& program, const std::vector<double>& symbols) {
    const auto read = [&](std::size_t index) {
        if (index >= symbols.size()) throw std::runtime_error("Executable symbol binding is invalid.");
        return symbols[index];
    };
    return evaluateCompiled(expression, program, read);
}

CompiledExpression compileNamedExpression(const boost::property_tree::ptree& mathJson, const std::vector<std::string>& symbols) {
    auto expression = compileExpression(mathJson);
    std::unordered_map<std::string, std::size_t> names;
    for (std::size_t index = 0; index < symbols.size(); ++index) names.emplace(symbols[index], index);
    bindExpressionNames(expression, names);
    return expression;
}

}
