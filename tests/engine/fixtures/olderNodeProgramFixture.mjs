/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A node that is a C++ program in the older format (version 1, a konjugate::sdk::v1::NodeProvider), as an FMU writes it under Euler,
// node by node (docs/proposals/oneCompilerEveryPlatform.md, recommendation 12): "Controller" reads another node's state (Plant's level,
// from the step's snapshot), its own state as it advances (its integral), a live shared parameter (the FMU's input "gain") and the time, from its context; it reports a rate (its
// integral) and a value it sets (its command), over three substeps; it counts its calls, so the FMU must call it as often as the engine;
// and it gives an output before the first step (initialOutputs), as the engine asks for at a fresh run's start. Plant's level is driven
// by the command through a relationship. Used by tests/fmiCodeGen.test.mjs and tests/engine/fmiExportFidelity.mjs.

export const olderNodeIds = { plant: 1, controller: 2 };
export const olderStateIds = { level: 11, integral: 21, command: 22 };
export const olderStateNames = { 11: 'Plant.Level', 21: 'Controller.Integral', 22: 'Controller.Command' };

// It includes what it uses (std::sin from <cmath>): libc++ on macOS brings <cmath> in through the SDK's header, libstdc++ and MSVC do not.
export const controllerSource = `#include <konjugate/relationshipProvider.hpp>
#include <cmath>
#include <cstddef>
#include <memory>
#include <span>
#include <vector>
class Controller final : public konjugate::sdk::v1::NodeProvider {
public:
    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        return {"controller", "Controller", {{"level", "level", ""}, {"own", "own", ""}, {"gain", "gain", ""}},
            {{"integral", "integral", ""}, {"command", "command", ""}}};
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        calls_ += 1;
        const double error = 1.0 - context.inputs.at("level");
        outputs.addGradient("integral", error);
        outputs.addGradient("command", context.inputs.at("gain") * error + 0.1 * context.inputs.at("own")
            + 0.01 * std::sin(context.simulationTime) + 1e-3 * calls_ * context.stepSize);
    }
    bool initialOutputs(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        outputs.addGradient("command", 0.5 * context.inputs.at("gain"));
        return true;
    }
    std::vector<std::byte> checkpoint() const override {
        const auto* bytes = reinterpret_cast<const std::byte*>(&calls_);
        return {bytes, bytes + sizeof calls_};
    }
    void restore(std::span<const std::byte> payload) override {
        auto* bytes = reinterpret_cast<std::byte*>(&calls_);
        for (std::size_t index = 0; index < sizeof calls_ && index < payload.size(); ++index) bytes[index] = payload[index];
    }
private:
    double calls_ = 0;
};
std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() { return std::make_unique<Controller>(); }
`;

export function olderNodeProgramDocument(run = {}) {
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Older node program' },
        sharedParameters: [{ id: 40, name: 'Gain', symbol: 'gain', value: 2, unit: '', mode: 'live', control: { minimum: 0, maximum: 5, step: 0.1 } }],
        nodes: [
            {
                id: olderNodeIds.plant, name: 'Plant', numerics: { substepsPerGlobalStep: 1 },
                states: [{ id: olderStateIds.level, name: 'Level', symbol: 'level', initialValue: 0.2, unit: '' }],
                sourceTerms: [{
                    id: 101, state: 'level', expression: '-0.5 \\cdot level',
                    expressionModel: {
                        latex: '-0.5 \\cdot level', output: { stateId: olderStateIds.level },
                        bindings: [{ kind: 'state', nodeId: olderNodeIds.plant, stateId: olderStateIds.level, symbol: 'level' }],
                        mathJson: ['Multiply', -0.5, 'level']
                    },
                    parameters: []
                }]
            },
            {
                id: olderNodeIds.controller, name: 'Controller', numerics: { substepsPerGlobalStep: 3 },
                states: [
                    { id: olderStateIds.integral, name: 'Integral', symbol: 'integral', initialValue: 0, unit: '' },
                    { id: olderStateIds.command, name: 'Command', symbol: 'command', initialValue: 0, unit: '', kind: 'update' }
                ],
                sourceTerms: [],
                implementation: {
                    kind: 'cpp', providerApiVersion: 1, source: controllerSource,
                    bindings: [
                        { key: 'level', kind: 'state', nodeId: olderNodeIds.plant, stateId: olderStateIds.level },
                        { key: 'own', kind: 'state', nodeId: olderNodeIds.controller, stateId: olderStateIds.integral },
                        { key: 'gain', kind: 'parameter', sharedParameterId: 40 }
                    ],
                    outputs: [{ key: 'integral', stateId: olderStateIds.integral }, { key: 'command', stateId: olderStateIds.command, setsValue: true }]
                }
            }
        ],
        edges: [{
            id: 301, name: 'Command drives the plant',
            source: { nodeId: olderNodeIds.controller, stateId: olderStateIds.command }, target: { nodeId: olderNodeIds.plant, stateId: olderStateIds.level },
            directionality: 'directed',
            equationModel: {
                latex: 'u', bindings: [{ kind: 'state', role: 'source', nodeId: olderNodeIds.controller, stateId: olderStateIds.command, symbol: 'u' }],
                output: { role: 'target', stateId: olderStateIds.level }, mathJson: 'u'
            },
            parameters: []
        }],
        runConfigurations: [{ id: 900, name: 'Fixture', globalTimeStep: 0.05, outputInterval: 0.05, targetTime: 2, ...run }],
        activeRunConfigurationId: 900
    };
}
