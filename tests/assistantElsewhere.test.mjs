/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the assistant does not do, and where the app does it (docs/proposals/assistantDriftCheck.md, stage 6): each topic of
// assistantElsewhere answers for entries of the coverage list, is offered to the model by its id, and is said to the person in the
// app's own words, in their language; an answer naming topics is never applied, and a proposal may name the topics it leaves.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAIProviderRegistry } from '../src/aiProviderRegistry.mjs';
import { assistantInstructions } from '../src/aiRemoteProviders.mjs';
import { conversationMarkdown } from '../src/assistantConversationMarkdown.mjs';
import { assistantCoverage, assistantElsewhere, assistantRulesFor, assistantRulesText } from '../src/assistantCoverage.mjs';
import { validateAssistantElsewhere, validateAssistantProposal } from '../src/assistantOperations.mjs';
import { loadCatalog, localizedMessage, setLanguage, t } from '../src/i18n.mjs';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const schema = JSON.parse(await readFile(join(root, 'schemas', 'assistantOperations.schema.json'), 'utf8'));
const ids = assistantElsewhere.map((topic) => topic.id);
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// A request a person might write for each topic, which its words must recognise for a local model to be told of it.
const asked = {
    units: 'Switch the project to imperial units', projectName: 'Rename the project to Boiler room', ownership: 'Put my company down as the copyright owner',
    intendedGrowth: 'The growth warning is wrong, mark it as intended', python: 'Install numpy for my programs', nodeDescription: 'Write a description for the Pump node',
    shortName: 'Give the heat exchanger a short name', importedShape: 'Use my STL file for the pump', nodeTurn: 'Rotate the tank node by 90 degrees',
    displaySymbol: 'Typeset the damping as a Greek zeta', edgeDescription: 'Add a description to the coupling relationship', relationshipLook: 'Make the coupling red',
    severalEquations: 'Give the relationship a second equation for the other state', liveRange: 'I want a slider for the gain while it runs',
    tuning: 'Fit the parameters to my measurements', arrayResets: 'Change the reset of the coupling array', conditions: 'Hold the two pins at a fixed distance with a rigid rod', arrayDetached: 'Detach member 3 from the array',
    edgeGroups: 'Group these relationships into an edge group', terminalPositions: 'Move the terminals of the pump subsystem', componentBlock: 'Save the model to my library as a component',
    runConfigurations: 'Use all the cores in parallel', twin: 'Connect the model to my MQTT broker as a live twin', scenarios: 'Run my sandbox scenario again',
    documents: 'Point it at the pump datasheet PDF on my desktop'
};

test('every topic answers for entries of the list it leaves or reads, and every place in the app it names is a topic', () => {
    const named = new Set();
    for (const entry of assistantCoverage.filter((item) => item.topic)) {
        assert.ok(ids.includes(entry.topic), `${entry.id}: no topic ${entry.topic}`);
        assert.ok(entry.label === 'reads' || entry.label === 'leaves', `${entry.id} is made, so it is not done only in the app`);
        named.add(entry.topic);
    }
    assert.deepEqual(ids.filter((id) => !named.has(id)), [], 'a topic no entry names');
    assert.equal(new Set(ids).size, ids.length);
    for (const topic of assistantElsewhere) assert.ok(topic.what && topic.where && topic.asks instanceof RegExp, topic.id);
});

test('the schema offers the topics by id, for an answer and for a proposal', () => {
    assert.deepEqual(schema.$defs.elsewhereTopics.items.enum, ids);
    assert.equal(schema.$defs.elsewhere.properties.topics.$ref, '#/$defs/elsewhereTopics');
    assert.equal(schema.$defs.proposal.properties.elsewhere.$ref, '#/$defs/elsewhereTopics');
    assert.ok(schema.oneOf.some((choice) => choice.$ref === '#/$defs/elsewhere'));
});

test('the app says each topic in the words the model is told, and translators are told what each is', async () => {
    const messages = JSON.parse(await readFile(join(root, 'src', 'locales', 'en', 'assistant.json'), 'utf8'));
    const context = JSON.parse(await readFile(join(root, 'src', 'locales', 'en', 'assistant.context.json'), 'utf8'));
    for (const topic of assistantElsewhere) {
        assert.equal(messages[`assistant.elsewhere.${topic.id}.what`], capital(topic.what), topic.id);
        assert.equal(messages[`assistant.elsewhere.${topic.id}.where`], capital(topic.where), topic.id);
        assert.ok(context[`assistant.elsewhere.${topic.id}.what`] && context[`assistant.elsewhere.${topic.id}.where`], topic.id);
    }
});

test('the panel\'s model is told every topic by id, an agent where each is done, and a local model only when a request names one', () => {
    const instructions = assistantInstructions(schema);
    const served = assistantRulesText({ audience: 'mcp' });
    for (const topic of assistantElsewhere) {
        assert.ok(instructions.includes(`- ${topic.id}: ${topic.what}`), topic.id);
        assert.ok(served.includes(`- ${topic.what}: ${topic.where}`), topic.id);
        assert.ok(topic.asks.test(asked[topic.id]), `${topic.id} does not recognise “${asked[topic.id]}”`);
        assert.ok(assistantRulesFor({ local: true, context: { nodes: [], edges: [] }, request: asked[topic.id] }).some((rule) => rule.id === 'elsewhere'), topic.id);
    }
    for (const request of ['make the tank bigger', 'Add a pump between the tank and the pipe', 'Set the heater power to 2 kW', 'Set the step size to 0.01 s', 'Put two resistors in parallel',
        'The ball should reach terminal velocity', 'Turn the heater off at night', 'Add a red blood cell count', 'Scale the flow by two', 'Use a step input of 5 V']) {
        assert.ok(!assistantRulesFor({ local: true, context: { nodes: [], edges: [] }, request }).some((rule) => rule.id === 'elsewhere'), request);
    }
});

test('an answer that it is done in the app names known topics, each once, with an optional note; a proposal may name the rest', () => {
    assert.equal(validateAssistantElsewhere({ responseKind: 'elsewhere', topics: ['nodeDescription'] }), true);
    assert.equal(validateAssistantElsewhere({ responseKind: 'elsewhere', topics: ['units', 'twin'], note: 'I can set the values in SI.' }), true);
    for (const [answer, pattern] of [
        [{ responseKind: 'elsewhere' }, /must name one to six of the topics/],
        [{ responseKind: 'elsewhere', topics: [] }, /must name one to six of the topics/],
        [{ responseKind: 'elsewhere', topics: ['colourScheme'] }, /it named \["colourScheme"\]/],
        [{ responseKind: 'elsewhere', topics: ['units', 'units'] }, /each once/],
        [{ responseKind: 'elsewhere', topics: ['units'], note: ' ' }, /“note” must be a short sentence/],
        [null, /must be an object/]
    ]) assert.throws(() => validateAssistantElsewhere(answer), pattern);
    const proposal = { responseKind: 'proposal', proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'pump', name: 'Pump' }] };
    assert.equal(validateAssistantProposal({ ...proposal, elsewhere: ['nodeDescription'] }), true);
    assert.throws(() => validateAssistantProposal({ ...proposal, elsewhere: ['nodeColour'] }), /must name one to six/);
});

test('the registry returns an answer that it is done in the app as it is, and refuses one naming no topic it knows', async () => {
    let calls = 0;
    const registry = createAIProviderRegistry([
        { id: 'tells', name: 'Tells', generateProposal: async () => { calls += 1; return { responseKind: 'elsewhere', topics: ['relationshipLook'] }; } },
        { id: 'tellsWrong', name: 'Tells wrong', generateProposal: async () => ({ responseKind: 'elsewhere', topics: ['paint'] }) }
    ]);
    assert.deepEqual(await registry.generate({ configuration: { provider: 'tells' }, context: { nodes: [] }, request: 'Make it red' }), { responseKind: 'elsewhere', topics: ['relationshipLook'] });
    assert.equal(calls, 1);
    await assert.rejects(() => registry.generate({ configuration: { provider: 'tellsWrong' }, context: { nodes: [] }, request: 'Make it red' }), /must name one to six/);
});

test('an export says what is done in the app in the reader\'s words, not the English kept for the model', async () => {
    const turns = [
        { request: 'Describe the pump', createdAt: 0, outcome: { kind: 'told', text: 'Told: done in the app, not by an operation: a node\'s description (the node\'s card › Details › Description)' },
            reply: { responseKind: 'elsewhere', topics: ['nodeDescription'], note: 'I can rename it instead.' } },
        { request: 'Add a pump and colour the pipe red', createdAt: 60_000, outcome: { kind: 'applied', text: 'Applied: A pump' },
            reply: { responseKind: 'proposal', summary: 'A pump', elsewhere: ['relationshipLook'], operations: [{}] } }
    ];
    const markdown = conversationMarkdown({ title: 'Pump', turns }, { exportedAt: 0, formatTime: () => 'then' });
    assert.match(markdown, /\*\*Done in the app\*\*\n\nI can rename it instead\.\n\nDone in the app, not by the assistant yet:\n\n- A node's description: The node's card › Details › Description\n/);
    assert.match(markdown, /\*\*Applied\*\*: A pump\n\nDone in the app, not by the assistant yet:\n\n- A relationship's colour: The relationship's card › Appearance › Colour\n/);
    assert.ok(!markdown.includes('not by an operation'));
    setLanguage('de', (await loadCatalog('de')).messages);
    try {
        assert.notEqual(t('assistant.elsewhere.nodeDescription.where'), 'The node\'s card › Details › Description');
        assert.throws(() => validateAssistantElsewhere({ topics: ['paint'] }), (error) => /must name one to six/.test(error.message) && localizedMessage(error) !== error.message);
    } finally {
        setLanguage('en');
    }
});
