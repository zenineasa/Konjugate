/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The projects tests/engine/sspExport.mjs exports as SSP and runs again, and tests/engine/sspOmsimulator.mjs hands to OMSimulator:
// built here once so both test the same projects.

import { readFile } from 'node:fs/promises';
import { installOrReuseFmu } from '../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../src/fmiResolver.mjs';
import { fmiNodeFromPorts, implementationForFile } from '../src/nodeProgram.mjs';
import { settingRelationship } from '../src/boxPorts.mjs';
import { portNodeDocument } from '../src/rootPortTerminals.mjs';
import { declareRootPort } from '../src/components.mjs';
import { readSspArchive } from '../src/sspPackage.mjs';
import { importSspSystem } from '../src/sspImport.mjs';
import { libraryPreparer, omSimulatorPackage } from './sspFixtures.mjs';

// An FMU installed in the library and placed as a node, with a part Konjugate runs reading its first output: a state following it,
// (src − tgt) / tau, and an Update a setting relationship copies it to.
export async function fmuBesideKonjugate(directory, fmuPath, { step, output, stop }) {
    const installed = await installOrReuseFmu(directory, await readFile(fmuPath));
    const ports = await describeInstalledFmuPorts(directory, installed.guid, installed.version);
    let id = 100;
    const built = fmiNodeFromPorts({ id: 1, name: ports.name, states: [] }, { guid: installed.guid, version: installed.version, ports, newId: () => { id += 1; return id; }, takenNames: [] });
    const fmuNode = { id: 1, name: ports.name, position: [0, 0, 0], states: built.states, sourceTerms: [], numerics: { substepsPerGlobalStep: 1 }, implementation: implementationForFile(built.implementation) };
    const first = built.implementation.outputs[0];
    const follower = { id: 2, name: 'Probe', position: [6, 0, 0], states: [{ id: 3, name: 'Follower', symbol: 'follower', initialValue: 0, unit: '', kind: 'rate' }], sourceTerms: [] };
    const copy = { id: 6, name: 'Copy', position: [6, 4, 0], states: [{ id: 7, name: 'Value', symbol: 'value', initialValue: 0, unit: '', kind: 'update' }], sourceTerms: [] };
    const follow = {
        id: 4, name: 'Follow', source: { nodeId: 1, stateId: first.stateId }, target: { nodeId: 2, stateId: 3 }, directionality: 'directed', equation: '\\frac{\\mathrm{src}-\\mathrm{tgt}}{\\tau}',
        equationModel: {
            latex: '\\frac{\\mathrm{src}-\\mathrm{tgt}}{\\tau}', output: { role: 'target', stateId: 3 },
            bindings: [{ kind: 'state', role: 'source', nodeId: 1, stateId: first.stateId, symbol: 'src' }, { kind: 'state', role: 'target', nodeId: 2, stateId: 3, symbol: 'tgt' }, { kind: 'parameter', parameterId: 5, symbol: 'tau' }],
            mathJson: ['Divide', ['Add', 'src', ['Negate', 'tgt']], 'tau']
        },
        parameters: [{ id: 5, name: 'tau', symbol: 'tau', value: 2, unit: 's', mode: 'constant' }]
    };
    const nodes = [fmuNode, follower, copy];
    const edges = [follow, settingRelationship({ id: 8, source: { nodeId: 1, stateId: first.stateId }, target: { nodeId: 6, stateId: 7 }, nodes })];
    const document = {
        format: 'konjugate', version: 1, metadata: { units: 'SI' },
        runConfigurations: [{ id: 900, name: 'Run', globalTimeStep: step, outputInterval: output, targetTime: stop, method: 'nodeByNode' }], activeRunConfigurationId: 900,
        nodes, edges
    };
    // Both states of the part Konjugate runs are the project's out ports, so the opened SSP shows them and they are compared: the
    // follower, and the copy, which is what the cut at the FMU exists for (the FMU's output reaching the part).
    const withFollower = declareRootPort(document, { stateId: 3, name: 'follower', direction: 'out', componentName: 'Probe' }).document;
    return declareRootPort(withFollower, { stateId: 7, name: 'copy', direction: 'out' }).document;
}

// The PID controller example (examples/pidController/HeatedRoomPid.kjt, its document `pid`) with its room in kelvin (its start and
// outside temperature shifted with it, so the same physics), read by the controller's measurement in degC through the binding's
// unit conversion: an SSP 1.0 connection then carries K → degC as SSP's units.
export function kelvinPid(pid) {
    const kelvin = structuredClone(pid);
    const room = kelvin.nodes.find((node) => node.name === 'Room');
    const temperature = room.states.find((state) => state.name === 'Temperature');
    Object.assign(temperature, { unit: 'K', initialValue: temperature.initialValue + 273.15 });
    const outside = room.sourceTerms.flatMap((term) => term.parameters ?? []).concat(room.parameters ?? []).find((parameter) => parameter.symbol === 'outside');
    Object.assign(outside, { unit: 'K', value: outside.value + 273.15 });
    const controller = kelvin.nodes.find((node) => node.implementation?.kind === 'fmi');
    controller.implementation.bindings.find((binding) => binding.key === 'measurement').transform = { factor: 1, offset: -273.15, from: 'units' };
    return kelvin;
}

// OMSimulator's Nested system (tests/fixtures/ssp/omsimulator) opened, with a part added in Konjugate: a follower of Source's x, an
// out port set from it, and the follower itself a port, installed in the library at `directory`.
export async function nestedWithKonjugatePart(directory) {
    const nestedPkg = await omSimulatorPackage('Nested');
    const nested = (await importSspSystem(readSspArchive(nestedPkg.bytes, { fileName: 'omsNested.ssp' }), { prepareFmu: libraryPreparer(directory) })).document;
    const source = nested.nodes.find((node) => node.name === 'Source');
    const sourceX = source.implementation.outputs.find((item) => item.key === 'x').stateId;
    // Ids far above the import's own (nodes, states, edges, definitions, run configurations and parameters share one counter).
    const next = 100000;
    nested.nodes.push({ id: next, name: 'Probe', position: [0, -8, 0], states: [{ id: next + 1, name: 'Follower', symbol: 'follower', initialValue: 0, unit: 'm', kind: 'rate' }], sourceTerms: [] });
    nested.edges.push({
        id: next + 2, name: 'Follow', source: { nodeId: source.id, stateId: sourceX }, target: { nodeId: next, stateId: next + 1 }, directionality: 'directed', equation: '\\frac{\\mathrm{src}-\\mathrm{tgt}}{\\tau}',
        equationModel: {
            latex: '\\frac{\\mathrm{src}-\\mathrm{tgt}}{\\tau}', output: { role: 'target', stateId: next + 1 },
            bindings: [{ kind: 'state', role: 'source', nodeId: source.id, stateId: sourceX, symbol: 'src' }, { kind: 'state', role: 'target', nodeId: next, stateId: next + 1, symbol: 'tgt' }, { kind: 'parameter', parameterId: next + 3, symbol: 'tau' }],
            mathJson: ['Divide', ['Add', 'src', ['Negate', 'tgt']], 'tau']
        },
        parameters: [{ id: next + 3, name: 'tau', symbol: 'tau', value: 0.5, unit: 's', mode: 'constant' }]
    });
    nested.nodes.push(portNodeDocument({ name: 'probeOut', unit: 'm', direction: 'out', position: [8, -8, 0], ids: { nodeId: next + 4, stateId: next + 5 } }));
    nested.edges.push(settingRelationship({ id: next + 6, source: { nodeId: next, stateId: next + 1 }, target: { nodeId: next + 4, stateId: next + 5 }, nodes: nested.nodes }));
    const withProbePort = declareRootPort(nested, { stateId: next + 5, name: 'probeOut', direction: 'out', componentName: nested.sspImport?.name ?? 'Nested' }).document;
    // The follower itself a port too, so the state the cut at Source exists for is compared.
    const withPort = declareRootPort(withProbePort, { stateId: next + 1, name: 'follower', direction: 'out' }).document;
    return withPort;
}
