/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Shared between src/main.mjs (validates every bundled/installed template on desktop, via
// discoverComponentLibrary) and scripts/buildWebShell.mjs (validates the bundled templates it
// bakes into examples/webManifest.json... -- actually assets/componentLibrary/webManifest.json --
// at build time). Pure function, no node:*/browser-only dependency other than the standard
// structuredClone global (available in both Node and browsers) -- portable as-is, extracted so
// a malformed bundled template is rejected the same way in both places instead of only on
// desktop.

import { fragmentIdSet, fragmentSharedParameterReferences, validateGraphFragment } from './graphClipboard.mjs';
import { LocalizedError, messagePart, t } from './i18n.mjs';
import { sectionPathProblem } from './librarySections.mjs';

const componentTemplateIdPattern = /^[a-zA-Z][\w-]*$/;

const validPortSymbols = (port) => port !== undefined && (Array.isArray(port) ? port.length : true) &&
    [port].flat().every((symbol) => componentTemplateIdPattern.test(symbol ?? ''));

// Shared parameters declared once by a template and linked from its parameters by key. Used by
// bundles (linked from edge parameters) and node templates (linked from source-term parameters).
function validateSharedParameters(sharedParameters, owner) {
    const sharedKeys = new Set();
    const sharedSymbols = new Set();
    (sharedParameters ?? []).forEach((shared) => {
        if (!componentTemplateIdPattern.test(shared?.key ?? '') || sharedKeys.has(shared.key)) throw new LocalizedError('componentTemplate.shared.uniqueKey', { owner });
        if (!componentTemplateIdPattern.test(shared.symbol ?? '') || !shared.name) throw new LocalizedError('componentTemplate.shared.nameSymbol', { owner });
        if (sharedSymbols.has(shared.symbol)) throw new LocalizedError('componentTemplate.shared.duplicateSymbol', { owner, symbol: String(shared.symbol) });
        if (!Number.isFinite(shared.value)) throw new LocalizedError('componentTemplate.shared.finite', { owner });
        if (shared.mode !== undefined && !['constant', 'live'].includes(shared.mode)) throw new LocalizedError('componentTemplate.shared.mode', { owner });
        if (shared.scope !== undefined && !['instance', 'project'].includes(shared.scope)) throw new LocalizedError('componentTemplate.shared.scope', { owner });
        if (shared.mode === 'live') {
            const { minimum, maximum, step } = shared.control ?? {};
            if (![minimum, maximum, step].every(Number.isFinite) || !(minimum < maximum) || !(step > 0) || shared.value < minimum || shared.value > maximum) {
                throw new LocalizedError('componentTemplate.shared.liveRange', { owner });
            }
        }
        sharedKeys.add(shared.key);
        sharedSymbols.add(shared.symbol);
    });
    return sharedKeys;
}

// A fragment template is a piece of model exactly as the canvas holds it -- nodes, relationships, their programs and the
// shared parameters they link to -- so it can express whatever a user can build there, with nothing for the template
// format to keep in step with the canvas. It must stand alone: everything it links to travels with it. A program in it is
// source it carries (cpp or python), never a reference to something installed on one machine (an FMU, a plugin).
// Why a fragment cannot stand alone as a template, each reason as a sentence a person can act on. `describeReference`
// (key, id) may say what an id the fragment does not contain names, as values for componentTemplate.fragment.outside: { kind:
// 'node', name } or { kind: 'state', state, node }, so each language says "refers to the node" in its own words ("al nodo");
// without it, { kind: 'other', reference } shows the key and id. Used both to refuse a bad template and to tell someone saving a
// selection what to change.
export const referenceById = (key, id) => ({ kind: 'other', reference: `${key.replace(/Id$/, '')} ${id}` });
export function fragmentTemplateProblems(fragment, { describeReference = referenceById } = {}) {
    const problems = [];
    const carried = new Set((fragment.sharedParameters ?? []).map((shared) => shared.id));
    fragmentSharedParameterReferences(fragment).forEach((id) => {
        if (!carried.has(id)) problems.push(t('componentTemplate.fragment.uncarried', { id: String(id) }));
    });
    const checkProgram = (implementation, owner) => {
        if (!implementation) return;
        // A plugin's program is named, not carried: the place it is put needs the plugin (docs/proposals/solverPlugins.md, recommendation 8).
        if (implementation.kind === 'plugin' && [implementation.pluginId, implementation.pluginVersion, implementation.providerId].every((part) => typeof part === 'string' && part)) return;
        if (!['cpp', 'python'].includes(implementation.kind) || typeof implementation.source !== 'string' || !implementation.source.trim()) {
            problems.push(t('componentTemplate.fragment.programNotInline', { owner }));
        }
    };
    const inside = fragmentIdSet(fragment);
    // Anything else it refers to by id must be inside it, since the place it is put will not have that.
    // Each named once, however often it is referred to.
    const outsideReferences = (value, found = new Map()) => {
        if (Array.isArray(value)) value.forEach((item) => outsideReferences(item, found));
        else if (value && typeof value === 'object') {
            for (const [key, child] of Object.entries(value)) {
                if (key.endsWith('Id') && !templateOwnReferenceKeys.has(key) && typeof child === 'number' && !inside.has(child)) {
                    const reference = describeReference(key, child);
                    found.set(JSON.stringify(reference), reference);
                } else outsideReferences(child, found);
            }
        }
        return found;
    };
    const checkReferences = (entity, owner) => {
        outsideReferences(entity).forEach((reference) => problems.push(t('componentTemplate.fragment.outside', { owner, ...reference })));
    };
    fragment.nodes.forEach((node) => {
        checkProgram(node.implementation, messagePart('componentTemplate.owner.node', { name: node.name }));
        (node.sourceTerms ?? []).forEach((term) => checkProgram(term.implementation, messagePart('componentTemplate.owner.sourceTerm', { name: node.name })));
        checkReferences(node, messagePart('componentTemplate.owner.node', { name: node.name }));
    });
    fragment.edges.forEach((edge) => {
        checkProgram(edge.implementation, messagePart('componentTemplate.owner.relationship', { name: edge.name }));
        checkReferences(edge, messagePart('componentTemplate.owner.relationship', { name: edge.name }));
    });
    return problems;
}

// References by id that are not to something a fragment has to contain: shared parameters are checked on their own, and
// where a node sits (a subsystem, an edge group) is a matter of the model it is placed in.
const templateOwnReferenceKeys = new Set(['sharedParameterId', 'subsystemId', 'groupId']);

function validateFragmentTemplate(template) {
    const { fragment } = template;
    if (!validateGraphFragment(fragment)) throw new LocalizedError('componentTemplate.fragment.invalidGraph');
    validateSharedParameters((fragment.sharedParameters ?? []).map((shared) => ({ ...shared, key: `shared${shared.id}` })), 'fragment');
    fragment.nodes.forEach((node) => {
        if (!node.name) throw new LocalizedError('componentTemplate.fragment.nodeName');
        (node.states ?? []).forEach((state) => {
            if (!componentTemplateIdPattern.test(state?.symbol ?? '') || !state.name) throw new LocalizedError('componentTemplate.fragment.stateNameSymbol', { node: node.name });
        });
    });
    fragment.edges.forEach((edge) => {
        if (!edge.name) throw new LocalizedError('componentTemplate.fragment.relationshipName');
    });
    const [problem] = fragmentTemplateProblems(fragment);
    if (problem) throw new Error(problem);
}

// A bundle stamps out several edges at once among N named endpoint nodes, optionally with shared
// parameters declared once and linked from any of its edges' parameters -- so a physical quantity
// that several relationships must agree on (a winding resistance, both legs of one lending
// facility) cannot drift apart. See docs/proposals/componentLibrary.md, "Bundles".
function validateBundleTemplate(template) {
    const endpointIds = new Set();
    if (!Array.isArray(template.endpoints) || template.endpoints.length < 2) throw new LocalizedError('componentTemplate.bundle.twoEndpoints');
    template.endpoints.forEach((endpoint) => {
        if (!componentTemplateIdPattern.test(endpoint?.id ?? '') || !endpoint.label) throw new LocalizedError('componentTemplate.bundle.endpointIdLabel');
        if (endpointIds.has(endpoint.id)) throw new LocalizedError('componentTemplate.bundle.endpointDuplicate', { id: String(endpoint.id) });
        endpointIds.add(endpoint.id);
    });
    // A bundle may place a node of its own between its endpoints (an acausal element between two junctions, docs/proposals/
    // algebraicConstraints.md, Entry points): a node template under `node`, with an id no endpoint has, which its edges may name as an end.
    if (template.node !== undefined) {
        if (!template.node || !componentTemplateIdPattern.test(template.node.id ?? '') || endpointIds.has(template.node.id) || !template.node.name) {
            throw new LocalizedError('componentTemplate.bundle.nodeId');
        }
        validateNodeTemplate(template.node);
        endpointIds.add(template.node.id);
    }
    const sharedKeys = validateSharedParameters(template.sharedParameters, 'bundle');
    if (!Array.isArray(template.edges) || !template.edges.length) throw new LocalizedError('componentTemplate.bundle.oneEdge');
    template.edges.forEach((edge) => {
        if (!edge?.name) throw new LocalizedError('componentTemplate.bundle.edgeName');
        if (!endpointIds.has(edge.from) || !endpointIds.has(edge.to) || edge.from === edge.to) {
            throw new LocalizedError('componentTemplate.bundle.edgeEndpoints', { edge: edge.name });
        }
        if (!edge.ports || !validPortSymbols(edge.ports.source) || !validPortSymbols(edge.ports.target)) {
            throw new LocalizedError('componentTemplate.bundle.edgePorts', { edge: edge.name });
        }
        if (!edge.latex) throw new LocalizedError('componentTemplate.bundle.edgeLatex', { edge: edge.name });
        if (!edge.output || !['source', 'target'].includes(edge.output.role) || !componentTemplateIdPattern.test(edge.output.state ?? '')) {
            throw new LocalizedError('componentTemplate.bundle.edgeOutput', { edge: edge.name });
        }
        if (edge.bidirectional !== undefined && typeof edge.bidirectional !== 'boolean') {
            throw new LocalizedError('componentTemplate.bundle.edgeBidirectional', { edge: edge.name });
        }
        const symbols = new Set();
        (edge.parameters ?? []).forEach((parameter) => {
            if (!componentTemplateIdPattern.test(parameter?.symbol ?? '') || !parameter.name) throw new LocalizedError('componentTemplate.bundle.parameterNameSymbol', { edge: edge.name });
            if (symbols.has(parameter.symbol)) throw new LocalizedError('componentTemplate.bundle.parameterRepeated', { edge: edge.name, symbol: String(parameter.symbol) });
            symbols.add(parameter.symbol);
            if (parameter.shared !== undefined && !sharedKeys.has(parameter.shared)) {
                throw new LocalizedError('componentTemplate.bundle.parameterShared', { edge: edge.name, symbol: String(parameter.symbol), shared: String(parameter.shared) });
            }
        });
    });
}

// A node template's states, numerics and own parts; also a bundle's own node.
function validateNodeTemplate(template) {
    if (!Array.isArray(template.states) || !template.states.length) throw new LocalizedError('componentTemplate.node.states');
    if (template.numerics !== undefined && !['explicit', 'semiImplicit'].includes(template.numerics?.integration ?? 'explicit')) {
        throw new LocalizedError('componentTemplate.node.integration');
    }
    // A node template may say how its Updates are worked out, and each state's kind (docs/proposals/ratesAndUpdates.md): a
    // Previous step says once per step, so a settling subsystem around it leaves it so (docs/proposals/updateTiming.md).
    if (template.updates !== undefined && !['oncePerStep', 'settle'].includes(template.updates)) throw new LocalizedError('componentTemplate.node.updates');
    const stateSymbols = new Set();
    template.states.forEach((state) => {
        if (!componentTemplateIdPattern.test(state.symbol ?? '') || !state.label) throw new LocalizedError('componentTemplate.node.stateLabelSymbol');
        if (state.kind !== undefined && !['rate', 'update', 'found', 'algebraic'].includes(state.kind)) throw new LocalizedError('componentTemplate.node.stateKind', { symbol: String(state.symbol) });
        stateSymbols.add(state.symbol);
    });
    const sharedKeys = validateSharedParameters(template.sharedParameters, 'node');
    (template.sourceTerms ?? []).forEach((term) => {
        if (!stateSymbols.has(term.state) || !term.expression) throw new LocalizedError('componentTemplate.node.sourceTermState');
        if (term.setsValue !== undefined && typeof term.setsValue !== 'boolean') throw new LocalizedError('componentTemplate.node.setsValue', { state: String(term.state) });
        const symbols = new Set();
        (term.parameters ?? []).forEach((parameter) => {
            if (!componentTemplateIdPattern.test(parameter?.symbol ?? '') || !parameter.name) throw new LocalizedError('componentTemplate.node.parameterNameSymbol', { state: String(term.state) });
            if (symbols.has(parameter.symbol) || stateSymbols.has(parameter.symbol)) throw new LocalizedError('componentTemplate.node.symbolReused', { state: String(term.state), symbol: String(parameter.symbol) });
            symbols.add(parameter.symbol);
            if (parameter.shared !== undefined && !sharedKeys.has(parameter.shared)) {
                throw new LocalizedError('componentTemplate.node.parameterShared', { state: String(term.state), symbol: String(parameter.symbol), shared: String(parameter.shared) });
            }
            if (parameter.shared === undefined && !Number.isFinite(parameter.value)) throw new LocalizedError('componentTemplate.node.parameterFinite', { state: String(term.state), symbol: String(parameter.symbol) });
        });
    });
    // A node template's conditions (docs/proposals/algebraicConstraints.md, Conditions and found states): each a name and its two sides,
    // left = right, LaTeX as its sources are, holding at every instant, with parameters of its own as a source term has.
    (template.conditions ?? []).forEach((condition) => {
        if (!condition?.name || typeof condition.left !== 'string' || !condition.left.trim() || typeof condition.right !== 'string' || !condition.right.trim()) {
            throw new LocalizedError('componentTemplate.node.condition');
        }
        const symbols = new Set();
        (condition.parameters ?? []).forEach((parameter) => {
            if (!componentTemplateIdPattern.test(parameter?.symbol ?? '') || !parameter.name || symbols.has(parameter.symbol) || stateSymbols.has(parameter.symbol)
                || (parameter.shared !== undefined && !sharedKeys.has(parameter.shared)) || (parameter.shared === undefined && !Number.isFinite(parameter.value))) {
                throw new LocalizedError('componentTemplate.node.conditionParameter', { condition: String(condition.name), symbol: String(parameter?.symbol ?? '') });
            }
            symbols.add(parameter.symbol);
        });
    });
}

// Deliberately hand-rolled like validateAddonManifest rather than a schema library -- the shape
// is small and stable.
export function validateComponentTemplate(template) {
    if (!template || !['node', 'edge', 'bundle', 'fragment', 'component'].includes(template.kind)) throw new LocalizedError('componentTemplate.kind');
    if (!componentTemplateIdPattern.test(template.id ?? '')) throw new LocalizedError('componentTemplate.id');
    if (!template.name) throw new LocalizedError('library.error.needsName');
    if (template.description !== undefined && typeof template.description !== 'string') throw new LocalizedError('componentTemplate.description');
    if (template.section !== undefined) {
        const problem = sectionPathProblem(template.section);
        if (problem) throw new Error(problem);
    }
    const domains = template.domains ?? [];
    if (!Array.isArray(domains) || !domains.length || !domains.every((domain) => typeof domain === 'string' && domain)) {
        throw new LocalizedError('componentTemplate.domains');
    }
    if (template.kind === 'component') {
        // A subsystem saved as a component (src/components.mjs): a project document with a component block, the same
        // document a component file holds.
        const document = template.document;
        if (!document || document.format !== 'konjugate' || document.version !== 1 || !Array.isArray(document.nodes) || !document.nodes.length || !Array.isArray(document.edges)) {
            throw new LocalizedError('componentTemplate.component.document');
        }
        if (!document.component || typeof document.component !== 'object') throw new LocalizedError('componentTemplate.component.block');
    } else if (template.kind === 'fragment') {
        validateFragmentTemplate(template);
    } else if (template.kind === 'bundle') {
        validateBundleTemplate(template);
    } else if (template.kind === 'node') {
        validateNodeTemplate(template);
    } else {
        // A port is usually one expected state symbol per role, but an edge whose equation
        // couples more than one state on the same side (e.g. a motor's current and angular
        // velocity, both referenced from the same "target" role) needs to declare more than one.
        const validPort = (port) => port !== undefined && (Array.isArray(port) ? port.length : true) &&
            [port].flat().every((symbol) => componentTemplateIdPattern.test(symbol ?? ''));
        if (!template.ports || !validPort(template.ports.source) || !validPort(template.ports.target)) {
            throw new LocalizedError('componentTemplate.edge.ports');
        }
        // A relationship that only holds (a rigid rod, Conditions and found states) has conditions and no term.
        (template.conditions ?? []).forEach((condition) => {
            if (!condition?.name || typeof condition.left !== 'string' || !condition.left.trim() || typeof condition.right !== 'string' || !condition.right.trim()) {
                throw new LocalizedError('componentTemplate.node.condition');
            }
        });
        if (!template.latex && !template.conditions?.length) throw new LocalizedError('componentTemplate.edge.latex');
        (template.parameters ?? []).forEach((parameter) => {
            if (!componentTemplateIdPattern.test(parameter.symbol ?? '') || !parameter.name) throw new LocalizedError('componentTemplate.edge.parameterNameSymbol');
        });
        // Required, not just validated-if-present: the builder's own "no explicit output yet"
        // default is the target's first state, but that default is unreliable once an edge template
        // arms a chained two-endpoint pick (refreshStateReferences briefly runs source-only, which
        // leaves an implicit selection that then survives once the target is picked too) -- so a
        // template can never safely rely on it and must always say which state it means to update.
        if (!template.output || !['source', 'target'].includes(template.output.role) || !componentTemplateIdPattern.test(template.output.state ?? '')) {
            throw new LocalizedError('componentTemplate.edge.output');
        }
        if (template.bidirectional !== undefined && typeof template.bidirectional !== 'boolean') {
            throw new LocalizedError('componentTemplate.edge.bidirectional');
        }
    }
    return structuredClone(template);
}

// Whether placing the template puts a C++ program in the model, which needs a compiler. Found by walking the whole
// template for an `implementation` of kind cpp, not by looking in the places a program is known to go, so a template
// shape added later is covered too. The web edition cannot compile C++ yet, so its library leaves such templates out.
export function componentTemplateHasCppProgram(template) {
    const visit = (value) => {
        if (Array.isArray(value)) return value.some(visit);
        if (!value || typeof value !== 'object') return false;
        return Object.entries(value).some(([key, child]) => (key === 'implementation' && child?.kind === 'cpp') || visit(child));
    };
    return visit(template);
}
