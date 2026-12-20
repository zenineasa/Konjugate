/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The rules a test model answers by: what was the app's built-in "Local demonstration" until it was removed
// (docs/proposals/suggestedLocalModels.md), kept here so the interaction tests can drive the assistant end to end
// through tests/fixtures/fakeOllama.mjs. It understands three kinds of request against the thermal example: adding an
// ambient boundary, setting a node's initial temperature, and enabling or disabling a node or relationship. Not part
// of the app.

import { AssistantProviderError } from '../../src/assistantProviders.mjs';
import { english, languages, loadCatalog, sourceLanguage } from '../../src/i18n.mjs';

// A request the app filled in from its own words (a tutorial's request, a starter) is read in English whatever language the
// app runs in, so this model's rules, written for English, answer it the same: each message of every language's catalogs that
// is plain text (no {values}) maps back to the English one. A request typed in a test stays as it is. The catalogs come through
// src/i18n.mjs, as the app's own do, so they are found in the packaged app too, where this file is bundled into main.mjs and no
// src/locales folder sits beside it; learnTranslations reads them once, before the first request (fakeOllama.mjs waits for it).
let englishOf = null;
export async function learnTranslations() {
    if (englishOf) return;
    const map = new Map();
    for (const language of languages) {
        if (language.code === sourceLanguage || language.pseudo) continue;
        const { messages } = await loadCatalog(language.code);
        for (const [key, message] of Object.entries(messages)) {
            if (typeof message === 'string' && !message.includes('{') && typeof english[key] === 'string') map.set(message.trim(), english[key].trim());
        }
    }
    englishOf = map;
}
function inEnglish(text) {
    return englishOf?.get(text.trim()) ?? text;
}

function finiteValue(request, pattern, fallback) {
    const match = request.match(pattern);
    if (!match) return fallback;
    const value = Number.parseFloat(match[1]);
    return Number.isFinite(value) ? value : fallback;
}

function temperatureState(node) {
    return node.states.find((state) => state.symbol.toLowerCase() === 'temperature') ??
        node.states.find((state) => state.name.toLowerCase().includes('temperature'));
}

function temperatureCandidates(context) {
    return context.nodes.filter((node) => temperatureState(node));
}

// A whole-name substring match ("battery module" literally inside the request) is too strict for
// how people actually phrase things ("the battery" already leaves out "module"), so this matches
// on any significant word (longer than 2 characters, to skip "at"/"of"/etc.) from the node's own
// name appearing in the request -- still a genuine "the user named this" signal, just not
// requiring the exact full name. Callers decide what to do when nothing matches and more than
// one candidate exists (ask, for genuinely ambiguous cases; fall through to the sole candidate
// silently when there's only one).
function explicitTarget(context, request) {
    const lowerRequest = request.toLowerCase();
    return temperatureCandidates(context).find((node) =>
        node.name.toLowerCase().split(/\s+/).some((word) => word.length > 2 && lowerRequest.includes(word)));
}

// This regex provider has no real language understanding, so it can't resolve a *contradicting*
// revision ("actually enable it instead") -- concatenating history is purely additive, meant to
// let a clarification reply ("Battery module, 320K") combine with the original request ("raise
// the temperature") so the regexes in attemptResolve match against the combined text. Real
// revision semantics need an LLM-backed provider.
function textWithHistory(request, history) {
    return [...(history ?? []).map((turn) => turn.request), request].join(' ');
}

function attemptResolve(context, text) {
    // "Double the convective heat transfer coefficient": a parameter the model context names, by its name, with its value.
    const scaled = /^(double|halve)\s+(?:the\s+)?(.+?)\.?$/i.exec(text.trim());
    if (scaled) {
        const wanted = scaled[2].toLowerCase();
        const parameters = [...(context.edges ?? []).flatMap((edge) => edge.parameters ?? []), ...(context.sharedParameters ?? [])];
        const parameter = parameters.find((item) => item.name.toLowerCase() === wanted || item.symbol.toLowerCase() === wanted);
        if (!parameter) return { responseKind: 'clarification', question: `Which parameter is “${scaled[2]}”?`, suggestions: parameters.slice(0, 5).map((item) => item.name) };
        const value = scaled[1].toLowerCase() === 'double' ? parameter.value * 2 : parameter.value / 2;
        return {
            responseKind: 'proposal', proposalVersion: 1,
            summary: `Set ${parameter.name} to ${value} ${parameter.unit}.`.replace(/ \.$/, '.'),
            assumptions: [`It was ${parameter.value} ${parameter.unit}.`],
            operations: [{ kind: 'updateParameter', parameterRef: parameter.id, value }]
        };
    }
    if (/(?:set|change|update)\b/i.test(text) && /temperature/i.test(text)) {
        const candidates = temperatureCandidates(context);
        const explicit = explicitTarget(context, text);
        if (!explicit && candidates.length > 1) {
            return {
                responseKind: 'clarification',
                question: 'Which node should I update?',
                suggestions: candidates.map((node) => node.name)
            };
        }
        const target = explicit ?? candidates[0];
        const targetState = target && temperatureState(target);
        if (!target || !targetState) {
            throw new AssistantProviderError('The requested node does not have a temperature state that can be updated.', 'missingContext');
        }
        const requestedTemperature = text.match(/(-?\d+(?:\.\d+)?)\s*(?:k|kelvin)\b/i);
        if (!requestedTemperature) {
            return { responseKind: 'clarification', question: `What temperature (in K) should ${target.name} be set to?` };
        }
        return {
            responseKind: 'proposal',
            proposalVersion: 1,
            summary: `Update the initial temperature of ${target.name}.`,
            assumptions: ['The requested temperature applies to the initial state, not a live simulation value.'],
            operations: [{ kind: 'updateState', stateRef: targetState.id, initialValue: Number.parseFloat(requestedTemperature[1]), unit: 'K' }]
        };
    }
    if (/\b(disable|enable)\b/i.test(text)) {
        const enabled = !/\bdisable\b/i.test(text);
        const matchedNode = context.nodes.find((node) => text.toLowerCase().includes(node.name.toLowerCase()));
        const matchedEdge = !matchedNode && context.edges.find((edge) => text.toLowerCase().includes(edge.name.toLowerCase()));
        if (!matchedNode && !matchedEdge) {
            return {
                responseKind: 'clarification',
                question: `Which node or relationship should I ${enabled ? 'enable' : 'disable'}?`,
                suggestions: [...context.nodes.map((node) => node.name), ...context.edges.map((edge) => edge.name)].slice(0, 5)
            };
        }
        return matchedNode
            ? {
                responseKind: 'proposal',
                proposalVersion: 1,
                summary: `${enabled ? 'Enable' : 'Disable'} ${matchedNode.name}.`,
                operations: [{ kind: 'updateNode', nodeRef: matchedNode.id, enabled }]
            }
            : {
                responseKind: 'proposal',
                proposalVersion: 1,
                summary: `${enabled ? 'Enable' : 'Disable'} ${matchedEdge.name}.`,
                operations: [{ kind: 'updateEdge', edgeRef: matchedEdge.id, enabled }]
            };
    }
    if (!/ambient|environment|surroundings/i.test(text) || !/thermal|temperature|heat|conduct/i.test(text)) {
        throw new AssistantProviderError(
            'This test model supports adding an ambient thermal boundary, updating a node’s initial temperature, and enabling/disabling a node or relationship. Try “Add an ambient boundary at 293.15 K and connect it to the battery with a conductance of 10 W/K.”',
            'unsupportedRequest'
        );
    }
    const target = explicitTarget(context, text) ?? temperatureCandidates(context)[0];
    const targetState = target && temperatureState(target);
    if (!target || !targetState) {
        throw new AssistantProviderError('The active model needs a node with a temperature state before an ambient thermal boundary can be connected.', 'missingContext');
    }

    const ambientTemperature = finiteValue(text, /(-?\d+(?:\.\d+)?)\s*(?:k|kelvin)\b/i, 293.15);
    const conductance = finiteValue(text, /(?:conductance(?:\s+of)?|with)\s*(-?\d+(?:\.\d+)?)\s*(?:w\s*\/\s*k|watt)/i, 10);
    const assumptions = [];
    if (!/(-?\d+(?:\.\d+)?)\s*(?:k|kelvin)\b/i.test(text)) assumptions.push('Ambient temperature defaults to 293.15 K.');
    if (!/(?:conductance(?:\s+of)?|with)\s*(-?\d+(?:\.\d+)?)\s*(?:w\s*\/\s*k|watt)/i.test(text)) assumptions.push('Thermal conductance defaults to 10 W/K.');

    return {
        responseKind: 'proposal',
        proposalVersion: 1,
        summary: `Add an ambient thermal boundary for ${target.name}.`,
        assumptions,
        operations: [
            { kind: 'addNode', ref: 'ambientBoundary', name: 'Ambient boundary', type: 'Thermal boundary', shape: 'sphere' },
            { kind: 'addState', ref: 'ambientTemperature', nodeRef: 'ambientBoundary', name: 'Temperature', symbol: 'temperature', initialValue: ambientTemperature, unit: 'K' },
            { kind: 'addEdge', ref: 'ambientHeatTransfer', name: 'Ambient heat transfer', sourceNodeRef: 'ambientBoundary', targetNodeRef: target.id, directionality: 'directed' },
            { kind: 'addParameter', ref: 'ambientConductance', edgeRef: 'ambientHeatTransfer', name: 'Conductance', symbol: 'conductance', value: conductance, unit: 'W/K', mode: 'constant' },
            {
                kind: 'setEdgeEquation', edgeRef: 'ambientHeatTransfer', outputStateRef: targetState.id,
                latex: '\\mathrm{conductance}\\cdot(\\mathrm{sourceTemperature}-\\mathrm{targetTemperature})'
            }
        ]
    };
}

// Tries the request exactly as typed first, so a fully self-sufficient new request is never
// derailed by unrelated earlier turns -- concatenating an earlier, already-resolved turn's own
// numbers or names into a later, fully-specified request could otherwise silently change which
// node or value it resolves to. Only reaches for history -- combining this text with prior
// turns -- when the plain request alone couldn't be resolved (attemptResolve asked a
// clarifying question, or matched no recognized request shape at all), i.e. when this might be
// answering an earlier clarification.
// "Add a heat sink": a model that slips the first time, adding the sink without a state yet connecting it, and gets it right
// when asked to fix it, so a test can see the engine's problems sent back and the fixed proposal come in their place.
// Asked for another answer, it couples the sink twice as strongly, and says what it was asked to do differently.
function heatSinkAnswer(context, repairing, alternative = null) {
    const source = context.nodes.find((node) => node.states?.length);
    if (!source) throw new AssistantProviderError('There is no node with a state to connect the heat sink to.', 'invalidRequest');
    const operations = [{ kind: 'addNode', ref: 'heatSink', name: 'Heat sink' }];
    if (repairing) operations.push({ kind: 'addState', ref: 'sinkTemperature', nodeRef: 'heatSink', name: 'Temperature', symbol: 'temperature', initialValue: 293.15, unit: 'K' });
    operations.push({ kind: 'addEdge', ref: 'sinkLink', name: 'Heat to sink', sourceNodeRef: source.id, targetNodeRef: 'heatSink', directionality: 'directed' });
    if (repairing) {
        const symbol = source.states[0].symbol;
        operations.push({ kind: 'setEdgeEquation', edgeRef: 'sinkLink', outputStateRef: 'sinkTemperature',
            latex: `${alternative ? '0.2' : '0.1'} \\cdot (\\mathrm{source${symbol[0].toUpperCase()}${symbol.slice(1)}} - \\mathrm{targetTemperature})` });
    }
    const different = alternative ? `, coupled twice as strongly${alternative.note ? ` (${alternative.note})` : ''}` : '';
    return { responseKind: 'proposal', proposalVersion: 1, summary: repairing ? `Add a heat sink with a temperature state${different}.` : 'Add a heat sink.', operations };
}

// Write it in C++ (MODEL CONTEXT.writeInCpp): the C++ draft with each method body written, as a model asked would answer. This one only
// knows a relationship whose Python evaluate() returns one expression of x.<port>: the expression in C++ (x[port]). Anything else, a
// clarification. Never a translator for Konjugate: a fixed rule for the tests. The source comes with the line ends it was read with: CRLF
// where Git checks the examples out that way (Windows), as the app sends it.
function writeInCppAnswer({ programRef, python, cpp }) {
    const returned = /def evaluate\(self, t, x\):\r?\n\s+return ([^\r\n]+)\r?\n/.exec(python ?? '')?.[1];
    if (!returned || !/return 0\.0;/.test(cpp ?? '')) {
        return { responseKind: 'clarification', question: 'Which C++ should evaluate() compute?' };
    }
    const expression = returned.replace(/\bx\.([A-Za-z_]\w*)/g, (_match, port) => `x[${port.replace(/_([a-z0-9])/g, (_letter, next) => next.toUpperCase())}]`);
    return {
        responseKind: 'proposal', proposalVersion: 1, summary: 'Write the C++ body of evaluate().',
        operations: [{ kind: 'setProgram', programRef, language: 'cpp', source: cpp.replace('return 0.0;', `return ${expression};`) }]
    };
}

// A temperature taken from a datasheet (docs/proposals/assistantDocuments.md): the first line of the pages sent that gives a temperature in
// K, cited by its document, page and words; with none sent, which page.
function datasheetAnswer(context, text) {
    const target = explicitTarget(context, text) ?? temperatureCandidates(context)[0];
    const state = target && temperatureState(target);
    if (!state) throw new AssistantProviderError('There is no temperature state to set.', 'missingContext');
    for (const page of context.documentPages ?? []) {
        // A spreadsheet's page (stage 6) with its header row: the temperature column's unit in its header, the value in the first row.
        if (page.headerRow && typeof page.text === 'string') {
            const [header, row] = page.text.split('\n');
            const column = header.split('\t').findIndex((name) => /temperature/i.test(name) && /[[(]K[\])]/.test(name));
            const value = Number.parseFloat(row?.split('\t')[column]);
            if (column >= 0 && Number.isFinite(value)) {
                return {
                    responseKind: 'proposal', proposalVersion: 1, summary: `Start ${target.name} at the spreadsheet's temperature.`, assumptions: [],
                    operations: [{ kind: 'updateState', stateRef: state.id, initialValue: value, unit: 'K', source: { document: page.document, page: page.page, quote: row.replace(/\t/g, ' ').trim() } }]
                };
            }
        }
        if (typeof page.text !== 'string') continue;
        const line = page.text.split('\n').find((candidate) => /temperature\D*?-?\d+(?:\.\d+)?\s*K\b/i.test(candidate));
        if (!line) continue;
        const value = Number.parseFloat(/(-?\d+(?:\.\d+)?)\s*K\b/.exec(line)[1]);
        return {
            responseKind: 'proposal', proposalVersion: 1, summary: `Start ${target.name} at the datasheet's temperature.`, assumptions: [],
            operations: [{ kind: 'updateState', stateRef: state.id, initialValue: value, unit: 'K', source: { document: page.document, page: page.page, quote: line.replace(/\s+/g, ' ').trim() } }]
        };
    }
    return { responseKind: 'clarification', question: 'Which page of the datasheet gives the temperature?' };
}

// A temperature read from a photo of a nameplate (stage 2): the picture of the nameplate document sent with the request, "read" as the
// nameplate this demonstration knows, T 320 K, and cited by its document and page; with no picture sent, a question.
function nameplateAnswer(context, text, pictures) {
    const target = explicitTarget(context, text) ?? temperatureCandidates(context)[0];
    const state = target && temperatureState(target);
    if (!state) throw new AssistantProviderError('There is no temperature state to set.', 'missingContext');
    const nameplate = (context.documents ?? []).find((item) => /nameplate/i.test(item.name));
    const page = (context.documentPages ?? []).find((item) => item.picture && item.document === nameplate?.id);
    if (!page || pictures < page.picture) return { responseKind: 'clarification', question: 'No picture of the nameplate was sent: what temperature does it give?' };
    return {
        responseKind: 'proposal', proposalVersion: 1, summary: `Start ${target.name} at the nameplate's temperature.`, assumptions: [],
        operations: [{ kind: 'updateState', stateRef: state.id, initialValue: 320, unit: 'K', source: { document: page.document, page: page.page, quote: 'T 320 K' } }]
    };
}

export function demonstrationAnswer({ context, request: asked, history: earlier, repairing = false, alternative = null, pictures = 0 }) {
    const request = inEnglish(asked);
    const history = earlier?.map((turn) => ({ ...turn, request: inEnglish(turn.request ?? '') }));
    const text = request.trim();
    if (!text) throw new AssistantProviderError('Describe the model change you want to make.', 'emptyRequest');
    if (/^add a heat sink\b/i.test(text)) return heatSinkAnswer(context, repairing, alternative);
    if (context?.writeInCpp) return writeInCppAnswer(context.writeInCpp);
    // A node's description is the person's to write, in its card (assistantElsewhere in src/assistantCoverage.mjs).
    if (/\bdescription\b/i.test(text)) return { responseKind: 'elsewhere', topics: ['nodeDescription'] };
    if (/\b(datasheet|documents)\b/i.test(text) && /temperature/i.test(text)) return datasheetAnswer(context, text);
    if (/\bnameplate\b/i.test(text) && /temperature/i.test(text)) return nameplateAnswer(context, text, pictures);
    try {
        const direct = attemptResolve(context, text);
        if (direct.responseKind !== 'clarification' || !history?.length) return direct;
        return attemptResolve(context, textWithHistory(text, history));
    } catch (error) {
        if (!history?.length) throw error;
        try { return attemptResolve(context, textWithHistory(text, history)); }
        catch { throw error; }
    }
}
