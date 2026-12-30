/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "fittedParts.hpp"

#include "programUnits.hpp"

#include <cmath>
#include <cstdio>
#include <optional>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>

namespace konjugate {
namespace {

using boost::property_tree::ptree;

std::string text(const ptree& tree, const std::string& path) {
    const auto found = tree.get_optional<std::string>(path);
    return found ? *found : std::string();
}

std::uint64_t id(const ptree& tree, const std::string& path) {
    const auto found = tree.get_optional<std::string>(path);
    if (!found || found->empty()) return 0;
    try {
        return std::stoull(*found);
    } catch (...) {
        return 0;
    }
}

std::string number(double value) {
    char buffer[40];
    std::snprintf(buffer, sizeof buffer, "%.17g", value);
    return buffer;
}

ptree leaf(const std::string& data) {
    ptree result;
    result.put_value(data);
    return result;
}

ptree call(const std::string& head, std::vector<ptree> arguments) {
    ptree result;
    result.push_back({"", leaf(head)});
    for (auto& argument : arguments) result.push_back({"", std::move(argument)});
    return result;
}

// value in the port's unit = value in the bound unit x scale + offset, as a program's port converts it; nothing when either has no unit.
UnitConversion conversionInto(const std::string& from, const std::string& to, bool rate, const std::string& who) {
    if (from.empty() || to.empty()) return {};
    auto conversion = unitConversion(from, to, rate);
    if (!conversion.error.empty()) throw std::runtime_error(who + ": " + conversion.error + ".");
    return conversion;
}

// An FMU binding's `transform` (docs/proposals/ssp.md, stage 2) after the unit conversion, as the FMU's resolved program applies it to
// the value its port receives: factor x value + offset. A fitted version was sampled at the port, so its equation reads the port's
// value. A transform that maps values one by one is refused. A value binding is given to the FMU as it is, transform or not.
UnitConversion transformed(UnitConversion conversion, const ptree& binding, const std::string& who) {
    const auto transform = binding.get_child_optional("transform");
    if (!transform || transform->empty()) return conversion;
    if (transform->get_child_optional("map")) {
        throw std::runtime_error(who + ": its binding ‘" + text(binding, "key") + "’ maps values one by one, which a fitted version cannot read yet; use the part live.");
    }
    const double factor = transform->get<double>("factor", 1);
    const double offset = transform->get<double>("offset", 0);
    if (factor == 1 && offset == 0) return conversion;
    conversion.scale *= factor;
    conversion.offset = conversion.offset * factor + offset;
    conversion.identity = false;
    return conversion;
}

ptree converted(ptree expression, const UnitConversion& conversion) {
    if (conversion.identity) return expression;
    auto scaled = call("Multiply", {leaf(number(conversion.scale)), std::move(expression)});
    return conversion.offset == 0 ? scaled : call("Add", {std::move(scaled), leaf(number(conversion.offset))});
}

// The expression with each symbol the replacement gives put in its place (the symbol itself when it gives nothing).
ptree substitute(const ptree& expression, const std::unordered_map<std::string, ptree>& replacements) {
    if (expression.empty()) {
        const auto found = replacements.find(expression.data());
        return found != replacements.end() ? found->second : expression;
    }
    ptree result;
    bool head = true;
    for (const auto& [key, child] : expression) {
        // An operation's name is not a symbol.
        result.push_back({key, head ? child : substitute(child, replacements)});
        head = false;
    }
    return result;
}

struct ModelUnits {
    std::unordered_map<std::uint64_t, std::string> stateUnits;
    std::unordered_set<std::uint64_t> updateStates;
    std::unordered_set<std::uint64_t> algebraicStates;
    std::unordered_map<std::uint64_t, std::uint64_t> stateNodes;
    std::unordered_map<std::uint64_t, std::string> sharedParameterUnits;
};

const ptree* fittedOutput(const ptree& fitted, const std::string& key) {
    if (const auto outputs = fitted.get_child_optional("outputs")) {
        for (const auto& [unused, output] : *outputs) if (text(output, "key") == key) return &output;
    }
    return nullptr;
}

const ptree* fittedInput(const ptree& fitted, const std::string& key) {
    if (const auto inputs = fitted.get_child_optional("inputs")) {
        for (const auto& [unused, input] : *inputs) if (text(input, "key") == key) return &input;
    }
    return nullptr;
}

// An output that is only another's standard deviation (a tally's error, which weighted that one's fit) and has no equation of its own:
// the fitted version leaves its state as it is.
bool deviationOnly(const ptree& fitted, const std::string& key) {
    const auto* own = fittedOutput(fitted, key);
    if (own && own->get_child_optional("equation.mathJson")) return false;
    if (const auto outputs = fitted.get_child_optional("outputs")) {
        for (const auto& [unused, output] : *outputs) if (text(output, "standardDeviation") == key) return true;
    }
    return false;
}

const ptree& equationOf(const ptree& output, const std::string& who) {
    const auto mathJson = output.get_child_optional("equation.mathJson");
    if (!mathJson) throw std::runtime_error(who + " has no fitted equation for its output ‘" + text(output, "key") + "’.");
    return *mathJson;
}

std::string policyOf(const ptree& fitted) {
    const auto policy = text(fitted, "outsideRange");
    return policy.empty() ? "warn" : policy;
}

// What one binding of a part reads, for its equation and its range check.
struct BoundInput {
    std::string key;
    ptree replacement;
    UnitConversion conversion;
    FittedRangeInput range;
    bool remote = false;
};

void addRange(FittedRangeCheck& check, const ptree& fitted, const BoundInput& input) {
    const auto* declared = fittedInput(fitted, input.key);
    if (!declared || !declared->get_child_optional("minimum") || !declared->get_child_optional("maximum")) return;
    auto range = input.range;
    range.key = input.key;
    range.scale = input.conversion.scale;
    range.offset = input.conversion.offset;
    range.minimum = declared->get<double>("minimum");
    range.maximum = declared->get<double>("maximum");
    check.inputs.push_back(std::move(range));
}

std::string portUnit(const ptree& fitted, const std::string& key, bool input) {
    const auto* entry = input ? fittedInput(fitted, key) : fittedOutput(fitted, key);
    return entry ? text(*entry, "unit") : std::string();
}

std::string ownParameterUnit(const ptree& owner, std::uint64_t parameterId) {
    if (const auto parameters = owner.get_child_optional("parameters")) {
        for (const auto& [unused, parameter] : *parameters) if (id(parameter, "id") == parameterId) return text(parameter, "unit");
    }
    return {};
}

}  // namespace

bool fittedInUse(const ptree& implementation) {
    return text(implementation, "fitted.use") == "fitted";
}

struct FittedPartsSource::Context {
    ModelUnits units;
    std::unordered_map<std::uint64_t, ptree> nodes;
    std::unordered_map<std::uint64_t, std::vector<ptree>> edges;
    std::vector<ptree> nodeEdges;
    std::vector<FittedRangeCheck> checks;
    std::vector<FittedStartValue> starts;
};

FittedPartsSource::FittedPartsSource(const ModelSource& inner) : inner_(inner) {}

FittedPartsSource::~FittedPartsSource() = default;

bool FittedPartsSource::hasEdgesField() const {
    return inner_.hasEdgesField() || !context().nodeEdges.empty();
}

const std::vector<FittedRangeCheck>& FittedPartsSource::rangeChecks() const {
    return context().checks;
}

const std::vector<FittedStartValue>& FittedPartsSource::startValues() const {
    return context().starts;
}

void FittedPartsSource::forEachNode(const std::function<void(const ptree&)>& visit) const {
    const auto& lowered = context().nodes;
    inner_.forEachNode([&](const ptree& node) {
        const auto found = lowered.find(id(node, "id"));
        visit(found != lowered.end() ? found->second : node);
    });
}

void FittedPartsSource::forEachEdge(const std::function<void(const ptree&)>& visit) const {
    const auto& context = this->context();
    inner_.forEachEdge([&](const ptree& edge) {
        const auto found = context.edges.find(id(edge, "id"));
        if (found == context.edges.end()) visit(edge);
        else for (const auto& lowered : found->second) visit(lowered);
    });
    for (const auto& edge : context.nodeEdges) visit(edge);
}

const FittedPartsSource::Context& FittedPartsSource::context() const {
    if (context_) return *context_;
    auto built = std::make_unique<Context>();
    auto& units = built->units;
    if (const auto shared = inner_.core().get_child_optional("sharedParameters")) {
        for (const auto& [unused, parameter] : *shared) units.sharedParameterUnits[id(parameter, "id")] = text(parameter, "unit");
    }
    inner_.forEachNode([&](const ptree& node) {
        if (const auto states = node.get_child_optional("states")) {
            for (const auto& [unused, state] : *states) {
                const auto stateId = id(state, "id");
                units.stateUnits[stateId] = text(state, "unit");
                units.stateNodes[stateId] = id(node, "id");
                if (text(state, "kind") == "update") units.updateStates.insert(stateId);
                if (text(state, "kind") == "algebraic" || text(state, "kind") == "found") units.algebraicStates.insert(stateId);
            }
        }
    });

    // A binding of a part: what its equation reads in its place, converted into the port's unit, and what its range check reads.
    const auto bind = [&](const ptree& binding, const ptree& fitted, const ptree& owner, std::uint64_t ownNodeId, bool nodeProgram, const std::string& who) {
        BoundInput input;
        input.key = text(binding, "key");
        const auto kind = text(binding, "kind");
        std::string boundUnit;
        if (kind == "value") {
            const auto given = binding.get_optional<double>("value");
            if (!given || !std::isfinite(*given)) throw std::runtime_error(who + ": its value binding ‘" + input.key + "’ must give a finite number.");
            input.conversion = conversionInto(text(binding, "unit"), portUnit(fitted, input.key, true), false, who);
            const double atPort = *given * input.conversion.scale + input.conversion.offset;
            input.replacement = leaf(number(atPort));
            input.conversion = {};
            input.range.source = FittedRangeInput::Source::value;
            input.range.value = atPort;
            return input;
        }
        input.replacement = leaf(input.key);
        if (kind == "time") {
            boundUnit = "s";
            input.range.source = FittedRangeInput::Source::time;
        } else if (kind == "parameter") {
            if (nodeProgram) {
                input.range.source = FittedRangeInput::Source::sharedParameter;
                input.range.parameterId = id(binding, "sharedParameterId");
                const auto found = units.sharedParameterUnits.find(input.range.parameterId);
                if (found != units.sharedParameterUnits.end()) boundUnit = found->second;
            } else {
                input.range.source = FittedRangeInput::Source::ownParameter;
                input.range.parameterId = id(binding, "parameterId");
                boundUnit = ownParameterUnit(owner, input.range.parameterId);
            }
        } else {
            input.range.source = FittedRangeInput::Source::state;
            input.range.stateId = id(binding, "stateId");
            const auto found = units.stateUnits.find(input.range.stateId);
            if (found != units.stateUnits.end()) boundUnit = found->second;
            const auto node = units.stateNodes.find(input.range.stateId);
            input.remote = nodeProgram && (node == units.stateNodes.end() || node->second != ownNodeId);
        }
        input.conversion = transformed(conversionInto(boundUnit, portUnit(fitted, input.key, true), false, who), binding, who);
        input.replacement = converted(leaf(input.key), input.conversion);
        return input;
    };
    // The equation of one fitted output, reading the part's bindings in its ports' units, given in the unit of the state it reaches.
    const auto equation = [&](const ptree& fitted, const std::string& outputKey, std::uint64_t stateId, bool rate, const std::vector<BoundInput>& inputs, const std::string& who) {
        const auto* output = fittedOutput(fitted, outputKey);
        if (!output) throw std::runtime_error(who + " has no fitted equation for its output ‘" + outputKey + "’.");
        std::unordered_map<std::string, ptree> replacements;
        for (const auto& input : inputs) replacements[input.key] = input.replacement;
        const auto found = units.stateUnits.find(stateId);
        const auto stateUnit = found != units.stateUnits.end() ? found->second : std::string();
        // Onto an algebraic state, an output that sets no value is a part of its residual, in its parts' unit, not the state's or its rate's:
        // given as it is, as a live program's residual output is (executionPlan.cpp, output.residual).
        if (rate && units.algebraicStates.contains(stateId)) return substitute(equationOf(*output, who), replacements);
        const auto outputConversion = conversionInto(text(*output, "unit"), rate ? perSecond(stateUnit) : stateUnit, rate, who);
        return converted(substitute(equationOf(*output, who), replacements), outputConversion);
    };
    const auto rangeCheck = [&](const ptree& fitted, const std::vector<BoundInput>& inputs, std::uint64_t ownerId, const std::string& ownerKind,
                                const std::string& ownerName, std::uint64_t partId, const ptree* owner) {
        FittedRangeCheck check;
        check.ownerId = ownerId;
        check.ownerKind = ownerKind;
        check.ownerName = ownerName;
        check.partId = partId;
        check.policy = policyOf(fitted);
        for (const auto& input : inputs) addRange(check, fitted, input);
        if (owner) if (const auto parameters = owner->get_child_optional("parameters")) for (const auto& [unused, parameter] : *parameters) check.ownParameters.push_back(parameter);
        if (!check.inputs.empty()) built->checks.push_back(std::move(check));
    };
    // The binding of an equation reading what `input` reads.
    const auto equationBinding = [&](const ptree& binding) {
        ptree result = binding;
        result.erase("key");
        result.erase("transform");
        result.put("symbol", text(binding, "key"));
        return result;
    };

    inner_.forEachNode([&](const ptree& node) {
        const auto nodeId = id(node, "id");
        const auto nodeName = text(node, "name");
        bool changed = false;
        ptree lowered = node;
        // A node's own parts written as programs.
        if (auto terms = lowered.get_child_optional("sourceTerms")) {
            for (auto& [unused, term] : *terms) {
                const auto implementation = term.get_child_optional("implementation");
                if (!implementation || !fittedInUse(*implementation)) continue;
                const auto who = "The fitted version of node " + nodeName + "'s own part";
                const auto& fitted = implementation->get_child("fitted");
                std::vector<BoundInput> inputs;
                ptree bindings;
                if (const auto declared = implementation->get_child_optional("bindings")) {
                    for (const auto& [unusedKey, binding] : *declared) {
                        inputs.push_back(bind(binding, fitted, term, nodeId, false, who));
                        if (text(binding, "kind") != "value") bindings.push_back({"", equationBinding(binding)});
                    }
                }
                const auto stateId = id(*implementation, "output.stateId");
                const bool setsValue = text(term, "setsValue") == "true" || units.updateStates.contains(stateId);
                ptree model;
                model.add_child("mathJson", equation(fitted, text(*implementation, "output.key"), stateId, !setsValue, inputs, who));
                model.put("output.stateId", stateId);
                model.add_child("bindings", bindings);
                rangeCheck(fitted, inputs, nodeId, "part", nodeName, id(term, "id"), &term);
                // What the part was written as is replaced whole: the app keeps an equation model beside a program (empty, or the one
                // before it became a program), and a second expressionModel added beside it would never be read.
                term.erase("implementation");
                term.erase("expressionModel");
                term.erase("expression");
                term.add_child("expressionModel", model);
                changed = true;
            }
        }
        // A node program: each output an equation of what its inputs are bound to. Reading only the node's own states, the shared
        // parameters and the time, it is the node's own part; reading another node's states, a relationship of the node with itself whose
        // equation reads them from the step's snapshot, as any relationship reads the states of the nodes it does not reach.
        if (const auto implementation = node.get_child_optional("implementation"); implementation && fittedInUse(*implementation)) {
            const auto who = "The fitted version of node " + nodeName + "'s program";
            const auto& fitted = implementation->get_child("fitted");
            std::vector<BoundInput> inputs;
            bool remote = false;
            ptree ownBindings, edgeBindings, parameters;
            std::unordered_set<std::uint64_t> parametersAdded;
            if (const auto declared = implementation->get_child_optional("bindings")) {
                for (const auto& [unusedKey, binding] : *declared) {
                    auto input = bind(binding, fitted, node, nodeId, true, who);
                    remote = remote || input.remote;
                    const auto kind = text(binding, "kind");
                    if (kind == "parameter") {
                        // A shared parameter, read through a parameter of the term linked to it, as an own part reads one.
                        const auto sharedId = id(binding, "sharedParameterId");
                        if (parametersAdded.insert(sharedId).second) {
                            ptree link;
                            link.put("id", sharedId);
                            link.put("sharedParameterId", sharedId);
                            parameters.push_back({"", link});
                        }
                        ptree read;
                        read.put("symbol", input.key);
                        read.put("kind", "parameter");
                        read.put("parameterId", sharedId);
                        ownBindings.push_back({"", read});
                        edgeBindings.push_back({"", read});
                    } else if (kind == "time") {
                        ptree read;
                        read.put("symbol", input.key);
                        read.put("kind", "time");
                        ownBindings.push_back({"", read});
                        edgeBindings.push_back({"", read});
                    } else if (kind != "value") {
                        ptree read;
                        read.put("symbol", input.key);
                        read.put("kind", "state");
                        read.put("stateId", input.range.stateId);
                        ownBindings.push_back({"", read});
                        const auto stateNode = units.stateNodes.find(input.range.stateId);
                        read.put("nodeId", stateNode != units.stateNodes.end() ? stateNode->second : 0);
                        read.put("role", stateNode != units.stateNodes.end() && stateNode->second == nodeId ? "target" : "source");
                        edgeBindings.push_back({"", read});
                    }
                    inputs.push_back(std::move(input));
                }
            }
            ptree terms = lowered.get_child_optional("sourceTerms") ? lowered.get_child("sourceTerms") : ptree();
            for (const auto& [unusedKey, output] : implementation->get_child("outputs")) {
                if (deviationOnly(fitted, text(output, "key"))) continue;
                const auto stateId = id(output, "stateId");
                const bool setsValue = text(output, "setsValue") == "true" || units.updateStates.contains(stateId);
                auto mathJson = equation(fitted, text(output, "key"), stateId, !setsValue, inputs, who);
                // A program in the current format sets its values into Update states at the start too; an FMU, resolved by the host into an
                // older-format program or not resolved at all (the web edition), is a co-simulation step and does not.
                if (setsValue && units.updateStates.contains(stateId) && text(*implementation, "kind") != "fmi" && implementation->get<int>("providerApiVersion", 2) == 2) {
                    built->starts.push_back({stateId, mathJson, edgeBindings, parameters});
                }
                if (!remote) {
                    ptree term;
                    term.put("id", nodeId);
                    if (setsValue) term.put("setsValue", true);
                    term.add_child("expressionModel.mathJson", mathJson);
                    term.put("expressionModel.output.stateId", stateId);
                    term.add_child("expressionModel.bindings", ownBindings);
                    term.add_child("parameters", parameters);
                    terms.push_back({"", term});
                    continue;
                }
                ptree edge;
                edge.put("id", nodeId);
                edge.put("name", nodeName);
                edge.put("source.nodeId", nodeId);
                edge.put("target.nodeId", nodeId);
                edge.add_child("parameters", parameters);
                edge.add_child("equationModel.bindings", edgeBindings);
                if (setsValue && !units.updateStates.contains(stateId)) {
                    // A value set into a state that is not an Update: an equation of a relationship that sets its state's value.
                    ptree entry;
                    entry.put("setsValue", true);
                    entry.put("stateId", stateId);
                    entry.put("role", "target");
                    entry.add_child("mathJson", mathJson);
                    ptree outputs;
                    outputs.push_back({"", entry});
                    edge.add_child("equationModel.outputs", outputs);
                } else {
                    edge.add_child("equationModel.mathJson", mathJson);
                    edge.put("equationModel.output.role", "target");
                    edge.put("equationModel.output.stateId", stateId);
                }
                built->nodeEdges.push_back(std::move(edge));
            }
            rangeCheck(fitted, inputs, nodeId, "node", nodeName, nodeId, nullptr);
            lowered.erase("implementation");
            lowered.erase("sourceTerms");
            lowered.add_child("sourceTerms", terms);
            changed = true;
        }
        if (changed) built->nodes.emplace(nodeId, std::move(lowered));
    });

    // Relationships written as programs: an ordinary relationship of the same ends, one per output.
    inner_.forEachEdge([&](const ptree& edge) {
        const auto implementation = edge.get_child_optional("implementation");
        if (!implementation || !fittedInUse(*implementation)) return;
        const auto edgeId = id(edge, "id");
        const auto edgeName = text(edge, "name");
        const auto who = "The fitted version of relationship " + edgeName;
        const auto& fitted = implementation->get_child("fitted");
        std::vector<BoundInput> inputs;
        ptree bindings;
        if (const auto declared = implementation->get_child_optional("bindings")) {
            for (const auto& [unusedKey, binding] : *declared) {
                inputs.push_back(bind(binding, fitted, edge, 0, false, who));
                if (text(binding, "kind") != "value") bindings.push_back({"", equationBinding(binding)});
            }
        }
        std::vector<std::pair<std::string, ptree>> outputs;
        if (const auto several = implementation->get_child_optional("outputs"); several && !several->empty()) {
            for (const auto& [unusedKey, output] : *several) outputs.emplace_back(text(output, "key"), output);
        } else {
            outputs.emplace_back(text(*implementation, "output.key"), implementation->get_child("output"));
        }
        auto& lowered = built->edges[edgeId];
        for (const auto& [key, output] : outputs) {
            if (deviationOnly(fitted, key)) continue;
            const auto stateId = id(output, "stateId");
            const bool setsValue = units.updateStates.contains(stateId);
            ptree copy = edge;
            // The relationship's own equation model goes with its program: the app keeps one beside a program (its mathJson null), which
            // would otherwise be read before the fitted equation added after it.
            copy.erase("implementation");
            copy.erase("equationModel");
            copy.erase("equation");
            copy.add_child("equationModel.mathJson", equation(fitted, key, stateId, !setsValue, inputs, who));
            copy.put("equationModel.output.role", text(output, "role").empty() ? "target" : text(output, "role"));
            copy.put("equationModel.output.stateId", stateId);
            copy.add_child("equationModel.bindings", bindings);
            lowered.push_back(std::move(copy));
        }
        rangeCheck(fitted, inputs, edgeId, "relationship", edgeName, edgeId, &edge);
    });
    context_ = std::move(built);
    return *context_;
}

bool modelUsesFittedParts(const ModelSource& source) {
    bool uses = false;
    const auto check = [&](const ptree& owner) {
        if (const auto implementation = owner.get_child_optional("implementation"); implementation && fittedInUse(*implementation)) uses = true;
    };
    source.forEachNode([&](const ptree& node) {
        check(node);
        if (const auto terms = node.get_child_optional("sourceTerms")) for (const auto& [unused, term] : *terms) check(term);
    });
    if (!uses) source.forEachEdge(check);
    return uses;
}

}
