/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// A node program's settings and the ports that follow them (docs/proposals/solverPlugins.md, recommendations 2 and 3). A Python and a C++
// node program read their node's `implementation.settings` in describe() and initialize(): the number of outputs follows a count, a gain
// arrives as a number, a label as text and a flag as true or false. Two nodes running the same source with different settings each run
// with their own (a worker, or an artifact, of their own); describeNodeProgram answers the ports, with names and units, for the settings
// given; the validator refuses settings that are not values, and settings given to a program in the current format.
//
//   node tests/engine/nodeProgramSettings.mjs <konjugateEngine>

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { resolveInstalledPlugins } from '../../src/pluginResolver.mjs';

const executable = process.argv[2];
if (!executable) throw new Error('Pass the konjugateEngine executable path.');
const engineRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'engine');
const pythonSdkPath = join(engineRoot, 'sdk', 'python');

function execute(args) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
        let diagnostics = '';
        child.stdout.on('data', (chunk) => { diagnostics += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, diagnostics }));
    });
}

// Outputs out0 … out{count-1}, each set to gain × (index + 1), plus `flag` (1 for true) and `labelLength`, the label's length, which is
// only right when the label arrived as text; initialize() checks that it was given the same settings as describe().
const pythonSource = `
from konjugate import NodeProvider, NodeProviderDescription, ScalarPort, program_settings

class Configured(NodeProvider):
    def __init__(self):
        self.settings = dict(program_settings())
        self.count = int(self.settings.get("count", 1))
    def describe(self):
        outputs = [ScalarPort(f"out{index}", f"Output {index}", "W") for index in range(self.count)]
        outputs += [ScalarPort("flag", "Flag", ""), ScalarPort("labelLength", "Label length", "")]
        # A flag set stands in for settings under which the program keeps nothing between steps.
        return NodeProviderDescription("test.configured", "Configured", [ScalarPort("drive", "Drive", "K")], outputs, remembers=not self.settings.get("flag", False))
    def initialize(self, context):
        if dict(context.settings) != self.settings: raise RuntimeError("initialize() was given other settings than describe()")
        if isinstance(self.settings.get("gain"), bool) or not isinstance(self.settings.get("gain"), (int, float)): raise RuntimeError("the gain did not arrive as a number")
        if not isinstance(self.settings.get("label"), str): raise RuntimeError("the label did not arrive as text")
        if not isinstance(self.settings.get("flag"), bool): raise RuntimeError("the flag did not arrive as true or false")
    def evaluate(self, context, inputs, outputs):
        for index in range(self.count): outputs.add_gradient(f"out{index}", self.settings["gain"] * (index + 1))
        outputs.add_gradient("flag", 1.0 if self.settings["flag"] else 0.0)
        outputs.add_gradient("labelLength", len(self.settings["label"]))
    def checkpoint(self):
        return b""
    def restore(self, payload):
        pass
`;

const cppSource = `#include <konjugate/relationshipProvider.hpp>

#include <memory>
#include <string>

namespace {

// The count is read from the settings' text: "count":N is the only number this test gives it.
int countOf(const std::string& settings) {
    const auto at = settings.find("\\"count\\":");
    return at == std::string::npos ? 1 : std::stoi(settings.substr(at + 8));
}

class Configured final : public konjugate::sdk::v1::NodeProvider {
public:
    Configured() : settings_(konjugate::sdk::v1::programSettings()), count_(countOf(settings_)) {}
    konjugate::sdk::v1::NodeProviderDescription describe() const override {
        konjugate::sdk::v1::NodeProviderDescription description{"test.configured", "Configured", {{"drive", "Drive", "K"}}, {}};
        for (int index = 0; index < count_; ++index) description.outputs.push_back({"out" + std::to_string(index), "Output " + std::to_string(index), "W"});
        description.remembers = count_ != 2; // two outputs stand in for settings under which it keeps nothing between steps
        return description;
    }
    void initialize(const konjugate::sdk::v1::InitializationContext& context) override {
        if (context.settings != settings_) throw std::runtime_error("initialize() was given other settings than describe()");
    }
    void evaluate(const konjugate::sdk::v1::EvaluationContext&, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
        for (int index = 0; index < count_; ++index) outputs.addGradient("out" + std::to_string(index), 10.0 * count_ + index);
    }
    std::vector<std::byte> checkpoint() const override { return {}; }
    void restore(std::span<const std::byte>) override {}
private:
    std::string settings_;
    int count_;
};

}

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() {
    return std::make_unique<Configured>();
}
`;

// A node with a drive state and one state per output, running `source` with `settings`.
function programNode(id, kind, source, settings, outputKeys) {
    const states = [{ id: id * 100 + 1, name: 'Drive', symbol: 'drive', initialValue: 300 }];
    const outputs = outputKeys.map((key, index) => {
        states.push({ id: id * 100 + 10 + index, name: key, symbol: key, initialValue: 0 });
        return { key, stateId: id * 100 + 10 + index, setsValue: true };
    });
    return {
        id, name: `Node ${id}`, position: [id * 3, 0, 0], sourceTerms: [], states,
        implementation: { kind, providerApiVersion: 1, source, settings, bindings: [{ key: 'drive', kind: 'state', stateId: id * 100 + 1 }], outputs }
    };
}

const directory = await mkdtemp(join(tmpdir(), 'konjugate-node-settings-'));
try {
    // `folders`: the engine's plugin library and the project's folder (--library, --project-directory), for a model whose plugins it
    // resolves; an empty library by default, so nothing of this computer's Konjugate is read.
    const emptyLibrary = join(directory, 'emptyLibrary');
    await mkdir(emptyLibrary, { recursive: true });
    const runModel = async (name, nodes, providers, folders = ['--library', emptyLibrary]) => {
        const project = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes, edges: [] };
        const input = join(directory, `${name}.kjt`);
        await writeFile(input, await encodeProjectFile(JSON.stringify(project)));
        await writeFile(join(directory, `${name}.json`), JSON.stringify({ name, targetTime: 0.3, globalTimeStep: 0.1, outputInterval: 0.1, providers }));
        const result = await execute(['run', input, '--configuration', join(directory, `${name}.json`), '--output', join(directory, `${name}.bin`), ...folders]);
        assert.equal(result.code, 0, `${name} did not run: ${result.diagnostics}`);
        const decoded = decodeResultFile(await readFile(join(directory, `${name}.bin`)));
        const last = decoded.samples.at(-1);
        const valueOf = (stateId) => last.states.find((state) => state.stateId === stateId)?.value;
        valueOf.samples = decoded.samples;
        valueOf.plugins = decoded.plugins;
        return valueOf;
    };

    // Python: two nodes, one source, different settings; each has the outputs its count says and the values its gain, label and flag give.
    {
        const first = { count: 2, gain: 1.5, label: 'inlet', flag: true };
        const second = { count: 3, gain: 2.0, label: '42', flag: false };
        // '42' is written as text but reads as a number (docs: a text setting written wholly as a number arrives as that number), so this
        // node is given a label that is not one.
        second.label = 'outlet wall';
        const keys = (count) => [...Array.from({ length: count }, (_, index) => `out${index}`), 'flag', 'labelLength'];
        const valueOf = await runModel('python', [
            programNode(1, 'python', pythonSource, first, keys(2)),
            programNode(2, 'python', pythonSource, second, keys(3))
        ], { python: { sdkPath: pythonSdkPath } });
        assert.equal(valueOf(110), 1.5);
        assert.equal(valueOf(111), 3.0);
        assert.equal(valueOf(112), 1, 'The first node\'s flag is true.');
        assert.equal(valueOf(113), 'inlet'.length);
        assert.equal(valueOf(210), 2.0);
        assert.equal(valueOf(212), 6.0, 'The second node has its third output.');
        assert.equal(valueOf(213), 0, 'The second node\'s flag is false.');
        assert.equal(valueOf(214), 'outlet wall'.length);
    }

    // describeNodeProgram: the ports for the settings given, with names and units; a program without settings has its default ports.
    {
        const sourcePath = join(directory, 'configured.py');
        await writeFile(sourcePath, pythonSource);
        const describe = async (settings) => {
            await writeFile(join(directory, 'describe.json'), JSON.stringify({ kind: 'python', providers: { python: { sdkPath: pythonSdkPath } }, ...(settings ? { settings } : {}) }));
            const result = await execute(['describeNodeProgram', sourcePath, '--configuration', join(directory, 'describe.json'), '--report', join(directory, 'describe.report.json')]);
            assert.equal(result.code, 0, result.diagnostics);
            return JSON.parse(await readFile(join(directory, 'describe.report.json'), 'utf8'));
        };
        const four = await describe({ count: 4, gain: 1, label: 'x', flag: true });
        assert.equal(four.ok, true, JSON.stringify(four.problems));
        assert.deepEqual(four.inputs, [{ key: 'drive', name: 'Drive', unit: 'K' }]);
        assert.deepEqual(four.outputs.map((port) => port.key), ['out0', 'out1', 'out2', 'out3', 'flag', 'labelLength']);
        assert.deepEqual(four.outputs[0], { key: 'out0', name: 'Output 0', unit: 'W' });
        const none = await describe(null);
        assert.equal(none.ok, true, JSON.stringify(none.problems));
        assert.deepEqual(none.outputs.map((port) => port.key), ['out0', 'flag', 'labelLength']);
        // A program that keeps nothing between steps says so (a fitted version then samples it without settling); one that does says nothing.
        assert.equal(four.remembers, false);
        assert.equal(none.remembers, undefined);
        const nested = await describe({ count: { deep: 1 } });
        assert.equal(nested.ok, false);
        assert.match(nested.problems[0].message, /count/);
    }

    // C++ in process: the same, through the shim's create-with-settings, each settings an artifact object of its own.
    {
        const valueOf = await runModel('cpp', [
            programNode(1, 'cpp', cppSource, { count: 1 }, ['out0']),
            programNode(2, 'cpp', cppSource, { count: 3 }, ['out0', 'out1', 'out2'])
        ], { executionMode: 'inProcess', cpp: { sdkPath: engineRoot } });
        assert.equal(valueOf(110), 10);
        assert.equal(valueOf(210), 30);
        assert.equal(valueOf(212), 32);
        const sourcePath = join(directory, 'configured.cpp');
        await writeFile(sourcePath, cppSource);
        await writeFile(join(directory, 'describeCpp.json'), JSON.stringify({ kind: 'cpp', providers: { cpp: { sdkPath: engineRoot } }, settings: { count: 2 } }));
        const result = await execute(['describeNodeProgram', sourcePath, '--configuration', join(directory, 'describeCpp.json'), '--report', join(directory, 'describeCpp.report.json')]);
        assert.equal(result.code, 0, result.diagnostics);
        const report = JSON.parse(await readFile(join(directory, 'describeCpp.report.json'), 'utf8'));
        assert.equal(report.ok, true, JSON.stringify(report.problems));
        assert.deepEqual(report.outputs, [{ key: 'out0', name: 'Output 0', unit: 'W' }, { key: 'out1', name: 'Output 1', unit: 'W' }]);
        assert.equal(report.remembers, false);
    }

    // A plugin's node programs (recommendation 1): installed as Extensions installs them, resolved by the engine from the library it is
    // given (docs/proposals/engineCommandLine.md, stage 3) with a folder setting found from the project's folder, as the desktop's resolver
    // resolves them, and run; each result equal, every sample bit for bit, to the same program given inline with the same settings. The
    // Python program imports a module beside it in the plugin, which it can only when it runs from its own file.
    {
        const pluginRoot = join(directory, 'plugins', 'example.solver', '1.0.0');
        await mkdir(pluginRoot, { recursive: true });
        await writeFile(join(pluginRoot, 'plugin.json'), JSON.stringify({
            pluginId: 'example.solver', name: 'Solver', version: '1.0.0', apiVersion: 1,
            contributes: [
                { providerId: 'example.configured', providerKind: 'computationalNode', apiVersion: 1, runtime: 'python', entry: 'configured.py', settings: [
                    { key: 'case', label: 'Case', kind: 'folder' }, { key: 'count', label: 'Count', kind: 'number', default: 2 },
                    { key: 'gain', label: 'Gain', kind: 'number', default: 1.5 }, { key: 'label', label: 'Label', kind: 'text', default: 'inlet' },
                    { key: 'flag', label: 'Flag', kind: 'choice', choices: [{ value: true, label: 'On' }, { value: false, label: 'Off' }], default: true }
                ] },
                { providerId: 'example.cppConfigured', providerKind: 'computationalNode', apiVersion: 1, runtime: 'cpp', entry: 'configured.cpp', settings: [
                    { key: 'count', label: 'Count', kind: 'number', default: 3 }
                ] }
            ]
        }));
        await writeFile(join(pluginRoot, 'siblingModule.py'), 'LABEL_SUFFIX = ""\n');
        await writeFile(join(pluginRoot, 'configured.py'), pythonSource.replace('from konjugate import', 'import siblingModule\nfrom konjugate import'));
        await writeFile(join(pluginRoot, 'configured.cpp'), cppSource);
        const project = join(directory, 'project');
        await mkdir(join(project, 'cases', 'channel'), { recursive: true });
        const keys = ['out0', 'out1', 'flag', 'labelLength'];
        const pluginNode = (id, providerId, outputKeys, settings) => {
            const node = programNode(id, 'python', '', {}, outputKeys);
            node.implementation = { kind: 'plugin', pluginId: 'example.solver', pluginVersion: '1.0.0', providerId, providerKind: 'computationalNode',
                settings, bindings: node.implementation.bindings, outputs: node.implementation.outputs };
            return node;
        };
        const model = { format: 'konjugate', version: 1, edges: [], nodes: [
            pluginNode(1, 'example.configured', keys, { case: { path: join(directory, 'gone'), relativePath: 'cases/channel' } }),
            pluginNode(2, 'example.cppConfigured', ['out0', 'out1', 'out2'], {})
        ] };
        const resolved = JSON.parse(await resolveInstalledPlugins(model, { pluginDirectory: directory, projectDirectory: project }));
        const [python, cpp] = resolved.nodes.map((node) => node.implementation);
        assert.equal(python.source, join(pluginRoot, 'configured.py'));
        assert.deepEqual(python.settings, { case: join(project, 'cases', 'channel'), count: 2, gain: 1.5, label: 'inlet', flag: true });
        assert.deepEqual(cpp.settings, { count: 3 });
        const providers = { executionMode: 'inProcess', python: { sdkPath: pythonSdkPath }, cpp: { sdkPath: engineRoot } };
        const library = ['--library', directory, '--project-directory', project];
        const fromPlugin = await runModel('plugin', model.nodes, providers, library);
        const inline = await runModel('inline', [
            programNode(1, 'python', pythonSource, python.settings, keys),
            programNode(2, 'cpp', cppSource, cpp.settings, ['out0', 'out1', 'out2'])
        ], providers);
        assert.equal(fromPlugin(111), 3.0);
        assert.equal(fromPlugin(212), 32);
        assert.deepEqual(fromPlugin.samples, inline.samples, 'A plugin\'s node programs give what the same programs give inline.');
        // Provenance (recommendation 6): the result names each plugin program it ran, its version, its provider, the SHA-256 of the file
        // the engine ran and what runs it; the same programs inline record none.
        const sha256 = async (path) => createHash('sha256').update(await readFile(path)).digest('hex');
        assert.deepEqual(fromPlugin.plugins, [
            { pluginId: 'example.solver', pluginVersion: '1.0.0', providerId: 'example.configured', sha256: await sha256(join(pluginRoot, 'configured.py')), usedBy: [{ kind: 'node', id: 1 }] },
            { pluginId: 'example.solver', pluginVersion: '1.0.0', providerId: 'example.cppConfigured', sha256: await sha256(join(pluginRoot, 'configured.cpp')), usedBy: [{ kind: 'node', id: 2 }] }
        ]);
        assert.equal(inline.plugins, undefined, 'A run with no plugin program records none.');
        // Two nodes running one program are one entry, used by both; a node switched off runs nothing and is not named.
        const shared = await runModel('pluginShared', [
            ...model.nodes.slice(1),
            { ...model.nodes[1], id: 3, name: 'Node 3', states: model.nodes[1].states.map((state) => ({ ...state, id: state.id + 100 })),
                implementation: { ...model.nodes[1].implementation, bindings: [{ key: 'drive', kind: 'state', stateId: 301 }], outputs: model.nodes[1].implementation.outputs.map((output) => ({ ...output, stateId: output.stateId + 100 })) } },
            { ...model.nodes[0], enabled: false }
        ], providers, library);
        assert.deepEqual(shared.plugins.map((entry) => [entry.providerId, entry.usedBy]), [['example.cppConfigured', [{ kind: 'node', id: 2 }, { kind: 'node', id: 3 }]]]);
        // A text setting written wholly as a number, or as true, arrives as text when the plugin declares it text (`textSettings`, which the
        // resolver writes from the declarations); a number setting still arrives as a number.
        const textual = JSON.parse(await resolveInstalledPlugins({ ...model, nodes: [pluginNode(1, 'example.configured', keys, { case: { relativePath: 'cases/channel' }, label: '42' })] },
            { pluginDirectory: directory, projectDirectory: project }));
        assert.deepEqual(textual.nodes[0].implementation.textSettings, ['case', 'label'], 'The settings declared as text, a folder or a file.');
        const numberLabel = await runModel('pluginTextSetting', [pluginNode(1, 'example.configured', keys, { case: { relativePath: 'cases/channel' }, label: '42' })], providers, library);
        assert.equal(numberLabel(113), 2, 'The label "42" arrived as text, two characters.');
        assert.equal(numberLabel(111), 3.0, 'The gain, a number, arrived as one.');
        // Only a plugin's resolved entry is read from its file. A model's own program whose source is one line naming a file is that line,
        // not the file: run as C++, it is no program (before, the engine compiled the file it named). A file claiming to be a resolved entry is
        // not believed: the resolver removes the mark from any implementation it did not resolve.
        const namingFile = await execute(['run', ...await (async () => {
            const input = join(directory, 'namingFile.kjt');
            const node = programNode(1, 'cpp', join(pluginRoot, 'configured.cpp'), { count: 1 }, ['out0']);
            await writeFile(input, await encodeProjectFile(JSON.stringify({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes: [node], edges: [] })));
            await writeFile(join(directory, 'namingFile.json'), JSON.stringify({ targetTime: 0.3, globalTimeStep: 0.1, outputInterval: 0.1, providers }));
            return [input, '--configuration', join(directory, 'namingFile.json'), '--output', join(directory, 'namingFile.bin')];
        })()]);
        assert.notEqual(namingFile.code, 0, 'An inline C++ source naming a file is not read from that file.');
        const forged = programNode(1, 'cpp', join(pluginRoot, 'configured.cpp'), { count: 1 }, ['out0']);
        forged.implementation.sourceIsEntryPath = true;
        const unforged = JSON.parse(await resolveInstalledPlugins({ format: 'konjugate', version: 1, edges: [], nodes: [forged] }, { pluginDirectory: directory }));
        assert.equal(Object.hasOwn(unforged.nodes[0].implementation, 'sourceIsEntryPath'), false, 'A model cannot mark its own program as a plugin\'s entry.');
        // Nor in the engine, which resolves a model's plugins itself: a program marked so is not read from the file it names, and a
        // document resolved before it is given is not believed either.
        const forgedRun = await (async () => {
            const input = join(directory, 'forged.kjt');
            await writeFile(input, await encodeProjectFile(JSON.stringify({ format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], nodes: [forged], edges: [] })));
            await writeFile(join(directory, 'forged.json'), JSON.stringify({ targetTime: 0.3, globalTimeStep: 0.1, outputInterval: 0.1, providers }));
            return execute(['run', input, '--configuration', join(directory, 'forged.json'), '--output', join(directory, 'forged.bin'), ...library]);
        })();
        assert.notEqual(forgedRun.code, 0, 'A program marked as a plugin\'s entry by the model is not read from the file it names.');
        assert.equal(python.sourceIsEntryPath, true, 'A plugin\'s resolved entry is marked.');

        // describeNodeProgram from the plugin's own file, its sibling module found.
        await writeFile(join(directory, 'describePlugin.json'), JSON.stringify({ kind: 'python', providers, settings: python.settings }));
        const described = await execute(['describeNodeProgram', python.source, '--configuration', join(directory, 'describePlugin.json'), '--report', join(directory, 'describePlugin.report.json')]);
        assert.equal(described.code, 0, described.diagnostics);
        const report = JSON.parse(await readFile(join(directory, 'describePlugin.report.json'), 'utf8'));
        assert.equal(report.ok, true, JSON.stringify(report.problems));
        assert.deepEqual(report.outputs.map((port) => port.key), keys);
    }

    // The validator: a setting that is not a value, and settings given to a program in the current format, are refused by name.
    {
        const validate = async (name, implementation) => {
            const project = { format: 'konjugate', version: 1, metadata: { units: 'SI' }, sharedParameters: [], edges: [], nodes: [{
                id: 1, name: 'Node', position: [0, 0, 0], sourceTerms: [], states: [{ id: 2, name: 'Out', symbol: 'out0', initialValue: 0 }],
                implementation: { kind: 'python', source: pythonSource, bindings: [], outputs: [{ key: 'out0', stateId: 2, setsValue: true }], ...implementation }
            }] };
            const input = join(directory, `${name}.kjt`);
            await writeFile(input, await encodeProjectFile(JSON.stringify(project)));
            await execute(['validate', input, '--report', join(directory, `${name}.report`)]);
            return decodeValidationReport(await readFile(join(directory, `${name}.report`))).issues.map((issue) => issue.code);
        };
        assert.ok((await validate('nested', { providerApiVersion: 1, settings: { count: { deep: 1 } } })).includes('nodeProgramSettingNotValue'));
        assert.ok((await validate('current', { providerApiVersion: 2, settings: { count: 1 } })).includes('nodeProgramSettingsVersion'));
        assert.ok(!(await validate('fine', { providerApiVersion: 1, settings: { count: 1, gain: 1.5, label: 'x', flag: true } })).some((code) => code.startsWith('nodeProgramSetting')));
    }
    console.log('Node program settings: each node its own, through describe() and initialize(), in Python and C++; ports described; a plugin\'s programs as their inline selves; refusals named.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
