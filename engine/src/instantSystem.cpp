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

// Solves one plan's instant system at one point.
class InstantSolver {
public:
    InstantSolver(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                  const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator& providers)
        : plan_(plan), system_(*plan.instantSystem), states_(states), live_(liveParameterValues), schedules_(activeSchedules), time_(time),
          providers_(providers) {}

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

    // Each Newton block's values and factorised Jacobian kept at the point `states_` holds.
    void keepAll() {
        finalResidual_.resize(system_.blocks.size());
        for (std::size_t block = 0; block < system_.blocks.size(); ++block) {
            const auto& compiled = system_.blocks[block];
            if (!compiled.newton) continue;
            auto& kept = system_.kept[block];
            kept.guess.resize(compiled.tears.size());
            for (std::size_t tear = 0; tear < compiled.tears.size(); ++tear) kept.guess[tear] = states_.at(system_.entries[compiled.tears[tear]].state);
            // The residual the solve ended with, or (a point kept without solving: a start continued, a checkpoint) the residual there.
            if (finalResidual_[block].size() == compiled.tears.size()) {
                kept.residual = std::move(finalResidual_[block]);
            } else {
                kept.residual.assign(compiled.tears.size(), 0.0);
                residual(compiled, kept.guess, kept.residual);
                --system_.statistics.iterations;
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
    ProviderEvaluator& providers_;
    // Per block, the residual its solve here ended with, for keepAll.
    std::vector<std::vector<double>> finalResidual_;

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
        const auto outputs = providers_.evaluateNode(task, inputsOf(at.node), time_, 0);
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

    // r = y - h(y) over the tears, `y` written into their states and the inner entries evaluated in order.
    void residual(const InstantBlock& block, const std::vector<double>& y, std::vector<double>& r) {
        for (std::size_t tear = 0; tear < block.tears.size(); ++tear) states_.at(system_.entries[block.tears[tear]].state) = y[tear];
        for (const auto entry : block.inner) evaluateEntry(entry);
        for (std::size_t tear = 0; tear < block.tears.size(); ++tear) r[tear] = y[tear] - valueOf(block.tears[tear]);
        ++system_.statistics.iterations;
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
        for (const auto index : block.nodes) nodeDerivativesAt(plan_.nodes[index], inputsOf(index), time_, providers_, derivatives[index]);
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
        if (!factorInto(jacobianAt(block), block.tears.size(), kept)) throwSingular(block);
    }

    // The block's nodes as a message's list (messageArguments.hpp): the first three names, and how many there are in all.
    MessageArguments nodeArguments(const InstantBlock& block) const {
        const auto names = instantBlockNameList(plan_, block);
        MessageArguments arguments;
        for (std::size_t index = 0; index < names.size() && index < 3; ++index) arguments.text("nodes", names[index]);
        return arguments.number("nodesCount", static_cast<double>(names.size()));
    }

    [[noreturn]] void throwSingular(const InstantBlock& block) const {
        const auto names = instantBlockNames(plan_, block);
        std::ostringstream message;
        message << std::setprecision(6) << "The outputs of " << names << " pass each other's values straight through, so nothing decides them (at t = "
                << time_ << " s). Put a gain, a state or another FMU in the loop, or run one of them in Co-Simulation.";
        throw CodedError("modelExchangeLoopSingular", message.str(),
            nodeArguments(block).number("time", time_));
    }

    [[noreturn]] void throwNotConverged(const InstantBlock& block, const std::vector<double>& r, std::size_t tries) const {
        std::size_t worst = 0;
        for (std::size_t tear = 1; tear < r.size(); ++tear) if (std::abs(r[tear]) > std::abs(r[worst])) worst = tear;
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
        const auto limit = kind == InstantSolve::jump ? std::max(system_.settings.jumpIterationLimit, system_.settings.iterationLimit)
                                                      : system_.settings.iterationLimit;
        ++system_.statistics.solves;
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
            ++system_.statistics.refreshed;
        };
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
            if (!small && tries >= limit) throwNotConverged(block, r, tries);
            if (kind == InstantSolve::jump && !small) {
                // A backtracking line search on the residual's norm, from a start or after a jump.
                const double before = normOf(block, r, y);
                std::vector<double> trial(n);
                for (double step = 1.0;; step *= 0.5) {
                    for (std::size_t tear = 0; tear < n; ++tear) next[tear] = y[tear] + step * correction[tear];
                    residual(block, next, trial);
                    ++tries;
                    if (normOf(block, trial, next) <= (1.0 - 1e-4 * step) * before || step <= 1.0 / 1024.0 || tries >= limit) break;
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
                if (refreshed || normOf(block, r, y) <= threshold()) return done();
                if (tries >= limit) throwNotConverged(block, r, tries);
                refresh();
                previous = std::numeric_limits<double>::infinity();
                continue;
            }
            previous = size;
        }
    }
};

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
    if (system->entries.empty()) return nullptr;
    // State order: the order every choice below is made in.
    std::stable_sort(system->entries.begin(), system->entries.end(), [](const auto& a, const auto& b) { return a.state < b.state; });
    const auto count = system->entries.size();
    for (std::size_t entry = 0; entry < count; ++entry) {
        if (system->entries[entry].state < system->entryOfState.size()) system->entryOfState[system->entries[entry].state] = entry;
    }
    // Incidence: an entry reads another where its output depends on an input bound to the other's state.
    system->reads.resize(count);
    for (std::size_t entry = 0; entry < count; ++entry) {
        const auto& at = system->entries[entry];
        const auto& node = plan.nodes[at.node];
        const auto& task = *node.nodeProvider;
        for (const auto& binding : task.bindings) {
            if (!outputReads(task.outputs[at.output], binding)) continue;
            const auto state = boundState(node, binding);
            if (state == none || state >= system->entryOfState.size() || system->entryOfState[state] == none) continue;
            system->reads[entry].push_back(system->entryOfState[state]);
        }
        auto& reads = system->reads[entry];
        std::sort(reads.begin(), reads.end());
        reads.erase(std::unique(reads.begin(), reads.end()), reads.end());
    }
    // Matching: an explicit output is its own unknown.
    std::vector<std::vector<std::size_t>> candidates(count);
    for (std::size_t entry = 0; entry < count; ++entry) candidates[entry] = {entry};
    system->matching = maximumMatching(candidates, count);
    // Blocks, in dependency order.
    for (auto& component : stronglyConnectedComponents(system->reads)) {
        InstantBlock block;
        block.entries = std::move(component);
        const auto first = block.entries.front();
        const auto& firstReads = system->reads[first];
        block.newton = block.entries.size() > 1 || std::binary_search(firstReads.begin(), firstReads.end(), first);
        for (const auto entry : block.entries) {
            const auto node = system->entries[entry].node;
            if (std::find(block.nodes.begin(), block.nodes.end(), node) == block.nodes.end()) block.nodes.push_back(node);
        }
        if (block.newton) {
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
    return system;
}

std::shared_ptr<InstantSystem> freshInstantSystem(const InstantSystem& system) {
    auto fresh = std::make_shared<InstantSystem>(system);
    fresh->kept.assign(system.blocks.size(), InstantKept{});
    fresh->statistics = {};
    return fresh;
}

void applyInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                        const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                        InstantSolve kind) {
    if (!plan.instantSystem) {
        applyStageValues(plan, states, liveParameterValues, activeSchedules, time, providerEvaluator);
        return;
    }
    if (!providerEvaluator) throw std::runtime_error("A node program requires an initialized provider runtime.");
    InstantSolver(plan, states, liveParameterValues, activeSchedules, time, *providerEvaluator).solveAll(kind);
}

void acceptInstantSystem(const ExecutionPlan& plan, StateValues& states, const EntityValues& liveParameterValues,
                         const std::vector<ParameterSchedule>& activeSchedules, double time, ProviderEvaluator* providerEvaluator,
                         InstantSolve kind, bool solve) {
    if (!plan.instantSystem) {
        if (solve) applyStageValues(plan, states, liveParameterValues, activeSchedules, time, providerEvaluator);
        return;
    }
    if (!providerEvaluator) throw std::runtime_error("A node program requires an initialized provider runtime.");
    InstantSolver solver(plan, states, liveParameterValues, activeSchedules, time, *providerEvaluator);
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
