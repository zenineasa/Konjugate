/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant writing the body of a C++ version (Write it in C++, docs/proposals/oneCompilerEveryPlatform.md, stage 5): setProgram,
// accepted only for a request started there and only for that one program, changing nothing in the model; the instructions every
// provider is given; the summary never carrying a program's source otherwise; and the fake assistant the interaction tests use answering
// it through the same parsing as a real provider's answer.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assistantInstructions, proposalPrompt } from '../src/aiRemoteProviders.mjs';
import { applyAssistantProposal, AssistantProposalError, summarizeDocumentForAssistant } from '../src/assistantOperations.mjs';
import { demonstrationAnswer } from './fixtures/demonstrationAssistant.mjs';
import { readPrompt } from './fixtures/fakeOllama.mjs';

const python = 'from konjugate.v2 import Input, Output, Parameter, Relationship\n\n\nclass Conduction(Relationship):\n    hot = Input("K")\n    cold = Input("K")\n    conductance = Parameter("W/K")\n    capacity = Parameter("J/K")\n    warming = Output("K/s")\n\n    def evaluate(self, t, x):\n        return x.conductance * (x.hot - x.cold) / x.capacity\n';
const cpp = '#include <konjugate/sdk/v2/program.hpp>\nclass Conduction final : public k::Relationship {\npublic:\n    double evaluate(double t, const k::Inputs& x) const override {\n        (void)t; (void)x;\n        return 0.0;\n    }\n};\n';
const project = () => ({
    format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [],
    nodes: [
        { id: 1, name: 'Wall', position: [0, 0, 0], states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
        { id: 2, name: 'Room', position: [2, 0, 0], states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: 295, unit: 'K' }], sourceTerms: [] }
    ],
    edges: [{
        id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '', parameters: [],
        implementation: { kind: 'python', providerApiVersion: 2, source: python, bindings: [], output: { role: 'target', key: 'warming', stateId: 21 } }
    }]
});
const writing = { programRef: 31, focusEntityId: 31, title: 'Wall → Room' };
const setProgram = (fields = {}) => ({ kind: 'setProgram', programRef: 31, language: 'cpp', source: 'int x;', ...fields });

test('the schema offers setProgram to every provider: the program by its id, C++ only, its whole source', async () => {
    const schema = JSON.parse(await readFile(new URL('../schemas/assistantOperations.schema.json', import.meta.url), 'utf8'));
    assert.ok(schema.$defs.proposal.properties.operations.items.oneOf.some((item) => item.$ref === '#/$defs/setProgram'));
    assert.deepEqual(schema.$defs.setProgram.required, ['kind', 'programRef', 'language', 'source']);
    assert.equal(schema.$defs.setProgram.properties.language.const, 'cpp');
    assert.equal(schema.$defs.setProgram.additionalProperties, false);
});

test('setProgram, for the program being written, goes to the draft and changes nothing in the model', () => {
    const before = project();
    const prepared = applyAssistantProposal(before, { proposalVersion: 1, operations: [setProgram({ source: cpp })] }, { writeInCpp: writing });
    assert.deepEqual(prepared.document, before, 'The model is unchanged.');
    assert.deepEqual(prepared.drafts, [{ programRef: 31, language: 'cpp', source: cpp }]);
    assert.equal(prepared.changes.length, 1);
    assert.deepEqual([prepared.changes[0].kind, prepared.changes[0].action, prepared.changes[0].entityId], ['setProgram', 'draft', 31]);
    assert.match(prepared.changes[0].label, /Wall → Room/);
});

test('setProgram is refused for a request not started from Write it in C++, for another program, beside a model change, twice or in another language', () => {
    // The English, which is what the model is sent back to fix.
    const refused = (proposal, options, said) => assert.throws(() => applyAssistantProposal(project(), { proposalVersion: 1, ...proposal }, options),
        (error) => error instanceof AssistantProposalError && said.test(error.message), String(said));
    refused({ operations: [setProgram()] }, {}, /^setProgram is only for a request started from Write it in C\+\+\.$/);
    refused({ operations: [setProgram({ programRef: 1 })] }, { writeInCpp: writing }, /^Operation 1: programRef 1 is not the program being written in C\+\+\.$/);
    refused({ operations: [setProgram(), { kind: 'updateNode', nodeRef: 1, name: 'Hot wall' }] }, { writeInCpp: writing }, /^setProgram comes alone/);
    refused({ operations: [setProgram(), setProgram()] }, { writeInCpp: writing }, /^Operation 2: Only one setProgram is allowed\.$/);
    refused({ operations: [setProgram({ language: 'python' })] }, { writeInCpp: writing }, /^Operation 1: language must be cpp\.$/);
    refused({ operations: [setProgram({ source: '   ' })] }, { writeInCpp: writing }, /^Operation 1: .*source/);
});

test('a program is named, not sent: the model summary carries no source; only a Write it in C++ request adds that one program', () => {
    const summary = summarizeDocumentForAssistant(project());
    assert.ok(!JSON.stringify(summary).includes('x.conductance'), 'No program source in the summary.');
    assert.ok(!('writeInCpp' in summary));
    const instructions = assistantInstructions({});
    assert.match(instructions, /WRITE IT IN C\+\+/);
    assert.match(instructions, /Only when MODEL CONTEXT has writeInCpp/);
    assert.match(instructions, /exactly one setProgram operation/);
    assert.match(instructions, /Never send setProgram without writeInCpp/);
});

test('the fake assistant answers a Write it in C++ request from the prompt the app sends, with the body written', () => {
    const context = { ...summarizeDocumentForAssistant(project()), writeInCpp: { programRef: 31, program: 'Wall → Room', language: 'python', python, cpp } };
    const prompt = proposalPrompt({}, context, 'Write the body of the C++ version of Wall → Room\'s Python program.');
    const read = readPrompt(prompt);
    assert.equal(read.context.writeInCpp.python, python, 'The prompt carries that program\'s Python source.');
    const answer = demonstrationAnswer(read);
    assert.equal(answer.responseKind, 'proposal');
    assert.deepEqual(answer.operations.map((operation) => operation.kind), ['setProgram']);
    assert.match(answer.operations[0].source, /return x\[conductance\] \* \(x\[hot\] - x\[cold\]\) \/ x\[capacity\];/);
    const prepared = applyAssistantProposal(project(), answer, { writeInCpp: writing });
    assert.equal(prepared.drafts[0].source, answer.operations[0].source);
});

test('the fake assistant reads a program checked out with CRLF line ends (Git on Windows) as it reads one with LF', () => {
    const crlf = python.replaceAll('\n', '\r\n');
    const context = { ...summarizeDocumentForAssistant(project()), writeInCpp: { programRef: 31, program: 'Wall → Room', language: 'python', python: crlf, cpp } };
    const answer = demonstrationAnswer(readPrompt(proposalPrompt({}, context, 'Write the body of the C++ version of Wall → Room\'s Python program.')));
    assert.equal(answer.responseKind, 'proposal', 'A CRLF program is not a reason to ask.');
    assert.match(answer.operations[0].source, /return x\[conductance\] \* \(x\[hot\] - x\[cold\]\) \/ x\[capacity\];\n/, 'No carriage return in the C++ written.');
});
