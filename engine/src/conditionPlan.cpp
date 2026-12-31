/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "conditionPlan.hpp"
#include "indexReduction.hpp"

#include "instantSystem.hpp"
#include "messageArguments.hpp"

#include <algorithm>
#include <cstdlib>
#include <limits>
#include <set>
#include <stdexcept>
#include <unordered_map>

namespace konjugate {
namespace {

constexpr auto none = std::numeric_limits<std::size_t>::max();

std::string text(const boost::property_tree::ptree& tree, const std::string& key) {
    return tree.get<std::string>(key, "");
}

EntityId idOf(const boost::property_tree::ptree& tree, const std::string& key) {
    const auto said = tree.get_optional<std::string>(key);
    if (!said || said->empty()) return 0;
    return static_cast<EntityId>(std::strtoll(said->c_str(), nullptr, 10));
}

bool readsAsNumber(const std::string& data) {
    if (data.empty()) return false;
    char* end = nullptr;
    std::strtod(data.c_str(), &end);
    return end && *end == '\0';
}

// The symbols an expression names (its leaves that are not numbers).
void symbolsOf(const boost::property_tree::ptree& tree, std::set<std::string>& into) {
    if (tree.empty()) {
        const auto& data = tree.data();
        if (!data.empty() && !readsAsNumber(data) && data != "True" && data != "False" && data != "Pi" && data != "ExponentialE") into.insert(data);
        return;
    }
    bool head = true;
    for (const auto& item : tree) {
        if (head) {
            head = false;
            continue;
        }
        symbolsOf(item.second, into);
    }
}

std::string joined(const std::vector<std::string>& names) {
    std::string result;
    for (std::size_t index = 0; index < names.size(); ++index) {
        result += index == 0 ? "" : index + 1 == names.size() ? " and " : ", ";
        result += names[index];
    }
    return result;
}

// A list as messages say it: the first three, then "and N others".
std::string listText(const std::vector<std::string>& names) {
    if (names.size() <= 3) return joined(names);
    const auto more = names.size() - 3;
    return names[0] + ", " + names[1] + ", " + names[2] + " and " + std::to_string(more) + (more == 1 ? " other" : " others");
}

std::size_t boundStateOf(const NodeExecutionPlan& node, const CompiledBinding& binding) {
    if (binding.source == BindingSource::localState) return node.stateIndexes.at(binding.valueIndex);
    if (binding.source == BindingSource::synchronizationSnapshot) return binding.valueIndex;
    return none;
}

void markUsedSymbols(const CompiledExpression& expression, std::vector<unsigned char>& used) {
    if (expression.operation == ExpressionOperation::symbol && expression.symbolIndex < used.size()) used[expression.symbolIndex] = 1;
    for (const auto& argument : expression.arguments) markUsedSymbols(argument, used);
}

bool providerOutputReads(const NodeProviderOutputBinding& output, const CompiledBinding& binding) {
    return !output.declaresDependencies || std::find(output.dependsOn.begin(), output.dependsOn.end(), binding.symbol) != output.dependsOn.end();
}

std::string plural(std::size_t count, const std::string& one, const std::string& other) {
    return std::to_string(count) + " " + (count == 1 ? one : other);
}

}

bool hasConditions(const boost::property_tree::ptree& owner) {
    const auto conditions = owner.get_child_optional("conditions");
    return conditions && !conditions->empty();
}

bool relationshipHoldsOnly(const boost::property_tree::ptree& edge) {
    if (!hasConditions(edge)) return false;
    const auto kind = text(edge, "implementation.kind");
    if (!kind.empty() && kind != "equation") return false;
    if (edge.get_child_optional("equationModel.outputs")) return false;
    return text(edge, "equationModel.latex").empty() && text(edge, "equation").empty();
}

void noteConditions(std::vector<PendingCondition>& into, const boost::property_tree::ptree& owner, bool relationship) {
    const auto conditions = owner.get_child_optional("conditions");
    if (!conditions) return;
    for (const auto& item : *conditions) {
        PendingCondition condition;
        condition.id = idOf(item.second, "id");
        condition.name = text(item.second, "name");
        condition.relationship = relationship;
        condition.ownerId = idOf(owner, "id");
        condition.ownerName = text(owner, "name");
        condition.tree = item.second;
        if (relationship) {
            if (const auto parameters = owner.get_child_optional("parameters")) condition.ownerParameters = *parameters;
        }
        into.push_back(std::move(condition));
    }
}

std::string conditionLabel(const PendingCondition& condition) {
    const auto owner = condition.ownerName.empty() ? std::string(condition.relationship ? "a relationship" : "a node") : condition.ownerName;
    return owner + "'s " + (condition.name.empty() ? std::string() : condition.name + " ") + "condition";
}

boost::property_tree::ptree conditionResidualTree(const boost::property_tree::ptree& condition) {
    const auto left = condition.get_child_optional("left.mathJson");
    const auto right = condition.get_child_optional("right.mathJson");
    if (!left || !right || (left->empty() && left->data().empty()) || (right->empty() && right->data().empty())) {
        throw std::runtime_error("A condition needs both of its sides written.");
    }
    const auto word = [](const char* name) {
        boost::property_tree::ptree leaf;
        leaf.put_value(name);
        return leaf;
    };
    boost::property_tree::ptree negated;
    negated.push_back({"", word("Negate")});
    negated.push_back({"", *right});
    boost::property_tree::ptree residual;
    residual.push_back({"", word("Add")});
    residual.push_back({"", *left});
    residual.push_back({"", negated});
    return residual;
}

void planConditions(ExecutionPlan& plan, const std::vector<PendingCondition>& conditions, const std::unordered_set<EntityId>& found,
                    const ConditionTaskBuilder& build, IndexReducer* reducer) {
    const auto stateCount = plan.initialStates.size();
    // Each plan state's node (plan.nodes) and its state id.
    std::vector<std::size_t> nodeOfState(stateCount, none);
    std::vector<EntityId> idOfState(stateCount, 0);
    std::unordered_map<EntityId, std::size_t> nodeIndexOf;
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        nodeIndexOf[node.nodeId] = index;
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) {
            nodeOfState[node.stateIndexes[local]] = index;
            idOfState[node.stateIndexes[local]] = node.stateIds[local];
        }
    }
    std::vector<unsigned char> isFound(stateCount, 0);
    for (const auto id : found) {
        const auto at = plan.stateIndexes.find(id);
        if (at != plan.stateIndexes.end()) isFound[at->second] = 1;
    }
    const auto stateName = [&](std::size_t state) { return constraintStateLabel(plan, state); };
    const auto refuse = [&](const std::string& code, const std::string& message, MessageArguments arguments) {
        throw ConstraintStructureError(code, message, std::move(arguments));
    };

    // A part reaching a found state: parts belong in a balance.
    for (const auto& node : plan.nodes) {
        std::vector<std::size_t> reached;
        if (const auto parts = plan.residualTasks.find(node.nodeId); parts != plan.residualTasks.end()) {
            for (const auto& task : parts->second) reached.push_back(node.stateIndexes.at(task.outputStateIndex));
        }
        if (node.nodeProvider) for (const auto& output : node.nodeProvider->outputs) if (output.residual) reached.push_back(node.stateIndexes.at(output.stateIndex));
        for (const auto state : reached) {
            if (!isFound[state]) continue;
            const auto name = stateName(state);
            refuse("foundStateHasParts", name + " is found by conditions, so nothing may add to it: a part reaches it. Parts belong in a balance "
                "(0 = the sum of what reaches it); remove the part, or make " + name + " a balance.",
                MessageArguments().entity("state", "state", std::to_string(idOfState[state]), name));
        }
    }

    // Each unknown's place, and what reaches the instant through a node with events' output worked out at the stages.
    const auto& unknowns = plan.constraintStates;
    std::vector<std::size_t> unknownOf(stateCount, none);
    for (std::size_t index = 0; index < unknowns.size(); ++index) unknownOf[unknowns[index]] = index;
    std::vector<unsigned char> stageValue(stateCount, 0);
    std::vector<std::vector<std::size_t>> staged(stateCount);
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        for (const auto& output : node.nodeProvider->outputs) {
            if (!output.stageValue) continue;
            const auto state = node.stateIndexes.at(output.stateIndex);
            stageValue[state] = 1;
            for (const auto& binding : node.nodeProvider->bindings) {
                if (!providerOutputReads(output, binding)) continue;
                const auto read = boundStateOf(node, binding);
                if (read != none) staged[state].push_back(read);
            }
        }
    }
    const auto reach = [&](const std::vector<std::size_t>& start) {
        std::vector<std::size_t> reached;
        std::vector<unsigned char> seen(stateCount, 0);
        std::vector<std::size_t> stack(start.begin(), start.end());
        while (!stack.empty()) {
            const auto state = stack.back();
            stack.pop_back();
            if (state >= stateCount || seen[state]) continue;
            seen[state] = 1;
            if (unknownOf[state] != none) reached.push_back(unknownOf[state]);
            else if (stageValue[state]) stack.insert(stack.end(), staged[state].begin(), staged[state].end());
        }
        std::sort(reached.begin(), reached.end());
        return reached;
    };

    // The equations: each balance (an algebraic state that is not found), then each condition; what each reaches among the unknowns.
    struct Equation {
        bool condition = false;
        std::size_t index = 0;  // the balance's plan state, or the condition's place in `conditions`
        std::vector<std::size_t> candidates;
    };
    std::vector<Equation> equations;
    std::vector<std::vector<std::size_t>> balanceReads(stateCount);
    for (const auto& node : plan.nodes) {
        if (const auto parts = plan.residualTasks.find(node.nodeId); parts != plan.residualTasks.end()) {
            for (const auto& task : parts->second) {
                const auto output = node.stateIndexes.at(task.outputStateIndex);
                std::vector<unsigned char> used(task.bindings.size(), task.implementation == ContributionImplementation::equation ? 0 : 1);
                if (task.implementation == ContributionImplementation::equation) markUsedSymbols(task.expression, used);
                for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                    if (!used[binding]) continue;
                    const auto read = boundStateOf(node, task.bindings[binding]);
                    if (read != none) balanceReads[output].push_back(read);
                }
            }
        }
        if (!node.nodeProvider) continue;
        for (const auto& output : node.nodeProvider->outputs) {
            if (!output.residual) continue;
            const auto state = node.stateIndexes.at(output.stateIndex);
            for (const auto& binding : node.nodeProvider->bindings) {
                if (!providerOutputReads(output, binding)) continue;
                const auto read = boundStateOf(node, binding);
                if (read != none) balanceReads[state].push_back(read);
            }
        }
    }
    std::vector<std::size_t> equationOfBalance(stateCount, none);
    for (const auto state : unknowns) {
        if (isFound[state]) continue;
        Equation equation;
        equation.index = state;
        const auto reached = reach(balanceReads[state]);
        // Its own state first, so a balance that reads it determines it where it can.
        if (std::binary_search(reached.begin(), reached.end(), unknownOf[state])) equation.candidates.push_back(unknownOf[state]);
        for (const auto unknown : reached) if (unknown != unknownOf[state]) equation.candidates.push_back(unknown);
        equationOfBalance[state] = equations.size();
        equations.push_back(std::move(equation));
    }
    const auto firstCondition = equations.size();
    std::unordered_map<std::size_t, std::vector<CompiledExpression>> reduced;
    for (std::size_t index = 0; index < conditions.size(); ++index) {
        const auto& condition = conditions[index];
        std::set<std::string> symbols;
        if (const auto left = condition.tree.get_child_optional("left.mathJson")) symbolsOf(*left, symbols);
        if (const auto right = condition.tree.get_child_optional("right.mathJson")) symbolsOf(*right, symbols);
        std::vector<std::size_t> reads;
        if (const auto bindings = condition.tree.get_child_optional("bindings")) {
            for (const auto& item : *bindings) {
                const auto& binding = item.second;
                const auto kind = text(binding, "kind");
                if (kind == "parameter" || kind == "time" || !symbols.contains(text(binding, "symbol"))) continue;
                const auto at = plan.stateIndexes.find(idOf(binding, "stateId"));
                if (at == plan.stateIndexes.end()) throw std::runtime_error("A condition reads a state that is not in the model.");
                reads.push_back(at->second);
            }
        }
        Equation equation;
        equation.condition = true;
        equation.index = index;
        equation.candidates = reach(reads);
        // A condition on Rate states alone (a pendulum's rod on its positions): differentiated in time until it reaches a found state
        // (indexReduction.hpp), its candidates those of the most-differentiated form.
        if (equation.candidates.empty() && reducer && !reads.empty()) {
            const auto& probeNode = plan.nodes[nodeOfState[reads.front()]];
            const auto probe = build(condition, probeNode, probeNode.stateIds.front());
            if (probe.implementation == ContributionImplementation::equation) {
                const auto global = reducer->globalOf(probeNode, probe);
                if (!reducer->readsInstant(global)) {
                    if (auto levels = reducer->differentiate(global, conditionLabel(condition))) {
                        equation.candidates = reach(reducer->statesRead(levels->back()));
                        reduced[index] = std::move(*levels);
                    }
                }
            }
        }
        equations.push_back(std::move(equation));
    }
    const auto labelOf = [&](const Equation& equation) { return conditionLabel(conditions[equation.index]); };

    // A condition that reaches no unknown: nothing at an instant can make it hold.
    for (std::size_t index = firstCondition; index < equations.size(); ++index) {
        if (!equations[index].candidates.empty()) continue;
        const auto& condition = conditions[equations[index].index];
        const auto label = labelOf(equations[index]);
        refuse("conditionMovesNothing", label + " reads no found state, so nothing can be moved to make it hold. Mark a state it reads found, "
            "or remove the condition.", MessageArguments().text("condition", label)
                .entity("owner", condition.relationship ? "edge" : "node", std::to_string(condition.ownerId), condition.ownerName));
    }
    // A found state nothing reaches: nothing moves it.
    {
        std::vector<unsigned char> reached(unknowns.size(), 0);
        for (const auto& equation : equations) for (const auto unknown : equation.candidates) reached[unknown] = 1;
        for (std::size_t unknown = 0; unknown < unknowns.size(); ++unknown) {
            const auto state = unknowns[unknown];
            if (!isFound[state] || reached[unknown]) continue;
            const auto name = stateName(state);
            refuse("foundStateUnmoved", name + " is found, but no condition or balance reads it, so nothing moves it. Add a condition that reads it, "
                "or give it its own equation.", MessageArguments().entity("state", "state", std::to_string(idOfState[state]), name));
        }
    }

    // A maximum matching of the equations to the unknowns (augmenting paths, in order).
    std::vector<std::size_t> matchOfEquation(equations.size(), none);
    std::vector<std::size_t> equationOfUnknown(unknowns.size(), none);
    {
        std::vector<unsigned char> visited;
        const auto augment = [&](auto&& self, std::size_t equation) -> bool {
            for (const auto unknown : equations[equation].candidates) {
                if (visited[unknown]) continue;
                visited[unknown] = 1;
                if (equationOfUnknown[unknown] == none || self(self, equationOfUnknown[unknown])) {
                    equationOfUnknown[unknown] = equation;
                    matchOfEquation[equation] = unknown;
                    return true;
                }
            }
            return false;
        };
        for (std::size_t equation = 0; equation < equations.size(); ++equation) {
            visited.assign(unknowns.size(), 0);
            augment(augment, equation);
        }
    }
    // The nodes holding some of `states` (plan states), by name, each once, in state order.
    const auto nodeNamesOf = [&](const std::vector<std::size_t>& states, MessageArguments& arguments) {
        std::vector<std::string> names;
        std::vector<std::size_t> seen;
        for (const auto state : states) {
            const auto node = nodeOfState[state];
            if (node == none || std::find(seen.begin(), seen.end(), node) != seen.end()) continue;
            seen.push_back(node);
            auto label = stateName(state);
            const auto apostrophe = label.rfind("'s ");
            const auto name = apostrophe == std::string::npos ? label : label.substr(0, apostrophe);
            if (names.size() < 3) arguments.entity("nodes", "node", std::to_string(plan.nodes[node].nodeId), name);
            names.push_back(name);
        }
        arguments.number("nodesCount", static_cast<double>(names.size()));
        return names;
    };
    // Too many: the equations no unknown is left for, and those reached from them by alternating paths (the overdetermined part).
    {
        std::vector<unsigned char> seen(equations.size(), 0);
        for (std::size_t start = 0; start < equations.size(); ++start) {
            if (matchOfEquation[start] != none || seen[start]) continue;
            std::vector<std::size_t> stack{start};
            std::vector<std::size_t> part;
            while (!stack.empty()) {
                const auto at = stack.back();
                stack.pop_back();
                if (seen[at]) continue;
                seen[at] = 1;
                part.push_back(at);
                for (const auto unknown : equations[at].candidates) if (equationOfUnknown[unknown] != none) stack.push_back(equationOfUnknown[unknown]);
            }
            std::sort(part.begin(), part.end());
            std::vector<std::size_t> held;
            for (const auto at : part) if (equations[at].condition) held.push_back(at);
            if (held.empty()) continue;  // balances alone: the instant system's own finding says it
            std::vector<std::size_t> foundStates;
            std::vector<std::size_t> partStates;
            for (const auto at : part) {
                if (matchOfEquation[at] == none) continue;
                const auto state = unknowns[matchOfEquation[at]];
                partStates.push_back(state);
                if (isFound[state]) foundStates.push_back(state);
            }
            std::sort(foundStates.begin(), foundStates.end());
            std::sort(partStates.begin(), partStates.end());
            MessageArguments arguments;
            const auto nodes = nodeNamesOf(foundStates.empty() ? partStates : foundStates, arguments);
            std::vector<std::string> owners;
            std::vector<std::pair<bool, EntityId>> ownerIds;
            for (const auto at : held) {
                const auto& condition = conditions[equations[at].index];
                const auto key = std::make_pair(condition.relationship, condition.ownerId);
                if (std::find(ownerIds.begin(), ownerIds.end(), key) != ownerIds.end()) continue;
                ownerIds.push_back(key);
                if (owners.size() < 3) arguments.entity("owners", condition.relationship ? "edge" : "node", std::to_string(condition.ownerId), condition.ownerName);
                owners.push_back(condition.ownerName);
            }
            arguments.number("ownersCount", static_cast<double>(owners.size()));
            arguments.number("found", static_cast<double>(foundStates.size())).number("conditions", static_cast<double>(held.size()));
            const auto subject = nodes.empty() ? std::string("These states") : listText(nodes);
            refuse("conditionsTooMany", subject + (nodes.size() == 1 ? " has " : " have ") + plural(foundStates.size(), "found state", "found states")
                + " but " + plural(held.size(), "condition", "conditions") + ": " + listText(owners) + ". Remove one, or mark another state found.",
                std::move(arguments));
        }
    }
    // Too few: the unknowns no equation is left for, and those reached from them by alternating paths (the underdetermined part).
    {
        std::vector<std::vector<std::size_t>> readers(unknowns.size());
        for (std::size_t equation = 0; equation < equations.size(); ++equation) for (const auto unknown : equations[equation].candidates) readers[unknown].push_back(equation);
        std::vector<unsigned char> seen(unknowns.size(), 0);
        for (std::size_t start = 0; start < unknowns.size(); ++start) {
            if (equationOfUnknown[start] != none || seen[start]) continue;
            std::vector<std::size_t> stack{start};
            std::vector<std::size_t> part;
            while (!stack.empty()) {
                const auto at = stack.back();
                stack.pop_back();
                if (seen[at]) continue;
                seen[at] = 1;
                part.push_back(at);
                for (const auto equation : readers[at]) if (matchOfEquation[equation] != none) stack.push_back(matchOfEquation[equation]);
            }
            std::vector<std::size_t> foundStates;
            std::size_t held = 0;
            for (const auto unknown : part) {
                if (isFound[unknowns[unknown]]) foundStates.push_back(unknowns[unknown]);
                const auto equation = equationOfUnknown[unknown];
                if (equation != none && equations[equation].condition) ++held;
            }
            if (foundStates.empty()) continue;  // balances alone: the instant system's own finding says it
            std::sort(foundStates.begin(), foundStates.end());
            MessageArguments arguments;
            const auto nodes = nodeNamesOf(foundStates, arguments);
            arguments.number("found", static_cast<double>(foundStates.size())).number("conditions", static_cast<double>(held));
            refuse("conditionsTooFew", listText(nodes) + (nodes.size() == 1 ? " has " : " have ") + plural(foundStates.size(), "found state", "found states")
                + " but " + plural(held, "condition", "conditions") + ": add one, or give a state its own equation.", std::move(arguments));
        }
    }

    // Each condition's home: the found state its matching leads to, through the balances it passes.
    for (std::size_t index = firstCondition; index < equations.size(); ++index) {
        std::size_t unknown = matchOfEquation[index];
        std::size_t steps = 0;
        while (unknown != none && !isFound[unknowns[unknown]] && steps++ <= equations.size()) {
            const auto balance = equationOfBalance[unknowns[unknown]];
            unknown = balance == none ? none : matchOfEquation[balance];
        }
        const auto& condition = conditions[equations[index].index];
        if (unknown == none || !isFound[unknowns[unknown]]) {
            const auto label = labelOf(equations[index]);
            refuse("conditionsTooMany", label + " has no found state left to move: the other conditions and balances already decide every state it reads. "
                "Remove one, or mark another state found.", MessageArguments().text("condition", label)
                    .entity("owner", condition.relationship ? "edge" : "node", std::to_string(condition.ownerId), condition.ownerName).variant("noneLeft"));
        }
        const auto home = unknowns[unknown];
        const auto& homeNode = plan.nodes[nodeOfState[home]];
        auto task = build(condition, homeNode, idOfState[home]);
        if (const auto levels = reduced.find(equations[index].index); levels != reduced.end()) {
            reducer->keep(levels->second, conditionLabel(condition), home, DerivedSource{condition.relationship ? "edge" : "node", condition.ownerId, condition.id});
            task = reducer->homeTask(levels->second.back(), plan, nodeOfState[home], idOfState[home], condition.id);
        }
        auto& tasks = plan.residualTasks[homeNode.nodeId];
        task.sequence = tasks.size();
        tasks.push_back(std::move(task));
        plan.conditionLabels[home] = conditionLabel(condition);
    }
}

}
