/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "instantSystem.hpp"

#include "jacobianAssembly.hpp"
#include "konjugate/integrators/stiffSystem.hpp"

#include <algorithm>
#include <bit>
#include <cstdint>
#include <cmath>
#include <iomanip>
#include <limits>
#include <map>
#include <sstream>
#include <stdexcept>

namespace konjugate {

namespace {

constexpr auto none = std::numeric_limits<std::size_t>::max();

// The plan's index of the state a binding reads, or none for a parameter or the time.
std::size_t boundState(const NodeExecutionPlan& node, const CompiledBinding& binding) {
    if (binding.source == BindingSource::localState) return node.stateIndexes.at(binding.valueIndex);
    if (binding.source == BindingSource::synchronizationSnapshot) return binding.valueIndex;
    return none;
}

// Whether an output reads a binding at the same instant: every binding, or those it declares it depends on.
bool outputReads(const NodeProviderOutputBinding& output, const CompiledBinding& binding) {
    return !output.declaresDependencies || std::find(output.dependsOn.begin(), output.dependsOn.end(), binding.symbol) != output.dependsOn.end();
}

// The name of the node a node program runs on, from its owner in words ("node PlantA").
std::string nodeName(const NodeProviderTask& task) {
    return task.programOwner.rfind("node ", 0) == 0 ? task.programOwner.substr(5) : task.programOwner;
}

std::string joinedNames(const std::vector<std::string>& names) {
    std::string joined;
    for (std::size_t index = 0; index < names.size(); ++index) {
        joined += index == 0 ? "" : index + 1 == names.size() ? " and " : ", ";
        joined += names[index];
    }
    return joined;
}

// Whether a matrix M = I - H (square, row-major) is singular to working precision, whatever the scaling of its unknowns. Two tests:
// - cancellation: a row whose entries are all at or below 1e-9 of the largest entry of that row of I or of H (a ring that passes its values
//   straight through gives I - H that is zero only to the rounding of finite differences, which measured against M alone would pass);
// - equilibrated elimination: M with its rows and columns scaled until each one's largest entry is 1 (Ruiz's equilibration), eliminated
//   with partial pivoting, a pivot at or below 1e-9 (so H = [[0, 1e10], [-1e-10, 0]], det(I - H) = 2, is not refused for its scales).
// Or an entry not finite.
bool rowsCancel(const std::vector<double>& matrix, std::size_t n) {
    for (std::size_t row = 0; row < n; ++row) {
        double own = 0;
        double parts = 0;
        for (std::size_t column = 0; column < n; ++column) {
            const double value = matrix[row * n + column];
            if (!std::isfinite(value)) return true;
            const double identity = row == column ? 1.0 : 0.0;
            own = std::max(own, std::abs(value));
            parts = std::max({parts, std::abs(value), std::abs(identity - value)});
        }
        if (!(own > 1e-9 * parts)) return true;
    }
    return false;
}

bool equilibratedSingular(std::vector<double> matrix, std::size_t n) {
    for (const auto value : matrix) if (!std::isfinite(value)) return true;
    // Ruiz's equilibration: rows and columns divided by the square roots of their largest entries until each largest entry is 1 to 1 %,
    // which finds the units in which a chain of tears whose scales differ by many orders is well conditioned.
    std::vector<double> rowScale(n), columnScale(n);
    for (int pass = 0; pass < 60; ++pass) {
        std::fill(rowScale.begin(), rowScale.end(), 0.0);
        std::fill(columnScale.begin(), columnScale.end(), 0.0);
        for (std::size_t row = 0; row < n; ++row) {
            for (std::size_t column = 0; column < n; ++column) {
                const double size = std::abs(matrix[row * n + column]);
                rowScale[row] = std::max(rowScale[row], size);
                columnScale[column] = std::max(columnScale[column], size);
            }
        }
        bool balanced = true;
        for (std::size_t index = 0; index < n; ++index) {
            if (!(rowScale[index] > 0) || !(columnScale[index] > 0)) return true;
            if (std::abs(rowScale[index] - 1.0) > 1e-2 || std::abs(columnScale[index] - 1.0) > 1e-2) balanced = false;
            rowScale[index] = std::sqrt(rowScale[index]);
            columnScale[index] = std::sqrt(columnScale[index]);
        }
        if (balanced) break;
        for (std::size_t row = 0; row < n; ++row) {
            for (std::size_t column = 0; column < n; ++column) matrix[row * n + column] /= rowScale[row] * columnScale[column];
        }
    }
    for (std::size_t column = 0; column < n; ++column) {
        std::size_t pivot = column;
        for (std::size_t row = column + 1; row < n; ++row) {
            if (std::abs(matrix[row * n + column]) > std::abs(matrix[pivot * n + column])) pivot = row;
        }
        if (!(std::abs(matrix[pivot * n + column]) > 1e-9)) return true;
        if (pivot != column) for (std::size_t index = 0; index < n; ++index) std::swap(matrix[column * n + index], matrix[pivot * n + index]);
        for (std::size_t row = column + 1; row < n; ++row) {
            const double multiplier = matrix[row * n + column] / matrix[column * n + column];
            if (multiplier == 0.0) continue;
            for (std::size_t index = column; index < n; ++index) matrix[row * n + index] -= multiplier * matrix[column * n + index];
        }
    }
    return false;
}

}

bool instantMatrixSingular(const std::vector<double>& matrix, std::size_t n) {
    return rowsCancel(matrix, n) || equilibratedSingular(matrix, n);
}

namespace {

// The bindings an equation's expression uses (the node editor binds every state of a node to each of its terms, but only those the
// expression names can change its value); every binding of a program.
void markUsed(const CompiledExpression& expression, std::vector<unsigned char>& used) {
    if (expression.operation == ExpressionOperation::symbol && expression.symbolIndex < used.size()) used[expression.symbolIndex] = 1;
    for (const auto& argument : expression.arguments) markUsed(argument, used);
}

std::vector<unsigned char> usedBindingsOf(const ContributionTask& task) {
    std::vector<unsigned char> used(task.bindings.size(), task.implementation == ContributionImplementation::equation ? 0 : 1);
    if (task.implementation == ContributionImplementation::equation) markUsed(task.expression, used);
    return used;
}

// Per plan state, the states each algebraic state's residual reads (its parts' used bindings), and whether it has any part.
struct ResidualReads {
    std::vector<std::vector<std::size_t>> reads;
    std::vector<unsigned char> hasParts;
};

ResidualReads residualReadsOf(const ExecutionPlan& plan) {
    ResidualReads result;
    result.reads.resize(plan.initialStates.size());
    result.hasParts.assign(plan.initialStates.size(), 0);
    for (const auto& node : plan.nodes) {
        const auto found = plan.residualTasks.find(node.nodeId);
        if (found == plan.residualTasks.end()) continue;
        for (const auto& task : found->second) {
            const auto output = node.stateIndexes.at(task.outputStateIndex);
            result.hasParts[output] = 1;
            const auto used = usedBindingsOf(task);
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                if (!used[binding]) continue;
                const auto state = boundState(node, task.bindings[binding]);
                if (state != none) result.reads[output].push_back(state);
            }
        }
    }
    // A version 2 program's outputs onto algebraic states: each a part, reading what it binds (narrowed by what it declares it depends on).
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider) continue;
        for (const auto& output : node.nodeProvider->outputs) {
            if (!output.residual) continue;
            const auto state = node.stateIndexes.at(output.stateIndex);
            result.hasParts[state] = 1;
            for (const auto& binding : node.nodeProvider->bindings) {
                if (!outputReads(output, binding)) continue;
                const auto read = boundState(node, binding);
                if (read != none) result.reads[state].push_back(read);
            }
        }
    }
    for (auto& reads : result.reads) {
        std::sort(reads.begin(), reads.end());
        reads.erase(std::unique(reads.begin(), reads.end()), reads.end());
    }
    return result;
}

// Whether a node's program gives a part of some residual.
bool givesResidualParts(const NodeExecutionPlan& node) {
    return node.nodeProvider && std::any_of(node.nodeProvider->outputs.begin(), node.nodeProvider->outputs.end(), [](const auto& output) { return output.residual; });
}

// Per plan state, what a node with events' output worked out at the stages reads at the same instant (its node's bound states, narrowed by
// its declared dependencies); empty for every other state.
std::vector<std::vector<std::size_t>> stageValueReads(const ExecutionPlan& plan) {
    std::vector<std::vector<std::size_t>> reads(plan.initialStates.size());
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        const auto& task = *node.nodeProvider;
        for (const auto& output : task.outputs) {
            if (!output.stageValue) continue;
            auto& into = reads[node.stateIndexes.at(output.stateIndex)];
            for (const auto& binding : task.bindings) {
                if (!outputReads(output, binding)) continue;
                const auto state = boundState(node, binding);
                if (state != none) into.push_back(state);
            }
            std::sort(into.begin(), into.end());
            into.erase(std::unique(into.begin(), into.end()), into.end());
        }
    }
    return reads;
}

}

std::string constraintStateLabel(const ExecutionPlan& plan, std::size_t state) {
    for (const auto& node : plan.nodes) {
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) {
            if (node.stateIndexes[local] != state) continue;
            const auto found = plan.stateRingLabels.find(node.stateIds[local]);
            if (found != plan.stateRingLabels.end()) return found->second;
            return "a state";
        }
    }
    return "a state";
}

std::string stateListText(const ExecutionPlan& plan, const std::vector<std::size_t>& states) {
    std::vector<std::string> names;
    for (const auto state : states) names.push_back(constraintStateLabel(plan, state));
    if (names.size() <= 3) return joinedNames(names);
    const auto more = names.size() - 3;
    return names[0] + ", " + names[1] + ", " + names[2] + " and " + std::to_string(more) + (more == 1 ? " other" : " others");
}

MessageArguments stateListArguments(const ExecutionPlan& plan, const std::vector<std::size_t>& states) {
    MessageArguments arguments;
    for (std::size_t index = 0; index < states.size() && index < 3; ++index) {
        const auto state = states[index];
        EntityId id = 0;
        for (const auto& node : plan.nodes) {
            for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) if (node.stateIndexes[local] == state) id = node.stateIds[local];
        }
        arguments.entity("states", "state", std::to_string(id), constraintStateLabel(plan, state));
    }
    return arguments.number("statesCount", static_cast<double>(states.size()));
}

namespace {

// Factorises M = I - H into `kept`, false when it is singular (instantMatrixSingular): DenseLu up to stiffDenseLimit unknowns; above,
// SparseLu with its minimum-degree order, which pivots on the diagonal only, so a matrix it refuses is tested in full and, when it is not
// singular, factorised densely with row interchanges.
bool factorInto(const std::vector<double>& matrix, std::size_t n, InstantKept& kept) {
    if (rowsCancel(matrix, n)) return false;
    if (n <= integrators::stiffDenseLimit) {
        kept.sparse.reset();
        if (equilibratedSingular(matrix, n)) return false;
        return kept.dense.factor(matrix, n);
    }
    integrators::SparsityRows rows(n);
    std::vector<double> entries;
    for (std::size_t row = 0; row < n; ++row) {
        for (std::size_t column = 0; column < n; ++column) {
            if (row != column && matrix[row * n + column] == 0.0) continue;
            rows[row].push_back(column);
            entries.push_back(matrix[row * n + column]);
        }
    }
    auto sparse = std::make_shared<integrators::SparseLu>();
    sparse->analyse(rows);
    if (sparse->factor(entries)) {
        kept.sparse = std::move(sparse);
        return true;
    }
    kept.sparse.reset();
    if (equilibratedSingular(matrix, n)) return false;
    return kept.dense.factor(matrix, n);
}

void solveWith(const InstantKept& kept, std::vector<double>& values) {
    if (kept.sparse) kept.sparse->solve(values);
    else kept.dense.solve(values);
}

// An implicit block's matrix (row, column, value; duplicates summed) factorised into `kept`: singular when a pivot is at or below 1e-9 once
// rows and columns are equilibrated (so the units of the unknowns and the residuals decide nothing), or an entry is not finite. DenseLu up
// to stiffDenseLimit unknowns; above, SparseLu on the pattern the entries give (every diagonal entry included), analysed once and kept in
// `kept.analysed`, a matrix it refuses factorised densely when it is not singular.
bool factorEntries(std::size_t n, const std::vector<RowDerivative>& entries, InstantKept& kept) {
    for (const auto& entry : entries) if (!std::isfinite(entry.value)) return false;
    if (n <= integrators::stiffDenseLimit) {
        std::vector<double> matrix(n * n, 0.0);
        for (const auto& entry : entries) matrix[entry.row * n + entry.state] += entry.value;
        kept.sparse.reset();
        if (equilibratedSingular(matrix, n)) return false;
        return kept.dense.factor(matrix, n);
    }
    // Rows' columns, sorted, with the diagonal.
    integrators::SparsityRows rows(n);
    for (std::size_t row = 0; row < n; ++row) rows[row].push_back(row);
    for (const auto& entry : entries) rows[entry.row].push_back(entry.state);
    std::vector<std::size_t> start(n + 1, 0);
    for (std::size_t row = 0; row < n; ++row) {
        auto& columns = rows[row];
        std::sort(columns.begin(), columns.end());
        columns.erase(std::unique(columns.begin(), columns.end()), columns.end());
        start[row + 1] = start[row] + columns.size();
    }
    std::vector<double> values(start[n], 0.0);
    for (const auto& entry : entries) {
        const auto& columns = rows[entry.row];
        const auto at = static_cast<std::size_t>(std::lower_bound(columns.begin(), columns.end(), entry.state) - columns.begin());
        values[start[entry.row] + at] += entry.value;
    }
    if (!kept.analysed || kept.analysedRows != rows) {
        auto analysed = std::make_shared<integrators::SparseLu>();
        analysed->analyse(rows);
        kept.analysed = std::move(analysed);
        kept.analysedRows = std::move(rows);
    }
    auto sparse = std::make_shared<integrators::SparseLu>(*kept.analysed);
    if (sparse->factor(values)) {
        kept.sparse = std::move(sparse);
        return true;
    }
    kept.sparse.reset();
    std::vector<double> matrix(n * n, 0.0);
    for (const auto& entry : entries) matrix[entry.row * n + entry.state] += entry.value;
    if (equilibratedSingular(matrix, n)) return false;
    return kept.dense.factor(matrix, n);
}

// Solves one plan's instant system at one point.
class InstantSolver {
public:
    InstantSolver(const ExecutionPlan& plan, InstantSystem& system, StateValues& states, const EntityValues& liveParameterValues,
                  const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providers,
                  const std::vector<double>* latches = nullptr, InstantStatistics* statistics = nullptr)
        : plan_(plan), system_(system), states_(states), live_(liveParameterValues), schedules_(activeSchedules), time_(time),
          providers_(providers), latches_(latches), statistics_(statistics ? *statistics : system.statistics) {}

    // One block alone (a node's own, at its substeps: solveNodeBlocks).
    void solveOne(std::size_t block, InstantSolve kind) { solveBlock(block, kind); }

    void solveAll(InstantSolve kind) {
        for (std::size_t block = 0; block < system_.blocks.size(); ++block) {
            const auto& compiled = system_.blocks[block];
            if (!compiled.newton) {
                for (const auto entry : compiled.entries) evaluateEntry(entry);
                continue;
            }
            solveBlock(block, kind);
        }
    }

    // The mass-matrix form (evaluateInstantResiduals): every explicit value worked out in order, every algebraic state read as `states_`
    // holds it, and each implicit block's rows written into `out` at the state each row is matched to. A part giving no number rejects the
    // step. Counted as no iteration: no solve is made.
    void residualsAll(std::vector<double>& out) {
        struct Restoring {
            bool& rejecting;
            bool& counting;
            bool rejectingBefore, countingBefore;
            ~Restoring() { rejecting = rejectingBefore; counting = countingBefore; }
        } restoring{rejectNonFinite_, counting_, rejectNonFinite_, counting_};
        rejectNonFinite_ = true;
        counting_ = false;
        std::vector<double> y, r;
        for (const auto& block : system_.blocks) {
            if (!block.newton) {
                for (const auto entry : block.entries) evaluateEntry(entry);
                continue;
            }
            if (!block.implicit) throw std::runtime_error("A loop of FMU outputs cannot be taken in the mass-matrix form.");
            const auto n = block.tears.size();
            y.resize(n);
            r.resize(n);
            for (std::size_t tear = 0; tear < n; ++tear) y[tear] = states_.at(system_.entries[block.tears[tear]].state);
            residual(block, y, r);
            for (std::size_t row = 0; row < n; ++row) out.at(system_.entries[block.tears[row]].state) = r[row];
        }
    }

    // Each Newton block's values and factorised Jacobian kept at the point `states_` holds.
    void keepAll() {
        finalResidual_.resize(system_.blocks.size());
        for (std::size_t block = 0; block < system_.blocks.size(); ++block) {
            const auto& compiled = system_.blocks[block];
            if (!compiled.newton) continue;
            auto& kept = system_.kept[block];
            kept.guess.resize(compiled.tears.size());
            for (std::size_t tear = 0; tear < compiled.tears.size(); ++tear) kept.guess[tear] = states_.at(system_.entries[compiled.tears[tear]].state);
            // An implicit block's rows are read at the tears as the states hold them (keeping changes nothing written).
            // The residual the solve ended with, or (a point kept without solving: a start continued, a checkpoint) the residual there.
            if (finalResidual_[block].size() == compiled.tears.size()) {
                kept.residual = std::move(finalResidual_[block]);
            } else {
                kept.residual.assign(compiled.tears.size(), 0.0);
                residual(compiled, kept.guess, kept.residual);
                --statistics_.iterations;
            }
            finalResidual_[block].clear();
            factorAt(compiled, kept);
            kept.ready = true;
        }
    }

private:
    const ExecutionPlan& plan_;
    InstantSystem& system_;
    StateValues& states_;
    const EntityValues& live_;
    const std::vector<ParameterSchedule>& schedules_;
    double time_;
    ProviderEvaluator* providers_;
    const std::vector<double>* latches_ = nullptr;
    InstantStatistics& statistics_;
    // During a stage's solve: a part giving no number rejects the step rather than stopping the run.
    bool rejectNonFinite_ = false;
    // Whether an evaluation of a residual counts as an iteration (not in the mass-matrix form's evaluations, residualsAll).
    bool counting_ = true;
    // Per block, the residual its solve here ended with, for keepAll.
    std::vector<std::vector<double>> finalResidual_;
    // Per residual node (InstantSystem::residualNodes): its parameters resolved at this point once, its parts' values and sums, and scratch.
    std::vector<NodeParameterValues> residualParameters_;
    std::vector<unsigned char> residualParametersReady_;
    std::vector<EvaluatedContribution> evaluated_;
    std::vector<std::vector<double>> symbols_;
    StateValues localStates_;
    // Per plan state, the residual its parts summed to at the last evaluation.
    std::vector<double> residualOf_;

    ProviderEvaluator& providers() const {
        if (!providers_) throw std::runtime_error("A node program requires an initialized provider runtime.");
        return *providers_;
    }

    // A block's own parts of a residual node (InstantBlock::ownParts), their parameters resolved at this point once.
    std::map<const NodeExecutionPlan*, NodeParameterValues> ownParameters_;
    const NodeParameterValues& ownParametersOf(const NodeExecutionPlan& node) {
        auto found = ownParameters_.find(&node);
        if (found == ownParameters_.end()) found = ownParameters_.emplace(&node, resolveParameterValues(node, live_, schedules_, time_)).first;
        return found->second;
    }

    const NodeParameterValues& residualParametersOf(std::size_t residualNode) {
        if (residualParameters_.empty()) {
            residualParameters_.resize(system_.residualNodes->size());
            residualParametersReady_.assign(system_.residualNodes->size(), 0);
        }
        if (!residualParametersReady_[residualNode]) {
            residualParameters_[residualNode] = resolveParameterValues((*system_.residualNodes)[residualNode], live_, schedules_, time_);
            residualParametersReady_[residualNode] = 1;
        }
        return residualParameters_[residualNode];
    }

    // The node's residual parts at the values `states_` holds, summed per state into residualOf_, in the node's compiled order; a part
    // not finite refused as the stage executor refuses it.
    // `own`: the block's own parts of the node when it holds other blocks' too (InstantBlock::ownParts), evaluated instead of all of them.
    void evaluateResidualNode(std::size_t planNode, const NodeExecutionPlan* own = nullptr) {
        const auto index = system_.residualNodeOf[planNode];
        // Under event location, its parts' conditions read the latches, as the stage terms' do.
        const bool latched = latches_ && system_.latchedResidualNodes;
        const auto& node = own ? *own : (*(latched ? system_.latchedResidualNodes : system_.residualNodes))[index];
        localStates_.resize(node.stateIndexes.size());
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) localStates_[local] = states_.at(node.stateIndexes[local]);
        try {
            evaluateContributionTasksInto(node, localStates_, states_, own ? ownParametersOf(node) : residualParametersOf(index), time_, 0, providers_, nullptr, nullptr,
                latched ? latches_ : nullptr, evaluated_, symbols_);
        } catch (const CodedError& error) {
            // An iterate of a stage's solve outside a part's domain (a logarithm's argument below zero after a full Newton correction): the
            // step is rejected, so an adaptive method tries a shorter one, as for a search that did not converge (executionPlan.hpp,
            // ProgramOutOfDomain). Where nothing can be retried (the start, a jump) the run stops, naming the algebraic state whose part it
            // was (algebraicPartNonFinite).
            if (error.code() != "contributionNonFinite") throw;
            for (const auto& item : error.arguments().items) {
                if (item.name != "state" || item.entityKind != "state") continue;
                const auto found = plan_.stateIndexes.find(static_cast<EntityId>(std::stoull(item.entityId)));
                if (found != plan_.stateIndexes.end()) throwPartNonFinite(found->second);
            }
            if (!rejectNonFinite_) throw;
            throw ProgramOutOfDomain(error.what(), error.code(), error.arguments());
        }
        if (residualOf_.size() != states_.size()) residualOf_.assign(states_.size(), 0.0);
        for (const auto state : node.stateIndexes) residualOf_[state] = 0.0;
        std::vector<unsigned char> started(node.stateIndexes.size(), 0);
        for (std::size_t position = 0; position < evaluated_.size(); ++position) {
            const auto& part = evaluated_[position];
            const auto& task = node.contributions[position];
            const double value = part.value;
            if (!std::isfinite(value)) {
                throwPartNonFinite(node.stateIndexes.at(task.outputStateIndex));
            }
            const auto state = node.stateIndexes.at(task.outputStateIndex);
            if (!started[task.outputStateIndex]) {
                residualOf_[state] = value;
                started[task.outputStateIndex] = 1;
            } else {
                residualOf_[state] += value;
            }
        }
        // Its program's parts, after its equations': one evaluation, each output onto an algebraic state added to that state's residual.
        const auto& outputs = system_.residualOutputs[index];
        if (outputs.empty()) return;
        const auto planIndex = system_.residualPlanNode[index];
        const auto& task = *plan_.nodes[planIndex].nodeProvider;
        const auto given = providers().evaluateNode(task, inputsOf(planIndex), time_, 0);
        for (std::size_t position = 0; position < given.size(); ++position) {
            const auto& [key, value] = given[position];
            const auto slot = nodeProviderOutputSlot(task, key, position);
            if (slot >= task.outputs.size() || !task.outputs[slot].residual) continue;
            if (!std::isfinite(value)) {
                throwPartNonFinite(plan_.nodes[planIndex].stateIndexes.at(task.outputs[slot].stateIndex));
            }
            const auto local = task.outputs[slot].stateIndex;
            const auto state = plan_.nodes[planIndex].stateIndexes.at(local);
            if (!started[local]) {
                residualOf_[state] = value;
                started[local] = 1;
            } else {
                residualOf_[state] += value;
            }
        }
    }

    std::vector<double> inputsOf(std::size_t index) const {
        const auto& node = plan_.nodes[index];
        const auto& task = *node.nodeProvider;
        StateValues localStates(node.stateIndexes.size());
        for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) localStates[local] = states_.at(node.stateIndexes[local]);
        return programInputs(task.bindings, localStates, states_, resolveTaskParameterValues(task.parameters, live_, schedules_, time_), time_);
    }

    // An entry's output as its node gives it at the values `states_` holds.
    double valueOf(std::size_t entry) {
        const auto& at = system_.entries[entry];
        const auto& task = *plan_.nodes[at.node].nodeProvider;
        const auto outputs = providers().evaluateNode(task, inputsOf(at.node), time_, 0);
        for (std::size_t position = 0; position < outputs.size(); ++position) {
            const auto& [key, value] = outputs[position];
            if (nodeProviderOutputSlot(task, key, position) != at.output) continue;
            if (!std::isfinite(value)) {
                throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                    MessageArguments().entity("node", "node", std::to_string(task.nodeId), "").text("output", key));
            }
            return value;
        }
        throw std::runtime_error("A node with events gave no value for an output worked out at the stages.");
    }

    void evaluateEntry(std::size_t entry) { states_.at(system_.entries[entry].state) = valueOf(entry); }

    // r = y - h(y) over the tears, `y` written into their states and the inner entries evaluated in order. An implicit block's rows: an
    // explicit output's y - h at the tears, an algebraic state's residual (the sum of its parts).
    void residual(const InstantBlock& block, const std::vector<double>& y, std::vector<double>& r) {
        for (std::size_t tear = 0; tear < block.tears.size(); ++tear) states_.at(system_.entries[block.tears[tear]].state) = y[tear];
        if (block.implicit) {
            const auto& own = latches_ && system_.latchedResidualNodes ? block.latchedOwnParts : block.ownParts;
            for (std::size_t position = 0; position < block.residualNodes.size(); ++position) {
                evaluateResidualNode(block.residualNodes[position], position < own.size() ? own[position].get() : nullptr);
            }
            for (std::size_t row = 0; row < block.rows.size(); ++row) {
                const auto& equation = system_.entries[block.rows[row]];
                r[row] = equation.implicit ? residualOf_[equation.state] : states_.at(equation.state) - valueOf(block.rows[row]);
            }
            if (counting_) ++statistics_.iterations;
            return;
        }
        for (const auto entry : block.inner) evaluateEntry(entry);
        for (std::size_t tear = 0; tear < block.tears.size(); ++tear) r[tear] = y[tear] - valueOf(block.tears[tear]);
        ++statistics_.iterations;
    }

    double scaleOf(std::size_t entry, double value) const {
        const auto state = system_.entries[entry].state;
        const auto& settings = system_.settings;
        const double size = std::abs(value);
        double scale = 0;
        if (settings.tolerance > 0) {
            scale = settings.tolerance * std::max(1.0, size);
        } else if (settings.errorControlled) {
            const double absolute = state < settings.absolute.size() ? settings.absolute[state] : settings.relative;
            scale = absolute + settings.relative * size;
        } else {
            const bool own = state < settings.ownAbsolute.size() && settings.ownAbsolute[state] && state < settings.absolute.size();
            scale = 1e-10 * size + (own ? settings.absolute[state] : 1e-10 * std::max(1.0, size));
        }
        return scale > 0 ? scale : 1e-10 * std::max(1.0, size);
    }

    double threshold() const {
        const auto& settings = system_.settings;
        return settings.tolerance > 0 || !settings.errorControlled ? 1.0 : 0.01;
    }

    // The weighted root-mean-square norm of `values` (a correction or a residual, in the tears' units) at `y`.
    double normOf(const InstantBlock& block, const std::vector<double>& values, const std::vector<double>& y) const {
        double sum = 0;
        for (std::size_t tear = 0; tear < values.size(); ++tear) {
            const double scaled = values[tear] / scaleOf(block.tears[tear], y[tear]);
            sum += scaled * scaled;
        }
        return std::sqrt(sum / static_cast<double>(std::max<std::size_t>(1, values.size())));
    }

    // The size of a residual: an explicit block's in the tears' units (normOf); an implicit block's rows each against its weight in the
    // factorisation used (InstantKept::rowWeights), an explicit row against its unknown's scale.
    double residualNorm(const InstantBlock& block, const std::vector<double>& r, const std::vector<double>& y, const InstantKept& factors) const {
        if (!block.implicit) return normOf(block, r, y);
        double sum = 0;
        for (std::size_t row = 0; row < r.size(); ++row) {
            const bool implicitRow = system_.entries[block.rows[row]].implicit;
            double weight = row < factors.rowWeights.size() ? factors.rowWeights[row] : 0.0;
            if (!implicitRow || !(weight > 0)) weight = scaleOf(block.tears[row], y[row]);
            const double scaled = r[row] / weight;
            sum += scaled * scaled;
        }
        return std::sqrt(sum / static_cast<double>(std::max<std::size_t>(1, r.size())));
    }

    // An implicit block's Jacobian, dr/dy at the values `states_` holds, as (row, column, value) entries: every row's derivatives
    // (constraintRowDerivatives) by the block's own unknowns.
    std::vector<RowDerivative> implicitEntriesAt(const InstantBlock& block) {
        std::vector<RowDerivative> all;
        constraintRowDerivatives(plan_, system_, block, states_, time_, live_, schedules_, providers_, all, latches_);
        std::vector<std::size_t> columnOf(states_.size(), none);
        for (std::size_t tear = 0; tear < block.tears.size(); ++tear) columnOf[system_.entries[block.tears[tear]].state] = tear;
        std::vector<RowDerivative> entries;
        entries.reserve(all.size());
        for (const auto& entry : all) {
            if (entry.state == none || columnOf[entry.state] == none) continue;
            entries.push_back({entry.row, columnOf[entry.state], entry.value});
        }
        return entries;
    }

    // The block's Jacobian, I - dh/dy through the tear, at the values `states_` holds (the inner entries consistent with the tears): each
    // node's derivatives of its outputs by its inputs (its own when it gives them and they were not found wrong, else central differences
    // of its evaluation alone: nodeDerivativesAt), carried through the inner entries in their order.
    std::vector<double> jacobianAt(const InstantBlock& block) {
        const auto n = block.tears.size();
        const auto m = block.inner.size();
        std::vector<std::size_t> localOf(system_.entries.size(), none);
        for (std::size_t tear = 0; tear < n; ++tear) localOf[block.tears[tear]] = tear;
        for (std::size_t inner = 0; inner < m; ++inner) localOf[block.inner[inner]] = n + inner;
        std::vector<std::vector<double>> derivatives(plan_.nodes.size());
        for (const auto index : block.nodes) nodeDerivativesAt(plan_.nodes[index], inputsOf(index), time_, providers(), derivatives[index]);
        const auto through = [&](std::size_t entry, const std::vector<double>& moved) {
            const auto& at = system_.entries[entry];
            const auto& node = plan_.nodes[at.node];
            const auto& task = *node.nodeProvider;
            const auto columns = task.bindings.size();
            const auto& entries = derivatives[at.node];
            double sum = 0;
            for (std::size_t binding = 0; binding < columns; ++binding) {
                if (!outputReads(task.outputs[at.output], task.bindings[binding])) continue;
                const auto state = boundState(node, task.bindings[binding]);
                if (state == none || state >= system_.entryOfState.size()) continue;
                const auto read = system_.entryOfState[state];
                if (read == none || localOf[read] == none) continue;
                const double derivative = entries.at(at.output * columns + binding);
                if (derivative != 0.0) sum += derivative * moved[localOf[read]];
            }
            return sum;
        };
        std::vector<double> matrix(n * n, 0.0);
        std::vector<double> moved(n + m, 0.0);
        for (std::size_t column = 0; column < n; ++column) {
            std::fill(moved.begin(), moved.end(), 0.0);
            moved[column] = 1.0;
            for (std::size_t inner = 0; inner < m; ++inner) moved[n + inner] = through(block.inner[inner], moved);
            for (std::size_t row = 0; row < n; ++row) matrix[row * n + column] = (row == column ? 1.0 : 0.0) - through(block.tears[row], moved);
        }
        return matrix;
    }

    void factorAt(const InstantBlock& block, InstantKept& kept) {
        if (!block.implicit) {
            if (!factorInto(jacobianAt(block), block.tears.size(), kept)) throwSingular(block);
            return;
        }
        const auto n = block.tears.size();
        const auto entries = implicitEntriesAt(block);
        kept.rowWeights.assign(n, 0.0);
        for (const auto& entry : entries) {
            kept.rowWeights[entry.row] += std::abs(entry.value) * scaleOf(block.tears[entry.state], states_.at(system_.entries[block.tears[entry.state]].state));
        }
        if (!factorEntries(n, entries, kept)) throwSingular(block);
    }

    std::vector<std::size_t> blockStates(const InstantBlock& block) const {
        std::vector<std::size_t> states;
        for (const auto entry : block.entries) if (system_.entries[entry].implicit) states.push_back(system_.entries[entry].state);
        return states;
    }

    // A part of an algebraic state's equation that gave no number, with the time as other messages give it (six significant digits).
    [[noreturn]] void throwPartNonFinite(std::size_t state) const {
        const auto name = constraintStateLabel(plan_, state);
        std::ostringstream message;
        message << std::setprecision(6) << "A part of " << name << "'s equation gave a value that is not a number at t = " << time_ << " s.";
        auto arguments = MessageArguments().text("state", name).number("time", time_);
        // A condition's residual kept on a found state (conditionPlan.hpp) is said as the condition's.
        if (const auto condition = plan_.conditionLabels.find(state); condition != plan_.conditionLabels.end()) {
            message.str("");
            message << condition->second << " gave a value that is not a number at t = " << time_ << " s.";
            arguments.text("condition", condition->second).variant("condition");
        }
        if (rejectNonFinite_) throw ProgramOutOfDomain(message.str(), "algebraicPartNonFinite", std::move(arguments));
        throw CodedError("algebraicPartNonFinite", message.str(), std::move(arguments));
    }

    // The block's nodes as a message's list (messageArguments.hpp): the first three names, and how many there are in all.
    MessageArguments nodeArguments(const InstantBlock& block) const {
        const auto names = instantBlockNameList(plan_, block);
        MessageArguments arguments;
        for (std::size_t index = 0; index < names.size() && index < 3; ++index) arguments.text("nodes", names[index]);
        return arguments.number("nodesCount", static_cast<double>(names.size()));
    }

    [[noreturn]] void throwSingular(const InstantBlock& block) const {
        if (block.implicit) {
            const auto states = blockStates(block);
            const auto names = stateListText(plan_, states);
            std::ostringstream message;
            message << std::setprecision(6) << "At t = " << time_ << " s the equations of " << names << " stopped deciding "
                    << (states.size() == 1 ? "it" : "them") << ": " << (states.size() == 1 ? "it" : "they")
                    << " could change without anything changing them (a dead point of a linkage, or a circuit without a ground).";
            throw CodedError("constraintSingular", message.str(), stateListArguments(plan_, states).number("time", time_));
        }
        const auto names = instantBlockNames(plan_, block);
        std::ostringstream message;
        message << std::setprecision(6) << "The outputs of " << names << " pass each other's values straight through, so nothing decides them (at t = "
                << time_ << " s). Put a gain, a state or another FMU in the loop, or run one of them in Co-Simulation.";
        throw CodedError("modelExchangeLoopSingular", message.str(),
            nodeArguments(block).number("time", time_));
    }

    [[noreturn]] void throwNotConverged(const InstantBlock& block, const std::vector<double>& r, std::size_t tries, InstantSolve kind) const {
        std::size_t worst = 0;
        for (std::size_t tear = 1; tear < r.size(); ++tear) if (std::abs(r[tear]) > std::abs(r[worst])) worst = tear;
        if (block.implicit) {
            const auto states = blockStates(block);
            const auto names = stateListText(plan_, states);
            const auto& equation = system_.entries[block.rows[worst]];
            const auto which = constraintStateLabel(plan_, equation.state);
            std::ostringstream message;
            message << std::setprecision(6);
            auto arguments = stateListArguments(plan_, states).text("state", which).number("residual", std::abs(r[worst])).number("tries", static_cast<double>(tries));
            // The residual furthest from zero a condition's (conditionPlan.hpp): said as that condition.
            if (const auto condition = plan_.conditionLabels.find(equation.state); condition != plan_.conditionLabels.end()) {
                arguments.text("condition", condition->second).variant("condition");
                if (kind == InstantSolve::start) {
                    message << "Konjugate could not meet " << condition->second << " at the start: it was still " << std::abs(r[worst]) << " off after "
                            << tries << (tries == 1 ? " try" : " tries") << ", moving " << names << ". Check the start values, which are where the search begins.";
                    throw CodedError("constraintStartFailed", message.str(), std::move(arguments));
                }
                message << condition->second << " could not be met at t = " << time_ << " s: it was still " << std::abs(r[worst]) << " off after " << tries
                        << (tries == 1 ? " try" : " tries") << ", moving " << names << ". The model may have no solution here, or it may need smaller steps.";
                throw ProgramOutOfDomain(message.str(), "constraintDidNotConverge", std::move(arguments.number("time", time_)));
            }
            if (kind == InstantSolve::start) {
                message << "Konjugate could not find " << names << " at the start: " << which << "'s equation was still " << std::abs(r[worst]) << " off after "
                        << tries << (tries == 1 ? " try" : " tries") << ". Check the start values, which are where the search begins.";
                throw CodedError("constraintStartFailed", message.str(), std::move(arguments));
            }
            message << "At t = " << time_ << " s " << names << " could not be found: " << which << "'s equation was still " << std::abs(r[worst])
                    << " off after " << tries << (tries == 1 ? " try" : " tries") << ". The model may have no solution here, or it may need smaller steps.";
            throw ProgramOutOfDomain(message.str(), "constraintDidNotConverge", std::move(arguments.number("time", time_)));
        }
        const auto& at = system_.entries[block.tears[worst]];
        const auto& task = *plan_.nodes[at.node].nodeProvider;
        const auto output = "'" + nodeName(task) + "'." + task.outputs[at.output].key;
        const auto names = instantBlockNames(plan_, block);
        std::ostringstream message;
        message << std::setprecision(6) << "At t = " << time_ << " s the outputs of " << names << " could not be made to agree: " << output
                << " was still " << std::abs(r[worst]) << " off after " << tries << (tries == 1 ? " try" : " tries") << ". The FMUs may have no consistent outputs here; "
                << "try smaller steps, or run one of them in Co-Simulation.";
        throw ProgramOutOfDomain(message.str(), "modelExchangeLoopDidNotConverge",
            nodeArguments(block).number("time", time_)
                .text("output", output).number("residual", std::abs(r[worst])).number("tries", static_cast<double>(tries)));
    }

    void solveBlock(std::size_t index, InstantSolve kind) {
        const auto& block = system_.blocks[index];
        const auto& kept = system_.kept[index];
        const auto n = block.tears.size();
        std::vector<double> y(n);
        if (kept.ready) {
            y = kept.guess;
        } else {
            for (std::size_t tear = 0; tear < n; ++tear) y[tear] = states_.at(system_.entries[block.tears[tear]].state);
        }
        const bool jump = kind != InstantSolve::stage;
        // A part giving no number during a stage's solve rejects the step (throwPartNonFinite, evaluateResidualNode).
        struct Rejecting {
            bool& flag;
            bool before;
            ~Rejecting() { flag = before; }
        } rejecting{rejectNonFinite_, rejectNonFinite_};
        rejectNonFinite_ = !jump;
        const auto limit = jump ? std::max(system_.settings.jumpIterationLimit, system_.settings.iterationLimit) : system_.settings.iterationLimit;
        ++statistics_.solves;
        std::vector<double> r(n);
        residual(block, y, r);
        std::size_t tries = 1;
        finalResidual_.resize(system_.blocks.size());
        const auto done = [&]() { finalResidual_[index] = r; };
        // At the point kept, to the bit: its values as they were.
        if (kept.ready && kept.residual.size() == n && std::equal(r.begin(), r.end(), kept.residual.begin(),
                                                                   [](double a, double b) { return std::bit_cast<std::uint64_t>(a) == std::bit_cast<std::uint64_t>(b); })) {
            return done();
        }
        // Not kept yet (before a run's first accepted point): the Jacobian at the first guess, for this solve alone.
        InstantKept local;
        local.analysed = kept.analysed;
        local.analysedRows = kept.analysedRows;
        const InstantKept* factors = &kept;
        bool refreshed = false;
        if (!kept.ready) {
            factorAt(block, local);
            factors = &local;
            refreshed = true;
        }
        std::vector<double> correction(n);
        const auto correct = [&]() {
            correction = r;
            solveWith(*factors, correction);
            for (auto& value : correction) value = -value;
            return normOf(block, correction, y);
        };
        const auto refresh = [&]() {
            factorAt(block, local);
            factors = &local;
            refreshed = true;
            ++statistics_.refreshed;
        };
        if (block.implicit) return iterateImplicit(block, kind, limit, y, r, tries, factors, local, refreshed, done);
        // A ring of outputs worked out at the stages (FMUs in Model Exchange).
        double previous = std::numeric_limits<double>::infinity();
        std::vector<double> next(n);
        for (;;) {
            double size = correct();
            if (!std::isfinite(size)) throwSingular(block);
            // Contracting too slowly with the kept Jacobian: refreshed at this iterate, for this solve only.
            if (size > threshold() && !refreshed && size > 0.5 * previous) {
                refresh();
                size = correct();
                if (!std::isfinite(size)) throwSingular(block);
            }
            const bool small = size <= threshold();
            if (!small && tries >= limit) throwNotConverged(block, r, tries, kind);
            if (jump && !small) {
                // A backtracking line search on the residual's norm, from a start or after a jump.
                const double before = residualNorm(block, r, y, *factors);
                std::vector<double> trial(n);
                for (double step = 1.0;; step *= 0.5) {
                    for (std::size_t tear = 0; tear < n; ++tear) next[tear] = y[tear] + step * correction[tear];
                    residual(block, next, trial);
                    ++tries;
                    if (residualNorm(block, trial, next, *factors) <= (1.0 - 1e-4 * step) * before || step <= 1.0 / 1024.0 || tries >= limit) break;
                }
                r = std::move(trial);
            } else {
                // Even a correction under the threshold is applied, so the outputs follow the states however little they move (a differenced
                // Jacobian moves them by about the square root of the machine epsilon).
                for (std::size_t tear = 0; tear < n; ++tear) next[tear] = y[tear] + correction[tear];
                residual(block, next, r);
                ++tries;
            }
            std::swap(y, next);
            if (small) {
                // Accepted when the Jacobian is this solve's own or the residual left is within the threshold too: a kept Jacobian far
                // from the current one can make a wrong iterate's correction look small.
                if (refreshed || residualNorm(block, r, y, *factors) <= threshold()) return done();
                if (tries >= limit) throwNotConverged(block, r, tries, kind);
                refresh();
                previous = std::numeric_limits<double>::infinity();
                continue;
            }
            previous = size;
        }
    }

    // An implicit block's Newton iterations (a block with algebraic states), from `y` with its residual `r`, after `tries` evaluations.
    // An iterate reached by a correction is accepted on the next correction, worked out from its residual with the factorisation in hand
    // (a back substitution, no evaluation): when the factorisation was made at the iterate itself, that correction is Newton's estimate of
    // its error, and is accepted within the threshold; with a factorisation made elsewhere (kept at the last accepted point, or made at an
    // earlier iterate), its ratio to the correction just applied measures the contraction theta, and the iterate is accepted when the rest
    // of the chord iteration's corrections, at most size / (1 - theta), are within the threshold. A residual alone, weighed against the
    // kept factorisation's rows, accepts errors up to its condition number times the threshold (two unknowns joined stiffly) or the ratio
    // of its slopes (a kink between the kept point and the solution); the correction measured through the factorisation does not.
    // Contracting by less than ten times (or not at all, which a kink gives), the Jacobian is made afresh at the iterate, for this solve.
    template <typename Done>
    void iterateImplicit(const InstantBlock& block, InstantSolve kind, std::size_t limit, std::vector<double>& y, std::vector<double>& r,
                         std::size_t& tries, const InstantKept*& factors, InstantKept& local, bool refreshed, Done&& done) {
        const auto n = block.tears.size();
        const bool jump = kind != InstantSolve::stage;
        const double threshold = this->threshold();
        std::vector<double> correction(n);
        std::vector<double> next(n);
        std::vector<double> trial(n);
        // Whether the factorisation in hand was made at `y`; whether a correction has been applied in this solve, and its weighted size
        // (with a line search, the part of it taken) under the factorisation in hand.
        bool freshAt = refreshed;
        bool moved = false;
        double applied = 0;
        double previous = std::numeric_limits<double>::infinity();
        const auto correct = [&]() {
            correction = r;
            solveWith(*factors, correction);
            for (auto& value : correction) value = -value;
            const double size = normOf(block, correction, y);
            if (!std::isfinite(size)) throwSingular(block);
            return size;
        };
        const auto accepted = [&](double size) {
            if (!moved) return false;
            if (freshAt) return size <= threshold;
            const double theta = applied > 0 ? size / applied : (size > 0 ? std::numeric_limits<double>::infinity() : 0.0);
            return theta < 1.0 && size <= (1.0 - theta) * threshold;
        };
        for (;;) {
            double size = correct();
            if (accepted(size)) return done();
            if (!freshAt && (size > threshold || moved) && size > 0.1 * previous) {
                factorAt(block, local);
                factors = &local;
                freshAt = true;
                ++statistics_.refreshed;
                size = correct();
                if (accepted(size)) return done();
            }
            if (tries >= limit) throwNotConverged(block, r, tries, kind);
            double step = 1.0;
            if (jump && size > threshold) {
                // A backtracking line search on the residual's norm, from a start or after a jump; a trial outside a part's domain (no
                // number) is a step too long, halved like any other.
                const double before = residualNorm(block, r, y, *factors);
                for (;; step *= 0.5) {
                    for (std::size_t tear = 0; tear < n; ++tear) next[tear] = y[tear] + step * correction[tear];
                    ++tries;
                    const bool finite = residualTrial(block, next, trial);
                    const bool last = step <= 1.0 / 1024.0 || tries >= limit;
                    if (finite && (last || residualNorm(block, trial, next, *factors) <= (1.0 - 1e-4 * step) * before)) break;
                    if (last) throwNotConverged(block, r, tries, kind);
                }
                r = trial;
            } else {
                for (std::size_t tear = 0; tear < n; ++tear) next[tear] = y[tear] + correction[tear];
                residual(block, next, r);
                ++tries;
            }
            std::swap(y, next);
            moved = true;
            freshAt = false;
            applied = step * size;
            previous = size;
        }
    }

    // The residual at `y` into `r` for a line search's trial: false (states_ holding the trial, r unchanged) when a part gives no number.
    bool residualTrial(const InstantBlock& block, const std::vector<double>& y, std::vector<double>& r) {
        struct Rejecting {
            bool& flag;
            bool before;
            ~Rejecting() { flag = before; }
        } rejecting{rejectNonFinite_, rejectNonFinite_};
        rejectNonFinite_ = true;
        std::vector<double> into(r.size());
        try {
            residual(block, y, into);
        } catch (const ProgramOutOfDomain&) {
            return false;
        }
        for (const auto value : into) if (!std::isfinite(value)) return false;
        r = std::move(into);
        return true;
    }
};

}

std::vector<std::shared_ptr<const NodeExecutionPlan>> blockOwnParts(const InstantSystem& system, const InstantBlock& block, const std::vector<NodeExecutionPlan>& nodes) {
    std::vector<unsigned char> row(system.entryOfState.size(), 0);
    for (const auto entry : block.rows) if (system.entries[entry].implicit) row[system.entries[entry].state] = 1;
    std::vector<std::shared_ptr<const NodeExecutionPlan>> own(block.residualNodes.size());
    for (std::size_t position = 0; position < block.residualNodes.size(); ++position) {
        const auto index = system.residualNodeOf[block.residualNodes[position]];
        if (index == none) continue;
        const auto& node = nodes[index];
        const auto mine = [&](const ContributionTask& task) {
            const auto state = node.stateIndexes.at(task.outputStateIndex);
            return state < row.size() && row[state];
        };
        if (std::all_of(node.contributions.begin(), node.contributions.end(), mine)) continue;
        auto parts = std::make_shared<NodeExecutionPlan>();
        parts->nodeId = node.nodeId;
        parts->stateIds = node.stateIds;
        parts->stateIndexes = node.stateIndexes;
        for (const auto& task : node.contributions) if (mine(task)) parts->contributions.push_back(task);
        own[position] = std::move(parts);
    }
    return own;
}

std::vector<std::size_t> maximumMatching(const std::vector<std::vector<std::size_t>>& candidates, std::size_t unknowns) {
    std::vector<std::size_t> ofEquation(candidates.size(), none);
    std::vector<std::size_t> ofUnknown(unknowns, none);
    std::vector<unsigned char> visited;
    const auto augment = [&](auto&& self, std::size_t equation) -> bool {
        for (const auto unknown : candidates[equation]) {
            if (unknown >= unknowns || visited[unknown]) continue;
            visited[unknown] = 1;
            if (ofUnknown[unknown] == none || self(self, ofUnknown[unknown])) {
                ofUnknown[unknown] = equation;
                ofEquation[equation] = unknown;
                return true;
            }
        }
        return false;
    };
    for (std::size_t equation = 0; equation < candidates.size(); ++equation) {
        visited.assign(unknowns, 0);
        augment(augment, equation);
    }
    return ofEquation;
}

std::vector<std::vector<std::size_t>> stronglyConnectedComponents(const std::vector<std::vector<std::size_t>>& edges) {
    const auto count = edges.size();
    std::vector<std::size_t> indexOf(count, none);
    std::vector<std::size_t> lowLink(count, 0);
    std::vector<unsigned char> onStack(count, 0);
    std::vector<std::size_t> stack;
    std::vector<std::vector<std::size_t>> components;
    std::size_t next = 0;
    // Iterative: each frame a vertex and the next of its edges to follow.
    std::vector<std::pair<std::size_t, std::size_t>> frames;
    for (std::size_t root = 0; root < count; ++root) {
        if (indexOf[root] != none) continue;
        frames.emplace_back(root, 0);
        indexOf[root] = lowLink[root] = next++;
        stack.push_back(root);
        onStack[root] = 1;
        while (!frames.empty()) {
            auto& [vertex, edge] = frames.back();
            if (edge < edges[vertex].size()) {
                const auto to = edges[vertex][edge++];
                if (to >= count) continue;
                if (indexOf[to] == none) {
                    indexOf[to] = lowLink[to] = next++;
                    stack.push_back(to);
                    onStack[to] = 1;
                    frames.emplace_back(to, 0);
                } else if (onStack[to]) {
                    lowLink[vertex] = std::min(lowLink[vertex], indexOf[to]);
                }
                continue;
            }
            const auto done = vertex;
            frames.pop_back();
            if (!frames.empty()) lowLink[frames.back().first] = std::min(lowLink[frames.back().first], lowLink[done]);
            if (lowLink[done] != indexOf[done]) continue;
            std::vector<std::size_t> component;
            for (;;) {
                const auto member = stack.back();
                stack.pop_back();
                onStack[member] = 0;
                component.push_back(member);
                if (member == done) break;
            }
            std::sort(component.begin(), component.end());
            components.push_back(std::move(component));
        }
    }
    return components;
}

std::vector<ConstraintFinding> analyseConstraintStructure(const ExecutionPlan& plan) {
    std::vector<ConstraintFinding> findings;
    if (plan.constraintStates.empty()) return findings;
    const auto residual = residualReadsOf(plan);
    const auto staged = stageValueReads(plan);
    const auto stateCount = plan.initialStates.size();
    std::vector<unsigned char> algebraic(stateCount, 0);
    for (const auto state : plan.constraintStates) algebraic[state] = 1;
    std::vector<unsigned char> stageValue(stateCount, 0);
    for (const auto& node : plan.nodes) {
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        for (const auto& output : node.nodeProvider->outputs) if (output.stageValue) stageValue[node.stateIndexes.at(output.stateIndex)] = 1;
    }
    // A state set by a part that cannot take stages (a version 1 program, a Co-Simulation FMU: held through the step), and what it binds.
    std::vector<std::size_t> heldSetter(stateCount, none);
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        if (!node.nodeProvider || node.nodeProvider->withEvents) continue;
        if (node.nodeProvider->programVersion == 2 && !std::any_of(node.nodeProvider->outputs.begin(), node.nodeProvider->outputs.end(),
                [](const auto& output) { return output.setsValue; })) continue;
        for (const auto& output : node.nodeProvider->outputs) heldSetter[node.stateIndexes.at(output.stateIndex)] = index;
    }
    // Each algebraic state's residual: the unknowns it reaches at the same instant, through the outputs of nodes with events it reads.
    const auto reachOf = [&](const std::vector<std::size_t>& start) {
        std::vector<std::size_t> found;
        std::vector<unsigned char> seen(stateCount, 0);
        std::vector<std::size_t> stack(start.begin(), start.end());
        while (!stack.empty()) {
            const auto state = stack.back();
            stack.pop_back();
            if (seen[state]) continue;
            seen[state] = 1;
            if (algebraic[state]) found.push_back(state);
            else if (stageValue[state]) stack.insert(stack.end(), staged[state].begin(), staged[state].end());
        }
        std::sort(found.begin(), found.end());
        return found;
    };
    const auto& unknowns = plan.constraintStates;
    std::vector<std::size_t> unknownOf(stateCount, none);
    for (std::size_t index = 0; index < unknowns.size(); ++index) unknownOf[unknowns[index]] = index;
    std::vector<std::vector<std::size_t>> candidates(unknowns.size());
    for (std::size_t equation = 0; equation < unknowns.size(); ++equation) {
        const auto own = unknowns[equation];
        if (!residual.hasParts[own]) {
            findings.push_back({"algebraicStateEmpty", {own}});
            continue;
        }
        // Its own state first, so a residual that reads it determines it where it can.
        const auto reached = reachOf(residual.reads[own]);
        if (std::binary_search(reached.begin(), reached.end(), own)) candidates[equation].push_back(unknownOf[own]);
        for (const auto state : reached) if (state != own) candidates[equation].push_back(unknownOf[state]);
    }
    if (!findings.empty()) return findings;
    const auto matching = maximumMatching(candidates, unknowns.size());
    std::vector<std::size_t> equationOf(unknowns.size(), none);
    for (std::size_t equation = 0; equation < matching.size(); ++equation) if (matching[equation] != none) equationOf[matching[equation]] = equation;
    // The equations no unknown is left for, and every equation reached from one by alternating paths (Dulmage–Mendelsohn's overdetermined
    // part): a constraint on Rate states alone (higher index), on held parts, or redundant.
    std::vector<unsigned char> overSeen(unknowns.size(), 0);
    std::vector<std::size_t> over;
    for (std::size_t equation = 0; equation < unknowns.size(); ++equation) {
        if (matching[equation] != none || overSeen[equation]) continue;
        std::vector<std::size_t> stack{equation};
        std::vector<std::size_t> part;
        while (!stack.empty()) {
            const auto at = stack.back();
            stack.pop_back();
            if (overSeen[at]) continue;
            overSeen[at] = 1;
            part.push_back(at);
            for (const auto unknown : candidates[at]) if (equationOf[unknown] != none) stack.push_back(equationOf[unknown]);
        }
        std::vector<std::size_t> states;
        for (const auto at : part) states.push_back(unknowns[at]);
        std::sort(states.begin(), states.end());
        // Structural differentiation: each Rate state an equation reads replaced by what reaches it (the states its parts read); index 2
        // when that reaches an unknown, 3 when it does once more.
        std::vector<std::size_t> frontier;
        std::size_t held = none;
        for (const auto at : part) {
            for (const auto read : residual.reads[unknowns[at]]) {
                if (algebraic[read] || stageValue[read]) continue;
                if (heldSetter[read] != none) held = heldSetter[read];
                else frontier.push_back(read);
            }
        }
        std::size_t index = 0;
        for (std::size_t order = 2; order <= 3 && !frontier.empty() && index == 0; ++order) {
            std::vector<std::size_t> next;
            for (const auto state : frontier) {
                for (const auto& node : plan.nodes) {
                    for (const auto& task : node.contributions) {
                        if (node.stateIndexes.at(task.outputStateIndex) != state) continue;
                        const auto used = usedBindingsOf(task);
                        for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                            if (!used[binding]) continue;
                            const auto read = boundState(node, task.bindings[binding]);
                            if (read == none) continue;
                            if (algebraic[read] || stageValue[read]) index = order;
                            else next.push_back(read);
                        }
                    }
                }
            }
            frontier = std::move(next);
        }
        if (index) findings.push_back({"constraintIndexTooHigh", states, index});
        else if (held != none) findings.push_back({"constraintThroughHeldPart", states, 0, held});
        else findings.push_back({"constraintRedundant", states});
    }
    // The unknowns no equation is left for, and every unknown reached from one by alternating paths (the underdetermined part).
    std::vector<std::vector<std::size_t>> readers(unknowns.size());
    for (std::size_t equation = 0; equation < unknowns.size(); ++equation) for (const auto unknown : candidates[equation]) readers[unknown].push_back(equation);
    std::vector<unsigned char> underSeen(unknowns.size(), 0);
    for (std::size_t unknown = 0; unknown < unknowns.size(); ++unknown) {
        if (equationOf[unknown] != none || underSeen[unknown]) continue;
        std::vector<std::size_t> stack{unknown};
        std::vector<std::size_t> states;
        while (!stack.empty()) {
            const auto at = stack.back();
            stack.pop_back();
            if (underSeen[at]) continue;
            underSeen[at] = 1;
            states.push_back(unknowns[at]);
            for (const auto equation : readers[at]) if (matching[equation] != none) stack.push_back(matching[equation]);
        }
        std::sort(states.begin(), states.end());
        findings.push_back({"constraintUndetermined", states});
    }
    return findings;
}

ConstraintStructureError constraintStructureError(const ExecutionPlan& plan, const ConstraintFinding& finding) {
    const auto names = stateListText(plan, finding.states);
    auto arguments = stateListArguments(plan, finding.states);
    std::string message;
    if (finding.code == "algebraicStateEmpty") {
        message = names + " is found from its equation, but nothing is in it. Connect something to it, or give it a value or a rate.";
    } else if (finding.code == "constraintUndetermined") {
        message = "Nothing decides " + names + ": no equation reaches " + (finding.states.size() == 1 ? "it" : "them") +
            " that another does not already decide. Is a ground or a reference missing?";
    } else if (finding.code == "constraintRedundant") {
        message = "The equations of " + names + " fix the same thing, so they can only all hold if they agree, and nothing is left for one of them to "
            "find. Remove one, or put something between them.";
    } else if (finding.code == "constraintIndexTooHigh") {
        message = "The equations of " + names + " hold only values that change through their rates, so nothing at an instant can make them true "
            "(index " + std::to_string(finding.index) + "). Write the model in fewer coordinates, or let the constraint find a value directly.";
        arguments.number("index", static_cast<double>(finding.index));
    } else {
        const auto& node = plan.nodes.at(finding.heldNode);
        const auto nodeName = node.nodeProvider && !node.nodeProvider->programOwner.empty() ? node.nodeProvider->programOwner.substr(
            node.nodeProvider->programOwner.rfind("node ", 0) == 0 ? 5 : 0) : std::string("a node");
        message = "The equations of " + names + " reach " + (finding.states.size() == 1 ? "it" : "them") + " only through '" + nodeName +
            "', which steps on its own and is held through the step, so its output cannot follow them. Use Model Exchange for an FMU, or "
            "convert the program to the current format.";
        arguments.entity("node", "node", std::to_string(node.nodeId), nodeName);
    }
    return ConstraintStructureError(finding.code, message, std::move(arguments));
}

// A block's equation parts, from `nodes` (the residual nodes, or their latched copy), each differentiated by every binding it uses (a state
// or the time) into `out`; with `note`, its program parts noted and whether its time derivatives are exact, as compiled.
void differentiateBlockParts(const InstantSystem& system, InstantBlock& block, const std::vector<NodeExecutionPlan>& nodes,
                             std::vector<ImplicitDerivative>& out, bool note) {
    std::vector<std::size_t> rowOfState(system.entryOfState.size(), none);
    for (std::size_t row = 0; row < block.rows.size(); ++row) {
        const auto& equation = system.entries[block.rows[row]];
        if (equation.implicit) rowOfState[equation.state] = row;
        else if (note) block.exactTime = false;
    }
    for (const auto planNode : block.residualNodes) {
        const auto residualNode = system.residualNodeOf[planNode];
        const auto& node = nodes[residualNode];
        for (std::size_t task = 0; task < node.contributions.size(); ++task) {
            const auto& part = node.contributions[task];
            const auto row = rowOfState[node.stateIndexes.at(part.outputStateIndex)];
            if (row == none) continue;
            if (part.implementation != ContributionImplementation::equation) {
                if (note) {
                    block.programParts.emplace_back(residualNode, task);
                    block.exactTime = false;
                }
                continue;
            }
            for (std::size_t binding = 0; binding < part.bindings.size(); ++binding) {
                const auto& compiled = part.bindings[binding];
                if (compiled.source == BindingSource::parameter) {
                    if (compiled.parameterIndex < part.parameters.size() && part.parameters[compiled.parameterIndex].schedule &&
                        differentiateExpression(part.expression, binding) && note) block.exactTime = false;
                    continue;
                }
                auto derivative = differentiateExpression(part.expression, binding);
                if (!derivative) continue;
                ImplicitDerivative entry;
                entry.residualNode = residualNode;
                entry.task = task;
                entry.row = row;
                entry.state = compiled.source == BindingSource::simulationTime ? none : boundState(node, compiled);
                entry.negate = part.negateOutput;
                entry.program = compileExpressionProgram(*derivative);
                entry.expression = std::move(*derivative);
                out.push_back(std::move(entry));
            }
        }
    }
}

std::shared_ptr<InstantSystem> compileInstantSystem(const ExecutionPlan& plan) {
    auto system = std::make_shared<InstantSystem>();
    system->entryOfState.assign(plan.initialStates.size(), none);
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& node = plan.nodes[index];
        if (!node.nodeProvider || !node.nodeProvider->withEvents) continue;
        for (std::size_t output = 0; output < node.nodeProvider->outputs.size(); ++output) {
            if (!node.nodeProvider->outputs[output].stageValue) continue;
            system->entries.push_back({index, output, node.stateIndexes.at(node.nodeProvider->outputs[output].stateIndex)});
        }
    }
    // Algebraic states (stage 2): refused, by name, when their structure cannot find them all.
    if (!plan.constraintStates.empty()) {
        const auto findings = analyseConstraintStructure(plan);
        if (!findings.empty()) throw constraintStructureError(plan, findings.front());
        std::vector<unsigned char> algebraic(plan.initialStates.size(), 0);
        for (const auto state : plan.constraintStates) algebraic[state] = 1;
        for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
            const auto& node = plan.nodes[index];
            for (const auto state : node.stateIndexes) if (algebraic[state]) system->entries.push_back({index, 0, state, true});
        }
        system->implicit = true;
    }
    if (system->entries.empty()) return nullptr;
    // State order: the order every choice below is made in.
    std::stable_sort(system->entries.begin(), system->entries.end(), [](const auto& a, const auto& b) { return a.state < b.state; });
    const auto count = system->entries.size();
    for (std::size_t entry = 0; entry < count; ++entry) {
        if (system->entries[entry].state < system->entryOfState.size()) system->entryOfState[system->entries[entry].state] = entry;
    }
    // Incidence: an equation reads an entry where an output depends on an input bound to the entry's state, or a residual's part uses it.
    const auto residual = system->implicit ? residualReadsOf(plan) : ResidualReads{};
    system->reads.resize(count);
    for (std::size_t entry = 0; entry < count; ++entry) {
        const auto& at = system->entries[entry];
        auto& reads = system->reads[entry];
        if (at.implicit) {
            for (const auto state : residual.reads[at.state]) if (system->entryOfState[state] != none) reads.push_back(system->entryOfState[state]);
        } else {
            const auto& node = plan.nodes[at.node];
            const auto& task = *node.nodeProvider;
            for (const auto& binding : task.bindings) {
                if (!outputReads(task.outputs[at.output], binding)) continue;
                const auto state = boundState(node, binding);
                if (state == none || state >= system->entryOfState.size() || system->entryOfState[state] == none) continue;
                reads.push_back(system->entryOfState[state]);
            }
        }
        std::sort(reads.begin(), reads.end());
        reads.erase(std::unique(reads.begin(), reads.end()), reads.end());
    }
    // Matching: an explicit output is its own unknown; an implicit equation one of the algebraic states it reaches at the same instant
    // (through outputs it reads), its own first. The structure was checked above, so every implicit equation is matched.
    std::vector<std::vector<std::size_t>> candidates(count);
    for (std::size_t entry = 0; entry < count; ++entry) {
        if (!system->entries[entry].implicit) {
            candidates[entry] = {entry};
            continue;
        }
        std::vector<std::size_t> reached;
        std::vector<unsigned char> seen(count, 0);
        std::vector<std::size_t> stack(system->reads[entry].begin(), system->reads[entry].end());
        while (!stack.empty()) {
            const auto at = stack.back();
            stack.pop_back();
            if (seen[at]) continue;
            seen[at] = 1;
            if (system->entries[at].implicit) reached.push_back(at);
            else stack.insert(stack.end(), system->reads[at].begin(), system->reads[at].end());
        }
        std::sort(reached.begin(), reached.end());
        if (std::binary_search(reached.begin(), reached.end(), entry)) candidates[entry].push_back(entry);
        for (const auto unknown : reached) if (unknown != entry) candidates[entry].push_back(unknown);
    }
    system->matching = maximumMatching(candidates, count);
    std::vector<std::size_t> equationOf(count, none);
    for (std::size_t equation = 0; equation < count; ++equation) {
        if (system->matching[equation] == none) throw std::runtime_error("An algebraic state's equation could not be matched to an unknown.");
        equationOf[system->matching[equation]] = equation;
    }
    // The dependency graph on unknowns: each depends on what the equation matched to it reads.
    std::vector<std::vector<std::size_t>> depends(count);
    for (std::size_t unknown = 0; unknown < count; ++unknown) depends[unknown] = system->reads[equationOf[unknown]];
    // Blocks, in dependency order.
    for (auto& component : stronglyConnectedComponents(depends)) {
        InstantBlock block;
        block.entries = std::move(component);
        const auto first = block.entries.front();
        const auto& firstReads = depends[first];
        block.implicit = std::any_of(block.entries.begin(), block.entries.end(), [&](std::size_t entry) { return system->entries[entry].implicit; });
        block.newton = block.implicit || block.entries.size() > 1 || std::binary_search(firstReads.begin(), firstReads.end(), first);
        for (const auto entry : block.entries) {
            const auto& at = system->entries[entry];
            if (at.implicit) continue;
            if (std::find(block.nodes.begin(), block.nodes.end(), at.node) == block.nodes.end()) block.nodes.push_back(at.node);
        }
        system->largestBlock = std::max(system->largestBlock, block.entries.size());
        if (block.implicit) {
            // Not torn: every unknown iterated on, each row the equation matched to it.
            block.tears = block.entries;
            for (const auto entry : block.tears) {
                const auto equation = equationOf[entry];
                block.rows.push_back(equation);
                const auto& at = system->entries[equation];
                if (at.implicit && std::find(block.residualNodes.begin(), block.residualNodes.end(), at.node) == block.residualNodes.end()) {
                    block.residualNodes.push_back(at.node);
                }
            }
            ++system->newtonBlocks;
            for (const auto node : block.nodes) {
                if (system->nodeOrder.empty() || system->nodeOrder.back() != node) system->nodeOrder.push_back(node);
            }
        } else if (block.newton) {
            // Tearing: while the entries not torn hold a ring, the one in it with the most reads in and out within its ring (the first in
            // state order among equals) is torn.
            const auto size = block.entries.size();
            std::vector<std::size_t> localOf(count, none);
            for (std::size_t local = 0; local < size; ++local) localOf[block.entries[local]] = local;
            std::vector<unsigned char> torn(size, 0);
            const auto remaining = [&]() {
                std::vector<std::vector<std::size_t>> edges(size);
                for (std::size_t local = 0; local < size; ++local) {
                    if (torn[local]) continue;
                    for (const auto read : system->reads[block.entries[local]]) {
                        const auto other = localOf[read];
                        if (other != none && !torn[other]) edges[local].push_back(other);
                    }
                }
                return edges;
            };
            for (;;) {
                const auto edges = remaining();
                std::size_t best = none;
                std::size_t bestScore = 0;
                for (const auto& ring : stronglyConnectedComponents(edges)) {
                    if (torn[ring.front()]) continue;
                    const bool cyclic = ring.size() > 1 || std::find(edges[ring.front()].begin(), edges[ring.front()].end(), ring.front()) != edges[ring.front()].end();
                    if (!cyclic) continue;
                    for (const auto local : ring) {
                        std::size_t in = 0;
                        std::size_t out = 0;
                        for (const auto other : ring) {
                            if (std::find(edges[local].begin(), edges[local].end(), other) != edges[local].end()) ++in;
                            if (std::find(edges[other].begin(), edges[other].end(), local) != edges[other].end()) ++out;
                        }
                        const auto score = in * out;
                        if (best == none || score > bestScore || (score == bestScore && local < best)) {
                            best = local;
                            bestScore = score;
                        }
                    }
                }
                if (best == none) break;
                torn[best] = 1;
            }
            for (std::size_t local = 0; local < size; ++local) if (torn[local]) block.tears.push_back(block.entries[local]);
            block.rows = block.tears;
            // The others in the order they read one another (each a component of its own now).
            for (const auto& single : stronglyConnectedComponents(remaining())) {
                if (!torn[single.front()]) block.inner.push_back(block.entries[single.front()]);
            }
            ++system->newtonBlocks;
            for (const auto entry : block.inner) {
                const auto node = system->entries[entry].node;
                if (system->nodeOrder.empty() || system->nodeOrder.back() != node) system->nodeOrder.push_back(node);
            }
            for (const auto entry : block.tears) {
                const auto node = system->entries[entry].node;
                if (system->nodeOrder.empty() || system->nodeOrder.back() != node) system->nodeOrder.push_back(node);
            }
        } else {
            const auto node = system->entries[first].node;
            if (system->nodeOrder.empty() || system->nodeOrder.back() != node) system->nodeOrder.push_back(node);
        }
        system->blocks.push_back(std::move(block));
    }
    if (!system->newtonBlocks) return nullptr;
    system->kept.resize(system->blocks.size());
    if (system->implicit) {
        auto nodes = std::make_shared<std::vector<NodeExecutionPlan>>();
        system->residualNodeOf.assign(plan.nodes.size(), none);
        for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
            const auto& node = plan.nodes[index];
            const auto parts = plan.residualTasks.find(node.nodeId);
            const bool hasTasks = parts != plan.residualTasks.end() && !parts->second.empty();
            if (!hasTasks && !givesResidualParts(node)) continue;
            NodeExecutionPlan own;
            own.nodeId = node.nodeId;
            own.stateIds = node.stateIds;
            own.stateIndexes = node.stateIndexes;
            if (hasTasks) own.contributions = parts->second;
            system->residualNodeOf[index] = nodes->size();
            system->residualPlanNode.push_back(index);
            std::vector<std::size_t> outputs;
            if (node.nodeProvider) {
                for (std::size_t output = 0; output < node.nodeProvider->outputs.size(); ++output) if (node.nodeProvider->outputs[output].residual) outputs.push_back(output);
            }
            system->residualOutputs.push_back(std::move(outputs));
            nodes->push_back(std::move(own));
        }
        system->residualNodes = std::move(nodes);
        // Each implicit block's parts differentiated once: an equation by every binding it uses (a state or the time), a program kept to
        // be differenced; the rows' time derivatives exact only when every part is an equation with no scheduled parameter.
        for (auto& block : system->blocks) {
            if (!block.implicit) continue;
            differentiateBlockParts(*system, block, *system->residualNodes, block.derivatives, true);
            block.ownParts = blockOwnParts(*system, block, *system->residualNodes);
        }
        // A block's rows given parts by a node's program: that node, once.
        for (auto& block : system->blocks) {
            if (!block.implicit) continue;
            for (const auto planNode : block.residualNodes) {
                const auto residualNode = system->residualNodeOf[planNode];
                if (residualNode == none || system->residualOutputs[residualNode].empty()) continue;
                block.programNodes.push_back(planNode);
                block.exactTime = false;
            }
        }
        // Euler, node by node: a block whose unknowns all lie in one node, and every part reading one of them (the node's own equations and
        // what reaches its states) too, is that node's own, solved again at its substeps. Only an implicit block of equations (no node with
        // events, no program part) is: a program's evaluation at a substep is the node's own business.
        system->nodeLocalBlocks.assign(plan.nodes.size(), {});
        system->nodeStatistics.assign(plan.nodes.size(), InstantStatistics{});
        {
            std::vector<std::size_t> ownerOf(plan.initialStates.size(), none);
            for (std::size_t index = 0; index < plan.nodes.size(); ++index) for (const auto state : plan.nodes[index].stateIndexes) ownerOf[state] = index;
            // Which nodes read each state at a stage: a contribution's, a residual part's, a program's or a value term's bindings.
            std::vector<std::vector<std::size_t>> readers(plan.initialStates.size());
            const auto noteTask = [&](std::size_t reader, const NodeExecutionPlan& node, const ContributionTask& task) {
                for (const auto& binding : task.bindings) {
                    const auto state = boundState(node, binding);
                    if (state != none) readers[state].push_back(reader);
                }
            };
            for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
                const auto& node = plan.nodes[index];
                for (const auto& task : node.contributions) noteTask(index, node, task);
                for (const auto& task : node.algebraicTasks) noteTask(index, node, task);
                for (const auto& task : node.valueTerms) noteTask(index, node, task);
                if (node.nodeProvider) {
                    for (const auto& binding : node.nodeProvider->bindings) {
                        const auto state = boundState(node, binding);
                        if (state != none) readers[state].push_back(index);
                    }
                }
                const auto parts = plan.residualTasks.find(node.nodeId);
                if (parts != plan.residualTasks.end()) for (const auto& task : parts->second) noteTask(index, node, task);
            }
            for (std::size_t blockIndex = 0; blockIndex < system->blocks.size(); ++blockIndex) {
                const auto& block = system->blocks[blockIndex];
                if (!block.implicit || !block.programNodes.empty() || !block.programParts.empty()) continue;
                std::size_t owner = none;
                bool local = true;
                for (const auto entry : block.entries) {
                    const auto& at = system->entries[entry];
                    if (!at.implicit) { local = false; break; }
                    const auto node = ownerOf[at.state];
                    if (owner == none) owner = node;
                    if (node != owner) { local = false; break; }
                    for (const auto reader : readers[at.state]) if (reader != owner) local = false;
                }
                // Relationships' Updates read states too (plan.algebraicRelationships): a block they read is not one node's.
                if (local && owner != none && plan.algebraicRelationships.empty()) system->nodeLocalBlocks[owner].push_back(blockIndex);
            }
        }
    }
    return system;
}

void constraintRowDerivatives(const ExecutionPlan& plan, const InstantSystem& system, const InstantBlock& block, const StateValues& states,
                              double time, const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules,
                              ProviderEvaluator* providers, std::vector<RowDerivative>& out, const std::vector<double>* latches) {
    // Under event location, the parts' conditions read the latches, as the residual does (InstantSystem::latchedResidualNodes).
    const bool latched = latches && system.latchedResidualNodes;
    const auto& residualNodes = *(latched ? system.latchedResidualNodes : system.residualNodes);
    const auto& derivatives = latched ? block.latchedDerivatives : block.derivatives;
    // Each residual node's parts' symbols at this point, as evaluateContributionTasks binds them, once.
    std::vector<std::vector<std::vector<double>>> symbols(system.residualNodes ? system.residualNodes->size() : 0);
    std::vector<NodeParameterValues> parameters(symbols.size());
    std::vector<unsigned char> ready(symbols.size(), 0);
    const auto prepare = [&](std::size_t residualNode) {
        if (ready[residualNode]) return;
        ready[residualNode] = 1;
        const auto& node = residualNodes[residualNode];
        parameters[residualNode] = resolveParameterValues(node, liveParameterValues, activeSchedules, time);
        auto& values = symbols[residualNode];
        values.resize(node.contributions.size());
        for (std::size_t task = 0; task < node.contributions.size(); ++task) {
            const auto& part = node.contributions[task];
            values[task].resize(part.bindings.size());
            for (const auto slot : part.latchSlots) values[task].push_back(latches->at(slot));
            for (std::size_t binding = 0; binding < part.bindings.size(); ++binding) {
                const auto& compiled = part.bindings[binding];
                if (compiled.source == BindingSource::parameter) values[task][binding] = parameters[residualNode].at(task).at(compiled.parameterIndex);
                else if (compiled.source == BindingSource::localState) values[task][binding] = states.at(node.stateIndexes.at(compiled.valueIndex));
                else if (compiled.source == BindingSource::simulationTime) values[task][binding] = time;
                else values[task][binding] = states.at(compiled.valueIndex);
            }
        }
    };
    for (const auto& derivative : derivatives) {
        prepare(derivative.residualNode);
        const double value = evaluateExpressionProgram(derivative.expression, derivative.program, symbols[derivative.residualNode][derivative.task]);
        out.push_back({derivative.row, derivative.state, derivative.negate ? -value : value});
    }
    // A program's part: central differences of its value alone by each state it binds (the time left out: such a row's time derivative is
    // not exact).
    if (!block.programParts.empty()) {
        std::vector<double> rowOfState(states.size(), -1.0);
        for (std::size_t row = 0; row < block.rows.size(); ++row) {
            const auto& equation = system.entries[block.rows[row]];
            if (equation.implicit) rowOfState[equation.state] = static_cast<double>(row);
        }
        StateValues moved = states;
        std::vector<EvaluatedContribution> evaluated;
        std::vector<std::vector<double>> scratch;
        StateValues local;
        const double relative = std::cbrt(std::numeric_limits<double>::epsilon());
        for (const auto& [residualNode, task] : block.programParts) {
            prepare(residualNode);
            const auto& node = (*system.residualNodes)[residualNode];
            const auto& part = node.contributions[task];
            const auto row = static_cast<std::size_t>(rowOfState[node.stateIndexes.at(part.outputStateIndex)]);
            const auto valueAt = [&]() {
                local.resize(node.stateIndexes.size());
                for (std::size_t index = 0; index < local.size(); ++index) local[index] = moved.at(node.stateIndexes[index]);
                evaluateContributionTasksInto(node, local, moved, parameters[residualNode], time, 0, providers, nullptr, nullptr, nullptr, evaluated, scratch);
                return evaluated.at(task).value;
            };
            std::vector<std::size_t> bound;
            for (const auto& binding : part.bindings) {
                const auto state = boundState(node, binding);
                if (state != none && std::find(bound.begin(), bound.end(), state) == bound.end()) bound.push_back(state);
            }
            std::sort(bound.begin(), bound.end());
            for (const auto state : bound) {
                const double value = states.at(state);
                const double step = relative * std::max(std::abs(value), 1.0);
                moved[state] = value + step;
                const double plus = valueAt();
                moved[state] = value - step;
                const double minus = valueAt();
                moved[state] = value;
                out.push_back({row, state, (plus - minus) / ((value + step) - (value - step))});
            }
        }
    }
    // A node program's parts: their derivatives by each state the program binds (nodeDerivativesAt: its own, or differences).
    if (!block.programNodes.empty()) {
        if (!providers) throw std::runtime_error("A node program requires an initialized provider runtime.");
        std::vector<std::size_t> rowOfState(states.size(), none);
        for (std::size_t row = 0; row < block.rows.size(); ++row) {
            const auto& equation = system.entries[block.rows[row]];
            if (equation.implicit) rowOfState[equation.state] = row;
        }
        for (const auto planNode : block.programNodes) {
            const auto& node = plan.nodes[planNode];
            const auto& task = *node.nodeProvider;
            StateValues local(node.stateIndexes.size());
            for (std::size_t index = 0; index < local.size(); ++index) local[index] = states.at(node.stateIndexes[index]);
            const auto inputs = programInputs(task.bindings, local, states, resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
            std::vector<double> entries;
            nodeDerivativesAt(node, inputs, time, *providers, entries);
            const auto columns = task.bindings.size();
            for (const auto output : system.residualOutputs[system.residualNodeOf[planNode]]) {
                const auto row = rowOfState[node.stateIndexes.at(task.outputs[output].stateIndex)];
                if (row == none) continue;
                for (std::size_t binding = 0; binding < columns; ++binding) {
                    if (!outputReads(task.outputs[output], task.bindings[binding])) continue;
                    const auto state = boundState(node, task.bindings[binding]);
                    if (state == none) continue;
                    out.push_back({row, state, entries.at(output * columns + binding)});
                }
            }
        }
    }
    // An explicit output's row, y - h(inputs): 1 by its own value, less h's derivatives by each state it reads.
    for (std::size_t row = 0; row < block.rows.size(); ++row) {
        const auto& equation = system.entries[block.rows[row]];
        if (equation.implicit) continue;
        out.push_back({row, equation.state, 1.0});
        if (!providers) throw std::runtime_error("A node program requires an initialized provider runtime.");
        const auto& node = plan.nodes[equation.node];
        const auto& task = *node.nodeProvider;
        StateValues local(node.stateIndexes.size());
        for (std::size_t index = 0; index < local.size(); ++index) local[index] = states.at(node.stateIndexes[index]);
        const auto inputs = programInputs(task.bindings, local, states, resolveTaskParameterValues(task.parameters, liveParameterValues, activeSchedules, time), time);
        std::vector<double> entries;
        nodeDerivativesAt(node, inputs, time, *providers, entries);
        const auto columns = task.bindings.size();
        for (std::size_t binding = 0; binding < columns; ++binding) {
            if (!outputReads(task.outputs[equation.output], task.bindings[binding])) continue;
            const auto state = boundState(node, task.bindings[binding]);
            if (state == none) continue;
            // Every one, zero or not, so the matrix's pattern is the same at every point.
            out.push_back({row, state, -entries.at(equation.output * columns + binding)});
        }
    }
}


StateValues instantValuesAtStart(const ExecutionPlan& plan, StateValues states, const EntityValues& liveParameterValues, double time,
                                ProviderEvaluator* providerEvaluator) {
    if (!plan.instantSystem) {
        if (!plan.stageValueNodes.empty() && providerEvaluator) applyStageValues(plan, states, liveParameterValues, {}, time, providerEvaluator);
        return states;
    }
    const auto fresh = freshInstantSystem(*plan.instantSystem);
    InstantSolver(plan, *fresh, states, liveParameterValues, {}, time, providerEvaluator).solveAll(InstantSolve::start);
    return states;
}

bool solveConstraintSystem(std::size_t n, const std::vector<RowDerivative>& entries, std::vector<double>& rhs, std::size_t columns) {
    InstantKept factors;
    if (!factorEntries(n, entries, factors)) return false;
    std::vector<double> values(n);
    for (std::size_t column = 0; column < columns; ++column) {
        for (std::size_t row = 0; row < n; ++row) values[row] = rhs[row * columns + column];
        solveWith(factors, values);
        for (std::size_t row = 0; row < n; ++row) rhs[row * columns + column] = values[row];
    }
    return true;
}

std::vector<std::pair<std::string, MessageArguments>> largeConstraintBlocks(const ExecutionPlan& plan, std::size_t above) {
    std::vector<std::pair<std::string, MessageArguments>> found;
    if (!plan.instantSystem || !plan.instantSystem->implicit) return found;
    const auto& system = *plan.instantSystem;
    for (const auto& block : system.blocks) {
        if (!block.implicit || block.rows.size() <= above) continue;
        std::vector<std::size_t> states;
        for (const auto entry : block.entries) states.push_back(system.entries[entry].state);
        auto arguments = stateListArguments(plan, states);
        arguments.number("count", static_cast<double>(block.rows.size()));
        found.emplace_back(stateListText(plan, states) + " are solved together as one system of " + std::to_string(block.rows.size()) +
            " equations at every stage; this is the run's largest cost.", std::move(arguments));
    }
    return found;
}

std::shared_ptr<InstantSystem> freshInstantSystem(const InstantSystem& system) {
    auto fresh = std::make_shared<InstantSystem>(system);
    fresh->kept.assign(system.blocks.size(), InstantKept{});
    fresh->statistics = {};
    fresh->nodeStatistics.assign(system.nodeStatistics.size(), InstantStatistics{});
    return fresh;
}

void applyInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                        InstantSolve kind, const std::vector<double>* latches) {
    if (!plan.instantSystem) {
        applyStageValues(plan, states, liveParameterValues, activeSchedules, time, providerEvaluator);
        return;
    }
    InstantSolver(plan, *plan.instantSystem, states, liveParameterValues, activeSchedules, time, providerEvaluator, latches).solveAll(kind);
}

bool massMatrixEligible(const InstantSystem& system) {
    if (!system.implicit) return false;
    for (const auto& block : system.blocks) {
        if (!block.newton) continue;
        if (!block.implicit) return false;
        for (const auto entry : block.entries) if (!system.entries[entry].implicit) return false;
    }
    return true;
}

void evaluateInstantResiduals(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                              const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                              const std::vector<double>* latches, std::vector<double>& residuals) {
    InstantSolver(plan, *plan.instantSystem, states, liveParameterValues, activeSchedules, time, providerEvaluator, latches).residualsAll(residuals);
}

void solveNodeBlocks(const ExecutionPlan& plan, std::size_t planNode, StateValues& localStates, const StateValues& snapshot,
                     const EntityValues& liveParameterValues, const std::vector<ParameterSchedule>& activeSchedules, double time,
                     ProviderEvaluator* providerEvaluator) {
    if (!plan.instantSystem || planNode >= plan.instantSystem->nodeLocalBlocks.size()) return;
    auto& system = *plan.instantSystem;
    const auto& blocks = system.nodeLocalBlocks[planNode];
    if (blocks.empty()) return;
    const auto& node = plan.nodes[planNode];
    StateValues states = snapshot;
    for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) states[node.stateIndexes[local]] = localStates[local];
    InstantSolver solver(plan, system, states, liveParameterValues, activeSchedules, time, providerEvaluator, nullptr, &system.nodeStatistics[planNode]);
    for (const auto block : blocks) solver.solveOne(block, InstantSolve::stage);
    for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) localStates[local] = states[node.stateIndexes[local]];
}

void acceptInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                         InstantSolve kind, bool solve, const std::vector<double>* latches) {
    if (!plan.instantSystem) {
        if (solve) applyStageValues(plan, states, liveParameterValues, activeSchedules, time, providerEvaluator);
        return;
    }
    InstantSolver solver(plan, *plan.instantSystem, states, liveParameterValues, activeSchedules, time, providerEvaluator, latches);
    if (solve) solver.solveAll(kind);
    solver.keepAll();
}

bool solveBlockDerivatives(std::size_t size, const std::vector<double>& within, std::vector<double>& direct, std::size_t columns) {
    const auto m = size;
    std::vector<double> matrix(m * m, 0.0);
    for (std::size_t row = 0; row < m; ++row) {
        for (std::size_t column = 0; column < m; ++column) matrix[row * m + column] = (row == column ? 1.0 : 0.0) - within[row * m + column];
    }
    InstantKept factors;
    if (!factorInto(matrix, m, factors)) return false;
    std::vector<double> values(m);
    for (std::size_t column = 0; column < columns; ++column) {
        for (std::size_t row = 0; row < m; ++row) values[row] = direct[row * columns + column];
        solveWith(factors, values);
        for (std::size_t row = 0; row < m; ++row) direct[row * columns + column] = values[row];
    }
    return true;
}

std::vector<std::string> instantBlockNameList(const ExecutionPlan& plan, const InstantBlock& block) {
    std::vector<std::string> names;
    for (const auto node : block.nodes) {
        const auto name = "'" + nodeName(*plan.nodes[node].nodeProvider) + "'";
        if (std::find(names.begin(), names.end(), name) == names.end()) names.push_back(name);
    }
    return names;
}

std::string instantBlockNames(const ExecutionPlan& plan, const InstantBlock& block) {
    const auto names = instantBlockNameList(plan, block);
    if (names.size() <= 3) return joinedNames(names);
    std::string joined = names[0] + ", " + names[1] + ", " + names[2];
    const auto more = names.size() - 3;
    return joined + " and " + std::to_string(more) + (more == 1 ? " other" : " others");
}

}
