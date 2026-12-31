/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "jacobianAssembly.hpp"

#include "instantSystem.hpp"

#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>

namespace konjugate {

namespace {

using Expression = CompiledExpression;
using Operation = ExpressionOperation;

Expression literal(double value) {
    Expression expression;
    expression.operation = Operation::literal;
    expression.literal = value;
    return expression;
}

Expression node(Operation operation, std::vector<Expression> arguments) {
    Expression expression;
    expression.operation = operation;
    expression.arguments = std::move(arguments);
    return expression;
}

bool isOne(const Expression& expression) { return expression.operation == Operation::literal && expression.literal == 1.0; }

// The sum of the terms that are not zero: none is zero, one is itself.
std::optional<Expression> sum(std::vector<std::optional<Expression>> terms) {
    std::vector<Expression> kept;
    for (auto& term : terms) if (term) kept.push_back(std::move(*term));
    if (kept.empty()) return std::nullopt;
    if (kept.size() == 1) return std::move(kept.front());
    return node(Operation::add, std::move(kept));
}

// factors times a derivative, the derivative last and not written when it is 1.
Expression times(std::vector<Expression> factors, const Expression& derivative) {
    if (!isOne(derivative)) factors.push_back(derivative);
    if (factors.empty()) return literal(1.0);
    if (factors.size() == 1) return std::move(factors.front());
    return node(Operation::multiply, std::move(factors));
}

Expression orZero(const std::optional<Expression>& expression) { return expression ? *expression : literal(0.0); }

}

std::optional<CompiledExpression> differentiateExpression(const CompiledExpression& expression, std::size_t symbolIndex) {
    const auto& arguments = expression.arguments;
    const auto derive = [&](std::size_t index) { return differentiateExpression(arguments.at(index), symbolIndex); };
    switch (expression.operation) {
        case Operation::literal: return std::nullopt;
        case Operation::symbol: return expression.symbolIndex == symbolIndex ? std::optional<Expression>(literal(1.0)) : std::nullopt;
        case Operation::add: {
            std::vector<std::optional<Expression>> terms;
            for (std::size_t index = 0; index < arguments.size(); ++index) terms.push_back(derive(index));
            return sum(std::move(terms));
        }
        case Operation::multiply: {
            // The product rule: each factor's derivative in its place among the others.
            std::vector<std::optional<Expression>> terms;
            for (std::size_t index = 0; index < arguments.size(); ++index) {
                const auto derivative = derive(index);
                if (!derivative) { terms.push_back(std::nullopt); continue; }
                std::vector<Expression> factors;
                for (std::size_t other = 0; other < arguments.size(); ++other) {
                    if (other == index) { if (!isOne(*derivative)) factors.push_back(*derivative); }
                    else factors.push_back(arguments[other]);
                }
                terms.push_back(factors.empty() ? literal(1.0) : factors.size() == 1 ? factors.front() : node(Operation::multiply, std::move(factors)));
            }
            return sum(std::move(terms));
        }
        case Operation::negate: {
            const auto derivative = derive(0);
            if (!derivative) return std::nullopt;
            return node(Operation::negate, {*derivative});
        }
        case Operation::divide: {
            // u' / v - u v' / (v v)
            const auto& u = arguments.at(0);
            const auto& v = arguments.at(1);
            const auto du = derive(0);
            const auto dv = derive(1);
            std::optional<Expression> first, second;
            if (du) first = node(Operation::divide, {*du, v});
            if (dv) second = node(Operation::negate, {node(Operation::divide, {times({u}, *dv), node(Operation::multiply, {v, v})})});
            return sum({first, second});
        }
        case Operation::power: {
            const auto& u = arguments.at(0);
            const auto& v = arguments.at(1);
            const auto du = derive(0);
            const auto dv = derive(1);
            std::optional<Expression> first, second;
            if (du) {
                // A constant exponent c: c u^(c - 1) u'; any other: v u^(v - 1) u'.
                const auto lowered = v.operation == Operation::literal ? literal(v.literal - 1.0) : node(Operation::add, {v, literal(-1.0)});
                first = times({v, node(Operation::power, {u, lowered})}, *du);
            }
            if (dv) second = times({expression, node(Operation::logarithm, {u})}, *dv);
            return sum({first, second});
        }
        case Operation::squareRoot: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return node(Operation::divide, {*du, node(Operation::multiply, {literal(2.0), expression})});
        }
        case Operation::absolute: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto sign = node(Operation::conditional, {node(Operation::less, {arguments.at(0), literal(0.0)}), literal(-1.0), literal(1.0), literal(1.0)});
            return times({sign}, *du);
        }
        case Operation::exponential: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return times({expression}, *du);
        }
        case Operation::logarithm: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return node(Operation::divide, {*du, arguments.at(0)});
        }
        case Operation::sine: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return times({node(Operation::cosine, {arguments.at(0)})}, *du);
        }
        case Operation::cosine: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return node(Operation::negate, {times({node(Operation::sine, {arguments.at(0)})}, *du)});
        }
        case Operation::tangent: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto cosine = node(Operation::cosine, {arguments.at(0)});
            return node(Operation::divide, {*du, node(Operation::multiply, {cosine, cosine})});
        }
        case Operation::arcsine:
        case Operation::arccosine: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto& u = arguments.at(0);
            const auto root = node(Operation::squareRoot, {node(Operation::add, {literal(1.0), node(Operation::negate, {node(Operation::multiply, {u, u})})})});
            const auto derivative = node(Operation::divide, {*du, root});
            return expression.operation == Operation::arcsine ? derivative : node(Operation::negate, {derivative});
        }
        case Operation::arctangent: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto& u = arguments.at(0);
            return node(Operation::divide, {*du, node(Operation::add, {literal(1.0), node(Operation::multiply, {u, u})})});
        }
        case Operation::arctangent2: {
            // atan2(y, x): (x y' - y x') / (x x + y y)
            const auto& y = arguments.at(0);
            const auto& x = arguments.at(1);
            const auto dy = derive(0);
            const auto dx = derive(1);
            std::optional<Expression> first, second;
            if (dy) first = times({x}, *dy);
            if (dx) second = node(Operation::negate, {times({y}, *dx)});
            const auto numerator = sum({first, second});
            if (!numerator) return std::nullopt;
            return node(Operation::divide, {*numerator, node(Operation::add, {node(Operation::multiply, {x, x}), node(Operation::multiply, {y, y})})});
        }
        case Operation::hyperbolicTangent: {
            const auto du = derive(0);
            if (!du) return std::nullopt;
            return times({node(Operation::add, {literal(1.0), node(Operation::negate, {node(Operation::multiply, {expression, expression})})})}, *du);
        }
        case Operation::hyperbolicSine:
        case Operation::hyperbolicCosine: {
            // sinh' = cosh, cosh' = sinh
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto other = expression.operation == Operation::hyperbolicSine ? Operation::hyperbolicCosine : Operation::hyperbolicSine;
            return times({node(other, {arguments.at(0)})}, *du);
        }
        case Operation::inverseHyperbolicSine:
        case Operation::inverseHyperbolicCosine: {
            // arsinh' = 1 / sqrt(u u + 1), arcosh' = 1 / sqrt(u u - 1)
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto& u = arguments.at(0);
            const auto shift = literal(expression.operation == Operation::inverseHyperbolicSine ? 1.0 : -1.0);
            return node(Operation::divide, {*du, node(Operation::squareRoot, {node(Operation::add, {node(Operation::multiply, {u, u}), shift})})});
        }
        case Operation::inverseHyperbolicTangent: {
            // artanh' = 1 / (1 - u u)
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto& u = arguments.at(0);
            return node(Operation::divide, {*du, node(Operation::add, {literal(1.0), node(Operation::negate, {node(Operation::multiply, {u, u})})})});
        }
        case Operation::sign:
        case Operation::floor:
        case Operation::ceiling:
            // Flat between its jumps.
            return std::nullopt;
        case Operation::errorFunction: {
            // erf' = 2 / sqrt(pi) exp(-u u)
            const auto du = derive(0);
            if (!du) return std::nullopt;
            const auto& u = arguments.at(0);
            return times({literal(1.1283791670955126), node(Operation::exponential, {node(Operation::negate, {node(Operation::multiply, {u, u})})})}, *du);
        }
        case Operation::minimum:
        case Operation::maximum: {
            // min(a, b) is b when b < a, else a; max(a, b) is b when a < b, else a: the derivative of the side taken.
            const auto da = derive(0);
            const auto db = derive(1);
            if (!da && !db) return std::nullopt;
            const auto& a = arguments.at(0);
            const auto& b = arguments.at(1);
            const auto takesB = expression.operation == Operation::minimum ? node(Operation::less, {b, a}) : node(Operation::less, {a, b});
            return node(Operation::conditional, {takesB, orZero(db), literal(1.0), orZero(da)});
        }
        case Operation::conditional: {
            // The derivative of the branch that holds, the conditions as they are.
            std::vector<Expression> branches;
            bool any = false;
            for (std::size_t index = 0; index + 1 < arguments.size(); index += 2) {
                const auto derivative = derive(index + 1);
                any = any || derivative.has_value();
                branches.push_back(arguments[index]);
                branches.push_back(orZero(derivative));
            }
            if (!any) return std::nullopt;
            return node(Operation::conditional, std::move(branches));
        }
        case Operation::less:
        case Operation::lessEqual:
        case Operation::greater:
        case Operation::greaterEqual:
        case Operation::equal:
        case Operation::notEqual:
        case Operation::logicalAnd:
        case Operation::logicalOr:
        case Operation::logicalNot:
            return std::nullopt;
    }
    throw std::runtime_error("An expression could not be differentiated.");
}

namespace {

// The plan's index of the state a binding reads, or none for a parameter or the time.
std::size_t boundState(const NodeExecutionPlan& node, const CompiledBinding& binding) {
    if (binding.source == BindingSource::localState) return node.stateIndexes.at(binding.valueIndex);
    if (binding.source == BindingSource::synchronizationSnapshot) return binding.valueIndex;
    return std::numeric_limits<std::size_t>::max();
}

}

JacobianPlan compileJacobianPlan(const ExecutionPlan& plan, const WholeModelPlan& whole, const integrators::StiffSystem& system,
                                 const ProviderEvaluator* providers) {
    JacobianPlan result;
    const std::size_t count = system.integratedStates.size();
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    std::vector<std::size_t> position(plan.initialStates.size(), none);
    for (std::size_t index = 0; index < count; ++index) position[system.integratedStates[index]] = index;
    result.exactColumn.assign(count, 1);
    result.positionOf = position;
    bool opaque = false;
    // A node with events' output (an FMU in Model Exchange) is narrowed to the inputs it declares it depends on, as stageReads narrows it.
    const auto declaredOf = [&](const NodeExecutionPlan& node, const NodeProviderTask& provider, const std::string& key) -> std::optional<std::vector<std::string>> {
        if (!providers || (provider.programVersion != 2 && !provider.withEvents)) return std::nullopt;
        return providers->programOutputDependencies(node.nodeId, key);
    };
    const auto declares = [](const std::optional<std::vector<std::string>>& declared, const std::string& symbol) {
        return !declared || std::find(declared->begin(), declared->end(), symbol) != declared->end();
    };
    const auto nodeSupplies = [&](const NodeExecutionPlan& node) {
        return providers && node.nodeProvider && node.nodeProvider->withEvents && providers->nodeSuppliesJacobian(node.nodeId);
    };
    // A ring of them (docs/proposals/algebraicConstraints.md, stage 1): the instant system's blocks in their order, each block's chains
    // sharing the columns its members read outside it, exact when every member's node gives its derivatives and every chain it reads
    // outside it is exact; a Newton block's chains then solved together (StageValueBlockSolve).
    bool implicitTimeInexact = false;
    // The mass-matrix form: algebraic states are positions of their own, their rows their residuals' derivatives (below), no chain.
    const bool massMatrix = !system.algebraic.empty();
    std::vector<std::size_t> inexactAlgebraicBlocks;
    if (plan.instantSystem) {
        result.chainOfState.assign(plan.initialStates.size(), none);
        const auto& instant = *plan.instantSystem;
        for (std::size_t blockIndex = 0; blockIndex < instant.blocks.size(); ++blockIndex) {
            const auto& block = instant.blocks[blockIndex];
            const auto firstChain = result.chains.size();
            if (massMatrix && block.implicit) {
                bool exact = block.programParts.empty() && block.programNodes.empty();
                for (const auto& derivative : block.derivatives) {
                    if (derivative.state != none && position[derivative.state] == none) exact = false;
                }
                if (!block.exactTime || !exact) implicitTimeInexact = true;
                if (!exact) {
                    inexactAlgebraicBlocks.push_back(blockIndex);
                    continue;
                }
                JacobianPlan::AlgebraicRows rows;
                rows.block = blockIndex;
                result.algebraicRows.push_back(std::move(rows));
                continue;
            }
            const auto memberOf = [&](std::size_t state) {
                if (state == none || state >= instant.entryOfState.size() || instant.entryOfState[state] == none) return none;
                const auto found = std::find(block.entries.begin(), block.entries.end(), instant.entryOfState[state]);
                return found == block.entries.end() ? none : static_cast<std::size_t>(found - block.entries.begin());
            };
            // A block with algebraic states (stage 2): its chains share the columns its rows read outside it, exact when every part is an
            // equation, it holds no node with events, and every chain it reads is exact; then solved by the implicit function theorem.
            if (block.implicit) {
                std::vector<std::size_t> columns;
                bool exact = block.programParts.empty();
                const auto readOutside = [&](std::size_t state) {
                    if (state == none || memberOf(state) != none) return;
                    if (position[state] != none) {
                        columns.push_back(position[state]);
                    } else if (result.chainOfState[state] != none) {
                        const auto& read = result.chains[result.chainOfState[state]];
                        columns.insert(columns.end(), read.columns.begin(), read.columns.end());
                        exact = exact && read.exact;
                    }
                };
                for (const auto& derivative : block.derivatives) readOutside(derivative.state);
                for (const auto& [residualNode, task] : block.programParts) {
                    const auto& node = (*instant.residualNodes)[residualNode];
                    for (const auto& binding : node.contributions[task].bindings) readOutside(boundState(node, binding));
                }
                // A node program's parts: what it binds, its derivatives by them not exact.
                if (!block.programNodes.empty()) exact = false;
                for (const auto planNode : block.programNodes) {
                    const auto& node = plan.nodes[planNode];
                    for (const auto& binding : node.nodeProvider->bindings) readOutside(boundState(node, binding));
                }
                for (const auto entry : block.entries) {
                    const auto& at = instant.entries[entry];
                    if (at.implicit) continue;
                    exact = false;
                    const auto& node = plan.nodes[at.node];
                    const auto& provider = *node.nodeProvider;
                    const auto declared = declaredOf(node, provider, provider.outputs[at.output].key);
                    for (const auto& binding : provider.bindings) if (declares(declared, binding.symbol)) readOutside(boundState(node, binding));
                }
                std::sort(columns.begin(), columns.end());
                columns.erase(std::unique(columns.begin(), columns.end()), columns.end());
                for (const auto entry : block.entries) {
                    const auto& at = instant.entries[entry];
                    StageValueChain chain;
                    chain.state = at.state;
                    chain.node = at.node;
                    chain.output = at.output;
                    chain.columns = columns;
                    chain.exact = exact;
                    result.chainOfState[chain.state] = result.chains.size();
                    result.chains.push_back(std::move(chain));
                }
                // The stiff methods' df/dt takes f_z z_t only through an exact block's chains (its time column): a block not exact (a program
                // part, a node with events) or whose rows read the time inexactly leaves it to differences of the whole.
                if (!exact || !block.exactTime) implicitTimeInexact = true;
                if (!exact) continue;
                StageValueBlockSolve solve;
                solve.firstChain = firstChain;
                solve.size = block.entries.size();
                solve.afterLink = result.links.size();
                solve.implicit = true;
                solve.block = blockIndex;
                result.blockSolves.push_back(std::move(solve));
                continue;
            }
            std::vector<std::size_t> columns;
            bool exact = true;
            for (const auto entry : block.entries) {
                const auto& at = instant.entries[entry];
                const auto& node = plan.nodes[at.node];
                const auto& provider = *node.nodeProvider;
                exact = exact && nodeSupplies(node);
                const auto declared = declaredOf(node, provider, provider.outputs[at.output].key);
                for (const auto& binding : provider.bindings) {
                    if (!declares(declared, binding.symbol)) continue;
                    const auto state = boundState(node, binding);
                    if (state == none || memberOf(state) != none) continue;
                    if (position[state] != none) {
                        columns.push_back(position[state]);
                    } else if (result.chainOfState[state] != none) {
                        const auto& read = result.chains[result.chainOfState[state]];
                        columns.insert(columns.end(), read.columns.begin(), read.columns.end());
                        exact = exact && read.exact;
                    }
                }
            }
            std::sort(columns.begin(), columns.end());
            columns.erase(std::unique(columns.begin(), columns.end()), columns.end());
            for (const auto entry : block.entries) {
                const auto& at = instant.entries[entry];
                StageValueChain chain;
                chain.state = at.state;
                chain.node = at.node;
                chain.output = at.output;
                chain.columns = columns;
                chain.exact = exact;
                result.chainOfState[chain.state] = result.chains.size();
                result.chains.push_back(std::move(chain));
            }
            if (!exact) continue;
            const auto at = [&](std::size_t column) {
                return static_cast<std::size_t>(std::lower_bound(columns.begin(), columns.end(), column) - columns.begin());
            };
            StageValueBlockSolve solve;
            solve.firstChain = firstChain;
            solve.size = block.entries.size();
            for (std::size_t row = 0; row < block.entries.size(); ++row) {
                const auto& entry = instant.entries[block.entries[row]];
                const auto& node = plan.nodes[entry.node];
                const auto& provider = *node.nodeProvider;
                const auto declared = declaredOf(node, provider, provider.outputs[entry.output].key);
                for (std::size_t binding = 0; binding < provider.bindings.size(); ++binding) {
                    if (!declares(declared, provider.bindings[binding].symbol)) continue;
                    const auto state = boundState(node, provider.bindings[binding]);
                    if (state == none) continue;
                    if (const auto member = memberOf(state); member != none) {
                        solve.within.push_back({row, member, binding});
                        continue;
                    }
                    StageValueLink link;
                    link.chain = firstChain + row;
                    link.binding = binding;
                    if (position[state] != none) {
                        link.into.push_back(at(position[state]));
                    } else if (result.chainOfState[state] != none) {
                        link.sourceChain = result.chainOfState[state];
                        for (const auto column : result.chains[link.sourceChain].columns) link.into.push_back(at(column));
                    } else {
                        continue;
                    }
                    result.links.push_back(std::move(link));
                }
            }
            if (!block.newton) continue;
            solve.afterLink = result.links.size();
            result.blockSolves.push_back(std::move(solve));
        }
    } else if (!plan.stageValueNodes.empty()) {
    // Nodes with events' outputs worked out at the stages (stage 4): each one's columns, through the states and such outputs it reads.
        result.chainOfState.assign(plan.initialStates.size(), none);
        for (const auto index : plan.stageValueNodes) {
            const auto& node = plan.nodes[index];
            const auto& provider = *node.nodeProvider;
            const bool supplies = nodeSupplies(node);
            for (std::size_t output = 0; output < provider.outputs.size(); ++output) {
                if (!provider.outputs[output].stageValue) continue;
                StageValueChain chain;
                chain.state = node.stateIndexes.at(provider.outputs[output].stateIndex);
                chain.node = index;
                chain.output = output;
                chain.exact = supplies;
                const auto declared = declaredOf(node, provider, provider.outputs[output].key);
                for (const auto& binding : provider.bindings) {
                    if (!declares(declared, binding.symbol)) continue;
                    const auto state = boundState(node, binding);
                    if (state == none) continue;
                    if (position[state] != none) {
                        chain.columns.push_back(position[state]);
                    } else if (result.chainOfState[state] != none) {
                        const auto& read = result.chains[result.chainOfState[state]];
                        chain.columns.insert(chain.columns.end(), read.columns.begin(), read.columns.end());
                        chain.exact = chain.exact && read.exact;
                    }
                }
                std::sort(chain.columns.begin(), chain.columns.end());
                chain.columns.erase(std::unique(chain.columns.begin(), chain.columns.end()), chain.columns.end());
                result.chainOfState[chain.state] = result.chains.size();
                result.chains.push_back(std::move(chain));
            }
        }
        // How each exact chain's derivatives are built, link by link.
        for (std::size_t index = 0; index < result.chains.size(); ++index) {
            const auto& chain = result.chains[index];
            if (!chain.exact) continue;
            const auto& node = plan.nodes[chain.node];
            const auto& provider = *node.nodeProvider;
            const auto declared = declaredOf(node, provider, provider.outputs[chain.output].key);
            const auto at = [&](std::size_t column) {
                return static_cast<std::size_t>(std::lower_bound(chain.columns.begin(), chain.columns.end(), column) - chain.columns.begin());
            };
            for (std::size_t binding = 0; binding < provider.bindings.size(); ++binding) {
                if (!declares(declared, provider.bindings[binding].symbol)) continue;
                const auto state = boundState(node, provider.bindings[binding]);
                if (state == none) continue;
                StageValueLink link;
                link.chain = index;
                link.binding = binding;
                if (position[state] != none) {
                    link.into.push_back(at(position[state]));
                } else if (result.chainOfState[state] != none) {
                    link.sourceChain = result.chainOfState[state];
                    for (const auto column : result.chains[link.sourceChain].columns) link.into.push_back(at(column));
                } else {
                    continue;
                }
                result.links.push_back(std::move(link));
            }
        }
    }
    const auto chainOf = [&](std::size_t state) { return state != none && !result.chainOfState.empty() ? result.chainOfState[state] : none; };
    // What reading a state does to the columns: one not followed (a program without derivatives) makes the column it reads, or every column
    // of the chain it reads, finite differences; one followed makes a chain's columns so only when the chain is not exact.
    const auto reads = [&](std::size_t state, bool followed) {
        if (state == none) return;
        if (position[state] != none) {
            if (!followed) result.exactColumn[position[state]] = 0;
            return;
        }
        const auto chain = chainOf(state);
        if (chain == none || (followed && result.chains[chain].exact)) return;
        for (const auto column : result.chains[chain].columns) result.exactColumn[column] = 0;
    };
    // A program's bindings, narrowed as stageReads narrows them to a version 2 program's declared dependencies.
    const auto programReads = [&](EntityId owner, const std::string& outputKey, std::uint32_t version, const std::vector<CompiledBinding>& bindings,
                                  const NodeExecutionPlan& node, bool withEvents) {
        std::optional<std::vector<std::string>> declared;
        if (providers && (version == 2 || withEvents)) declared = providers->programOutputDependencies(owner, outputKey);
        for (const auto& binding : bindings) {
            if (!declares(declared, binding.symbol)) continue;
            reads(boundState(node, binding), false);
        }
    };
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        const auto& node = plan.nodes[index];
        for (const auto& task : wholeNode.stageNode.contributions) {
            if (task.implementation == ContributionImplementation::equation || (providers && providers->suppliesJacobian(task))) {
                if (task.implementation != ContributionImplementation::equation) opaque = true;
                // Followed: only a chain it reads that is not exact makes columns finite differences.
                if (!result.chainOfState.empty()) for (const auto& binding : task.bindings) reads(boundState(node, binding), true);
                continue;
            }
            // Its time dependence is not known: df/dt is differenced.
            opaque = true;
            programReads(task.sourceId, task.providerOutputKey, task.programVersion, task.bindings, node, false);
        }
        if (const auto& provider = wholeNode.stageNode.nodeProvider) {
            opaque = true;
            const bool supplies = nodeSupplies(node);
            for (const auto& output : provider->outputs) {
                // An output worked out at the stages is followed where it is read (its chain).
                if (output.setsValue || output.stageValue || output.residual) continue;
                if (supplies) {
                    const auto declared = declaredOf(node, *provider, output.key);
                    for (const auto& binding : provider->bindings) if (declares(declared, binding.symbol)) reads(boundState(node, binding), true);
                } else {
                    programReads(node.nodeId, output.key, provider->programVersion, provider->bindings, node, provider->withEvents);
                }
            }
        }
    }
    // The mass-matrix form: a block of algebraic states whose rows are not exact leaves every column they read to differences.
    for (const auto blockIndex : inexactAlgebraicBlocks) {
        const auto& block = plan.instantSystem->blocks[blockIndex];
        for (const auto tear : block.tears) {
            const auto row = position[plan.instantSystem->entries[tear].state];
            if (row == none) continue;
            for (const auto column : system.rows[row]) result.exactColumn[column] = 0;
        }
    }
    // The entries of the exact columns, by (row, column); none for one outside the pattern.
    const auto findEntry = [&](std::size_t row, std::size_t column) {
        const auto& columns = system.rows[row];
        const auto found = std::lower_bound(columns.begin(), columns.end(), column);
        if (found == columns.end() || *found != column) return none;
        return system.rowStart[row] + static_cast<std::size_t>(found - columns.begin());
    };
    const auto entryOf = [&](std::size_t row, std::size_t column) {
        const auto entry = findEntry(row, column);
        if (entry == none) throw std::runtime_error("A derivative falls outside the Jacobian's pattern.");
        return entry;
    };
    // A term's entries through a chain: one per column of the chain, none where the column is not exact. False when none is.
    const auto chainTargets = [&](std::size_t row, std::size_t chain, JacobianTerm& term) {
        term.chain = chain;
        term.row = row;
        term.targets.clear();
        bool any = false;
        for (const auto column : result.chains[chain].columns) {
            const auto entry = result.exactColumn[column] ? entryOf(row, column) : none;
            any = any || entry != none;
            term.targets.push_back(entry);
        }
        return any;
    };
    // A binding's state as a term reads it: an exact column (its entry), an exact chain, or nothing to add.
    const auto place = [&](std::size_t row, std::size_t state, JacobianTerm& term) {
        if (state == none) return false;
        if (position[state] != none) {
            if (!result.exactColumn[position[state]]) return false;
            term.target = entryOf(row, position[state]);
            return true;
        }
        const auto chain = chainOf(state);
        if (chain == none || !result.chains[chain].exact) return false;
        return chainTargets(row, chain, term);
    };
    for (std::size_t column = 0; column < count; ++column) {
        if (!result.exactColumn[column]) continue;
        for (const auto& [row, entry] : system.columnEntries[column]) {
            static_cast<void>(row);
            result.exactEntries.push_back(entry);
        }
    }
    std::sort(result.exactEntries.begin(), result.exactEntries.end());
    bool scheduled = false;
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        const auto& wholeNode = whole.nodes[index];
        if (wholeNode.stepped) continue;
        const auto& node = plan.nodes[index];
        const auto& tasks = wholeNode.stageNode.contributions;
        for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
            const auto& task = tasks[taskIndex];
            if (task.implementation != ContributionImplementation::equation) {
                if (!providers || !providers->suppliesJacobian(task)) continue;
                const auto row = position[node.stateIndexes.at(task.outputStateIndex)];
                if (row == none) continue;
                // Each binding to a state of an exact column (or an exact chain), narrowed to the program's declared dependencies, as
                // stageReads narrows them.
                const auto declared = providers->programOutputDependencies(task.sourceId, task.providerOutputKey);
                ++result.suppliedTerms;
                for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                    const auto& compiled = task.bindings[binding];
                    if (!declares(declared, compiled.symbol)) continue;
                    JacobianTerm term;
                    term.node = index;
                    term.task = taskIndex;
                    term.supplied = true;
                    term.binding = binding;
                    term.negate = task.negateOutput;
                    if (!place(row, boundState(node, compiled), term)) continue;
                    result.terms.push_back(std::move(term));
                }
                continue;
            }
            const auto output = node.stateIndexes.at(task.outputStateIndex);
            const auto row = position[output];
            if (row == none) continue;
            ++result.differentiatedTerms;
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& compiled = task.bindings[binding];
                if (compiled.source == BindingSource::parameter) {
                    if (compiled.parameterIndex < task.parameters.size() && task.parameters[compiled.parameterIndex].schedule) {
                        if (differentiateExpression(task.expression, binding)) scheduled = true;
                    }
                    continue;
                }
                const bool time = compiled.source == BindingSource::simulationTime;
                // Differentiated first: a binding the expression does not use has no derivative, and its entry may lie outside the
                // pattern.
                auto derivative = differentiateExpression(task.expression, binding);
                if (!derivative) continue;
                JacobianTerm term;
                if (time) {
                    term.target = row;
                } else if (!place(row, boundState(node, compiled), term)) {
                    continue;
                }
                term.node = index;
                term.task = taskIndex;
                term.program = compileExpressionProgram(*derivative);
                term.expression = std::move(*derivative);
                term.negate = task.negateOutput;
                // Evaluated with no symbols: one that reads none gives here the value it gives at every point. One that reads a symbol, or
                // fails, throws, and is evaluated at each point as before.
                try {
                    term.constantValue = evaluateExpressionProgram(term.expression, term.program, {});
                    term.constant = true;
                } catch (const std::exception&) {
                    term.constant = false;
                }
                (time ? result.timeTerms : result.terms).push_back(std::move(term));
            }
        }
        // A node with events that gives its derivatives: each rate's by each binding it declares it depends on (stage 4).
        if (const auto& provider = wholeNode.stageNode.nodeProvider; provider && nodeSupplies(node)) {
            for (std::size_t output = 0; output < provider->outputs.size(); ++output) {
                const auto& bound = provider->outputs[output];
                if (bound.setsValue || bound.stageValue || bound.residual) continue;
                const auto row = position[node.stateIndexes.at(bound.stateIndex)];
                if (row == none) continue;
                const auto declared = declaredOf(node, *provider, bound.key);
                for (std::size_t binding = 0; binding < provider->bindings.size(); ++binding) {
                    if (!declares(declared, provider->bindings[binding].symbol)) continue;
                    JacobianTerm term;
                    term.node = index;
                    term.nodeSupplied = true;
                    term.output = output;
                    term.binding = binding;
                    if (!place(row, boundState(node, provider->bindings[binding]), term)) continue;
                    ++result.nodeSuppliedTerms;
                    result.terms.push_back(std::move(term));
                }
            }
        }
    }
    // The mass-matrix form: each exact block's rows' derivatives, each into its entry (its row the position of the state the row is matched
    // to), or into df/dt for the time.
    for (auto& rows : result.algebraicRows) {
        const auto& instant = *plan.instantSystem;
        const auto& block = instant.blocks[rows.block];
        const auto targetsOf = [&](const std::vector<ImplicitDerivative>& derivatives, std::vector<std::size_t>& targets, std::vector<std::size_t>& timeRows) {
            for (const auto& derivative : derivatives) {
                const auto row = position[instant.entries[block.tears[derivative.row]].state];
                if (derivative.state == none) {
                    targets.push_back(none);
                    timeRows.push_back(row);
                    continue;
                }
                const auto column = position[derivative.state];
                targets.push_back(result.exactColumn[column] ? entryOf(row, column) : none);
                timeRows.push_back(none);
            }
        };
        targetsOf(block.derivatives, rows.targets, rows.timeRows);
        targetsOf(block.latchedDerivatives, rows.latchedTargets, rows.latchedTimeRows);
    }
    result.exactTime = !opaque && !scheduled && !implicitTimeInexact;
    return result;
}

void evaluateExactJacobian(const ExecutionPlan& plan, const WholeModelPlan& whole, const JacobianPlan& jacobianPlan, double time,
                           const std::vector<double>& states, const EntityValues& liveParameterValues,
                           const std::vector<ParameterSchedule>& activeSchedules, const std::vector<double>* latches,
                           std::vector<double>& jacobian, std::vector<double>* dT, ProviderEvaluator* providers, double residualTime) {
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    for (const auto entry : jacobianPlan.exactEntries) jacobian[entry] = 0.0;
    if (dT) std::fill(dT->begin(), dT->end(), 0.0);
    // The symbols of each term of the node at hand, as evaluateContributionTasks binds them. Kept from one node (and one call) to the
    // next in the thread's scratch, so their storage is reused rather than allocated per node.
    std::size_t currentNode = std::numeric_limits<std::size_t>::max();
    struct Scratch {
        std::vector<std::vector<double>> symbols;
        // A supplying program's derivatives by binding, asked once per term at this point (valid where suppliedReady is set).
        std::vector<std::vector<double>> supplied;
        std::vector<unsigned char> suppliedReady;
        NodeParameterValues parameters;
    };
    thread_local Scratch threadScratch;
    auto& scratch = threadScratch;  // found once: on macOS each reach for a thread_local is a call of its own
    auto& symbols = scratch.symbols;
    auto& supplied = scratch.supplied;
    auto& suppliedReady = scratch.suppliedReady;
    const auto prepare = [&](std::size_t index) {
        if (index == currentNode) return;
        currentNode = index;
        const auto& node = plan.nodes[index];
        const auto& tasks = whole.nodes[index].stageNode.contributions;
        resolveParameterValuesInto(tasks, liveParameterValues, activeSchedules, time, scratch.parameters);
        const auto& parameters = scratch.parameters;
        if (symbols.size() < tasks.size()) symbols.resize(tasks.size());
        if (supplied.size() < tasks.size()) supplied.resize(tasks.size());
        suppliedReady.assign(tasks.size(), 0);
        for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
            const auto& task = tasks[taskIndex];
            auto& values = symbols[taskIndex];
            values.resize(task.bindings.size());
            for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
                const auto& compiled = task.bindings[binding];
                if (compiled.source == BindingSource::parameter) values[binding] = parameters.at(taskIndex).at(compiled.parameterIndex);
                else if (compiled.source == BindingSource::localState) values[binding] = states.at(node.stateIndexes.at(compiled.valueIndex));
                else if (compiled.source == BindingSource::simulationTime) values[binding] = time;
                else values[binding] = states.at(compiled.valueIndex);
            }
            if (!task.latchSlots.empty()) {
                if (!latches) throw std::runtime_error("A latched condition was differentiated without its latches.");
                for (const auto slot : task.latchSlots) values.push_back(latches->at(slot));
            }
        }
    };
    // Nodes with events' derivatives (outputs x bindings), asked once per node at this point.
    std::vector<std::vector<double>> nodeEntries;
    std::vector<unsigned char> nodeReady;
    const auto nodeJacobianOf = [&](std::size_t index) -> const std::vector<double>& {
        if (nodeEntries.empty()) {
            nodeEntries.resize(plan.nodes.size());
            nodeReady.assign(plan.nodes.size(), 0);
        }
        if (!nodeReady[index]) {
            const auto& node = plan.nodes[index];
            const auto& provider = *node.nodeProvider;
            StateValues localStates(node.stateIndexes.size());
            for (std::size_t local = 0; local < node.stateIndexes.size(); ++local) localStates[local] = states.at(node.stateIndexes[local]);
            const auto inputs = programInputs(provider.bindings, localStates, states,
                resolveTaskParameterValues(provider.parameters, liveParameterValues, activeSchedules, time), time);
            if (!providers) throw std::runtime_error("A node's derivatives were asked for without its program.");
            providers->nodeJacobian(node.nodeId, inputs, time, nodeEntries[index]);
            for (const auto value : nodeEntries[index]) {
                if (!std::isfinite(value)) {
                    throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                        MessageArguments().entity("node", "node", std::to_string(node.nodeId), "").text("output", "jacobian"));
                }
            }
            nodeReady[index] = 1;
        }
        return nodeEntries[index];
    };
    // The chains' derivatives by their columns, in their order (each reads only chains before it).
    std::vector<std::vector<double>> chainValues(jacobianPlan.chains.size());
    for (std::size_t chain = 0; chain < jacobianPlan.chains.size(); ++chain) {
        if (jacobianPlan.chains[chain].exact) chainValues[chain].assign(jacobianPlan.chains[chain].columns.size(), 0.0);
    }
    // An algebraic state's chain's derivative by the time (dz/dt), for df/dt; empty for every other chain.
    std::vector<double> chainTime;
    // A block with algebraic states (stage 2): g_w dw/dx = -g_x and g_w dw/dt = -g_t, from its rows' derivatives at this point, g_x carried
    // through the chains it reads outside it.
    const auto solveImplicit = [&](const StageValueBlockSolve& solve) {
        const auto& system = *plan.instantSystem;
        const auto& block = system.blocks[solve.block];
        const auto m = solve.size;
        const auto& columns = jacobianPlan.chains[solve.firstChain].columns;
        const auto width = columns.size() + 1;
        std::vector<RowDerivative> derivatives;
        constraintRowDerivatives(plan, system, block, states, time, liveParameterValues, activeSchedules, providers, derivatives, latches);
        std::vector<std::size_t> memberColumn(states.size(), none);
        for (std::size_t member = 0; member < m; ++member) memberColumn[system.entries[block.entries[member]].state] = member;
        const auto at = [&](std::size_t column) {
            return static_cast<std::size_t>(std::lower_bound(columns.begin(), columns.end(), column) - columns.begin());
        };
        std::vector<RowDerivative> matrix;
        std::vector<double> right(m * width, 0.0);
        for (const auto& derivative : derivatives) {
            if (derivative.state == none) {
                right[derivative.row * width + columns.size()] -= derivative.value;
                continue;
            }
            if (memberColumn[derivative.state] != none) {
                matrix.push_back({derivative.row, memberColumn[derivative.state], derivative.value});
                continue;
            }
            const auto& position = jacobianPlan.positionOf;
            if (derivative.state < position.size() && position[derivative.state] != none) {
                right[derivative.row * width + at(position[derivative.state])] -= derivative.value;
                continue;
            }
            const auto chain = jacobianPlan.chainOfState.empty() ? none : jacobianPlan.chainOfState[derivative.state];
            if (chain == none) continue;
            const auto& read = jacobianPlan.chains[chain];
            for (std::size_t k = 0; k < read.columns.size(); ++k) right[derivative.row * width + at(read.columns[k])] -= derivative.value * chainValues[chain][k];
            if (!chainTime.empty()) right[derivative.row * width + columns.size()] -= derivative.value * chainTime[chain];
        }
        if (!solveConstraintSystem(m, matrix, right, width)) {
            throw std::runtime_error("The equations of algebraic states cannot be solved at the Jacobian's point.");
        }
        if (chainTime.empty()) chainTime.assign(jacobianPlan.chains.size(), 0.0);
        for (std::size_t member = 0; member < m; ++member) {
            auto& into = chainValues[solve.firstChain + member];
            std::copy(right.begin() + static_cast<std::ptrdiff_t>(member * width), right.begin() + static_cast<std::ptrdiff_t>(member * width + columns.size()), into.begin());
            chainTime[solve.firstChain + member] = right[member * width + columns.size()];
        }
    };
    // A ring's chains solved together once their links from outside it are in (StageValueBlockSolve), before the links after them.
    std::size_t nextSolve = 0;
    const auto solveBlocksBefore = [&](std::size_t link) {
        for (; nextSolve < jacobianPlan.blockSolves.size() && jacobianPlan.blockSolves[nextSolve].afterLink <= link; ++nextSolve) {
            const auto& solve = jacobianPlan.blockSolves[nextSolve];
            if (solve.implicit) {
                solveImplicit(solve);
                continue;
            }
            const auto m = solve.size;
            const auto columns = jacobianPlan.chains[solve.firstChain].columns.size();
            std::vector<double> within(m * m, 0.0);
            for (const auto& entry : solve.within) {
                const auto& chain = jacobianPlan.chains[solve.firstChain + entry.row];
                const auto bindings = plan.nodes[chain.node].nodeProvider->bindings.size();
                within[entry.row * m + entry.column] += nodeJacobianOf(chain.node).at(chain.output * bindings + entry.binding);
            }
            std::vector<double> direct(m * columns, 0.0);
            for (std::size_t row = 0; row < m; ++row) {
                std::copy(chainValues[solve.firstChain + row].begin(), chainValues[solve.firstChain + row].end(), direct.begin() + static_cast<std::ptrdiff_t>(row * columns));
            }
            if (!solveBlockDerivatives(m, within, direct, columns)) {
                throw std::runtime_error("The outputs of a loop of FMUs pass each other's values straight through at the Jacobian's point.");
            }
            for (std::size_t row = 0; row < m; ++row) {
                std::copy(direct.begin() + static_cast<std::ptrdiff_t>(row * columns), direct.begin() + static_cast<std::ptrdiff_t>((row + 1) * columns),
                    chainValues[solve.firstChain + row].begin());
            }
        }
    };
    for (std::size_t linkIndex = 0; linkIndex < jacobianPlan.links.size(); ++linkIndex) {
        solveBlocksBefore(linkIndex);
        const auto& link = jacobianPlan.links[linkIndex];
        const auto& chain = jacobianPlan.chains[link.chain];
        const auto& entries = nodeJacobianOf(chain.node);
        const auto bindings = plan.nodes[chain.node].nodeProvider->bindings.size();
        const double value = entries.at(chain.output * bindings + link.binding);
        if (value == 0.0) continue;
        auto& into = chainValues[link.chain];
        if (link.sourceChain == none) {
            into[link.into.front()] += value;
        } else {
            const auto& from = chainValues[link.sourceChain];
            for (std::size_t at = 0; at < link.into.size(); ++at) into[link.into[at]] += value * from[at];
        }
    }
    solveBlocksBefore(jacobianPlan.links.size());
    const auto valueOf = [&](const JacobianTerm& term) {
        if (term.nodeSupplied) {
            const auto bindings = plan.nodes[term.node].nodeProvider->bindings.size();
            return nodeJacobianOf(term.node).at(term.output * bindings + term.binding);
        }
        prepare(term.node);
        if (term.supplied) {
            if (!suppliedReady[term.task]) {
                const auto& task = whole.nodes[term.node].stageNode.contributions[term.task];
                std::vector<std::vector<double>> derivatives;
                if (!providers || !providers->evaluateJacobianBatch({&task}, {std::span<const double>(symbols[term.task])}, time, 0.0, derivatives)) {
                    throw std::runtime_error("A program that gave its Jacobian at the run's start gave none now.");
                }
                supplied[term.task] = std::move(derivatives.front());
                suppliedReady[term.task] = 1;
            }
            const double value = supplied[term.task].at(term.binding);
            return term.negate ? -value : value;
        }
        const double value = term.constant ? term.constantValue : evaluateExpressionProgram(term.expression, term.program, symbols[term.task]);
        return term.negate ? -value : value;
    };
    for (const auto& term : jacobianPlan.terms) {
        const double value = valueOf(term);
        if (term.chain == none) {
            jacobian[term.target] += value;
            continue;
        }
        const auto& through = chainValues[term.chain];
        for (std::size_t at = 0; at < term.targets.size(); ++at) if (term.targets[at] != none) jacobian[term.targets[at]] += value * through[at];
        // Through an algebraic state, df/dt gains f_z dz/dt.
        if (dT && !chainTime.empty() && chainTime[term.chain] != 0.0) (*dT)[term.row] += value * chainTime[term.chain];
    }
    if (dT) for (const auto& term : jacobianPlan.timeTerms) (*dT)[term.target] += valueOf(term);
    // The mass-matrix form: the algebraic states' rows, the derivatives of their residuals (with the latches under event location, and at
    // the time, as the residuals read them).
    if (!jacobianPlan.algebraicRows.empty()) {
        const auto& system = *plan.instantSystem;
        const bool latched = latches && system.latchedResidualNodes;
        const double rowTime = std::isnan(residualTime) ? time : residualTime;
        std::vector<RowDerivative> derivatives;
        for (const auto& rows : jacobianPlan.algebraicRows) {
            derivatives.clear();
            constraintRowDerivatives(plan, system, system.blocks[rows.block], states, rowTime, liveParameterValues, activeSchedules, providers, derivatives, latches);
            const auto& targets = latched ? rows.latchedTargets : rows.targets;
            const auto& timeRows = latched ? rows.latchedTimeRows : rows.timeRows;
            if (derivatives.size() != targets.size()) throw std::runtime_error("An algebraic state's derivatives changed in number between the plan and the step.");
            for (std::size_t index = 0; index < derivatives.size(); ++index) {
                if (targets[index] != none) jacobian[targets[index]] += derivatives[index].value;
                else if (dT && timeRows[index] != none) (*dT)[timeRows[index]] += derivatives[index].value;
            }
        }
    }
}

void nodeDerivativesAt(const NodeExecutionPlan& node, const std::vector<double>& inputs, double time, ProviderEvaluator& providers,
                       std::vector<double>& entries) {
    const auto& task = *node.nodeProvider;
    const auto rows = task.outputs.size();
    const auto columns = task.bindings.size();
    if (providers.nodeSuppliesJacobian(node.nodeId)) {
        providers.nodeJacobian(node.nodeId, inputs, time, entries);
        if (entries.size() != rows * columns) throw std::runtime_error("A node's derivatives came back in the wrong shape.");
    } else {
        entries.assign(rows * columns, 0.0);
        std::vector<double> moved = inputs;
        std::vector<double> plus(rows, 0.0);
        const auto evaluate = [&](std::vector<double>& into) {
            const auto outputs = providers.evaluateNode(task, moved, time, 0);
            for (std::size_t position = 0; position < outputs.size(); ++position) {
                const auto slot = nodeProviderOutputSlot(task, outputs[position].first, position);
                if (slot < rows) into[slot] = outputs[position].second;
            }
        };
        const double relative = std::cbrt(std::numeric_limits<double>::epsilon());
        for (std::size_t column = 0; column < columns; ++column) {
            const auto source = task.bindings[column].source;
            if (source == BindingSource::parameter || source == BindingSource::simulationTime) continue;
            const double value = inputs.at(column);
            const double step = relative * std::max(std::abs(value), 1.0);
            moved[column] = value + step;
            evaluate(plus);
            std::vector<double> minus(rows, 0.0);
            moved[column] = value - step;
            evaluate(minus);
            moved[column] = value;
            const double width = (value + step) - (value - step);
            for (std::size_t row = 0; row < rows; ++row) entries[row * columns + column] = (plus[row] - minus[row]) / width;
        }
    }
    for (const auto value : entries) {
        if (!std::isfinite(value)) {
            throw CodedError("nodeProgramNonFinite", "A computational-node provider produced a non-finite value.",
                MessageArguments().entity("node", "node", std::to_string(node.nodeId), "").text("output", "jacobian"));
        }
    }
}

NodeDerivativeComparison compareNodeDerivatives(const NodeExecutionPlan& node, const std::vector<double>& inputs, double time, ProviderEvaluator& providers,
                                                double safety) {
    NodeDerivativeComparison result;
    const auto& task = *node.nodeProvider;
    const auto rows = task.outputs.size();
    const auto columns = task.bindings.size();
    const double eps = std::numeric_limits<double>::epsilon();
    try {
        std::vector<double> exact;
        providers.nodeJacobian(node.nodeId, inputs, time, exact);
        if (exact.size() != rows * columns) throw std::runtime_error("A node's derivatives came back in the wrong shape.");
        // Each own state's nominal, under the binding that reads it (its rate output's row in the nominals).
        std::vector<double> nominals;
        if (!providers.nodeStateNominals(node.nodeId, nominals)) nominals.clear();
        std::vector<double> moved = inputs;
        const auto evaluate = [&](std::vector<double>& into) {
            into.assign(rows, 0.0);
            const auto outputs = providers.evaluateNode(task, moved, time, 0);
            for (std::size_t position = 0; position < outputs.size(); ++position) {
                const auto slot = nodeProviderOutputSlot(task, outputs[position].first, position);
                if (slot < rows) into[slot] = outputs[position].second;
            }
            for (const auto value : into) if (!std::isfinite(value)) throw std::runtime_error("not a finite number");
        };
        std::vector<double> f0;
        evaluate(f0);
        for (const auto value : exact) if (!std::isfinite(value)) throw std::runtime_error("not a finite number");
        // Each column's differences at h and 2h, and what the evaluations were.
        struct Column {
            double scale = 1.0;
            double h = 0.0;
            std::vector<double> plus, minus, plus2, minus2, d1, d2;
        };
        std::vector<Column> differenced(columns);
        std::vector<unsigned char> compared(columns, 0);
        for (std::size_t column = 0; column < columns; ++column) {
            const auto& bound = task.bindings[column];
            if (bound.source == BindingSource::parameter || bound.source == BindingSource::simulationTime) continue;
            compared[column] = 1;
            double nominal = 1.0;
            if (bound.source == BindingSource::localState) {
                for (std::size_t output = 0; output < rows && output < nominals.size(); ++output) {
                    const auto& written = task.outputs[output];
                    if (!written.stageValue && !written.setsValue && !written.residual && written.stateIndex == bound.valueIndex) nominal = std::max(nominal, std::abs(nominals[output]));
                }
            }
            auto& entry = differenced[column];
            const double value = inputs.at(column);
            entry.scale = std::max(std::abs(value), nominal);
            entry.h = std::cbrt(eps) * entry.scale;
            moved[column] = value + entry.h;
            evaluate(entry.plus);
            moved[column] = value - entry.h;
            evaluate(entry.minus);
            moved[column] = value + 2.0 * entry.h;
            evaluate(entry.plus2);
            moved[column] = value - 2.0 * entry.h;
            evaluate(entry.minus2);
            moved[column] = value;
            const double width = (value + entry.h) - (value - entry.h);
            const double width2 = (value + 2.0 * entry.h) - (value - 2.0 * entry.h);
            entry.d1.resize(rows);
            entry.d2.resize(rows);
            for (std::size_t row = 0; row < rows; ++row) {
                entry.d1[row] = (entry.plus[row] - entry.minus[row]) / width;
                entry.d2[row] = (entry.plus2[row] - entry.minus2[row]) / width2;
            }
        }
        // The size of what each row's evaluation adds up, which its rounding scales with: its values, or its parts sum |df/dx_j| s_j when
        // they cancel (x' = -x + u at x = u is 0, worked out from terms of size 1).
        std::vector<double> size(rows, 0.0);
        for (std::size_t row = 0; row < rows; ++row) {
            double parts = 0.0;
            for (std::size_t column = 0; column < columns; ++column) {
                if (!compared[column]) continue;
                const auto& entry = differenced[column];
                parts += std::abs(entry.d1[row]) * entry.scale;
                size[row] = std::max({size[row], std::abs(entry.plus[row]), std::abs(entry.minus[row]), std::abs(entry.plus2[row]), std::abs(entry.minus2[row])});
            }
            size[row] = std::max({size[row], std::abs(f0[row]), parts});
        }
        bool first = true;
        for (std::size_t column = 0; column < columns; ++column) {
            if (!compared[column]) continue;
            const auto& entry = differenced[column];
            const double forwardStep = std::sqrt(eps) * entry.scale;
            for (std::size_t row = 0; row < rows; ++row) {
                const double curvature = std::abs(entry.plus[row] - 2.0 * f0[row] + entry.minus[row]) / (entry.h * entry.h);
                const double truncation = std::abs(entry.d2[row] - entry.d1[row]) / 3.0;
                // The evaluations' own noise past rounding (Float32 ports round what goes in and out): their fourth difference, h^4 f''''
                // for a smooth function, so what it holds beyond that is noise, which D(h) divides by about h.
                const double noise = std::abs(entry.plus2[row] - 4.0 * entry.plus[row] + 6.0 * f0[row] - 4.0 * entry.minus[row] + entry.minus2[row]);
                const double rounding = (4.0 * eps * size[row] + noise) / entry.h;
                const double forward = curvature * forwardStep / 2.0 + 2.0 * eps * size[row] / forwardStep;
                const double allowed = truncation + rounding + forward;
                const double own = exact[row * columns + column];
                const double mismatch = std::abs(own - entry.d1[row]);
                const double ratio = allowed > 0 ? mismatch / allowed : (mismatch > 0 ? std::numeric_limits<double>::infinity() : 0.0);
                if (first || ratio > result.ratio) {
                    first = false;
                    result.ratio = ratio;
                    result.row = row;
                    result.column = column;
                    result.exact = own;
                    result.differences = entry.d1[row];
                    result.bound = allowed;
                    const double larger = std::max(std::abs(own), std::abs(entry.d1[row]));
                    result.mismatch = larger > 0 ? mismatch / larger : 0.0;
                }
            }
        }
        result.differs = result.ratio > safety;
    } catch (const std::exception&) {
        result.failed = true;
        result.differs = true;
    }
    return result;
}

void addExactDerivatives(const std::vector<ContributionTask>& tasks, const NodeParameterValues& parameters, double time,
                         const std::function<double(const CompiledBinding&)>& valueOf,
                         const std::function<std::size_t(const CompiledBinding&)>& stateOf,
                         const std::function<void(std::size_t, std::size_t, double)>& add) {
    constexpr auto none = std::numeric_limits<std::size_t>::max();
    for (std::size_t taskIndex = 0; taskIndex < tasks.size(); ++taskIndex) {
        const auto& task = tasks[taskIndex];
        if (task.implementation != ContributionImplementation::equation) throw std::runtime_error("Only an equation can be differentiated.");
        std::vector<double> symbols(task.bindings.size());
        for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
            const auto& compiled = task.bindings[binding];
            if (compiled.source == BindingSource::parameter) symbols[binding] = parameters.at(taskIndex).at(compiled.parameterIndex);
            else if (compiled.source == BindingSource::simulationTime) symbols[binding] = time;
            else symbols[binding] = valueOf(compiled);
        }
        for (std::size_t binding = 0; binding < task.bindings.size(); ++binding) {
            const auto state = stateOf(task.bindings[binding]);
            if (state == none) continue;
            const auto derivative = differentiateExpression(task.expression, binding);
            if (!derivative) continue;
            const double value = evaluateExpressionProgram(*derivative, ExpressionProgram{}, symbols);
            add(task.outputStateIndex, state, task.negateOutput ? -value : value);
        }
    }
}

}
