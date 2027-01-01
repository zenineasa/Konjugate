/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The engine's sentences in the person's language (docs/proposals/i18n.md, stage 3). The engine stays English: each validation
// issue, stability finding and run failure comes with a code and the values its sentence holds (MessageArgument in
// protocol/engineProtocol.proto; the conventions in engine/include/messageArguments.hpp), and this words them from the engine
// area's catalog: engine.issue.<code>, engine.finding.<code> and engine.failure.<code>, with .<variant> where one code has
// several wordings. Whenever the catalog cannot say all the engine said (an engine newer than this app, with a code, a variant
// or a value the catalog does not know, or a language without the message) the engine's own English is shown, so an older app
// with a newer engine, or the other way round, never shows less than the engine said.

import { currentLanguage, english, formatList, formatNumber, joinList, ownMessage, sourceLanguage, t } from './i18n.mjs';
import { modelRelationships } from './modelRelationships.mjs';

// Names the engine puts together in English, as the parts they are made of: a relationship, a node's own part or its program
// in a list of what sets a state ("relationship \"Drive\"", "Arm's own part \"\\mathrm{v}\"", "Tank's program"), where a program
// runs ("relationship Wall → Room", "node Tank"), a state by its node and symbol ("Tank's level").
const partShapes = [
    [/^relationship "([\s\S]*)"$/, (match) => ['engine.part.relationship', { name: match[1] }]],
    [/^([\s\S]+)'s own part "([\s\S]*)"$/, (match) => ['engine.part.ownPartExpression', { node: match[1], expression: match[2] }]],
    [/^([\s\S]+)'s own part$/, (match) => ['engine.part.ownPart', { node: match[1] }]],
    [/^([\s\S]+)'s program$/, (match) => ['engine.part.program', { node: match[1] }]]
];
const ownerShapes = [
    [/^relationship ([\s\S]+) → ([\s\S]+)$/, (match) => ['engine.owner.relationship', { source: match[1], target: match[2] }]],
    [/^node ([\s\S]+)'s own part$/, (match) => ['engine.owner.ownPart', { node: match[1] }]],
    [/^node ([\s\S]+)$/, (match) => ['engine.owner.node', { node: match[1] }]]
];
const symbol = /^[A-Za-z_][A-Za-z0-9_]*$/;
const stateSymbolShapes = [
    [/^([\s\S]+)'s ([A-Za-z_][A-Za-z0-9_]*)$/, (match) => ['engine.part.stateSymbol', { node: match[1], symbol: match[2] }]],
    [symbol, (match) => [null, match[0]]]
];

// For a message: how the engine composed an argument's text (shapes, above); how a list of it is cut short ('others': "and 2
// others", the default; 'more': "and 2 more"; 'joined': every item, with no "and"); the significant digits of its numbers (6, as
// the engine's validator writes them, unless said); and values the engine leaves out when there are none.
const special = {
    'engine.issue.valueIntoRateState': { shapes: { setters: partShapes } },
    'engine.issue.rateIntoUpdateState': { shapes: { setters: partShapes, adders: partShapes } },
    'engine.finding.ringDidNotSettle': { shapes: { states: stateSymbolShapes, changedState: stateSymbolShapes }, lists: { states: 'more' } },
    'engine.failure.programFailed': { defaults: { inputs: '', inputsCount: '0' } },
    // How much the energy of Verlet nodes coupled both ways grows, and over how long, to two significant digits as the engine writes them.
    'engine.issue.numericsVerletCoupling': { digits: 2 },
    'engine.finding.duringRunVerletCouplingGrowth': { digits: 2 },
    // A fitted part's input out of its range stops a run in the numbers of the finding it gives otherwise: six significant digits.
    'engine.failure.fittedInputOutOfRange': { digits: 6 },
    // An FMU's derivatives against its finite differences (Model Exchange, stage 4): how far apart, and how many times their bound, to two.
    'engine.finding.modelExchangeDerivativesDiffer': { digits: 2 },
    // A loop of FMU outputs (docs/proposals/algebraicConstraints.md, stage 1): its time and residual to six, as the engine writes them.
    'engine.failure.modelExchangeLoopDidNotConverge': { digits: 6 },
    'engine.failure.modelExchangeLoopSingular': { digits: 6 },
    'engine.failure.constraintSingular': { digits: 6 },
    'engine.failure.constraintStartFailed': { digits: 6 },
    'engine.failure.constraintDidNotConverge': { digits: 6 },
    'engine.failure.constraintConditionsDidNotSettle': { digits: 6 },
    'engine.failure.algebraicPartNonFinite': { digits: 6 },
    // Index reduction (docs/proposals/algebraicConstraints.md, stage 7): the equations as the engine joined them (their count only for the
    // plural), the states a start could not meet by node and symbol (the engine names them as entities), a projection's time to six digits as the engine writes it.
    'engine.issue.constraintIndexReduced': { lists: { equations: 'joined' } },
    'engine.failure.constraintStartInconsistent': { shapes: { states: stateSymbolShapes } },
    'engine.failure.constraintProjectionFailed': { digits: 6 }
};
// For every run failure: a program's owner taken apart, its inputs listed as they are, numbers to ten significant digits, as the
// engine writes a run's.
const failureSettings = { shapes: { owner: ownerShapes }, lists: { inputs: 'joined' }, digits: 10 };

// The current language's own message for `key` said with `values`, or undefined when it has none or cannot say them all.
function say(key, values) {
    const parts = ownMessage(key);
    return parts && fits(parts, values) ? t(key, values) : undefined;
}

// Whether a message can be said with `values`: every value it uses is there, a plural's is a number, and a select's is one of
// its own cases (never only `other`, which would say something other than what the engine said).
function fits(parts, values) {
    for (const part of parts) {
        if (typeof part === 'string' || part.kind === 'pound') continue;
        const value = values[part.name];
        if (value === undefined || value === null) return false;
        if (part.kind === 'select') {
            const chosen = String(value) !== 'other' && Object.hasOwn(part.options, String(value)) ? part.options[String(value)] : null;
            if (!chosen || !fits(chosen, values)) return false;
        } else if (part.kind === 'plural' || part.kind === 'selectordinal') {
            if (!Number.isFinite(Number(value))) return false;
            for (const option of Object.values(part.options)) if (!fits(option, values)) return false;
        }
    }
    return true;
}

// A number as the engine writes it (six significant digits, no grouping), in the person's way of writing numbers. Not the Digits shown
// setting: the English catalog says every message word for word as the engine does (docs/proposals/numberDisplay.md, decision 6).
const numberText = (value, digits = 6) => formatNumber(value, { maximumSignificantDigits: digits, useGrouping: false });

const sameId = (id) => (candidate) => String(candidate?.id) === id;

// What an entity is called, from the document, when the engine gave only its id (a run failure).
function nameInDocument(argument, document) {
    const id = String(argument.entityId ?? '');
    const nodes = document?.nodes ?? [];
    const edges = document?.edges ?? [];
    // A relationship array's member, named as the array names it (docs/relationshipArrays.md): made only when asked for.
    const member = () => ((document?.relationshipArrays ?? []).length && /^\d+$/.test(id) ? modelRelationships(document).memberEdge(Number(id)) : null);
    switch (argument.entityKind) {
        case 'node': return nodes.find(sameId(id))?.name || undefined;
        case 'edge': return edges.find(sameId(id))?.name || member()?.name || undefined;
        case 'state': {
            for (const node of nodes) {
                const state = (node.states ?? []).find(sameId(id));
                if (state) return `${node.name} · ${state.name ?? state.symbol}`;
            }
            return undefined;
        }
        case 'part': {
            const edge = edges.find(sameId(id)) ?? member();
            if (edge) return say('engine.part.relationship', { name: edge.name ?? '' });
            const node = nodes.find((candidate) => (candidate.sourceTerms ?? []).some(sameId(id)));
            return node ? say('engine.part.ownPart', { node: node.name ?? '' }) : undefined;
        }
        default: return undefined;
    }
}

// One argument's value as the message says it: an entity by its name (rebuilt in the person's language where the engine
// composed it), a number as the engine writes it, a text as it is. Undefined when it cannot be said.
function argumentText(argument, name, settings, document) {
    if (argument.entityKind) {
        const label = argument.text ?? '';
        if (!label) return nameInDocument(argument, document);
        const shapes = settings.shapes?.[name];
        if (!shapes) return label;
        for (const [shape, read] of shapes) {
            const match = shape.exec(label);
            if (!match) continue;
            const [key, values] = read(match);
            return key ? say(key, values) : values;
        }
        return undefined;
    }
    if (typeof argument.number === 'number') return numberText(argument.number, settings.digits);
    return argument.text ?? '';
}

// A list as the message says it: its items with "and", or, cut short, with how many more there are.
function listText(items, count, style) {
    if (style === 'joined') return joinList(items);
    const more = Math.max(0, count - items.length);
    if (!more) return formatList(items);
    return style === 'more' ? say('engine.list.more', { items: joinList(items), more: numberText(more) }) : say('engine.list.others', { items: joinList(items), more: String(more) });
}

// The values of a message's arguments: arguments of one name are a list (with <name>Count, how many there are in all), an
// expression's problems one sentence after another as `problems`.
function messageValues(key, list, document = null) {
    const own = special[key] ?? special[key.replace(/\.[^.]*$/, '')] ?? {};
    const settings = key.startsWith('engine.failure.') ? { ...failureSettings, ...own, shapes: { ...failureSettings.shapes, ...own.shapes }, lists: { ...failureSettings.lists, ...own.lists } } : own;
    const values = { ...(settings.defaults ?? {}) };
    const groups = new Map();
    for (const argument of list ?? []) {
        if (!argument?.name) continue;
        if (!groups.has(argument.name)) groups.set(argument.name, []);
        groups.get(argument.name).push(argument);
    }
    for (const [name, items] of groups) {
        if (name === 'problem' || name === 'detail') continue;
        const texts = items.map((argument) => argumentText(argument, name, settings, document));
        const counted = groups.has(`${name}Count`);
        if (texts.some((text) => text === undefined)) values[name] = undefined;
        else if (counted || items.length > 1) values[name] = listText(texts, counted ? Number(groups.get(`${name}Count`)[0].number) : texts.length, settings.lists?.[name]);
        else values[name] = texts[0];
    }
    const problems = groups.get('problem');
    if (problems) {
        const details = groups.get('detail') ?? [];
        const sentences = problems.map((problem, index) => say(`engine.problem.${problem.text}`, { detail: details[index]?.text ?? '' }));
        values.problems = sentences.some((sentence) => sentence === undefined) ? undefined : sentences.join(' ');
    }
    return values;
}

// The catalog's key for a message: engine.<family>.<code>.<variant> where English words that variant on its own, else
// engine.<family>.<code>. A run failure or finding with no wording of its own is said as the issue of the same code is (a run
// refusing its settings says what the validator says of them, and a run judging the stability of a model the validator could not,
// one with an FMU in Model Exchange, says it as the validator does), and a model that could not be compiled for a reason with a
// code of its own (its variant) as that reason's run failure.
function messageKey(family, code, list) {
    const variant = (list ?? []).find((argument) => argument?.name === 'variant')?.text;
    const candidates = [];
    for (const kind of family === 'failure' || family === 'finding' ? [family, 'issue'] : [family]) {
        if (variant) candidates.push(`engine.${kind}.${code}.${variant}`);
        candidates.push(`engine.${kind}.${code}`);
    }
    if (family === 'issue' && code === 'modelCompileFailed' && variant) candidates.push(`engine.failure.${variant}`);
    return candidates.find((key) => typeof english[key] === 'string') ?? candidates[0];
}

// The engine's message about `code` in the person's language, from the catalog, or null when the catalog cannot say it.
// family: 'issue', 'finding' or 'failure'. document: the project ({ nodes, edges }), for the names of what a run failure names
// by id.
export function catalogMessage(family, code, list, document = null) {
    if (!code) return null;
    const key = messageKey(family, code, list);
    const parts = ownMessage(key);
    if (!parts) return null;
    const values = messageValues(key, list, document);
    return fits(parts, values) ? t(key, values) : null;
}

// What to show for a validation issue or a stability finding ({ code, message, arguments }): in English the engine's own
// sentence, which is the catalog's English; in another language the catalog's, else the engine's sentence.
export function engineMessage(family, report) {
    const message = String(report?.message ?? '');
    if (currentLanguage() === sourceLanguage) return message;
    return catalogMessage(family, report?.code, report?.arguments) ?? message;
}

export const issueMessage = (issue) => engineMessage('issue', issue);
export const findingMessage = (finding) => engineMessage('finding', finding);
// The finding a model's validation refuses it with, the first of error severity, or null: what an export says in place of writing a model the
// engine would not run (a part onto a found state, a reset on an algebraic state, an index past three), in the engine's own words (issueMessage).
export const refusingIssue = (issues) => (issues ?? []).find((issue) => issue?.severity === 'error') ?? null;
