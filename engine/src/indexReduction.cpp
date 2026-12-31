/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "indexReduction.hpp"

#include "jacobianAssembly.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <set>
#include <stdexcept>

namespace konjugate {

using integrators::instantScale;
using integrators::instantThreshold;

namespace {

constexpr std::size_t none = std::numeric_limits<std::size_t>::max();
// How often an equation is differentiated at most: a mechanism written in positions needs two (index 3).
constexpr std::size_t differentiationLimit = 3;
// How many Gauss–Newton iterations one level's projection may take.
constexpr std::size_t projectionIterationLimit = 20;

using Operation = ExpressionOperation;

CompiledExpression literal(double value) {
    CompiledExpression expression;
    expression.operation = Operation::literal;
    expression.literal = value;
    return expression;
}

CompiledExpression operation(Operation kind, std::vector<CompiledExpression> arguments) {
    CompiledExpression expression;
    expression.operation = kind;
    expression.arguments = std::move(arguments);
    return expression;
}

void remapSymbols(CompiledExpression& expression, const std::vector<std::size_t>& map) {
    if (expression.operation == Operation::symbol) {
        expression.symbolIndex = expression.symbolIndex < map.size() ? map[expression.symbolIndex] : none;
        expression.symbol.clear();
    }
    for (auto& argument : expression.arguments) remapSymbols(argument, map);
}

void collectSymbols(const CompiledExpression& expression, std::set<std::size_t>& into) {
    if (expression.operation == Operation::symbol && expression.symbolIndex != none) into.insert(expression.symbolIndex);
    for (const auto& argument : expression.arguments) collectSymbols(argument, into);
}

void nameSymbols(CompiledExpression& expression, const std::vector<std::size_t>& map) {
    if (expression.operation == Operation::symbol) {
        expression.symbolIndex = map.at(expression.symbolIndex);
        expression.symbol = "reduced" + std::to_string(expression.symbolIndex);
    }
    for (auto& argument : expression.arguments) nameSymbols(argument, map);
}

bool isLiteral(const CompiledExpression& expression, double value) {
    return expression.operation == Operation::literal && expression.literal == value;
}

// The composed derivatives folded where that is exact: u^0 = 1 and u^1 = u (so a further derivative never forms 0 · u^-1, which is not a
// number at u = 0), a factor 1 dropped, a product with a factor 0 and a sum's zero terms removed, a negated zero zero.
CompiledExpression simplified(CompiledExpression expression) {
    for (auto& argument : expression.arguments) argument = simplified(std::move(argument));
    auto& arguments = expression.arguments;
    switch (expression.operation) {
        case Operation::power:
            if (isLiteral(arguments.at(1), 0.0)) return literal(1.0);
            if (isLiteral(arguments.at(1), 1.0)) return std::move(arguments.at(0));
            return expression;
        case Operation::multiply: {
            std::vector<CompiledExpression> kept;
            double constant = 1.0;
            for (auto& argument : arguments) {
                if (argument.operation == Operation::literal) constant *= argument.literal;
                else kept.push_back(std::move(argument));
            }
            if (constant == 0.0) return literal(0.0);
            if (constant != 1.0) kept.insert(kept.begin(), literal(constant));
            if (kept.empty()) return literal(constant);
            if (kept.size() == 1) return std::move(kept.front());
            arguments = std::move(kept);
            return expression;
        }
        case Operation::add: {
            std::vector<CompiledExpression> kept;
            for (auto& argument : arguments) if (!isLiteral(argument, 0.0)) kept.push_back(std::move(argument));
            if (kept.empty()) return literal(0.0);
            if (kept.size() == 1) return std::move(kept.front());
            arguments = std::move(kept);
            return expression;
        }
        case Operation::negate:
            if (isLiteral(arguments.at(0), 0.0)) return literal(0.0);
            return expression;
        default:
            return expression;
    }
}

std::optional<CompiledExpression> plus(std::optional<CompiledExpression> sum, CompiledExpression term) {
    if (!sum) return term;
    if (sum->operation == Operation::add) {
        sum->arguments.push_back(std::move(term));
        return sum;
    }
    return operation(Operation::add, {std::move(*sum), std::move(term)});
}

CompiledExpression product(CompiledExpression factor, CompiledExpression derivative) {
    if (factor.operation == Operation::literal && factor.literal == 1.0) return derivative;
    if (derivative.operation == Operation::literal && derivative.literal == 1.0) return factor;
    return operation(Operation::multiply, {std::move(factor), std::move(derivative)});
}

double parameterValue(const CompiledParameter& parameter, const EntityValues& liveParameterValues,
                      const std::vector<ParameterSchedule>& activeSchedules, double time) {
    const auto control = parameter.controlId ? parameter.controlId : parameter.id;
    for (const auto& schedule : activeSchedules) {
        if (schedule.input && schedule.parameterId == control && schedule.startTime <= time) return evaluateParameterSchedule(schedule, time);
    }
    const double own = parameter.schedule ? evaluateParameterSchedule(*parameter.schedule, time) : parameter.value;
    if (!parameter.live) return own;
    const ParameterSchedule* active = nullptr;
    for (const auto& schedule : activeSchedules) {
        if (schedule.input || schedule.parameterId != control || schedule.startTime > time) continue;
        if (!active || schedule.startTime > active->startTime) active = &schedule;
    }
    if (active) return evaluateParameterSchedule(*active, time);
    const auto found = liveParameterValues.find(control);
    return found != liveParameterValues.end() ? found->second : own;
}

// Whether two expressions are the same tree: the same operations, numbers and symbols, in the same order.
bool sameExpression(const CompiledExpression& left, const CompiledExpression& right) {
    if (left.operation != right.operation || left.arguments.size() != right.arguments.size()) return false;
    if (left.operation == Operation::symbol && left.symbolIndex != right.symbolIndex) return false;
    if (left.operation == Operation::literal && !(left.literal == right.literal && std::signbit(left.literal) == std::signbit(right.literal))) return false;
    if ((left.operation == Operation::equal || left.operation == Operation::notEqual) && left.literal != right.literal) return false;
    for (std::size_t index = 0; index < left.arguments.size(); ++index) if (!sameExpression(left.arguments[index], right.arguments[index])) return false;
    return true;
}

// `expression` with each rate symbol (derivedRateSymbol + state) replaced by that state's rate in `rates`. A level whose first term was a
// rate itself (a factor 1 times it) took that rate's terms into its own sum as it was composed (plus): put back the same way, at the top
// (`top`).
const CompiledExpression* rateWritten(const CompiledExpression& expression, const std::vector<std::pair<std::size_t, CompiledExpression>>& rates) {
    if (expression.operation != Operation::symbol || expression.symbolIndex == none || expression.symbolIndex < derivedRateSymbol) return nullptr;
    for (const auto& [state, rate] : rates) if (state + derivedRateSymbol == expression.symbolIndex) return &rate;
    return nullptr;
}
CompiledExpression withRates(CompiledExpression expression, const std::vector<std::pair<std::size_t, CompiledExpression>>& rates, bool top = false) {
    if (const auto* rate = rateWritten(expression, rates)) return *rate;
    if (top && expression.operation == Operation::add && !expression.arguments.empty()) {
        const auto* first = rateWritten(expression.arguments.front(), rates);
        if (first && first->operation == Operation::add) {
            std::vector<CompiledExpression> arguments = first->arguments;
            for (std::size_t index = 1; index < expression.arguments.size(); ++index) arguments.push_back(withRates(expression.arguments[index], rates));
            expression.arguments = std::move(arguments);
            return expression;
        }
    }
    for (auto& argument : expression.arguments) argument = withRates(std::move(argument), rates);
    return expression;
}

std::string ownerName(const ExecutionPlan& plan, std::size_t node) {
    const auto& at = plan.nodes.at(node);
    if (at.nodeProvider && !at.nodeProvider->programOwner.empty()) {
        const auto& owner = at.nodeProvider->programOwner;
        return owner.rfind("node ", 0) == 0 ? owner.substr(5) : owner;
    }
    if (!at.stateIds.empty()) {
        const auto label = constraintStateLabel(plan, at.stateIndexes.front());
        const auto apostrophe = label.rfind("'s ");
        if (apostrophe != std::string::npos) return label.substr(0, apostrophe);
    }
    return "a node";
}

}

IndexReducer::IndexReducer(const ExecutionPlan& plan) : plan_(plan) {
    stateCount_ = plan.initialStates.size();
    nodeOfState_.assign(stateCount_, none);
    algebraic_.assign(stateCount_, 0);
    stageValue_.assign(stateCount_, 0);
    held_.assign(stateCount_, 0);
    update_.assign(stateCount_, 0);
    rates_.resize(stateCount_);
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        for (const auto state : node.stateIndexes) nodeOfState_[state] = index;
        if (!node.nodeProvider) continue;
        for (const auto& output : node.nodeProvider->outputs) {
            const auto state = node.stateIndexes.at(output.stateIndex);
            if (node.nodeProvider->withEvents) {
                if (output.stageValue) stageValue_[state] = 1;
            } else if (node.nodeProvider->programVersion != 2 || output.setsValue) {
                held_[state] = 1;
            }
        }
    }
    for (const auto state : plan.constraintStates) algebraic_[state] = 1;
    for (const auto state : plan.algebraicStateIndexes) if (state < stateCount_) update_[state] = 1;
}

std::size_t IndexReducer::slotOf(const CompiledParameter& parameter) {
    const auto found = parameterSlot_.find(parameter.id);
    if (found != parameterSlot_.end()) return found->second;
    parameterSlot_[parameter.id] = parameters_.size();
    parameters_.push_back(parameter);
    return parameters_.size() - 1;
}

CompiledExpression IndexReducer::globalOf(const NodeExecutionPlan& node, const ContributionTask& task) {
    std::vector<std::size_t> map(task.bindings.size(), none);
    for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
        const auto& compiled = task.bindings[binding];
        switch (compiled.source) {
            case BindingSource::localState: map[binding] = node.stateIndexes.at(compiled.valueIndex); break;
            case BindingSource::synchronizationSnapshot: map[binding] = compiled.valueIndex; break;
            case BindingSource::simulationTime: map[binding] = stateCount_; break;
            case BindingSource::parameter: map[binding] = stateCount_ + 1 + slotOf(task.parameters.at(compiled.parameterIndex)); break;
        }
    }
    auto expression = task.expression;
    remapSymbols(expression, map);
    if (task.negateOutput) expression = operation(Operation::negate, {std::move(expression)});
    return expression;
}

std::vector<std::size_t> IndexReducer::statesRead(const CompiledExpression& expression) const {
    std::set<std::size_t> symbols;
    collectSymbols(expression, symbols);
    std::vector<std::size_t> states;
    for (const auto symbol : symbols) if (symbol < stateCount_) states.push_back(symbol);
    return states;
}

bool IndexReducer::readsInstant(const CompiledExpression& expression) const {
    for (const auto state : statesRead(expression)) if (algebraic_[state] || stageValue_[state] || held_[state]) return true;
    return false;
}

bool IndexReducer::partReadsInstant(const NodeExecutionPlan& node, const ContributionTask& task) const {
    std::set<std::size_t> used;
    // An equation reads the bindings its expression names; a version 2 program every binding it has (it is evaluated at every iterate). A
    // version 1 program is held within a solve and adds nothing to what a residual reads at the instant (its own finding,
    // constraintThroughHeldPart, says when it is the only route).
    if (task.implementation == ContributionImplementation::equation) collectSymbols(task.expression, used);
    else if (task.programVersion == 2) for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) used.insert(binding);
    else return programReadsInstant(node, task.bindings);
    for (const auto binding : used) {
        if (binding >= task.bindings.size()) continue;
        const auto& compiled = task.bindings[binding];
        std::size_t state = none;
        if (compiled.source == BindingSource::localState) state = node.stateIndexes.at(compiled.valueIndex);
        else if (compiled.source == BindingSource::synchronizationSnapshot) state = compiled.valueIndex;
        if (state != none && state < algebraic_.size() && (algebraic_[state] || stageValue_[state] || held_[state])) return true;
    }
    return false;
}

bool IndexReducer::programReadsInstant(const NodeExecutionPlan& node, const std::vector<CompiledBinding>& bindings) const {
    for (const auto& compiled : bindings) {
        std::size_t state = none;
        if (compiled.source == BindingSource::localState) state = node.stateIndexes.at(compiled.valueIndex);
        else if (compiled.source == BindingSource::synchronizationSnapshot) state = compiled.valueIndex;
        if (state != none && state < algebraic_.size() && (algebraic_[state] || stageValue_[state] || held_[state])) return true;
    }
    return false;
}

const IndexReducer::Rate& IndexReducer::rateOf(std::size_t state) {
    auto& rate = rates_[state];
    if (rate.computed) return rate;
    rate.computed = true;
    if (update_[state]) return rate;  // an Update state holds through the step: its rate is zero
    for (std::size_t index = 0; index < plan_.nodes.size(); ++index) {
        const auto& node = plan_.nodes[index];
        if (node.nodeProvider) {
            for (const auto& output : node.nodeProvider->outputs) {
                if (output.setsValue || output.stageValue || output.residual || node.stateIndexes.at(output.stateIndex) != state) continue;
                rate.refusal = node.nodeProvider->withEvents ? "fmu" : "program";
                rate.owner = ownerName(plan_, index);
                return rate;
            }
        }
        for (const auto& task : node.contributions) {
            if (node.stateIndexes.at(task.outputStateIndex) != state) continue;
            if (task.implementation != ContributionImplementation::equation) {
                rate.refusal = "program";
                rate.owner = task.programOwner.empty() ? ownerName(plan_, index) : task.programOwner;
                return rate;
            }
            rate.expression = plus(std::move(rate.expression), globalOf(node, task));
        }
    }
    return rate;
}

std::optional<std::vector<CompiledExpression>> IndexReducer::differentiate(const CompiledExpression& equation, const std::string& label,
    std::optional<std::size_t> state) {
    std::vector<CompiledExpression> levels{equation};
    const auto refuse = [&](const std::string& variant, const std::string& why, MessageArguments arguments) -> void {
        throw CodedError("constraintNotDifferentiable", label + " holds only values that change through their rates, so it must be "
            "differentiated in time to be kept, but " + why, std::move(arguments.text("equation", label).variant(variant)));
    };
    // Past the limit the differentiation goes on only to count the index for the refusal.
    const std::size_t counted = state ? differentiationLimit + 4 : differentiationLimit;
    for (std::size_t order = 1; order <= counted; ++order) {
        const auto& last = levels.back();
        std::set<std::size_t> symbols;
        collectSymbols(last, symbols);
        std::optional<CompiledExpression> total;
        for (const auto symbol : symbols) {
            if (symbol > stateCount_) {
                const auto& parameter = parameters_.at(symbol - stateCount_ - 1);
                if (parameter.schedule) {
                    refuse("schedule", "it reads a parameter that follows a schedule, whose rate is not known. Give the parameter a constant value.",
                        MessageArguments());
                }
                continue;
            }
            std::optional<CompiledExpression> partial;
            try {
                partial = differentiateExpression(last, symbol);
            } catch (const std::runtime_error&) {
                refuse("expression", "part of it cannot be differentiated. Write it without that function.", MessageArguments());
            }
            if (!partial) continue;
            if (symbol == stateCount_) {
                total = plus(std::move(total), std::move(*partial));
                continue;
            }
            if (algebraic_[symbol] || stageValue_[symbol]) return std::nullopt;
            const auto& rate = rateOf(symbol);
            if (!rate.refusal.empty()) {
                const auto stateLabel = constraintStateLabel(plan_, symbol);
                refuse(rate.refusal, stateLabel + " is moved by " + (rate.refusal == "fmu" ? std::string("an FMU") : std::string("a program")) +
                    " ('" + rate.owner + "'), whose rate cannot be differentiated. Write that part as an equation, or let the constraint find "
                    "a value directly.", MessageArguments().text("state", stateLabel).text("owner", rate.owner));
            }
            if (!rate.expression) continue;
            total = plus(std::move(total), product(std::move(*partial), *rate.expression));
        }
        levels.push_back(total ? simplified(std::move(*total)) : literal(0.0));
        if (readsInstant(levels.back())) {
            if (order <= differentiationLimit) return levels;
            throw constraintStructureError(plan_, ConstraintFinding{"constraintIndexTooHigh", {*state}, order + 1});
        }
    }
    return std::nullopt;
}

void IndexReducer::keep(const std::vector<CompiledExpression>& levels, const std::string& label, std::size_t state, const DerivedSource& source) {
    if (!reduction_) reduction_ = std::make_shared<IndexReduction>();
    const auto equation = reduction_->equationLabels.size();
    reduction_->chains.push_back(chainOf(levels, state, source));
    reduction_->equationLabels.push_back(label);
    reduction_->equationStates.push_back(state);
    reduction_->equationDifferentiations.push_back(levels.size() - 1);
    reduction_->index = std::max(reduction_->index, levels.size());
    for (std::size_t level = 0; level + 1 < levels.size(); ++level) {
        DerivedCondition derived;
        derived.value = levels[level];
        derived.level = level;
        derived.equation = equation;
        std::set<std::size_t> symbols;
        collectSymbols(derived.value, symbols);
        for (const auto symbol : symbols) {
            if (symbol == stateCount_) continue;
            auto derivative = differentiateExpression(derived.value, symbol);
            if (!derivative) continue;
            derivative = simplified(std::move(*derivative));
            if (symbol < stateCount_) {
                std::vector<std::pair<std::size_t, CompiledExpression>> second;
                std::set<std::size_t> reads;
                collectSymbols(*derivative, reads);
                for (const auto read : reads) {
                    if (read == stateCount_) continue;
                    auto curvature = differentiateExpression(*derivative, read);
                    if (curvature) second.emplace_back(read, simplified(std::move(*curvature)));
                }
                derived.secondByState.push_back(std::move(second));
                derived.byState.emplace_back(symbol, std::move(*derivative));
            } else {
                derived.byParameter.emplace_back(symbol - stateCount_ - 1, std::move(*derivative));
            }
        }
        reduction_->derived.push_back(std::move(derived));
    }
}

// The chain as the person reads it: each level after the first worked out again from the level before, as differentiate composed it, but
// with a Rate state's rate that is more than one value or symbol written as its rate symbol. Where that, with the rates put back, is not
// the level the run keeps, operation for operation, the level itself is shown.
DerivedChain IndexReducer::chainOf(const std::vector<CompiledExpression>& levels, std::size_t state, const DerivedSource& source) {
    DerivedChain chain;
    chain.source = source;
    chain.state = state;
    chain.levels = levels;
    chain.shown.push_back(levels.front());
    for (std::size_t level = 0; level + 1 < levels.size(); ++level) {
        const auto& last = levels[level];
        std::set<std::size_t> symbols;
        collectSymbols(last, symbols);
        std::optional<CompiledExpression> total;
        std::vector<std::pair<std::size_t, CompiledExpression>> rates;
        bool readable = true;
        for (const auto symbol : symbols) {
            if (symbol > stateCount_) continue;
            std::optional<CompiledExpression> partial;
            try {
                partial = differentiateExpression(last, symbol);
            } catch (const std::runtime_error&) {
                readable = false;
                break;
            }
            if (!partial) continue;
            if (symbol == stateCount_) {
                total = plus(std::move(total), std::move(*partial));
                continue;
            }
            const auto& rate = rateOf(symbol);
            if (!rate.expression) continue;
            auto composed = simplified(*rate.expression);
            if (composed.operation == Operation::literal || composed.operation == Operation::symbol) {
                total = plus(std::move(total), product(std::move(*partial), *rate.expression));
                continue;
            }
            CompiledExpression written;
            written.operation = Operation::symbol;
            written.symbolIndex = derivedRateSymbol + symbol;
            rates.emplace_back(symbol, std::move(composed));
            total = plus(std::move(total), product(std::move(*partial), std::move(written)));
        }
        auto shown = total ? simplified(std::move(*total)) : literal(0.0);
        if (!readable || !sameExpression(withRates(shown, rates, true), levels[level + 1])) {
            chain.shown.push_back(levels[level + 1]);
            continue;
        }
        for (auto& entry : rates) {
            if (std::none_of(chain.rates.begin(), chain.rates.end(), [&](const auto& kept) { return kept.first == entry.first; })) chain.rates.push_back(std::move(entry));
        }
        chain.shown.push_back(std::move(shown));
    }
    return chain;
}

ContributionTask IndexReducer::homeTask(const CompiledExpression& expression, const ExecutionPlan& plan, std::size_t home,
                                        EntityId outputStateId, EntityId sourceId) const {
    const auto& node = plan.nodes.at(home);
    ContributionTask task;
    task.sourceId = sourceId;
    task.outputStateId = outputStateId;
    for (std::size_t local = 0; local < node.stateIds.size(); ++local) if (node.stateIds[local] == outputStateId) task.outputStateIndex = local;
    std::set<std::size_t> symbols;
    collectSymbols(expression, symbols);
    std::vector<std::size_t> map(stateCount_ + 1 + parameters_.size(), none);
    for (const auto symbol : symbols) {
        CompiledBinding binding;
        map[symbol] = task.bindings.size();
        binding.symbol = "reduced" + std::to_string(task.bindings.size());
        if (symbol < stateCount_) {
            binding.valueId = plan.stateIds.at(symbol);
            if (nodeOfState_[symbol] == home) {
                binding.source = BindingSource::localState;
                for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) if (node.stateIndexes[local] == symbol) binding.valueIndex = local;
            } else {
                binding.source = BindingSource::synchronizationSnapshot;
                binding.valueIndex = symbol;
            }
        } else if (symbol == stateCount_) {
            binding.source = BindingSource::simulationTime;
        } else {
            const auto& parameter = parameters_.at(symbol - stateCount_ - 1);
            binding.source = BindingSource::parameter;
            binding.valueId = parameter.id;
            binding.parameterIndex = task.parameters.size();
            task.parameters.push_back(parameter);
        }
        task.bindings.push_back(std::move(binding));
    }
    task.expression = expression;
    nameSymbols(task.expression, map);
    task.program = compileExpressionProgram(task.expression);
    return task;
}

std::shared_ptr<const IndexReduction> IndexReducer::finish() {
    if (!reduction_) return nullptr;
    auto& reduction = *reduction_;
    reduction.stateCount = stateCount_;
    reduction.parameters = parameters_;
    std::size_t levels = 0;
    for (const auto& derived : reduction.derived) levels = std::max(levels, derived.level + 1);
    reduction.levelConstraints.assign(levels, {});
    reduction.levelMoves.assign(levels, {});
    for (std::size_t index = 0; index < reduction.derived.size(); ++index) reduction.levelConstraints[reduction.derived[index].level].push_back(index);
    // The Rate states a derived condition can move. A Rate state with no rate (a fixed pivot's position) is a constant of the motion: the
    // projection never moves it.
    const auto movable = [&](std::size_t index) {
        std::set<std::size_t> read;
        for (const auto& [state, derivative] : reduction.derived[index].byState) {
            if (!algebraic_[state] && !update_[state] && !stageValue_[state] && !held_[state] && rateOf(state).expression) read.insert(state);
        }
        return read;
    };
    std::vector<unsigned char> lower(stateCount_, 0);
    for (std::size_t level = 0; level < levels; ++level) {
        std::set<std::size_t> read;
        for (const auto index : reduction.levelConstraints[level]) {
            const auto own = movable(index);
            read.insert(own.begin(), own.end());
        }
        for (const auto state : read) if (!lower[state]) reduction.levelMoves[level].push_back(state);
        for (const auto state : read) lower[state] = 1;
        if (!reduction.levelMoves[level].empty()) continue;
        // Every state this level reads is one a lower level moves already (a speed y = 0 below a tie y - w = 0 its position level holds):
        // moved alone, it would break what the lower level met. The level is projected with those lower constraints held, as rows of its
        // own: each lower constraint reading a state it moves joins it, and the states that constraint reads join the moves, until no more
        // join. The least move then meets this level and keeps the lower ones met (moving y and w together along y - w = 0).
        std::set<std::size_t> moves = read;
        std::vector<std::size_t> held;
        for (bool grew = true; grew;) {
            grew = false;
            for (std::size_t index = 0; index < reduction.derived.size(); ++index) {
                if (reduction.derived[index].level >= level || std::find(held.begin(), held.end(), index) != held.end()) continue;
                const auto own = movable(index);
                if (std::none_of(own.begin(), own.end(), [&](std::size_t state) { return moves.count(state) != 0; })) continue;
                held.push_back(index);
                moves.insert(own.begin(), own.end());
                grew = true;
            }
        }
        std::sort(held.begin(), held.end());
        reduction.levelConstraints[level].insert(reduction.levelConstraints[level].end(), held.begin(), held.end());
        reduction.levelMoves[level].assign(moves.begin(), moves.end());
    }
    return reduction_;
}

void reduceBalances(ExecutionPlan& plan, IndexReducer& reducer, const std::unordered_set<EntityId>& found) {
    std::vector<unsigned char> isFound(plan.initialStates.size(), 0);
    for (const auto id : found) if (const auto at = plan.stateIndexes.find(id); at != plan.stateIndexes.end()) isFound[at->second] = 1;
    // Each state's node, looked up once (the first node holding it, as a search in node order finds it).
    std::vector<std::size_t> homeOf(plan.initialStates.size(), none);
    for (std::size_t index = plan.nodes.size(); index-- > 0;) {
        for (const auto own : plan.nodes[index].stateIndexes) if (own < homeOf.size()) homeOf[own] = index;
    }
    for (const auto state : plan.constraintStates) {
        if (isFound[state]) continue;
        const std::size_t home = state < homeOf.size() ? homeOf[state] : none;
        if (home == none) continue;
        const auto& node = plan.nodes[home];
        // A program's output onto it reads what it binds: such a balance is left to the instant system's findings unless it needs differentiating.
        // A balance reaching an unknown (every balance of an index-1 model) is left as it is: found from its parts' bindings, before any is
        // copied into global symbols. A program's part reaching one (0 = i - diode(V), V read by the program alone) does too.
        bool programPart = false;
        bool instant = false;
        if (node.nodeProvider) for (const auto& output : node.nodeProvider->outputs) {
            if (!output.residual || node.stateIndexes.at(output.stateIndex) != state) continue;
            programPart = true;
            std::vector<CompiledBinding> read;
            for (const auto& binding : node.nodeProvider->bindings) {
                if (!output.declaresDependencies || std::find(output.dependsOn.begin(), output.dependsOn.end(), binding.symbol) != output.dependsOn.end()) read.push_back(binding);
            }
            if (reducer.programReadsInstant(node, read)) instant = true;
        }
        const auto parts = plan.residualTasks.find(node.nodeId);
        if (parts == plan.residualTasks.end()) continue;
        bool any = false;
        bool equation = false;
        for (const auto& task : parts->second) {
            if (instant) break;
            if (node.stateIndexes.at(task.outputStateIndex) != state) continue;
            any = true;
            const bool program = task.implementation != ContributionImplementation::equation;
            if (program) programPart = true;
            else equation = true;
            if (reducer.partReadsInstant(node, task)) instant = true;
        }
        if (!any || !equation || instant) continue;
        std::optional<CompiledExpression> sum;
        for (const auto& task : parts->second) {
            if (node.stateIndexes.at(task.outputStateIndex) != state || task.implementation != ContributionImplementation::equation) continue;
            sum = plus(std::move(sum), reducer.globalOf(node, task));
        }
        const auto label = constraintStateLabel(plan, state);
        if (programPart) {
            throw CodedError("constraintNotDifferentiable", label + " holds only values that change through their rates, so it must be "
                "differentiated in time to be kept, but a program reaches it, which cannot be differentiated. Write that part as an equation, "
                "or let the constraint find a value directly.", MessageArguments().text("equation", label).variant("programPart"));
        }
        // An equation reading nothing that moves (a constant) is redundant, as the findings say.
        if (reducer.statesRead(*sum).empty()) continue;
        const auto levels = reducer.differentiate(*sum, label, state);
        if (!levels) continue;
        reducer.keep(*levels, label, state, DerivedSource{"state", node.nodeId, 0});
        auto& list = plan.residualTasks[node.nodeId];
        const auto firstSource = std::find_if(list.begin(), list.end(), [&](const auto& task) { return node.stateIndexes.at(task.outputStateIndex) == state; });
        const EntityId source = firstSource != list.end() ? firstSource->sourceId : 0;
        list.erase(std::remove_if(list.begin(), list.end(), [&](const auto& task) { return node.stateIndexes.at(task.outputStateIndex) == state; }), list.end());
        list.push_back(reducer.homeTask(levels->back(), plan, home, plan.stateIds.at(state), source));
    }
}

double evaluateGlobal(const IndexReduction& reduction, const CompiledExpression& expression, const StateValues& states,
                      const std::vector<double>& parameters, double time) {
    thread_local std::vector<double> symbols;
    symbols.assign(states.begin(), states.end());
    symbols.resize(reduction.stateCount);
    symbols.push_back(time);
    symbols.insert(symbols.end(), parameters.begin(), parameters.end());
    return expression.evaluate(symbols);
}

std::vector<double> reductionParameterValues(const IndexReduction& reduction, const EntityValues& liveParameterValues,
                                             const std::vector<ParameterSchedule>& activeSchedules, double time) {
    std::vector<double> values;
    values.reserve(reduction.parameters.size());
    for (const auto& parameter : reduction.parameters) values.push_back(parameterValue(parameter, liveParameterValues, activeSchedules, time));
    return values;
}

void refuseVaryingReducedParameters(const IndexReduction& reduction, const std::vector<ParameterSchedule>& activeSchedules, double time) {
    for (const auto& schedule : activeSchedules) {
        if (schedule.startTime > time) continue;
        const bool varies = schedule.input || schedule.mode == ParameterSchedule::Mode::ramp || schedule.mode == ParameterSchedule::Mode::waveform ||
            (schedule.mode == ParameterSchedule::Mode::piecewise && !schedule.hold);
        if (!varies) continue;
        for (std::size_t slot = 0; slot < reduction.parameters.size(); ++slot) {
            const auto& parameter = reduction.parameters[slot];
            const auto control = parameter.controlId ? parameter.controlId : parameter.id;
            if (control != schedule.parameterId) continue;
            // A step, a pulse or a staircase on a value that is not live does not reach it (parameterValue); an input stream always does.
            if (!schedule.input && !parameter.live) continue;
            // Only a derived level was differentiated, so only a parameter one reads needs its rate: the most-differentiated level, which the
            // instant system keeps at zero at every instant, reads it as any equation does. The equation named is the one whose level reads it.
            std::string label;
            for (const auto& derived : reduction.derived) {
                for (const auto& entry : derived.byParameter) if (entry.first == slot && label.empty()) label = reduction.equationLabels[derived.equation];
            }
            if (label.empty()) continue;
            const std::string why = schedule.input
                ? "it reads a parameter that an input stream drives, whose rate is not known. Stream into a parameter it does not read."
                : "it reads a parameter that follows a schedule, whose rate is not known. Give the parameter a constant value.";
            throw CodedError("constraintNotDifferentiable", label + " holds only values that change through their rates, so it must be "
                "differentiated in time to be kept, but " + why, MessageArguments().text("equation", label).variant(schedule.input ? "input" : "schedule"));
        }
    }
}

namespace {

// One level's minimum-norm correction at `states`: dx = -W J^T (J W J^T)^-1 G over `moves` (W the weights squared). False when J W J^T is
// singular. `size` receives the largest |dx| / scale.
bool levelCorrection(const IndexReduction& reduction, std::size_t level, const std::vector<std::size_t>& moves, const StateValues& states,
                     const std::vector<double>& parameters, double time, const InstantSettings& settings, std::vector<double>& correction,
                     std::vector<double>& weights, double& size, bool absoluteOnly, bool decouple = false, const std::vector<double>* anchor = nullptr) {
    const auto& constraints = reduction.levelConstraints[level];
    const auto rows = constraints.size();
    std::vector<std::size_t> columnOf(reduction.stateCount, none);
    for (std::size_t column = 0; column < moves.size(); ++column) columnOf[moves[column]] = column;
    weights.resize(moves.size());
    std::vector<double> scales(moves.size());
    for (std::size_t column = 0; column < moves.size(); ++column) {
        scales[column] = instantScale(settings, moves[column], states[moves[column]]);
        // At the start, the least distance in each state's own units (its absolute tolerance), not relative to where it happens to be.
        const double weight = absoluteOnly ? instantScale(settings, moves[column], 0.0) : scales[column];
        weights[column] = weight * weight;
    }
    // J (rows x moves), dense: a level holds few constraints.
    std::vector<double> jacobian(rows * moves.size(), 0.0);
    std::vector<double> residual(rows);
    for (std::size_t row = 0; row < rows; ++row) {
        const auto& derived = reduction.derived[constraints[row]];
        residual[row] = evaluateGlobal(reduction, derived.value, states, parameters, time);
        for (const auto& [state, derivative] : derived.byState) {
            const auto column = columnOf[state];
            if (column == none) continue;
            jacobian[row * moves.size() + column] = evaluateGlobal(reduction, derivative, states, parameters, time);
        }
    }
    std::vector<RowDerivative> matrix;
    for (std::size_t a = 0; a < rows; ++a) {
        for (std::size_t b = 0; b < rows; ++b) {
            double sum = 0;
            for (std::size_t column = 0; column < moves.size(); ++column) {
                sum += jacobian[a * moves.size() + column] * weights[column] * jacobian[b * moves.size() + column];
            }
            if (sum != 0) matrix.push_back({a, b, sum});
        }
    }
    // At the start only the states marked starts near move: a constraint none of them reaches (another pendulum's rod, or one whose slope
    // in them is zero there) cannot be moved onto here, so it is left out (its row decoupled, its multiplier moving nothing); whether it
    // holds is the start's check afterwards, which refuses it by name when it does not.
    // With an anchor (the start's projection), the correction is taken from the level's starting point: the constraint linearised here,
    // G + J (x - here) = 0, met at the point nearest the anchor, x = anchor - W J^T (J W J^T)^-1 (G + J (anchor - here)). Its fixed point is
    // where the constraints hold and the move from the anchor is W J^T times a multiplier: the nearest point on them.
    if (anchor) {
        for (std::size_t row = 0; row < rows; ++row) {
            for (std::size_t column = 0; column < moves.size(); ++column) {
                residual[row] += jacobian[row * moves.size() + column] * ((*anchor)[column] - states[moves[column]]);
            }
        }
    }
    if (absoluteOnly || decouple) {
        for (std::size_t row = 0; row < rows; ++row) {
            bool reached = false;
            for (std::size_t column = 0; column < moves.size() && !reached; ++column) reached = jacobian[row * moves.size() + column] != 0.0;
            if (!reached) matrix.push_back({row, row, 1.0});
        }
    }
    auto multipliers = residual;
    if (!solveConstraintSystem(rows, matrix, multipliers, 1)) return false;
    correction.assign(moves.size(), 0.0);
    size = 0;
    for (std::size_t column = 0; column < moves.size(); ++column) {
        double sum = 0;
        for (std::size_t row = 0; row < rows; ++row) sum += jacobian[row * moves.size() + column] * multipliers[row];
        correction[column] = (anchor ? (*anchor)[column] - states[moves[column]] : 0.0) - weights[column] * sum;
        if (!std::isfinite(correction[column])) return false;
        size = std::max(size, std::abs(correction[column]) / scales[column]);
    }
    return true;
}

std::vector<std::size_t> movesAt(const IndexReduction& reduction, std::size_t level, const std::vector<unsigned char>* allowed,
                                 const std::vector<unsigned char>* fixed = nullptr) {
    std::vector<std::size_t> moves;
    for (const auto state : reduction.levelMoves[level]) {
        if (allowed && !(state < allowed->size() && (*allowed)[state])) continue;
        if (fixed && state < fixed->size() && (*fixed)[state]) continue;
        moves.push_back(state);
    }
    return moves;
}

[[noreturn]] void projectionFailed(const ExecutionPlan& plan, const IndexReduction& reduction, std::size_t level, double time, bool singular) {
    std::vector<std::string> labels;
    for (const auto index : reduction.levelConstraints[level]) {
        const auto& label = reduction.equationLabels[reduction.derived[index].equation];
        if (std::find(labels.begin(), labels.end(), label) == labels.end()) labels.push_back(label);
    }
    std::string names;
    for (std::size_t index = 0; index < labels.size() && index < 3; ++index) names += (index ? (index + 1 == std::min<std::size_t>(labels.size(), 3) ? " and " : ", ") : "") + labels[index];
    (void)plan;
    throw CodedError("constraintProjectionFailed", "At t = " + std::to_string(time) + ", the states could not be moved back onto " + names +
        (singular ? ": at this point the constraints do not decide which way to move them (a rod of zero length, or two that coincide)."
                  : ": moving them the least distance did not settle.") + " Check the start values and the constraints' lengths.",
        MessageArguments().text("equations", names).number("time", time).variant(singular ? "singular" : "unsettled"));
}

}

bool projectOntoDerivedConditions(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                                  const std::vector<ParameterSchedule>& activeSchedules, double time, const InstantSettings& settings,
                                  ProjectionStatistics* statistics, const std::vector<unsigned char>* allowed,
                                  std::vector<ProjectionLevel>* applied, const std::vector<unsigned char>* fixed) {
    if (!plan.indexReduction) return false;
    const auto& reduction = *plan.indexReduction;
    const auto parameters = reductionParameterValues(reduction, liveParameterValues, activeSchedules, time);
    const double threshold = instantThreshold(settings);
    bool moved = false;
    if (applied) applied->clear();
    std::vector<double> correction, weights;
    for (std::size_t level = 0; level < reduction.levelConstraints.size(); ++level) {
        const auto moves = movesAt(reduction, level, allowed, fixed);
        if (moves.empty()) continue;
        bool levelMoved = false;
        // At the start, where the level began: each correction is taken from it (the nearest point on the constraints).
        std::vector<double> entry;
        if (allowed) for (const auto state : moves) entry.push_back(states[state]);
        for (std::size_t iteration = 0;; ++iteration) {
            double size = 0;
            if (!levelCorrection(reduction, level, moves, states, parameters, time, settings, correction, weights, size, allowed != nullptr,
                    fixed != nullptr, allowed ? &entry : nullptr)) {
                projectionFailed(plan, reduction, level, time, true);
            }
            if (iteration == 0 && size <= threshold) break;
            if (statistics) ++statistics->iterations;
            for (std::size_t column = 0; column < moves.size(); ++column) states[moves[column]] += correction[column];
            levelMoved = true;
            if (size <= threshold) break;
            if (iteration + 1 >= projectionIterationLimit) projectionFailed(plan, reduction, level, time, false);
        }
        if (!levelMoved) continue;
        moved = true;
        if (applied) {
            ProjectionLevel record;
            record.level = level;
            record.moves = moves;
            record.weights = weights;
            record.constraints = reduction.levelConstraints[level];
            record.entry = std::move(entry);
            applied->push_back(std::move(record));
        }
    }
    if (moved && statistics) ++statistics->projections;
    return moved;
}

std::vector<ProjectionLevel> projectionLevels(const ExecutionPlan& plan, const StateValues& states, const InstantSettings& settings,
                                              const std::vector<unsigned char>* allowed) {
    std::vector<ProjectionLevel> levels;
    if (!plan.indexReduction) return levels;
    const auto& reduction = *plan.indexReduction;
    for (std::size_t level = 0; level < reduction.levelConstraints.size(); ++level) {
        ProjectionLevel record;
        record.level = level;
        record.moves = movesAt(reduction, level, allowed);
        if (record.moves.empty()) continue;
        for (const auto state : record.moves) {
            const double weight = instantScale(settings, state, allowed ? 0.0 : states[state]);
            record.weights.push_back(weight * weight);
        }
        record.constraints = reduction.levelConstraints[level];
        levels.push_back(std::move(record));
    }
    return levels;
}

double derivedConditionViolation(const ExecutionPlan& plan, const StateValues& states, const EntityValues& liveParameterValues,
                                 const std::vector<ParameterSchedule>& activeSchedules, double time, const InstantSettings& settings) {
    if (!plan.indexReduction) return 0;
    const auto& reduction = *plan.indexReduction;
    const auto parameters = reductionParameterValues(reduction, liveParameterValues, activeSchedules, time);
    double largest = 0;
    std::vector<double> correction, weights;
    for (std::size_t level = 0; level < reduction.levelConstraints.size(); ++level) {
        const auto moves = movesAt(reduction, level, nullptr);
        if (moves.empty()) continue;
        double size = 0;
        if (!levelCorrection(reduction, level, moves, states, parameters, time, settings, correction, weights, size, false)) {
            return std::numeric_limits<double>::infinity();
        }
        largest = std::max(largest, size);
    }
    return largest;
}


namespace {

// The shortest decimal text that reads back as `value` (finite: an expression's numbers are).
std::string numberText(double value) {
    char text[40];
    for (int digits = 1; digits <= 17; ++digits) {
        std::snprintf(text, sizeof text, "%.*g", digits, value);
        if (std::strtod(text, nullptr) == value) break;
    }
    return text;
}

const char* mathJsonName(ExpressionOperation operation) {
    switch (operation) {
        case Operation::add: return "Add";
        case Operation::multiply: return "Multiply";
        case Operation::negate: return "Negate";
        case Operation::divide: return "Divide";
        case Operation::power: return "Power";
        case Operation::squareRoot: return "Sqrt";
        case Operation::absolute: return "Abs";
        case Operation::exponential: return "Exp";
        case Operation::logarithm: return "Ln";
        case Operation::sine: return "Sin";
        case Operation::cosine: return "Cos";
        case Operation::tangent: return "Tan";
        case Operation::arcsine: return "Arcsin";
        case Operation::arccosine: return "Arccos";
        case Operation::arctangent: return "Arctan";
        case Operation::arctangent2: return "Arctan2";
        case Operation::hyperbolicTangent: return "Tanh";
        case Operation::hyperbolicSine: return "Sinh";
        case Operation::hyperbolicCosine: return "Cosh";
        case Operation::inverseHyperbolicSine: return "Arsinh";
        case Operation::inverseHyperbolicCosine: return "Arcosh";
        case Operation::inverseHyperbolicTangent: return "Artanh";
        case Operation::sign: return "Sign";
        case Operation::floor: return "Floor";
        case Operation::ceiling: return "Ceil";
        case Operation::errorFunction: return "Erf";
        case Operation::minimum: return "Min";
        case Operation::maximum: return "Max";
        case Operation::conditional: return "Which";
        case Operation::less: return "Less";
        case Operation::lessEqual: return "LessEqual";
        case Operation::greater: return "Greater";
        case Operation::greaterEqual: return "GreaterEqual";
        case Operation::equal: return "Equal";
        case Operation::notEqual: return "NotEqual";
        case Operation::logicalAnd: return "And";
        case Operation::logicalOr: return "Or";
        case Operation::logicalNot: return "Not";
        default: return "";
    }
}

void writeMathJson(const ExecutionPlan& plan, const IndexReduction& reduction, const CompiledExpression& expression, std::string& into) {
    if (expression.operation == Operation::literal) {
        into += numberText(expression.literal);
        return;
    }
    if (expression.operation == Operation::symbol) {
        const auto symbol = expression.symbolIndex;
        std::string name;
        if (symbol >= derivedRateSymbol && symbol != none) name = "r" + std::to_string(plan.stateIds.at(symbol - derivedRateSymbol));
        else if (symbol < reduction.stateCount) name = "s" + std::to_string(plan.stateIds.at(symbol));
        else if (symbol == reduction.stateCount) name = "t";
        else name = "p" + std::to_string(reduction.parameters.at(symbol - reduction.stateCount - 1).id);
        into += "\"" + name + "\"";
        return;
    }
    const bool within = (expression.operation == Operation::equal || expression.operation == Operation::notEqual) && expression.literal != defaultEqualityTolerance;
    into += "[\"";
    into += within ? (expression.operation == Operation::equal ? "EqualWithin" : "NotEqualWithin") : mathJsonName(expression.operation);
    into += "\"";
    for (std::size_t index = 0; index < expression.arguments.size(); ++index) {
        into += ',';
        const auto& argument = expression.arguments[index];
        // A case's condition that always holds, as MathJSON writes it.
        if (expression.operation == Operation::conditional && index % 2 == 0 && argument.operation == Operation::literal && argument.literal == 1.0) {
            into += "\"True\"";
            continue;
        }
        writeMathJson(plan, reduction, argument, into);
    }
    if (within) into += "," + numberText(expression.literal);
    into += ']';
}

}

std::string derivedMathJson(const ExecutionPlan& plan, const IndexReduction& reduction, const CompiledExpression& expression) {
    std::string text;
    writeMathJson(plan, reduction, expression, text);
    return text;
}

}
