/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "executionPlan.hpp"
#include "dependencyGraph.hpp"
#include "executionBackend.hpp"
#include "partitionPlan.hpp"
#include "partitionRuntime.hpp"
#include "taskExecutor.hpp"
#include "wholeModelIntegration.hpp"
#include "sameBits.hpp"
#include <algorithm>
#include <bit>
#include <boost/property_tree/json_parser.hpp>
#include <atomic>
#include <chrono>
#include <cmath>
#include <iostream>
#include <limits>
#include <optional>
#include <random>
#include <span>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>

namespace {

void require(bool condition, const std::string& message) {
    if (!condition) throw std::runtime_error(message);
}

konjugate::CompiledExpression symbol(const std::string& name, std::size_t index = 0) {
    konjugate::CompiledExpression expression;
    expression.operation = konjugate::ExpressionOperation::symbol;
    expression.symbol = name;
    expression.symbolIndex = index;
    return expression;
}

konjugate::CompiledExpression add(std::initializer_list<konjugate::CompiledExpression> arguments) {
    konjugate::CompiledExpression expression;
    expression.operation = konjugate::ExpressionOperation::add;
    expression.arguments = arguments;
    return expression;
}

konjugate::CompiledExpression literal(double value) {
    konjugate::CompiledExpression expression;
    expression.literal = value;
    return expression;
}

konjugate::CompiledExpression operation(konjugate::ExpressionOperation kind, std::initializer_list<konjugate::CompiledExpression> arguments) {
    konjugate::CompiledExpression expression;
    expression.operation = kind;
    expression.arguments = arguments;
    return expression;
}

void conditionalExpressionsPickTheFirstMatchingBranch() {
    using Op = konjugate::ExpressionOperation;
    // cases: 10 if x > 1, 20 if 0 < x <= 1, otherwise 30
    const auto cases = operation(Op::conditional, {
        operation(Op::greater, {symbol("x"), literal(1)}), literal(10),
        operation(Op::less, {literal(0), symbol("x"), literal(1)}), literal(20),
        operation(Op::lessEqual, {symbol("x"), literal(1)}), literal(25),
        literal(1), literal(30)
    });
    require(cases.evaluate({2}) == 10, "The first true branch was not chosen.");
    require(cases.evaluate({0.5}) == 20, "A chained comparison was not evaluated pairwise.");
    require(cases.evaluate({1}) == 25, "A chained comparison should fail when any pair fails.");
    require(cases.evaluate({-1}) == 25, "Branches must be tried in order.");
    const auto otherwise = operation(Op::conditional, {operation(Op::greater, {symbol("x"), literal(0)}), literal(1), literal(1), literal(-1)});
    require(otherwise.evaluate({-5}) == -1, "The otherwise branch was not used.");
    // An untaken branch is never evaluated, so a division by zero there cannot poison the result.
    const auto guarded = operation(Op::conditional, {
        operation(Op::notEqual, {symbol("x"), literal(0)}), operation(Op::divide, {literal(1), symbol("x")}),
        literal(1), literal(0)
    });
    require(guarded.evaluate({0}) == 0, "An untaken branch affected the result.");
    const auto logic = operation(Op::conditional, {
        operation(Op::logicalAnd, {operation(Op::greaterEqual, {symbol("x"), literal(0)}), operation(Op::logicalNot, {operation(Op::equal, {symbol("x"), literal(3)})})}), literal(1),
        operation(Op::logicalOr, {operation(Op::equal, {symbol("x"), literal(3)}), operation(Op::less, {symbol("x"), literal(-10)})}), literal(2),
        literal(1), literal(3)
    });
    require(logic.evaluate({1}) == 1, "And/Not were not evaluated.");
    require(logic.evaluate({-20}) == 2, "Or was not evaluated.");
    require(logic.evaluate({-1}) == 3, "Logic fell through incorrectly.");
    bool threw = false;
    try {
        operation(Op::conditional, {operation(Op::greater, {symbol("x"), literal(0)}), literal(1)}).evaluate({-1});
    } catch (const std::runtime_error&) {
        threw = true;
    }
    require(threw, "A cases expression with no matching branch must fail loudly.");
}

void deterministicReductionUsesTaskSequence() {
    std::vector<konjugate::EvaluatedContribution> completedOutOfOrder = {
        {2, 1, 1},
        {0, 1, 1e16},
        {1, 1, -1e16}
    };
    const auto derivatives = konjugate::reduceContributions(std::move(completedOutOfOrder));
    require(derivatives.size() == 1, "Contributions for one state were not reduced together.");
    require(derivatives.front().second == 1, "Reduction did not preserve declared task order.");
}

// The buffer-reusing forms the stage loop uses (docs: engine performance) give exactly what the allocating forms give, even when their
// buffers still hold a larger node's values from an earlier call.
void reusedBuffersGiveTheSameReductionAndParameters() {
    std::vector<konjugate::EvaluatedContribution> contributions = {{2, 1, 1}, {0, 1, 1e16}, {1, 1, -1e16}, {3, 0, 0.5}};
    std::vector<std::pair<std::size_t, double>> derivatives = {{7, 3.0}, {8, 4.0}, {9, 5.0}};
    auto reused = contributions;
    konjugate::reduceContributionsInto(reused, derivatives);
    require(derivatives == konjugate::reduceContributions(contributions), "Reducing into a used buffer must give the allocating form's result.");

    std::vector<konjugate::ContributionTask> tasks(2);
    konjugate::CompiledParameter first;
    first.id = 11;
    first.value = 2.5;
    konjugate::CompiledParameter second;
    second.id = 12;
    second.value = -4;
    second.live = true;
    tasks[0].parameters = {first, second};
    tasks[1].parameters = {second};
    konjugate::NodeParameterValues resolved = {{9, 9, 9}, {9, 9}, {9}};
    konjugate::resolveParameterValuesInto(tasks, {{12, 6.0}}, {}, 0, resolved);
    const auto fresh = konjugate::resolveParameterValues(tasks, {{12, 6.0}}, {}, 0);
    require(resolved.size() >= tasks.size(), "Resolving into a buffer must leave an entry for every task.");
    for (std::size_t index = 0; index < tasks.size(); ++index) {
        require(resolved[index] == fresh[index], "Resolving into a used buffer must give each task's values as the allocating form does.");
    }
}

// A node's stage kernel gives the general path's derivatives to the bit: states read through the node's own indexes and from the
// plan's, a live parameter, the time, a far end's negation, contributions summed in sequence order however the terms are listed (1e16,
// -1e16 and 1 give 1 only in that order), and a sum that is -0. It is refused for a node it cannot run.
void stageKernelMatchesTheGeneralPath() {
    using konjugate::CompiledExpression;
    using konjugate::ExpressionOperation;
    const auto operation = [&](ExpressionOperation code, std::vector<CompiledExpression> arguments) {
        CompiledExpression expression;
        expression.operation = code;
        expression.arguments = std::move(arguments);
        return expression;
    };
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    node.stateIndexes = {3, 0};
    const auto term = [&](std::size_t sequence, std::size_t output, CompiledExpression expression) {
        konjugate::ContributionTask task;
        task.sequence = sequence;
        task.outputStateIndex = output;
        task.bindings = {
            {"own", konjugate::BindingSource::localState, 0},
            {"far", konjugate::BindingSource::synchronizationSnapshot, 0},
            {"gain", konjugate::BindingSource::parameter, 0},
            {"t", konjugate::BindingSource::simulationTime, 0}
        };
        task.bindings[0].valueIndex = 0;
        task.bindings[1].valueIndex = 4;
        task.bindings[2].parameterIndex = 0;
        konjugate::CompiledParameter gain;
        gain.id = 40;
        gain.value = 3;
        gain.live = true;
        task.parameters = {gain};
        task.expression = std::move(expression);
        task.program = konjugate::compileExpressionProgram(task.expression);
        return task;
    };
    node.contributions.push_back(term(2, 0, literal(1)));
    node.contributions.push_back(term(0, 0, operation(ExpressionOperation::multiply, {literal(1e16), symbol("own", 0)})));
    node.contributions.push_back(term(1, 0, add({literal(-1e16), symbol("t", 3)})));
    node.contributions.push_back(term(3, 1, literal(-0.0)));
    auto farEnd = term(4, 1, operation(ExpressionOperation::multiply, {symbol("gain", 2), literal(0)}));
    farEnd.negateOutput = true;
    node.contributions.push_back(farEnd);
    node.contributions.push_back(term(5, 0, operation(ExpressionOperation::multiply, {symbol("far", 1), symbol("gain", 2)})));

    const konjugate::StateValues stage = {0.25, 9, 9, 1.0, 1e-30};
    const konjugate::StateValues local = {stage[3], stage[0]};
    const konjugate::EntityValues overrides = {{40, 7}};
    const auto parameters = konjugate::resolveParameterValues(node, overrides);
    const double time = 0;
    const auto expected = konjugate::reduceContributions(konjugate::evaluateContributionTasks(node, local, stage, parameters, time));

    const auto kernel = konjugate::compileNodeStageKernel(node, stage.size());
    require(kernel.has_value(), "A node of equations with programs must get a kernel.");
    std::vector<std::pair<std::size_t, double>> derivatives = {{9, 9.0}, {9, 9.0}, {9, 9.0}};
    const auto evaluated = konjugate::evaluateNodeStageKernel(*kernel, node, stage, parameters, time, nullptr, derivatives);
    require(evaluated == node.contributions.size(), "The kernel must count every term it evaluated.");
    require(derivatives.size() == expected.size(), "The kernel must give one derivative per state, as the reduction does.");
    for (std::size_t index = 0; index < expected.size(); ++index) {
        require(derivatives[index].first == expected[index].first, "The kernel must list the derivatives in the reduction's order.");
        require(std::bit_cast<std::uint64_t>(derivatives[index].second) == std::bit_cast<std::uint64_t>(expected[index].second),
            "The kernel's derivative must equal the general path's to the bit.");
    }
    require(expected[0].second == 1 + 7 * 1e-30 || expected[0].second == 1, "The sum must follow the sequence order (a check on the test).");
    require(std::signbit(expected[1].second), "A sum of -0 terms must stay -0 (a check on the test).");

    auto program = node;
    program.contributions[0].implementation = konjugate::ContributionImplementation::cppProvider;
    require(!konjugate::compileNodeStageKernel(program, stage.size()), "A node with a program term must not get a kernel.");
    auto outOfRange = node;
    outOfRange.contributions[0].bindings[1].valueIndex = stage.size();
    require(!konjugate::compileNodeStageKernel(outOfRange, stage.size()), "A binding out of range must leave the node to the general path.");
}

// A kernel runs each term's program with its reads typed and the commonest pairs fused (KernelInstruction), and gives the general
// path's derivatives to the bit: every fused form (a literal, a state and a parameter, each added, subtracted, multiplied and divided by),
// the time, and conditions whose jumps land on a pair that would otherwise be fused. A case no branch of which holds fails as it did.
void kernelInstructionsGiveTheGeneralPathsValues() {
    using Op = konjugate::ExpressionOperation;
    const auto op = [](Op code, std::vector<konjugate::CompiledExpression> arguments) {
        konjugate::CompiledExpression expression;
        expression.operation = code;
        expression.arguments = std::move(arguments);
        return expression;
    };
    const auto sum = [&](std::vector<konjugate::CompiledExpression> arguments) { return op(Op::add, std::move(arguments)); };
    const auto minus = [&](konjugate::CompiledExpression argument) { return op(Op::negate, {std::move(argument)}); };
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    node.stateIndexes = {2, 0};
    const auto term = [&](std::size_t sequence, std::size_t output, konjugate::CompiledExpression expression) {
        konjugate::ContributionTask task;
        task.sequence = sequence;
        task.outputStateIndex = output;
        task.bindings = {
            {"own", konjugate::BindingSource::localState, 0},
            {"far", konjugate::BindingSource::synchronizationSnapshot, 0},
            {"gain", konjugate::BindingSource::parameter, 0},
            {"t", konjugate::BindingSource::simulationTime, 0}
        };
        task.bindings[0].valueIndex = 0;
        task.bindings[1].valueIndex = 1;
        task.bindings[2].parameterIndex = 0;
        konjugate::CompiledParameter gain;
        gain.id = 40;
        gain.value = 1.75;
        task.parameters = {gain};
        task.expression = std::move(expression);
        task.program = konjugate::compileExpressionProgram(task.expression);
        return task;
    };
    const auto own = [] { return symbol("own", 0); };
    const auto far = [] { return symbol("far", 1); };
    const auto gain = [] { return symbol("gain", 2); };
    // Each read added, subtracted, multiplied and divided by, as the nested sums compile them: a read, then the operation.
    node.contributions.push_back(term(0, 0, sum({own(), literal(0.5), far(), gain(), minus(literal(3)), minus(far()), minus(gain()), symbol("t", 3)})));
    node.contributions.push_back(term(1, 0, op(Op::multiply, {own(), literal(-2.5), far(), gain()})));
    node.contributions.push_back(term(2, 1, op(Op::divide, {op(Op::divide, {op(Op::divide, {far(), literal(7)}), own()}), gain()})));
    // Branches whose first instructions are a read and an operation, where the condition's jumps land.
    node.contributions.push_back(term(3, 1, op(Op::conditional, {
        op(Op::greater, {own(), literal(1)}), sum({literal(4), far()}),
        op(Op::less, {literal(-1), own(), far()}), op(Op::multiply, {gain(), own()}),
        literal(1), sum({minus(own()), literal(2)})
    })));
    // A condition inside arithmetic: its join lands on the add after it (own + Which) or on the negate of a subtraction (own - Which),
    // right after a branch that ends in a read, so neither pair may be fused across the jump's landing; and one inside another's branch.
    const auto which = [&] { return op(Op::conditional, {op(Op::greater, {own(), literal(0.5)}), far(), literal(1), gain()}); };
    node.contributions.push_back(term(5, 0, sum({own(), which()})));
    node.contributions.push_back(term(6, 1, sum({own(), minus(which())})));
    node.contributions.push_back(term(7, 1, op(Op::multiply, {far(), op(Op::conditional, {
        op(Op::less, {own(), literal(0)}), sum({op(Op::conditional, {op(Op::greater, {far(), literal(8)}), own(), literal(1), literal(-2)}), gain()}),
        literal(1), minus(op(Op::divide, {own(), gain()}))
    })})));
    // Programs written out where a jump lands right after a read: on the add after it, and on the negate and the add of a subtraction
    // after it. The compiler puts a jump or a failure before every landing, so only a program written so reaches these; a pair fused
    // across a landing would add 20 to the 10 the jump brought.
    using Code = konjugate::InstructionCode;
    const auto written = [&](std::size_t sequence, std::vector<konjugate::ExpressionInstruction> instructions) {
        auto task = term(sequence, 1, literal(0));
        task.program.instructions = std::move(instructions);
        task.program.depth = 3;
        return task;
    };
    node.contributions.push_back(written(8, {{Code::symbol, 0, 0}, {Code::symbol, 1, 0}, {Code::jumpIfZero, 5, 0}, {Code::literal, 0, 10},
        {Code::jump, 6, 0}, {Code::literal, 0, 20}, {Code::add, 0, 0}}));
    node.contributions.push_back(written(9, {{Code::symbol, 0, 0}, {Code::symbol, 1, 0}, {Code::jumpIfZero, 5, 0}, {Code::literal, 0, 10},
        {Code::jump, 6, 0}, {Code::symbol, 2, 0}, {Code::negate, 0, 0}, {Code::add, 0, 0}}));
    node.contributions.push_back(written(10, {{Code::symbol, 0, 0}, {Code::symbol, 1, 0}, {Code::jumpIfZero, 5, 0}, {Code::literal, 0, 10},
        {Code::jump, 7, 0}, {Code::symbol, 0, 0}, {Code::negate, 0, 0}, {Code::add, 0, 0}}));
    auto cases = term(4, 0, op(Op::conditional, {op(Op::greater, {own(), literal(100)}), literal(1)}));
    const auto kernel = konjugate::compileNodeStageKernel(node, 3);
    require(kernel.has_value(), "A node of equations must get a kernel.");
    std::size_t fused = 0, compiled = 0;
    for (const auto& step : kernel->steps) fused += step.code >= konjugate::KernelCode::addLiteral && step.code <= konjugate::KernelCode::divideParameter;
    for (const auto& kernelTerm : kernel->terms) compiled += kernelTerm.stepCount;
    require(fused >= 12 && compiled < kernel->instructions.size(), "The kernel must fuse its reads with the operations after them.");
    const konjugate::EntityValues overrides = {{40, -0.375}};
    const auto parameters = konjugate::resolveParameterValues(node, overrides);
    for (const double value : {2.0, 0.25, -0.5, -3.0, 1.0, -1.0}) {
        const konjugate::StateValues stage = {value * 1.5 + 0.1, 9, value};
        for (const double farValue : {9.0, 0.0}) {
        auto withFar = stage;
        withFar[1] = farValue;
        const konjugate::StateValues local = {withFar[2], withFar[0]};
        const auto expected = konjugate::reduceContributions(konjugate::evaluateContributionTasks(node, local, withFar, parameters, 0.625));
        std::vector<std::pair<std::size_t, double>> derivatives;
        konjugate::evaluateNodeStageKernel(*kernel, node, withFar, parameters, 0.625, nullptr, derivatives);
        require(derivatives.size() == expected.size(), "The kernel must give one derivative per state.");
        for (std::size_t index = 0; index < expected.size(); ++index) {
            require(derivatives[index].first == expected[index].first &&
                std::bit_cast<std::uint64_t>(derivatives[index].second) == std::bit_cast<std::uint64_t>(expected[index].second),
                "The kernel's derivative must equal the general path's to the bit.");
        }
        }
    }
    node.contributions.push_back(std::move(cases));
    const auto failing = konjugate::compileNodeStageKernel(node, 3);
    require(failing.has_value(), "A node with a case of no otherwise must still get a kernel.");
    const auto failingParameters = konjugate::resolveParameterValues(node, overrides);
    const konjugate::StateValues stage = {1, 9, 1};
    const konjugate::StateValues local = {stage[2], stage[0]};
    const auto message = [](auto&& run) {
        try { run(); } catch (const std::exception& error) { return std::string(error.what()); }
        return std::string();
    };
    std::vector<std::pair<std::size_t, double>> derivatives;
    const auto kernelMessage = message([&] { konjugate::evaluateNodeStageKernel(*failing, node, stage, failingParameters, 0, nullptr, derivatives); });
    const auto generalMessage = message([&] { konjugate::evaluateContributionTasks(node, local, stage, failingParameters, 0); });
    require(!kernelMessage.empty() && kernelMessage == generalMessage, "A case no branch of which holds must fail as the general path fails.");
}

// Terms many nodes share a program with are batched (TermBatch), and every node's derivatives with the batches' values are its kernel's
// without them, to the bit: every instruction a batch runs, a parameter plain, linked to a stored schedule, overridden live and under a
// recorded schedule, the time, a far end's sign, and a number each member has its own of. The same program over a state and over a
// parameter makes two batches; a program too
// few terms share, and one that branches, stay their kernels'; a value that is not finite is refused with the same message either way.
void termBatchesGiveTheKernelsValues() {
    using konjugate::CompiledExpression;
    using konjugate::ExpressionOperation;
    const auto operation = [&](ExpressionOperation code, std::vector<CompiledExpression> arguments) {
        CompiledExpression expression;
        expression.operation = code;
        expression.arguments = std::move(arguments);
        return expression;
    };
    const auto unary = [&](ExpressionOperation code, CompiledExpression argument) { return operation(code, {std::move(argument)}); };
    const auto sum = [&](std::vector<CompiledExpression> arguments) { return operation(ExpressionOperation::add, std::move(arguments)); };
    const auto x = [&] { return operation(ExpressionOperation::multiply, {literal(0.01), symbol("own", 0)}); };
    const auto bounded = [&] { return unary(ExpressionOperation::hyperbolicTangent, x()); };
    const auto everyOperation = sum({
        unary(ExpressionOperation::squareRoot, unary(ExpressionOperation::absolute, x())),
        unary(ExpressionOperation::exponential, x()),
        unary(ExpressionOperation::logarithm, sum({unary(ExpressionOperation::absolute, x()), literal(1)})),
        unary(ExpressionOperation::sine, x()), unary(ExpressionOperation::cosine, x()), unary(ExpressionOperation::tangent, x()),
        unary(ExpressionOperation::arcsine, bounded()), unary(ExpressionOperation::arccosine, bounded()), unary(ExpressionOperation::arctangent, x()),
        operation(ExpressionOperation::arctangent2, {symbol("own", 0), symbol("far", 1)}),
        unary(ExpressionOperation::hyperbolicSine, x()), unary(ExpressionOperation::hyperbolicCosine, x()),
        unary(ExpressionOperation::inverseHyperbolicSine, x()),
        unary(ExpressionOperation::inverseHyperbolicCosine, sum({unary(ExpressionOperation::absolute, x()), literal(1)})),
        unary(ExpressionOperation::inverseHyperbolicTangent, operation(ExpressionOperation::multiply, {literal(0.5), bounded()})),
        unary(ExpressionOperation::sign, x()), unary(ExpressionOperation::floor, x()), unary(ExpressionOperation::ceiling, x()),
        unary(ExpressionOperation::errorFunction, x()),
        operation(ExpressionOperation::minimum, {symbol("own", 0), symbol("far", 1)}),
        operation(ExpressionOperation::maximum, {symbol("own", 0), symbol("far", 1)}),
        operation(ExpressionOperation::power, {sum({unary(ExpressionOperation::absolute, x()), literal(1)}), literal(1.5)}),
        operation(ExpressionOperation::divide, {symbol("far", 1), sum({unary(ExpressionOperation::absolute, symbol("own", 0)), literal(2)})}),
        unary(ExpressionOperation::negate, symbol("t", 3)),
        literal(-0.0)
    });
    const auto difference = [&] { return sum({symbol("far", 1), unary(ExpressionOperation::negate, symbol("own", 0))}); };

    // Ramp from 1 to 3 over [0, 2], the stored schedule some gains follow; a recorded one moves gain 107 to 11 from t = 0.
    auto stored = std::make_shared<konjugate::ParameterSchedule>();
    stored->mode = konjugate::ParameterSchedule::Mode::ramp;
    stored->baseValue = 1;
    stored->targetValue = 3;
    stored->duration = 2;
    konjugate::ParameterSchedule recorded;
    recorded.parameterId = 107;
    recorded.mode = konjugate::ParameterSchedule::Mode::step;
    recorded.targetValue = 11;

    // 72 nodes, within one of a batch's chunks of 256 members, and 600, across two of its chunks' ends.
    for (const std::size_t nodes : {std::size_t{72}, std::size_t{600}}) {
    konjugate::ExecutionPlan plan;
    plan.initialStates.assign(nodes, 0);
    konjugate::WholeModelPlan whole;
    whole.nodes.resize(nodes);
    for (std::size_t index = 0; index < nodes; ++index) {
        auto& node = whole.nodes[index].stageNode;
        node.nodeId = index + 1;
        node.stateIndexes = {index};
        whole.nodes[index].integratedStates = {index};
        // Half the nodes read the gain as a parameter, the other half as the state two along: the same instructions, two batches.
        const bool gainIsState = index >= nodes / 2;
        const auto term = [&](std::size_t sequence, CompiledExpression expression) {
            konjugate::ContributionTask task;
            task.sequence = sequence;
            task.outputStateIndex = 0;
            task.bindings = {
                {"own", konjugate::BindingSource::localState, 0},
                {"far", konjugate::BindingSource::synchronizationSnapshot, 0},
                {"gain", gainIsState ? konjugate::BindingSource::synchronizationSnapshot : konjugate::BindingSource::parameter, 0},
                {"t", konjugate::BindingSource::simulationTime, 0}
            };
            task.bindings[0].valueIndex = 0;
            task.bindings[1].valueIndex = (index + 1) % nodes;
            task.bindings[2].valueIndex = (index + 2) % nodes;
            task.bindings[2].parameterIndex = 0;
            konjugate::CompiledParameter gain;
            gain.id = gain.controlId = 100 + index;
            // Every fourth node's gain linked to one shared parameter (its controlId), which a live value overrides below.
            if (index % 4 == 1) gain.controlId = 999;
            gain.value = 0.5 + 0.25 * static_cast<double>(index);
            gain.live = true;
            if (index % 3 == 0) gain.schedule = stored;
            task.parameters = {gain};
            task.expression = std::move(expression);
            task.program = konjugate::compileExpressionProgram(task.expression);
            return task;
        };
        node.contributions.push_back(term(0, difference()));
        node.contributions.push_back(term(1, operation(ExpressionOperation::multiply, {symbol("gain", 2), difference()})));
        auto farEnd = term(2, everyOperation);
        farEnd.negateOutput = index % 2 == 1;
        node.contributions.push_back(farEnd);
        // The same program with another number on every node: one batch, each member pushing its own.
        node.contributions.push_back(term(4, operation(ExpressionOperation::multiply, {literal(0.125 + static_cast<double>(index)), difference()})));
        // A program only five nodes have: left to their kernels.
        if (index < 5) node.contributions.push_back(term(3, literal(7)));
    }
    konjugate::compileStageKernels(plan, whole);
    require(whole.termBatches.size() == 5, "The shared programs must make five batches (the gain as a parameter and as a state apart).");
    require(whole.termBatchSlots == 4 * nodes, "Every term of the four shared programs must have a slot.");
    require(std::any_of(whole.termBatches.begin(), whole.termBatches.end(), [&](const auto& batch) { return batch.constants.size() == nodes; }),
        "A number the members differ in must be a column of their own numbers.");
    require(whole.summedNodeList.size() == nodes - 5 && !whole.everyNodeSummed && !whole.summedNodes[0] && whole.summedNodes[5],
        "The nodes whose every term is batched, and only those, must be summed in one pass.");
    for (std::size_t index = 0; index < 5; ++index) {
        require(whole.nodes[index].kernel && whole.nodes[index].kernel->sharedTermSlots[4] == std::numeric_limits<std::uint32_t>::max(),
            "A program too few terms share must stay its kernel's.");
    }

    const auto states = [&](double offset) {
        konjugate::StateValues values(nodes);
        for (std::size_t index = 0; index < nodes; ++index) values[index] = offset + std::sin(static_cast<double>(index) * 1.7) * 40;
        return values;
    };
    const auto check = [&](const konjugate::StateValues& stage, const konjugate::EntityValues& live, const std::vector<konjugate::ParameterSchedule>& schedules,
                           double time) {
        std::vector<double> shared;
        konjugate::evaluateTermBatches(whole, stage, live, schedules, time, shared);
        require(shared.size() == whole.termBatchSlots, "The batches must fill every slot.");
        std::vector<konjugate::EvaluatedContribution> held;
        // The nodes whose every term is batched, summed in one pass, give each state what its kernel gives it.
        std::vector<double> summed(nodes, std::numeric_limits<double>::quiet_NaN());
        require(konjugate::sumSharedTerms(whole, shared, summed), "Finite terms must be summed.");
        for (std::size_t index = 0; index < nodes; ++index) {
            const auto& wholeNode = whole.nodes[index];
            if (!whole.summedNodes[index]) continue;
            konjugate::NodeStageResult own;
            konjugate::evaluateNodeStageInto(wholeNode.stageNode, wholeNode, stage, live, schedules, time, 0.1, false, 0.1, held, nullptr, nullptr,
                own, false, nullptr);
            for (const auto& [local, value] : own.derivatives) {
                require(std::bit_cast<std::uint64_t>(summed[wholeNode.stageNode.stateIndexes[local]]) == std::bit_cast<std::uint64_t>(value),
                    "A summed node's derivative must be its kernel's to the bit.");
            }
        }
        for (std::size_t index = 0; index < nodes; ++index) {
            const auto& wholeNode = whole.nodes[index];
            konjugate::NodeStageResult batched, own;
            konjugate::evaluateNodeStageInto(wholeNode.stageNode, wholeNode, stage, live, schedules, time, 0.1, false, 0.1, held, nullptr, nullptr,
                batched, false, &shared);
            konjugate::evaluateNodeStageInto(wholeNode.stageNode, wholeNode, stage, live, schedules, time, 0.1, false, 0.1, held, nullptr, nullptr,
                own, false, nullptr);
            require(batched.derivatives.size() == own.derivatives.size() && batched.evaluatedContributions == own.evaluatedContributions,
                "A node's derivatives with the batches must list what its kernel lists.");
            for (std::size_t at = 0; at < own.derivatives.size(); ++at) {
                require(batched.derivatives[at].first == own.derivatives[at].first &&
                    std::bit_cast<std::uint64_t>(batched.derivatives[at].second) == std::bit_cast<std::uint64_t>(own.derivatives[at].second),
                    "A node's derivative with the batches must be its kernel's to the bit.");
            }
        }
    };
    check(states(0), {}, {}, 0.75);
    check(states(3), {{104, -2.5}, {141, 9}, {999, 4.5}}, {}, 1.25);
    check(states(-1), {}, {recorded}, 0.5);

    // A value that is not finite: refused, naming the same term, with the batches or without.
    auto broken = states(0);
    broken[7] = std::numeric_limits<double>::quiet_NaN();
    std::vector<double> shared;
    konjugate::evaluateTermBatches(whole, broken, {}, {}, 0, shared);
    std::vector<konjugate::EvaluatedContribution> held;
    const auto failure = [&](const std::vector<double>* values) {
        konjugate::NodeStageResult result;
        try {
            konjugate::evaluateNodeStageInto(whole.nodes[7].stageNode, whole.nodes[7], broken, {}, {}, 0, 0.1, false, 0.1, held, nullptr, nullptr,
                result, false, values);
        } catch (const std::exception& error) {
            return std::string(error.what());
        }
        return std::string();
    };
    std::vector<double> summed(nodes, 0);
    require(!konjugate::sumSharedTerms(whole, shared, summed), "A value that is not finite must leave the stage to the nodes.");
    const auto withBatches = failure(&shared);
    require(!withBatches.empty() && withBatches == failure(nullptr), "A value that is not finite must be refused as the kernel refuses it.");
    }

    const std::vector<konjugate::ExpressionInstruction> branching = {
        {konjugate::InstructionCode::symbol, 0, 0}, {konjugate::InstructionCode::jumpIfZero, 3, 0}, {konjugate::InstructionCode::literal, 0, 1}};
    require(!konjugate::batchableProgram(branching.data(), branching.size(), 1), "A program that branches must not be batched.");
    const std::vector<konjugate::ExpressionInstruction> outOfRange = {{konjugate::InstructionCode::symbol, 2, 0}};
    require(!konjugate::batchableProgram(outOfRange.data(), outOfRange.size(), 2), "A program reading past its inputs must not be batched.");
}

// A step timed as a whole is shared among the nodes that took part, by the terms each evaluated (shareMeasuredTime): the shares add up
// to the step's time exactly, follow the weights, and a node left out (a stepped one) gets none.
void measuredTimeIsSharedByWeight() {
    std::vector<std::uint64_t> shares(4, 0);
    shares[2] = 17;
    konjugate::shareMeasuredTime({1, 99, 1000, 2}, {true, true, false, true}, 1000003, shares);
    require(shares[2] == 17, "A node left out must keep what it had.");
    require(shares[0] + shares[1] + shares[3] == 1000003, "The shares must add up to the step's time exactly.");
    require(shares[1] > 90 * shares[0], "Shares must follow the terms evaluated.");
    require(shares[3] >= shares[0], "Twice the terms must not get less time.");

    std::vector<std::uint64_t> idle(3, 0);
    konjugate::shareMeasuredTime({0, 0, 0}, {true, true, true}, 10, idle);
    require(idle[0] + idle[1] + idle[2] == 10 && idle[0] >= 3 && idle[2] <= 4, "Nodes that evaluated nothing share the time equally.");

    std::vector<std::uint64_t> many(1000, 0);
    konjugate::shareMeasuredTime(std::vector<std::uint64_t>(1000, 1), std::vector<bool>(1000, true), 999, many);
    require(*std::max_element(many.begin(), many.end()) <= 2, "Rounding must spread over the nodes, not pile onto the last one.");
}

void evaluationSeparatesLocalSnapshotAndLiveParameterInputs() {
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    konjugate::ContributionTask task;
    task.sequence = 0;
    task.outputStateId = 5;
    task.bindings = {
        {"local", konjugate::BindingSource::localState, 2},
        {"remote", konjugate::BindingSource::synchronizationSnapshot, 3},
        {"gain", konjugate::BindingSource::parameter, 4}
    };
    task.parameters = {{4, 3, true}};
    task.bindings[0].valueIndex = 0;
    task.bindings[1].valueIndex = 1;
    task.bindings[2].parameterIndex = 0;
    task.expression = add({symbol("local", 0), symbol("remote", 1), symbol("gain", 2)});
    require(task.expression.operationCount() == 4, "Static expression work was not counted recursively.");
    node.contributions.push_back(std::move(task));

    const konjugate::StateValues local = {2, 999};
    const konjugate::StateValues snapshot = {-1, 5};
    const konjugate::EntityValues overrides = {{4, 7}};
    const auto evaluated = konjugate::evaluateContributionTasks(
        node, local, snapshot, konjugate::resolveParameterValues(node, overrides));
    require(evaluated.size() == 1, "The contribution task was not evaluated.");
    require(std::abs(evaluated.front().value - 14) < 1e-12,
        "Evaluation did not respect local state, synchronization snapshot and live parameter boundaries.");
}

// A time binding reads the substep's start time in a differential contribution and its end time
// in an algebraic one.
void timeBindingReadsSubstepStartForDerivativesAndTheEvaluationTimeForAlgebraicStates() {
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    konjugate::ContributionTask differential;
    differential.outputStateId = 5;
    differential.outputStateIndex = 0;
    differential.bindings = {{"t", konjugate::BindingSource::simulationTime, 0}};
    differential.expression = symbol("t", 0);
    node.contributions.push_back(differential);
    const auto evaluated = konjugate::evaluateContributionTasks(
        node, {0}, {0}, konjugate::resolveParameterValues(node, {}), 3.0, 0.5);
    require(evaluated.size() == 1 && evaluated.front().value == 3.0, "A differential time binding must read the substep start time.");

    // An algebraic value is g(x, t) at the instant its states represent: integrateNode passes the
    // substep start before the derivatives and the step end after the last update.
    std::vector<konjugate::ContributionTask> algebraicTasks = {differential};
    konjugate::StateValues local = {0};
    konjugate::applyAlgebraicTasks(algebraicTasks, local, konjugate::resolveParameterValues(algebraicTasks, {}), 3.0, 0.5, nullptr);
    require(local[0] == 3.0, "An algebraic time binding must read the time it is evaluated at.");
}

void parameterScheduleEvaluatesEachModeAndSupersedesEarlierSchedules() {
    using konjugate::ParameterSchedule;
    using konjugate::evaluateParameterSchedule;

    ParameterSchedule step;
    step.mode = ParameterSchedule::Mode::step;
    step.targetValue = 42;
    require(evaluateParameterSchedule(step, 0) == 42 && evaluateParameterSchedule(step, 1000) == 42,
        "A step schedule must hold its target value regardless of simulation time.");

    ParameterSchedule ramp;
    ramp.mode = ParameterSchedule::Mode::ramp;
    ramp.startTime = 2;
    ramp.duration = 4;
    ramp.baseValue = 0;
    ramp.targetValue = 8;
    require(evaluateParameterSchedule(ramp, 1) == 0, "A ramp must hold its base value before startTime.");
    require(std::abs(evaluateParameterSchedule(ramp, 2) - 0) < 1e-12, "A ramp must begin exactly at baseValue.");
    require(std::abs(evaluateParameterSchedule(ramp, 4) - 4) < 1e-12, "A ramp must be halfway through its transition at its midpoint.");
    require(std::abs(evaluateParameterSchedule(ramp, 6) - 8) < 1e-12, "A ramp must reach targetValue exactly at startTime + duration.");
    require(evaluateParameterSchedule(ramp, 100) == 8, "A ramp must hold its target value after the transition completes.");

    ParameterSchedule pulse;
    pulse.mode = ParameterSchedule::Mode::pulse;
    pulse.startTime = 5;
    pulse.duration = 2;
    pulse.baseValue = 1;
    pulse.targetValue = 9;
    require(evaluateParameterSchedule(pulse, 4) == 1, "A pulse must read as its base value before startTime.");
    require(evaluateParameterSchedule(pulse, 5) == 9, "A pulse must read as its target value starting exactly at startTime.");
    require(evaluateParameterSchedule(pulse, 6.9) == 9, "A pulse must still read as its target value just before it ends.");
    require(evaluateParameterSchedule(pulse, 7) == 1, "A pulse must return to its base value exactly at startTime + duration.");

    ParameterSchedule piecewise;
    piecewise.mode = ParameterSchedule::Mode::piecewise;
    piecewise.baseValue = -1;
    piecewise.samples = {{0, 0}, {2, 10}, {4, 10}, {6, 0}};
    require(evaluateParameterSchedule(piecewise, -5) == 0, "Piecewise must edge-hold the first sample before its range.");
    require(std::abs(evaluateParameterSchedule(piecewise, 1) - 5) < 1e-12, "Piecewise must linearly interpolate between samples.");
    require(evaluateParameterSchedule(piecewise, 3) == 10, "Piecewise must hold a flat segment between two equal-valued samples.");
    require(evaluateParameterSchedule(piecewise, 100) == 0, "Piecewise must edge-hold the last sample past its range.");

    // A later intervention (startTime 10) layered onto an earlier one (startTime 0) for the same
    // parameter must take over the instant it begins, and the earlier one must still govern
    // before that -- resolveParameterValues' "latest schedule that has already started" rule.
    konjugate::NodeExecutionPlan node;
    konjugate::ContributionTask task;
    task.parameters = {{7, 0, true}};
    node.contributions.push_back(task);
    const konjugate::EntityValues noOverrides;
    ParameterSchedule earlier;
    earlier.parameterId = 7;
    earlier.mode = ParameterSchedule::Mode::step;
    earlier.startTime = 0;
    earlier.targetValue = 100;
    ParameterSchedule later;
    later.parameterId = 7;
    later.mode = ParameterSchedule::Mode::step;
    later.startTime = 10;
    later.targetValue = 200;
    const std::vector<ParameterSchedule> schedules = {earlier, later};
    require(konjugate::resolveParameterValues(node, noOverrides, schedules, 5).front().front() == 100,
        "Before the later schedule starts, the earlier one must still govern.");
    require(konjugate::resolveParameterValues(node, noOverrides, schedules, 10).front().front() == 200,
        "The later schedule must take over the instant it starts.");
    require(konjugate::resolveParameterValues(node, noOverrides, {}, 999).front().front() == 0,
        "With no active schedules at all, resolution must fall through to the compiled constant unchanged.");
}

void parameterWaveformsEvaluateEachShapeAroundTheirBaseValue() {
    using konjugate::ParameterSchedule;
    using konjugate::evaluateParameterSchedule;
    const auto near = [](double actual, double expected) { return std::abs(actual - expected) < 1e-9; };

    ParameterSchedule wave;
    wave.mode = ParameterSchedule::Mode::waveform;
    wave.baseValue = 10;
    wave.amplitude = 3;
    wave.frequency = 0.5;  // a 2 s period
    wave.startTime = 4;

    wave.shape = ParameterSchedule::Shape::sine;
    require(near(evaluateParameterSchedule(wave, 3.9), 10), "A waveform must read as its base value before it starts.");
    require(near(evaluateParameterSchedule(wave, 4), 10), "A sine must start at its base value.");
    require(near(evaluateParameterSchedule(wave, 4.5), 13), "A sine must reach base + amplitude a quarter period in.");
    require(near(evaluateParameterSchedule(wave, 5), 10), "A sine must be back at its base value half a period in.");
    require(near(evaluateParameterSchedule(wave, 5.5), 7), "A sine must reach base - amplitude three quarters of a period in.");
    wave.phaseDegrees = 90;
    require(near(evaluateParameterSchedule(wave, 4), 13), "A phase of 90 degrees must start a sine at its peak.");
    wave.phaseDegrees = 0;

    wave.shape = ParameterSchedule::Shape::square;
    require(near(evaluateParameterSchedule(wave, 4), 13) && near(evaluateParameterSchedule(wave, 4.99), 13), "A square wave must be high for the first half of a period.");
    require(near(evaluateParameterSchedule(wave, 5), 7) && near(evaluateParameterSchedule(wave, 5.99), 7), "A square wave must be low for the second half.");
    wave.dutyCycle = 0.25;
    require(near(evaluateParameterSchedule(wave, 4.4), 13) && near(evaluateParameterSchedule(wave, 4.6), 7), "A square wave must be high for its duty cycle of the period.");
    wave.dutyCycle = 0;

    wave.shape = ParameterSchedule::Shape::triangle;
    require(near(evaluateParameterSchedule(wave, 4), 10) && near(evaluateParameterSchedule(wave, 4.5), 13) && near(evaluateParameterSchedule(wave, 5), 10)
        && near(evaluateParameterSchedule(wave, 5.5), 7) && near(evaluateParameterSchedule(wave, 6), 10),
        "A triangle wave must pass base, peak, base, trough, base over a period, starting at its base value.");
    require(near(evaluateParameterSchedule(wave, 4.25), 11.5), "A triangle wave must rise linearly.");

    wave.shape = ParameterSchedule::Shape::sawtooth;
    require(near(evaluateParameterSchedule(wave, 4), 10), "A sawtooth must start at its base value.");
    require(near(evaluateParameterSchedule(wave, 4.5), 11.5), "A sawtooth must rise linearly from its base value.");
    require(evaluateParameterSchedule(wave, 4.999) > 12.99 && evaluateParameterSchedule(wave, 4.999) < 13, "A sawtooth must be nearly at base + amplitude just before it drops.");
    require(near(evaluateParameterSchedule(wave, 5), 7), "A sawtooth must drop to base - amplitude half a period in.");
    require(near(evaluateParameterSchedule(wave, 5.5), 8.5) && near(evaluateParameterSchedule(wave, 6), 10), "A sawtooth must rise again from base - amplitude back to its base value.");

    // The window: it ends after `duration` and reads the base value again, and a duration of 0 never ends.
    wave.shape = ParameterSchedule::Shape::sine;
    wave.duration = 1;
    require(near(evaluateParameterSchedule(wave, 4.5), 13) && near(evaluateParameterSchedule(wave, 5), 10) && near(evaluateParameterSchedule(wave, 5.5), 10),
        "A waveform with a duration must read its base value after the window.");
    wave.duration = 0;
    require(near(evaluateParameterSchedule(wave, 4004.5), 13), "A waveform with no duration must go on for the rest of the run.");
}

void parameterNoiseIsSeededBoundedAndAFunctionOfTimeAlone() {
    using konjugate::ParameterSchedule;
    using konjugate::evaluateParameterSchedule;
    ParameterSchedule noise;
    noise.mode = ParameterSchedule::Mode::waveform;
    noise.shape = ParameterSchedule::Shape::noise;
    noise.baseValue = 100;
    noise.amplitude = 5;
    noise.frequency = 10;  // a new value every 0.1 s
    noise.seed = 42;

    // Held between draws, bounded by base +/- amplitude, and not constant.
    requireSameBits(evaluateParameterSchedule(noise, 0.0), evaluateParameterSchedule(noise, 0.099), "Noise must hold its value until the next draw.");
    double lowest = 1e9, highest = -1e9;
    for (int draw = 0; draw < 5000; ++draw) {
        const double value = evaluateParameterSchedule(noise, draw * 0.1 + 0.05);
        lowest = std::min(lowest, value);
        highest = std::max(highest, value);
        require(value >= 95 && value < 105, "Noise must stay within base +/- amplitude.");
    }
    require(lowest < 95.2 && highest > 104.8, "Noise must use its whole range.");
    require(evaluateParameterSchedule(noise, 0.05) != evaluateParameterSchedule(noise, 0.15), "Noise must change from one draw to the next.");

    // The same seed gives the same signal however it is asked for, and another seed gives another.
    ParameterSchedule again = noise;
    requireSameBits(evaluateParameterSchedule(noise, 123.456), evaluateParameterSchedule(again, 123.456), "Noise must be the same each time it is evaluated.");
    again.seed = 43;
    require(evaluateParameterSchedule(noise, 123.456) != evaluateParameterSchedule(again, 123.456), "A different seed must give a different signal.");

    // The mean of uniform noise is its base value.
    double sum = 0;
    for (int draw = 0; draw < 20000; ++draw) sum += evaluateParameterSchedule(noise, draw * 0.1 + 0.05);
    require(std::abs(sum / 20000 - 100) < 0.1, "Noise must average out to its base value.");
}

konjugate::ContributionTask literalAlgebraicTask(konjugate::EntityId outputStateId, std::size_t outputStateIndex, double literal) {
    konjugate::ContributionTask task;
    task.outputStateId = outputStateId;
    task.outputStateIndex = outputStateIndex;
    task.expression.operation = konjugate::ExpressionOperation::literal;
    task.expression.literal = literal;
    return task;
}

// Proves the real, solver-generic "sets the value" mechanism (NodeExecutionPlan::algebraicTasks +
// applyAlgebraicTasks) that replaced the earlier Euler-specific pseudo-derivative trick: an
// algebraic state's value is recomputed directly from its expression -- no stepSize, no current-
// value feedback anywhere in the computation -- so it snaps exactly to the target on the very
// first substep regardless of how mismatched the state's prior value was, and would compose
// identically under any future solver (a genuine recompute, not an integration).
void applyAlgebraicTasksSnapsMismatchedStateToTargetImmediately() {
    const std::vector<konjugate::ContributionTask> algebraicTasks = {literalAlgebraicTask(5, 0, 42)};
    konjugate::StateValues local = {0}; // deliberately far from the target (42).
    konjugate::applyAlgebraicTasks(algebraicTasks, local, konjugate::resolveParameterValues(algebraicTasks, {}), 0.0, 0.5, nullptr);
    require(local[0] == 42, "applyAlgebraicTasks did not write the target value directly into localStates.");
}

// Two algebraic tasks where the second depends on the first's own output state -- proves
// dependency order is respected within one pass, so a later task sees the earlier task's
// freshly-recomputed value, not a stale one.
void applyAlgebraicTasksResolveDependencyOrderWithinOnePass() {
    konjugate::ContributionTask first = literalAlgebraicTask(5, 0, 10);
    konjugate::ContributionTask second;
    second.outputStateId = 6;
    second.outputStateIndex = 1;
    second.bindings = {{"y", konjugate::BindingSource::localState, 5}};
    second.bindings[0].valueIndex = 0; // state 5 (first's output) lives at local index 0.
    second.expression.operation = konjugate::ExpressionOperation::add;
    second.expression.arguments = {
        {konjugate::ExpressionOperation::symbol, 0, "y", 0, {}},
        {konjugate::ExpressionOperation::literal, 1, "", std::numeric_limits<std::size_t>::max(), {}}
    };
    const std::vector<konjugate::ContributionTask> algebraicTasks = {first, second}; // dependency-sorted order.

    konjugate::StateValues local = {0, 0};
    konjugate::applyAlgebraicTasks(algebraicTasks, local, konjugate::resolveParameterValues(algebraicTasks, {}), 0.0, 0.5, nullptr);
    require(local[0] == 10, "The first algebraic task's own value was not recomputed correctly.");
    require(local[1] == 11, "The second algebraic task did not see the first task's freshly-recomputed value (expected 10+1=11).");
}

void applyAlgebraicTasksRejectsANonFiniteResult() {
    konjugate::ContributionTask task = literalAlgebraicTask(5, 0, 0);
    task.expression.operation = konjugate::ExpressionOperation::divide;
    task.expression.arguments = {
        {konjugate::ExpressionOperation::literal, 1, "", std::numeric_limits<std::size_t>::max(), {}},
        {konjugate::ExpressionOperation::literal, 0, "", std::numeric_limits<std::size_t>::max(), {}}
    };
    const std::vector<konjugate::ContributionTask> algebraicTasks = {task};
    konjugate::StateValues local = {0};
    bool threw = false;
    try {
        konjugate::applyAlgebraicTasks(algebraicTasks, local, konjugate::resolveParameterValues(algebraicTasks, {}), 0.0, 0.5, nullptr);
    } catch (const std::exception&) {
        threw = true;
    }
    require(threw, "A non-finite algebraic result should throw rather than silently corrupt localStates.");
}

// Rates and Updates: integrateNode advances only a node's rates. An update state is read as it stood at the start of
// the step (y = 10 here, from the snapshot), and the node hands it back untouched; applyUpdates works it out afterwards.
void integrateNodeReadsUpdatesAtTheStartOfTheStepAndLeavesThemAlone() {
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    node.substeps = 2;
    node.stateIndexes = {0, 1};
    node.algebraicTasks = {literalAlgebraicTask(5, 0, 99)}; // y = 99 once worked out, after the step

    konjugate::ContributionTask differential;
    differential.outputStateId = 6;
    differential.outputStateIndex = 1;
    differential.bindings = {{"y", konjugate::BindingSource::localState, 5}};
    differential.bindings[0].valueIndex = 0;
    differential.expression = {konjugate::ExpressionOperation::symbol, 0, "y", 0, {}};
    node.contributions = {differential};

    const auto result = konjugate::integrateNode(node, {10, 0}, {}, 0.0, 0.5);
    require(result.states[0] == 10, "integrateNode should hand back an update state as it stood at the start of the step.");
    require(std::abs(result.states[1] - 5) < 1e-12, "The rate should read y = 10 throughout the step (0 + 10 * 0.5 = 5).");
}

void taskExecutorBoundsConcurrentWorkAndPropagatesResults() {
    konjugate::TaskExecutor executor(2);
    std::atomic<int> active = 0;
    std::atomic<int> maximum = 0;
    std::vector<std::future<int>> futures;
    for (int value = 0; value < 8; ++value) {
        futures.push_back(executor.submit([value, &active, &maximum] {
            const auto current = ++active;
            auto observed = maximum.load();
            while (current > observed && !maximum.compare_exchange_weak(observed, current)) {}
            std::this_thread::sleep_for(std::chrono::milliseconds(20));
            --active;
            return value * value;
        }));
    }
    for (int value = 0; value < 8; ++value) require(futures[value].get() == value * value, "A worker result was not propagated.");
    require(maximum.load() == 2, "The task executor did not use exactly its bounded worker count.");
    require(executor.workerCount() == 2, "The task executor reported an incorrect worker count.");
}

void taskSubmissionPrioritizesEstimatedWorkAndKeepsStableTies() {
    std::vector<konjugate::NodeExecutionPlan> nodes(4);
    nodes[0].estimatedOperationsPerSubstep = 2;
    nodes[0].substeps = 2;
    nodes[1].estimatedOperationsPerSubstep = 8;
    nodes[1].substeps = 1;
    nodes[2].estimatedOperationsPerSubstep = 4;
    nodes[2].substeps = 2;
    nodes[3].estimatedOperationsPerSubstep = 1;
    nodes[3].substeps = 1;
    require(konjugate::planTaskSubmissionOrder(nodes) == std::vector<std::size_t>({1, 2, 0, 3}),
        "Task submission did not prioritize estimated work with stable ties.");
}

void dependencyGraphAggregatesParallelTasksAndPreservesDirection() {
    konjugate::ExecutionPlan plan;
    plan.nodes.resize(4);
    for (std::size_t index = 0; index < plan.nodes.size(); ++index) {
        plan.nodes[index].nodeId = index + 1;
        plan.nodes[index].stateIds = {index + 101};
        plan.stateNodes[plan.nodes[index].stateIds.front()] = plan.nodes[index].nodeId;
    }
    plan.nodes[0].stateIds.push_back(105);
    plan.stateNodes[105] = 1;
    plan.nodes[1].substeps = 2;

    konjugate::ContributionTask firstForward;
    firstForward.sequence = 0;
    firstForward.outputStateId = 102;
    firstForward.bindings = {
        {"first", konjugate::BindingSource::synchronizationSnapshot, 101},
        {"second", konjugate::BindingSource::synchronizationSnapshot, 105}
    };
    firstForward.expression = add({symbol("first"), symbol("second")});
    konjugate::ContributionTask secondForward;
    secondForward.sequence = 1;
    secondForward.outputStateId = 102;
    secondForward.bindings = {{"first", konjugate::BindingSource::synchronizationSnapshot, 101}};
    secondForward.expression = symbol("first");
    plan.nodes[1].contributions = {firstForward, secondForward};
    plan.nodes[1].estimatedOperationsPerSubstep = 4;

    konjugate::ContributionTask reverse;
    reverse.sequence = 0;
    reverse.outputStateId = 101;
    reverse.bindings = {{"remote", konjugate::BindingSource::synchronizationSnapshot, 102}};
    reverse.expression = symbol("remote");
    plan.nodes[0].contributions = {reverse};
    plan.nodes[0].estimatedOperationsPerSubstep = 1;

    const auto graph = konjugate::buildDependencyGraph(plan);
    require(graph.nodes.size() == 4 && graph.dependencies.size() == 2, "Dependency graph has an incorrect shape.");
    require(graph.componentCount == 3, "Disconnected components were not identified deterministically.");
    require(graph.nodes[0].component == graph.nodes[1].component && graph.nodes[2].component != graph.nodes[0].component,
        "Connected nodes were assigned to incorrect components.");
    const auto forward = std::find_if(graph.dependencies.begin(), graph.dependencies.end(), [](const auto& dependency) {
        return dependency.sourceNodeId == 1 && dependency.targetNodeId == 2;
    });
    require(forward != graph.dependencies.end(), "The forward dependency is missing.");
    require(forward->contributionTaskCount == 2, "Parallel contribution tasks were not aggregated.");
    require(forward->remoteBindingsPerSubstep == 3 && forward->remoteStateIds.size() == 2,
        "Remote bindings and unique communicated states were conflated.");
    require(forward->estimatedDependentOperationsPerSynchronization == 8 && forward->communicationWeight == 2,
        "Dependency weights are incorrect.");
    require(std::any_of(graph.dependencies.begin(), graph.dependencies.end(), [](const auto& dependency) {
        return dependency.sourceNodeId == 2 && dependency.targetNodeId == 1;
    }), "Reverse data flow was not preserved as a separate directed dependency.");
}

void greedyPartitionerBalancesIndependentWork() {
    konjugate::DependencyGraph graph;
    graph.nodes = {
        {1, 1, 1, 8, 0},
        {2, 1, 1, 7, 1},
        {3, 1, 1, 6, 2},
        {4, 1, 1, 5, 3}
    };
    graph.componentCount = 4;
    const auto partitioned = konjugate::createGreedyPartitionPlan(graph, 2);
    require(partitioned.effectivePartitions == 2, "The requested partition count was not created.");
    require(partitioned.partitions[0].computeWeight == 13 && partitioned.partitions[1].computeWeight == 13,
        "Independent computation was not balanced.");
    require(std::abs(partitioned.greedy.computeImbalance - 1) < 1e-12,
        "Balanced partitions reported an incorrect imbalance.");
    require(partitioned.greedy.computeImbalance < partitioned.roundRobin.computeImbalance,
        "Greedy placement did not improve on round robin for uneven work.");
}

void greedyPartitionerCanKeepExpensiveCommunicationLocal() {
    konjugate::DependencyGraph graph;
    graph.nodes = {
        {1, 1, 1, 1, 0},
        {2, 1, 1, 1, 0},
        {3, 1, 1, 1, 1}
    };
    graph.dependencies = {{1, 2, {101}, 1, 1, 1, 100}};
    graph.componentCount = 2;
    const auto partitioned = konjugate::createGreedyPartitionPlan(graph, 2);
    require(partitioned.assignments[0].partition == partitioned.assignments[1].partition,
        "A high-communication dependency was cut unnecessarily.");
    require(partitioned.greedy.communicationCutWeight == 0 && partitioned.roundRobin.communicationCutWeight == 100,
        "Communication-cut comparison is incorrect.");
    const auto balanceOnly = konjugate::createGreedyPartitionPlan(graph, 2, 0);
    const auto targetPartition = balanceOnly.assignments[1].partition;
    require(balanceOnly.assignments[0].partition != targetPartition,
        "The balance-only reference plan did not cut the dependency as expected.");
    require(balanceOnly.partitions[targetPartition].boundaryStateCount == 1,
        "The receiving partition did not report its exchanged boundary state.");
    require(balanceOnly.partitions[0].localStateCount + balanceOnly.partitions[1].localStateCount == 3,
        "Partition-local state accounting is incorrect.");
}

void greedyPartitionerClustersACommunicationRing() {
    konjugate::DependencyGraph graph;
    for (std::size_t index = 0; index < 12; ++index) {
        graph.nodes.push_back({index + 1, 1, 1, 10, 0});
    }
    for (std::size_t index = 0; index < graph.nodes.size(); ++index) {
        graph.dependencies.push_back({
            graph.nodes[index].nodeId,
            graph.nodes[(index + 1) % graph.nodes.size()].nodeId,
            {index + 101}, 1, 1, 1, 1
        });
    }
    graph.componentCount = 1;
    const auto partitioned = konjugate::createGreedyPartitionPlan(graph, 3);
    require(partitioned.greedy.communicationCutWeight <= 3,
        "The greedy partitioner fragmented a simple communication ring.");
    require(partitioned.greedy.communicationCutWeight < partitioned.roundRobin.communicationCutWeight,
        "Communication-aware placement did not improve on round robin for a ring.");
}

void partitionerSelectionUsesMetisWhenAvailable() {
    konjugate::DependencyGraph graph;
    for (std::size_t index = 0; index < 12; ++index) {
        graph.nodes.push_back({index + 1, 1, 1, 10, 0});
    }
    for (std::size_t index = 0; index < graph.nodes.size(); ++index) {
        graph.dependencies.push_back({
            graph.nodes[index].nodeId, graph.nodes[(index + 1) % graph.nodes.size()].nodeId,
            {index + 101}, 1, 1, 1, 1
        });
    }
    const auto automatic = konjugate::createPartitionPlan(graph, 3);
    require(automatic.requestedAlgorithm == "automatic", "The requested partition algorithm was not recorded.");
    require(automatic.assignments.size() == graph.nodes.size(), "The selected partitioner omitted graph nodes.");
    require(automatic.selected.computeImbalance >= 1, "The selected partition metrics were not reported.");
    if (konjugate::metisPartitionerAvailable()) {
        if (automatic.algorithm == "communicationAwareGreedy" && automatic.fallbackReason == "metisPartitioningFailed") {
            bool metisErrorCaught = false;
            try {
                static_cast<void>(konjugate::createPartitionPlan(graph, 3, 4, "metisKway"));
            } catch (const std::runtime_error&) {
                metisErrorCaught = true;
            }
            require(metisErrorCaught, "Failed METIS partitioning did not throw when explicitly requested.");
        } else {
            require(automatic.algorithm == "metisKway", "Automatic partitioning did not prefer an available METIS build.");
            const auto explicitMetis = konjugate::createPartitionPlan(graph, 3, 4, "metisKway");
            require(explicitMetis.algorithm == "metisKway" && explicitMetis.fallbackReason.empty(),
                "Explicit METIS partitioning unexpectedly fell back.");
        }
    } else {
        require(automatic.algorithm == "communicationAwareGreedy" && automatic.fallbackReason == "metisUnavailable",
            "Automatic partitioning did not report its METIS fallback.");
        bool unavailableRejected = false;
        try {
            static_cast<void>(konjugate::createPartitionPlan(graph, 3, 4, "metisKway"));
        } catch (const std::runtime_error&) {
            unavailableRejected = true;
        }
        require(unavailableRejected, "An explicit METIS request was accepted by a build without METIS.");
    }
}

konjugate::ExecutionPlan singleNodeRuntimePlan() {
    konjugate::ExecutionPlan plan;
    plan.initialStates = {1};
    plan.stateIds = {2};
    plan.stateIndexes = {{2, 0}};
    plan.stateNodes = {{2, 1}};
    konjugate::NodeExecutionPlan node;
    node.nodeId = 1;
    node.stateIds = {2};
    node.stateIndexes = {0};
    konjugate::ContributionTask contribution;
    contribution.outputStateId = 2;
    contribution.outputStateIndex = 0;
    contribution.bindings = {{"state", konjugate::BindingSource::localState, 2}};
    contribution.bindings[0].valueIndex = 0;
    contribution.expression = symbol("state");
    node.contributions = {contribution};
    plan.nodes = {node};
    return plan;
}

void partitionTransportWaitsForDelayedMessagesAndRejectsDuplicates() {
    konjugate::InMemoryPartitionTransport transport;
    auto delayed = std::async(std::launch::async, [&] {
        return transport.receive(2, 7, std::chrono::milliseconds(200));
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    transport.publish({1, 7, 2, {{3, 4}}});
    const auto received = delayed.get();
    require(received.states.at(3) == 4, "A delayed boundary message was not delivered intact.");

    transport.publish({1, 8, 2, {}});
    bool duplicateRejected = false;
    try {
        transport.publish({1, 8, 2, {}});
    } catch (const std::runtime_error&) {
        duplicateRejected = true;
    }
    require(duplicateRejected, "Duplicate boundary delivery was not rejected.");
}

void partitionTransportReportsMissingMessagesAndWorkerFailures() {
    konjugate::InMemoryPartitionTransport transport;
    bool missingRejected = false;
    try {
        static_cast<void>(transport.receive(0, 99, std::chrono::milliseconds(5)));
    } catch (const std::runtime_error&) {
        missingRejected = true;
    }
    require(missingRejected, "A missing boundary message did not time out.");

    const auto plan = singleNodeRuntimePlan();
    konjugate::PartitionRuntime runtime(0, plan, {0});
    auto failed = runtime.submit(transport, 1, {}, 0.1);
    transport.publish({1, 1, 0, {}});
    bool workerFailurePropagated = false;
    try {
        static_cast<void>(failed.get());
    } catch (const std::out_of_range&) {
        workerFailurePropagated = true;
    }
    require(workerFailurePropagated, "A partition worker failure was not propagated to the coordinator.");
}

void partitionRuntimeReplaysDeterministicallyThroughMessages() {
    const auto plan = singleNodeRuntimePlan();
    konjugate::PartitionRuntime runtime(0, plan, {0});
    konjugate::InMemoryPartitionTransport transport;
    const auto execute = [&](std::size_t synchronizationIndex) {
        auto future = runtime.submit(transport, synchronizationIndex, {}, 0.1);
        konjugate::PartitionBoundaryMessage message{1, synchronizationIndex, 0, {{2, 1}}};
        require(konjugate::partitionMessagePayloadBytes(message) == sizeof(konjugate::EntityId) + sizeof(double),
            "Boundary payload accounting is incorrect.");
        transport.publish(std::move(message));
        return future.get();
    };
    const auto first = execute(3);
    const auto replay = execute(3);
    require(first.nodes.size() == 1 && replay.nodes.size() == 1, "Partition execution omitted a node result.");
    require(first.nodes.front().states == replay.nodes.front().states &&
            std::abs(first.nodes.front().states.at(0) - 1.1) < 1e-12,
        "Partition replay was not deterministic.");
}

// A boundary message's states as values in the partition's agreed layout give the same results as by id, step after step with the
// result storage handed back, and the same payload accounting; values that do not match the layout are refused.
void partitionRuntimeReadsBoundaryValuesInItsLayout() {
    const auto plan = singleNodeRuntimePlan();
    konjugate::PartitionRuntime runtime(0, plan, {0});
    runtime.setBoundaryLayout({2});
    konjugate::InMemoryPartitionTransport transport;
    const auto execute = [&](std::size_t synchronizationIndex, std::vector<double> values) {
        auto future = runtime.submit(transport, synchronizationIndex, {}, 0.1);
        konjugate::PartitionBoundaryMessage message{1, synchronizationIndex, 0, {}, std::move(values)};
        transport.publish(std::move(message));
        return future.get();
    };
    konjugate::PartitionBoundaryMessage counted{1, 0, 0, {}, {1}};
    require(konjugate::partitionMessagePayloadBytes(counted) == sizeof(konjugate::EntityId) + sizeof(double),
        "Boundary values in a layout were not counted as a state's id and value.");
    for (std::size_t step = 1; step <= 3; ++step) {
        auto result = execute(step, {1});
        require(result.nodes.size() == 1 && result.nodes.front().nodeIndex == 0 && result.nodes.front().states.size() == 1 &&
                std::abs(result.nodes.front().states.at(0) - 1.1) < 1e-12,
            "A partition read its boundary values in its layout wrongly.");
        runtime.recycle(std::move(result));
    }
    bool mismatchRefused = false;
    try {
        static_cast<void>(execute(4, {1, 2}));
    } catch (const std::runtime_error&) {
        mismatchRefused = true;
    }
    require(mismatchRefused, "Boundary values that do not match the partition's layout were accepted.");
}

void automaticBackendSelectionAccountsForWorkAndCommunication() {
    using konjugate::BackendSelectionReason;
    using konjugate::ExecutionBackend;
    const auto light = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 800, 128, 0, 0, 0.25);
    require(light.backend == ExecutionBackend::serial && light.reason == BackendSelectionReason::belowParallelWorkThreshold,
        "A light model was parallelized automatically.");
    // Heavy work whose stage terms are mostly batched stays on one thread, unless a backend is asked for.
    const auto batched = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 8192, 128, 0, 0, 0.25, 0, true);
    require(batched.backend == ExecutionBackend::serial && batched.reason == BackendSelectionReason::stageTermsBatched,
        "Heavy work evaluated in batches was parallelized automatically.");
    const auto askedFor = konjugate::selectExecutionBackend(ExecutionBackend::partitioned, 8, 8192, 128, 0, 0, 0.25, 0, true);
    require(askedFor.backend == ExecutionBackend::partitioned && askedFor.reason == BackendSelectionReason::explicitSelection,
        "A backend asked for was not used for a model whose terms are batched.");
    const auto independent = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 8192, 128, 0, 0, 0.25);
    require(independent.backend == ExecutionBackend::partitioned && independent.reason == BackendSelectionReason::independentParallelWork,
        "Independent heavy work did not select partitioned execution.");
    const auto connected = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 8192, 128, 2, 20, 0.25);
    require(connected.backend == ExecutionBackend::partitioned && std::abs(connected.communicationCutFraction - 0.1) < 1e-12,
        "A low-cut connected graph did not select partitioned execution.");
    const auto dense = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 8192, 128, 9, 20, 0.25);
    require(dense.backend == ExecutionBackend::threadPool && dense.reason == BackendSelectionReason::partitionCommunicationCutTooHigh,
        "A communication-heavy partition plan did not fall back to the shared-memory thread pool.");
    const auto explicitBackend = konjugate::selectExecutionBackend(ExecutionBackend::threadPool, 8, 8192, 128, 20, 20, 0);
    require(explicitBackend.backend == ExecutionBackend::threadPool && explicitBackend.reason == BackendSelectionReason::explicitSelection,
        "An explicit backend selection was overridden.");
    // A robot imported with contact: a little node work and many states, mostly set by relationships, which every step
    // would hand to the workers. On one thread it ran in two thirds of the time.
    const auto manyStates = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 9, 1248, 128, 0, 0, 0.25, 19000);
    require(manyStates.backend == ExecutionBackend::serial && manyStates.reason == BackendSelectionReason::stateHandoverOutweighsWork,
        "Work smaller than the states handed to workers each step was parallelized automatically.");
    const auto fewStates = konjugate::selectExecutionBackend(ExecutionBackend::automatic, 8, 8192, 128, 0, 0, 0.25, 64);
    require(fewStates.backend == ExecutionBackend::partitioned, "Heavy work over few states should still be partitioned.");
}

}


// A shared parameter's stored schedule (sharedParameters[].schedule): compiled from the document
// itself, so every run follows it from step 0, beneath live control and recorded interventions.
konjugate::ExecutionPlan scheduledProject(const std::string& mode, const std::string& interpolation) {
    std::istringstream input(R"json({
        "format": "konjugate", "version": 1,
        "sharedParameters": [{"id": 30, "name": "Rate", "symbol": "rate", "value": 99, "mode": ")json" + mode + R"json(",
            "schedule": {"interpolation": ")json" + interpolation + R"json(", "samples": [[0, 1], [10, 3], [20, 3]]}}],
        "nodes": [{
            "id": 1, "name": "Tank",
            "states": [{"id": 11, "name": "X", "symbol": "x", "initialValue": 0}],
            "sourceTerms": [{
                "id": 21, "state": "x", "expression": "\\mathrm{rate}",
                "parameters": [{"id": 22, "name": "Rate", "symbol": "rate", "value": 5, "mode": "constant", "sharedParameterId": 30}],
                "expressionModel": {
                    "latex": "\\mathrm{rate}", "output": {"stateId": 11},
                    "bindings": [{"kind": "parameter", "parameterId": 22, "symbol": "rate", "label": "rate"}],
                    "mathJson": "rate"
                }
            }],
            "numerics": {"substepsPerGlobalStep": 4}
        }],
        "edges": []
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(input, document);
    return konjugate::compileExecutionPlan(document);
}

void storedParameterSchedulesDriveTheParameterBeneathLiveControl() {
    using konjugate::ParameterSchedule;
    // Hold: a staircase, each value kept until the next sample.
    ParameterSchedule hold;
    hold.mode = ParameterSchedule::Mode::piecewise;
    hold.hold = true;
    hold.samples = {{0, 1}, {10, 3}, {20, 5}};
    require(konjugate::evaluateParameterSchedule(hold, -1) == 1, "A held schedule edge-holds its first sample.");
    require(konjugate::evaluateParameterSchedule(hold, 9.999) == 1, "A held schedule keeps a sample's value until the next sample.");
    require(konjugate::evaluateParameterSchedule(hold, 10) == 3, "A held schedule takes a sample's value exactly at its time.");
    require(konjugate::evaluateParameterSchedule(hold, 25) == 5, "A held schedule edge-holds its last sample.");

    // The binary search agrees with a plain linear scan over a long, uneven series.
    ParameterSchedule longSeries;
    longSeries.mode = ParameterSchedule::Mode::piecewise;
    std::mt19937 random(7);
    std::uniform_real_distribution<double> gap(0.1, 2.0);
    std::uniform_real_distribution<double> level(-50, 50);
    double time = 0;
    for (int index = 0; index < 400; ++index) longSeries.samples.emplace_back(time += gap(random), level(random));
    for (double at = -1; at < time + 1; at += 0.37) {
        double expected = longSeries.samples.front().second;
        if (at >= longSeries.samples.back().first) expected = longSeries.samples.back().second;
        else for (std::size_t index = 1; index < longSeries.samples.size(); ++index) {
            const auto [t1, v1] = longSeries.samples[index];
            const auto [t0, v0] = longSeries.samples[index - 1];
            if (at > t0 && at <= t1) { expected = v0 + (at - t0) / (t1 - t0) * (v1 - v0); break; }
        }
        require(std::abs(konjugate::evaluateParameterSchedule(longSeries, at) - expected) < 1e-9, "Interpolation must match a linear scan.");
    }

    // Compiled from the document: the linked parameter follows its shared parameter's schedule, not
    // its own value (5) or the shared constant (99).
    const auto plan = scheduledProject("constant", "hold");
    require(plan.nodes.size() == 1 && plan.nodes.front().hasParameterSchedules, "A node reading a scheduled parameter is marked as such.");
    const auto at = [&](double simulationTime, const konjugate::EntityValues& live = {}, const std::vector<ParameterSchedule>& active = {}) {
        return konjugate::resolveParameterValues(plan.nodes.front(), live, active, simulationTime).front().front();
    };
    require(at(5) == 1 && at(10) == 3 && at(15) == 3, "The parameter follows its stored schedule.");
    // A constant parameter ignores live control, scheduled or not.
    require(at(5, {{30, 7}}) == 1, "A constant scheduled parameter ignores a live value.");

    // Integrated through the same integrateNode the runner uses: dx/dt = rate over 20 s in 1 s
    // steps (4 substeps each) gives 1·10 + 3·10 = 40 when held, and a ramp in between when linear.
    const auto integrate = [](const konjugate::ExecutionPlan& compiled) {
        auto states = compiled.initialStates;
        for (int step = 0; step < 20; ++step) {
            const auto result = konjugate::integrateNode(compiled.nodes.front(), states, {}, static_cast<double>(step), 1.0);
            states.at(compiled.nodes.front().stateIndexes.front()) = result.states.front();
        }
        return states.at(compiled.nodes.front().stateIndexes.front());
    };
    require(std::abs(integrate(plan) - 40) < 1e-9, "A held schedule integrates to the sum of its periods.");
    // Linear: the rate ramps 1 -> 3 over [0, 10], read at each quarter-step start: sum of 1 + 0.2·t
    // over t = 0, 0.25, ..., 9.75 times 0.25, then 3 for ten more seconds.
    double expected = 0;
    for (int quarter = 0; quarter < 40; ++quarter) expected += 0.25 * (1 + 0.2 * quarter * 0.25);
    expected += 30;
    require(std::abs(integrate(scheduledProject("constant", "linear")) - expected) < 1e-9, "A linear schedule is read at every substep.");

    // Live: a live value overrides the schedule, and a recorded intervention overrides both.
    const auto live = scheduledProject("live", "hold");
    const auto liveAt = [&](double simulationTime, const konjugate::EntityValues& values, const std::vector<ParameterSchedule>& active) {
        return konjugate::resolveParameterValues(live.nodes.front(), values, active, simulationTime).front().front();
    };
    require(liveAt(15, {}, {}) == 3, "A live scheduled parameter follows its schedule until it is set.");
    require(liveAt(15, {{30, 7}}, {}) == 7, "A live value takes over from the schedule.");
    ParameterSchedule intervention;
    intervention.parameterId = 30;
    intervention.mode = ParameterSchedule::Mode::step;
    intervention.startTime = 12;
    intervention.targetValue = 11;
    require(liveAt(11, {}, {intervention}) == 3 && liveAt(12, {}, {intervention}) == 11, "An intervention takes over from the schedule when it begins.");
}

// A recorded intervention (a scenario fork's scheduled change) reaches a partition worker: the
// partitioned backend integrates a node under it exactly as the shared integrateNode does, and
// differently from the same step with no intervention.
void partitionRuntimeAppliesActiveParameterSchedules() {
    using konjugate::ParameterSchedule;
    const auto plan = scheduledProject("live", "hold");
    ParameterSchedule intervention;
    intervention.parameterId = 30;
    intervention.mode = ParameterSchedule::Mode::piecewise;
    intervention.samples = {{0, 8}, {100, 8}};
    konjugate::PartitionRuntime runtime(0, plan, {0});
    konjugate::InMemoryPartitionTransport transport;
    const auto execute = [&](std::size_t synchronizationIndex, std::vector<ParameterSchedule> active) {
        auto future = runtime.submit(transport, synchronizationIndex, {}, 1.0, 5.0, std::chrono::seconds(5), nullptr, std::move(active));
        transport.publish({1, synchronizationIndex, 0, {{11, 0}}});
        return future.get().nodes.front().states.front();
    };
    const auto expected = konjugate::integrateNode(plan.nodes.front(), plan.initialStates, {}, 5.0, 1.0, nullptr, {intervention}).states.front();
    require(std::abs(expected - 8) < 1e-12, "The shared integrateNode applies the intervention (dx/dt = 8 for one second).");
    require(std::abs(execute(1, {intervention}) - expected) < 1e-12, "A partition worker did not apply an active parameter schedule.");
    require(std::abs(execute(2, {}) - 1) < 1e-12, "Without an intervention a partition worker follows the stored schedule.");
}

// A node ("Mechanism", 1) whose computational-node provider reads a state of another node ("Motor", 2).
konjugate::ExecutionPlan planWithRemoteNodeProviderBinding() {
    std::istringstream json(R"json({
        "format": "konjugate", "version": 1,
        "nodes": [
            {"id": 1, "name": "Mechanism", "states": [{"id": 11, "symbol": "angle", "initialValue": 0}], "sourceTerms": [],
             "implementation": {"kind": "python", "providerApiVersion": 1, "source": "provider source",
                 "bindings": [{"key": "torque", "kind": "state", "nodeId": 2, "stateId": 21}],
                 "outputs": [{"key": "angle", "stateId": 11, "setsValue": true}]}},
            {"id": 2, "name": "Motor", "states": [{"id": 21, "symbol": "torque", "initialValue": 0}], "sourceTerms": []}
        ],
        "edges": []
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(json, document);
    return konjugate::compileExecutionPlan(document);
}

class RecordingNodeEvaluator final : public konjugate::ProviderEvaluator {
public:
    std::vector<double> inputs;
    std::vector<double> evaluateBatch(const std::vector<const konjugate::ContributionTask*>&,
                                      const std::vector<std::span<const double>>&, double, double) override {
        throw std::runtime_error("This test expects only computational-node evaluation.");
    }
    std::vector<std::pair<std::string, double>> evaluateNode(
        const konjugate::NodeProviderTask&, std::span<const double> values, double, double) override {
        inputs.assign(values.begin(), values.end());
        return {{"angle", 1.0}};
    }
};

// The partitioned backend ships a node's remote states to it from its dependencies, so a node
// provider's reads of other nodes must be dependencies like an edge's.
void dependencyGraphCountsANodeProvidersReadsOfOtherNodes() {
    const auto graph = konjugate::buildDependencyGraph(planWithRemoteNodeProviderBinding());
    require(graph.dependencies.size() == 1, "A node provider's read of another node is not a dependency.");
    const auto& dependency = graph.dependencies.front();
    require(dependency.sourceNodeId == 2 && dependency.targetNodeId == 1, "The node provider's dependency has the wrong direction.");
    require(dependency.remoteStateIds == std::vector<konjugate::EntityId>{21}, "The node provider's remote state is not communicated.");
    require(graph.componentCount == 1, "A node provider and the node it reads should be one component.");
}

void partitionRuntimeHandsANodeProviderTheRemoteStatesItReads() {
    const auto plan = planWithRemoteNodeProviderBinding();
    konjugate::PartitionRuntime runtime(0, plan, {0});
    konjugate::InMemoryPartitionTransport transport;
    RecordingNodeEvaluator evaluator;
    auto future = runtime.submit(transport, 1, {}, 0.1, 0.0, std::chrono::milliseconds(1000), &evaluator);
    transport.publish({1, 1, 0, {{11, 0.0}, {21, 4.25}}});
    const auto result = future.get();
    require(evaluator.inputs.size() == 1 && evaluator.inputs.front() == 4.25,
        "A partition did not hand the node provider the other node's boundary value.");
    require(result.nodes.size() == 1 && result.nodes.front().states.at(0) == 1.0, "The partition lost the node provider's output.");
}

// A node program that gives what it is told to, at every call: from evaluateNode and as its outputs before the first step.
class ScriptedNodeEvaluator final : public konjugate::ProviderEvaluator {
public:
    std::vector<std::pair<std::string, double>> given;
    std::vector<double> evaluateBatch(const std::vector<const konjugate::ContributionTask*>&,
                                      const std::vector<std::span<const double>>&, double, double) override {
        throw std::runtime_error("This test expects only node programs.");
    }
    std::vector<std::pair<std::string, double>> evaluateNode(const konjugate::NodeProviderTask&, std::span<const double>, double, double) override {
        return given;
    }
    std::optional<std::vector<std::pair<std::string, double>>> initialNodeOutputs(const konjugate::NodeProviderTask&, std::span<const double>,
                                                                                   double) override {
        return given;
    }
};

// A node "Bank" with five states and a program (`header`: kind, version, updates) whose outputs a, b, c, a again and d are bound to
// them in that order, the states of `kind`; d sets its state's value when `dSetsValue`.
konjugate::ExecutionPlan planWithManyProgramOutputs(const std::string& header, const std::string& kind, bool dSetsValue) {
    std::istringstream json(R"json({
        "format": "konjugate", "version": 1,
        "nodes": [
            {"id": 1, "name": "Bank", "states": [
                {"id": 11, "symbol": "s1", "initialValue": 0, "kind": ")json" + kind + R"json("},
                {"id": 12, "symbol": "s2", "initialValue": 0, "kind": ")json" + kind + R"json("},
                {"id": 13, "symbol": "s3", "initialValue": 0, "kind": ")json" + kind + R"json("},
                {"id": 14, "symbol": "s4", "initialValue": 0, "kind": ")json" + kind + R"json("},
                {"id": 15, "symbol": "s5", "initialValue": 0, "kind": ")json" + kind + R"json("}], "sourceTerms": [],
             "implementation": {)json" + header + R"json(, "source": "program source",
                 "outputs": [{"key": "a", "stateId": 11}, {"key": "b", "stateId": 12}, {"key": "c", "stateId": 13}, {"key": "a", "stateId": 14},
                             {"key": "d", "stateId": 15, "setsValue": )json" + (dSetsValue ? "true" : "false") + R"json(}]}}
        ],
        "edges": []
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(json, document);
    return konjugate::compileExecutionPlan(document);
}

// What a call did: the states it left, or the error it stopped with (its message, code and the output it names).
struct ProgramOutcome {
    std::vector<double> states;
    std::string error;
    std::string code;
    std::string output;
    bool operator==(const ProgramOutcome& other) const {
        return error == other.error && code == other.code && output == other.output && states.size() == other.states.size() &&
            std::equal(states.begin(), states.end(), other.states.begin(), [](double left, double right) {
                return std::bit_cast<std::uint64_t>(left) == std::bit_cast<std::uint64_t>(right);
            });
    }
};

template <class Call>
ProgramOutcome programOutcome(Call call) {
    ProgramOutcome outcome;
    try {
        outcome.states = call();
    } catch (const konjugate::CodedError& error) {
        outcome.error = error.what();
        outcome.code = error.code();
        for (const auto& argument : error.arguments().items) if (argument.name == "output") outcome.output = argument.text;
    } catch (const std::exception& error) {
        outcome.error = error.what();
    }
    return outcome;
}

// `call` on the plan as built (its outputs indexed) and on a copy without the index (a search over them, as before the index and for a
// task built by hand): the same states to the bit, or the same error, either way.
template <class Call>
ProgramOutcome sameWithAndWithoutIndex(const konjugate::ExecutionPlan& plan, Call call, const std::string& what) {
    require(plan.nodes.front().nodeProvider->indexedOutputs == plan.nodes.front().nodeProvider->outputs.size(),
        what + ": the plan should index its program's outputs.");
    auto searched = plan;
    searched.nodes.front().nodeProvider->indexedOutputs = std::numeric_limits<std::size_t>::max();
    const auto indexed = programOutcome([&] { return call(plan); });
    require(indexed == programOutcome([&] { return call(searched); }), what + ": the index changed what the program's outputs did.");
    return indexed;
}

// Outputs given in their bound order, in another, more than once, missing, undeclared or not finite reach the same states, or stop the
// run with the same error, whether the plan finds them by its index or by a search (executionPlan.cpp, nodeProviderOutputSlot).
void nodeProgramOutputsMatchTheirBindingsByKey() {
    using Given = std::vector<std::pair<std::string, double>>;
    const Given inOrder{{"a", 1}, {"b", 2}, {"c", 3}, {"a", 4}, {"d", 5}};
    const Given shuffled{{"d", 5}, {"c", 3}, {"a", 1}, {"b", 2}};
    const Given repeated{{"b", 2}, {"a", 1}, {"a", 10}, {"c", 3}, {"d", 5}, {"b", 20}};
    const Given undeclared{{"a", 1}, {"b", 2}, {"zz", 7}, {"c", 3}};
    const Given nonFinite{{"a", 1}, {"b", std::numeric_limits<double>::quiet_NaN()}, {"c", 3}};
    ScriptedNodeEvaluator evaluator;

    // Each substep (integrateNode, as a node by node run): the rates and d's value; a key bound twice reaches its first state only.
    const auto rates = planWithManyProgramOutputs(R"("kind": "python", "providerApiVersion": 1)", "rate", true);
    const auto step = [&](const konjugate::ExecutionPlan& plan) {
        return konjugate::integrateNode(plan.nodes.front(), plan.initialStates, {}, 0.0, 1.0, &evaluator).states;
    };
    for (const auto* given : {&inOrder, &shuffled, &repeated}) {
        evaluator.given = *given;
        const auto outcome = sameWithAndWithoutIndex(rates, step, "A substep");
        require(outcome.error.empty(), "A substep should take every declared output: " + outcome.error);
        const double a = given == &repeated ? 11 : given == &inOrder ? 5 : 1; // a given twice adds up in the first state bound to it
        const double b = given == &repeated ? 22 : 2;
        require(outcome.states == std::vector<double>({a, b, 3, 0, 5}), "Each output should reach the first state bound to its key.");
    }
    evaluator.given = undeclared;
    require(sameWithAndWithoutIndex(rates, step, "An undeclared output").error ==
        "A computational-node provider returned an undeclared output key 'zz'.", "An undeclared output key should stop the run by name.");
    evaluator.given = nonFinite;
    const auto stopped = sameWithAndWithoutIndex(rates, step, "A non-finite output");
    require(stopped.code == "nodeProgramNonFinite" && stopped.output == "b", "A non-finite output should stop the run naming it.");

    // Values into Update states set after the step (applyProgramUpdates): undeclared keys are passed over.
    const auto updates = planWithManyProgramOutputs(R"("kind": "python", "providerApiVersion": 2)", "update", false);
    const auto update = [&](const konjugate::ExecutionPlan& plan) {
        auto states = plan.initialStates;
        konjugate::applyProgramUpdates(plan, plan.initialStates, states, {}, {}, 0.0, &evaluator);
        return states;
    };
    for (const auto* given : {&inOrder, &shuffled, &repeated, &undeclared}) {
        evaluator.given = *given;
        const auto outcome = sameWithAndWithoutIndex(updates, update, "Updates after the step");
        require(outcome.error.empty(), "Updates after the step should not stop: " + outcome.error);
    }
    evaluator.given = repeated;
    require(sameWithAndWithoutIndex(updates, update, "Repeated updates").states == std::vector<double>({10, 20, 3, 0, 5}),
        "An Update state should take the last value given for its key, the second bound to it nothing.");

    // Values that settle in the update phase (applyUpdates): each output reads the first value given for its key, and one not given stops
    // the run by name.
    const auto settling = planWithManyProgramOutputs(R"("kind": "python", "providerApiVersion": 2, "updates": "settle")", "update", false);
    const auto settle = [&](const konjugate::ExecutionPlan& plan) {
        auto states = plan.initialStates;
        konjugate::applyUpdates(plan, states, {}, {}, 0.0, true, 0.0, &evaluator);
        return states;
    };
    evaluator.given = repeated;
    const auto settled = sameWithAndWithoutIndex(settling, settle, "Settling values");
    require(settled.states == std::vector<double>({1, 2, 3, 1, 5}), "A settled value should be the first given for its key.");
    evaluator.given = {{"b", 2}, {"c", 3}, {"d", 5}};
    require(sameWithAndWithoutIndex(settling, settle, "A settling value not given").error == "The program on node 1 gave no output a.",
        "A settling output not given should stop the run by name.");

    // Outputs before the first step (applyInitialNodeOutputs, an older C++ program's): only values, the first state of each key.
    const auto initial = planWithManyProgramOutputs(R"("kind": "cpp", "providerApiVersion": 1)", "rate", true);
    const auto start = [&](const konjugate::ExecutionPlan& plan) {
        auto states = plan.initialStates;
        konjugate::applyInitialNodeOutputs(plan, states, {}, {}, 0.0, &evaluator);
        return states;
    };
    evaluator.given = repeated;
    require(sameWithAndWithoutIndex(initial, start, "Outputs before the first step").states == std::vector<double>({0, 0, 0, 0, 5}),
        "Only a value-setting output should be written before the first step.");
    evaluator.given = {{"zz", 7}, {"d", std::numeric_limits<double>::infinity()}};
    const auto initialStopped = sameWithAndWithoutIndex(initial, start, "A non-finite output before the first step");
    require(initialStopped.code == "nodeProgramNonFinite" && initialStopped.output == "d",
        "A non-finite value before the first step should stop the run naming it.");
}

// The parts a result records (docs/proposals/unifiedEntityEditors.md, decision 11): a node's own term, and a relationship running both
// ways at each end, the far end negated; each worked out from a sample's states and the parameters as they stand, live values too.
void recordedPartsAreEachTermsValueAtASample() {
    std::istringstream json(R"json({
        "format": "konjugate", "version": 1,
        "nodes": [
            {"id": 1, "name": "Heater", "states": [{"id": 11, "name": "Temperature", "symbol": "temperature", "initialValue": 350}],
             "sourceTerms": [{
                "id": 21, "state": "temperature", "expression": "\\mathrm{power}",
                "parameters": [{"id": 22, "name": "Power", "symbol": "power", "value": 2, "mode": "constant"}],
                "expressionModel": {
                    "latex": "\\mathrm{power}", "output": {"stateId": 11},
                    "bindings": [{"kind": "parameter", "parameterId": 22, "symbol": "power", "label": "power"}],
                    "mathJson": "power"
                }
             }]},
            {"id": 2, "name": "Block", "states": [{"id": 12, "name": "Temperature", "symbol": "temperature", "initialValue": 300}], "sourceTerms": []}
        ],
        "edges": [{
            "id": 3, "name": "Conduction", "directionality": "bidirectional",
            "source": {"nodeId": 1, "stateId": 11}, "target": {"nodeId": 2, "stateId": 12},
            "parameters": [{"id": 13, "name": "Conductance", "symbol": "k", "value": 0.5, "mode": "live"}],
            "equation": "k\\cdot(sourceTemperature-targetTemperature)",
            "equationModel": {
                "bindings": [
                    {"symbol": "sourceTemperature", "kind": "state", "role": "source", "stateId": 11, "nodeId": 1},
                    {"symbol": "targetTemperature", "kind": "state", "role": "target", "stateId": 12, "nodeId": 2},
                    {"symbol": "k", "kind": "parameter", "parameterId": 13}
                ],
                "mathJson": ["Multiply", "k", ["Add", "sourceTemperature", ["Negate", "targetTemperature"]]],
                "output": {"role": "target", "stateId": 12}
            }
        }]
    })json");
    boost::property_tree::ptree document;
    boost::property_tree::read_json(json, document);
    const auto plan = konjugate::compileExecutionPlan(document);
    const auto parts = konjugate::recordedParts(plan);
    const auto find = [&](konjugate::EntityId sourceId, konjugate::EntityId stateId, bool negated) {
        for (std::size_t index = 0; index < parts.size(); ++index) {
            if (parts[index].sourceId == sourceId && parts[index].stateId == stateId && parts[index].negated == negated) return index;
        }
        throw std::runtime_error("A part was not recorded.");
    };
    require(parts.size() == 3, "A node's own term and a two-way relationship's two ends are three parts.");
    const auto own = find(21, 11, false);
    const auto target = find(3, 12, false);
    const auto farEnd = find(3, 11, true);
    const auto states = plan.initialStates;
    const auto values = konjugate::evaluateRecordedParts(plan, states, {}, {}, 0);
    require(values.size() == parts.size(), "Every recorded part has a value.");
    require(values[own] == 2, "A node's own term is its value.");
    require(values[target] == 25, "A relationship's term is k times the difference, 0.5 * 50.");
    require(values[farEnd] == -25, "At its far end a two-way relationship's term is negated.");
    // A live value moved during a run is the value the part is worked out with.
    const auto moved = konjugate::evaluateRecordedParts(plan, states, {{13, 1.0}}, {}, 0);
    require(moved[target] == 50 && moved[farEnd] == -50, "A part is worked out with a parameter's live value.");
    require(states == plan.initialStates, "Working out the parts changed the states.");
}

int main() {
    try {
        deterministicReductionUsesTaskSequence();
        reusedBuffersGiveTheSameReductionAndParameters();
        measuredTimeIsSharedByWeight();
        stageKernelMatchesTheGeneralPath();
        kernelInstructionsGiveTheGeneralPathsValues();
        termBatchesGiveTheKernelsValues();
        conditionalExpressionsPickTheFirstMatchingBranch();
        evaluationSeparatesLocalSnapshotAndLiveParameterInputs();
        timeBindingReadsSubstepStartForDerivativesAndTheEvaluationTimeForAlgebraicStates();
        parameterScheduleEvaluatesEachModeAndSupersedesEarlierSchedules();
        parameterWaveformsEvaluateEachShapeAroundTheirBaseValue();
        parameterNoiseIsSeededBoundedAndAFunctionOfTimeAlone();
        storedParameterSchedulesDriveTheParameterBeneathLiveControl();
        applyAlgebraicTasksSnapsMismatchedStateToTargetImmediately();
        applyAlgebraicTasksResolveDependencyOrderWithinOnePass();
        applyAlgebraicTasksRejectsANonFiniteResult();
        integrateNodeReadsUpdatesAtTheStartOfTheStepAndLeavesThemAlone();
        taskExecutorBoundsConcurrentWorkAndPropagatesResults();
        taskSubmissionPrioritizesEstimatedWorkAndKeepsStableTies();
        dependencyGraphAggregatesParallelTasksAndPreservesDirection();
        dependencyGraphCountsANodeProvidersReadsOfOtherNodes();
        greedyPartitionerBalancesIndependentWork();
        greedyPartitionerCanKeepExpensiveCommunicationLocal();
        greedyPartitionerClustersACommunicationRing();
        partitionerSelectionUsesMetisWhenAvailable();
        partitionTransportWaitsForDelayedMessagesAndRejectsDuplicates();
        partitionTransportReportsMissingMessagesAndWorkerFailures();
        partitionRuntimeReplaysDeterministicallyThroughMessages();
        partitionRuntimeReadsBoundaryValuesInItsLayout();
        partitionRuntimeAppliesActiveParameterSchedules();
        partitionRuntimeHandsANodeProviderTheRemoteStatesItReads();
        nodeProgramOutputsMatchTheirBindingsByKey();
        automaticBackendSelectionAccountsForWorkAndCommunication();
        recordedPartsAreEachTermsValueAtASample();
        std::cout << "Execution plan tests passed.\n";
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
