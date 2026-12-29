/* Copyright © 2026 Zenin Easa Panthakkalakath */

import { formatList, joinList, messagePart, t } from './i18n.mjs';
import { programSourceVersion } from './providerTemplate.mjs';

// The integration methods a run can use (docs/proposals/integrators.md), named once for the Run dialog, the result's execution
// summary, code export and the benchmarks. A run configuration says `method` only when it is not Euler node by node,
// `stepsPerGlobalStep` only when it is not 1, and Adaptive's `tolerance` only where it is not the default, so a model that uses none of
// them saves exactly as before.

export const defaultIntegrationMethod = 'nodeByNode';

// i18n-ignore-start: the English source of run.methods.*, run.adaptiveSolvers.*, run.stiffSolvers.*, run.jacobians.* and run.methodGuide.*, which the
// Run dialog shows by id through t(); this English also writes docs/choosingAMethod.md
export const integrationMethods = Object.freeze([
    Object.freeze({
        id: 'nodeByNode',
        name: 'Euler, node by node',
        summaryName: 'Euler, node by node',
        description: 'Each node steps on its own, reading the others as they were at the start of the step. Quick, and fine for a first look; first order, so halving the step halves the error.',
        stepsPerGlobalStep: false
    }),
    Object.freeze({
        id: 'rungeKutta4',
        name: 'Runge–Kutta 4',
        summaryName: 'Runge–Kutta 4 (classical, four stages, fourth order)',
        description: 'The whole model is evaluated at four points in each step. Far more accurate for smooth models, for about four times the work a step.',
        stepsPerGlobalStep: true
    }),
    Object.freeze({
        id: 'dormandPrince54',
        name: 'Adaptive',
        summaryName: 'Adaptive: Dormand–Prince 5(4) (seven stages, fifth order, with a fourth-order error estimate)',
        description: 'Chooses its own steps to keep the error within a tolerance, smaller where things change fast. Use it when you want an accurate answer without choosing the step.',
        stepsPerGlobalStep: false,
        tolerance: true
    }),
    Object.freeze({
        id: 'rodas4',
        name: 'Stiff',
        summaryName: 'Stiff: Rodas4 (a six-stage Rosenbrock method, fourth order, with a third-order error estimate, L-stable)',
        description: 'For models with very fast and very slow parts together (chemistry, stiff springs, circuits with tiny time constants), where the others need tiny steps. Solves a set of equations each step.',
        stepsPerGlobalStep: false,
        tolerance: true
    }),
    Object.freeze({
        id: 'bdf',
        name: 'Stiff (BDF)',
        summaryName: 'Stiff, BDF: numerical differentiation formulas of orders 1 to 5, the Jacobian and its factorisation kept from step to step',
        description: 'For models with very fast and very slow parts together (chemistry, stiff springs, circuits with tiny time constants), where the others need tiny steps. Solves a set of equations each step.',
        stepsPerGlobalStep: false,
        tolerance: true,
        // Not a Method of its own: the Run dialog offers it as Stiff's solver for large models (stiffSolvers).
        offered: false
    }),
    Object.freeze({
        id: 'rodas5p',
        name: 'Stiff (Rosenbrock, fifth order)',
        summaryName: 'Stiff: Rodas5P (an eight-stage Rosenbrock method, fifth order, with a fourth-order error estimate, L-stable)',
        description: 'For models with very fast and very slow parts together, when you want a tight tolerance: fifth order, so it takes far fewer steps than Rodas4 for the same accuracy. Solves a set of equations each step.',
        stepsPerGlobalStep: false,
        tolerance: true,
        // Not a Method of its own: the Run dialog offers it as one of Stiff's solvers (stiffSolvers).
        offered: false
    }),
    Object.freeze({
        id: 'tsit5',
        name: 'Adaptive (Tsit5)',
        summaryName: 'Adaptive: Tsit5 (Tsitouras 5(4), seven stages, fifth order, with a fourth-order error estimate)',
        description: 'Chooses its own steps to keep the error within a tolerance, as Dormand–Prince does, with coefficients that make a smaller error for the same work.',
        stepsPerGlobalStep: false,
        tolerance: true,
        // Not a Method of its own: the Run dialog offers it as one of Adaptive's solvers (adaptiveSolvers).
        offered: false
    })
]);

// Adaptive's solvers, the choice the Run dialog shows under Adaptive (docs/proposals/integrators.md, Tsit5): Tsit5, the default (the
// user's decision, 25 November 2026), and Dormand–Prince 5(4), the same scheme with Dormand and Prince's coefficients. Each is a method
// of its own in the file; Dormand–Prince's id is the Method list's Adaptive (adaptiveIntegrationMethod), so files that name it keep it.
export const adaptiveIntegrationMethod = 'dormandPrince54';
export const defaultAdaptiveSolver = 'tsit5';
export const adaptiveSolvers = Object.freeze([
    Object.freeze({ id: 'tsit5', name: 'Tsitouras (Tsit5): best for most models', description: 'The same seven stages a step with coefficients chosen for a smaller error: at the same tolerance its error is usually two to four times smaller than Dormand–Prince\'s, for about the same work.' }),
    Object.freeze({ id: 'dormandPrince54', name: 'Dormand–Prince (DP5): the classic', description: 'The fifth-order pair most adaptive solvers use (MATLAB\'s ode45, SciPy\'s RK45), Adaptive\'s method before Tsit5.' })
]);

// Stiff's solvers, the choice the Run dialog shows under Stiff (docs/proposals/integrators.md, BDF): the Rosenbrock method, the default,
// its fifth-order form, the default for tight tolerances (defaultStiffSolver), and BDF for large models. Each is a method of its own in the file; only Rosenbrock's is the Method list's.
export const stiffSolvers = Object.freeze([
    Object.freeze({ id: 'rodas4', name: 'Rosenbrock (Rodas4): best for most models', description: 'Works out the equations afresh at every step: robust, and accurate for its tolerance.' }),
    Object.freeze({ id: 'rodas5p', name: 'Rosenbrock, fifth order (Rodas5P): for tight tolerances', description: 'Rosenbrock\'s way with two more stages a step: each step costs a little more, but at a tolerance tighter than 1e-6 it takes far fewer of them, often two to four times fewer. Chosen for you at such tolerances.' }),
    Object.freeze({ id: 'bdf', name: 'BDF (NDF): for large models, thousands of states', description: 'Factorises its equations less often, keeping them from step to step: worth trying on a large model where that work is slow. Close to Rosenbrock\'s accuracy at the same tolerance; best where the model has few jumps (schedules, Updates, events) and oscillates little.' })
]);

// How Stiff works out its Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF): exactly from the equations, the
// default; by small changes to each state (finite differences), as it first did; or exactly and checked against finite differences.
export const defaultStiffJacobian = 'analytic';
export const stiffJacobians = Object.freeze([
    Object.freeze({ id: 'analytic', name: 'Exact (from the equations)', description: 'Each equation differentiated exactly; a program\'s terms worked out by small changes. Fewer evaluations, and no error from the Jacobian.' }),
    Object.freeze({ id: 'finiteDifference', name: 'By small changes (finite differences)', description: 'Each state changed a little and the model evaluated again, as Stiff first did: good to about a hundred-millionth of each entry.' }),
    Object.freeze({ id: 'check', name: 'Exact, checked by small changes', description: 'As Exact, and compared at every step with small changes; the run\'s summary says by how much they differ. For checking a model, not for speed.' })
]);

// The Method the Run dialog shows for a method: Stiff for each of Stiff's solvers, Adaptive for each of Adaptive's.
export function dialogMethodOf(method) {
    if (adaptiveSolvers.some((solver) => solver.id === method)) return adaptiveIntegrationMethod;
    return stiffSolvers.some((solver) => solver.id === method) ? 'rodas4' : method;
}

// A stiffness finding offers "Use Stiff" with the Rosenbrock solver at every size, never BDF (the user's decision, 23 November 2026,
// docs/proposals/integrators.md, BDF): BDF is chosen only by hand, under Stiff, and the "?" guide says when to try it.

// Choosing a method: the short guide the Run dialog's "?" opens (beside Method, the Stiff solver and a node's Integration), and the one
// source of docs/choosingAMethod.md (methodGuideMarkdown; scripts/writeMethodGuide.mjs writes it, and a test checks it is current). Each
// sign names what to try and the benchmark that shows it, a path under benchmarks/; a sign's topic is what it is shown first for (the
// Stiff solver's "?", or a node's Integration). Each sign's and method's id names its translation (src/locales, run.methodGuide).
export const benchmarkEvidenceUrl = (path) => `https://github.com/zenineasa/Konjugate/tree/master/benchmarks/${path}`;
export const methodGuide = Object.freeze({
    title: 'Choosing a method',
    lead: 'Start with Euler, node by node. Change the method when you see one of these signs.',
    signs: Object.freeze([
        Object.freeze({
            id: 'halvingStep',
            sign: 'Halving the global step changes the results you care about.',
            advice: 'Use Runge–Kutta 4, or Adaptive to have the steps chosen for you.',
            evidence: Object.freeze([Object.freeze({ name: 'Convergence order', path: 'verification/convergenceOrder' })])
        }),
        Object.freeze({
            id: 'energyGrows',
            sign: 'Energy grows in an oscillator that should keep it: a spring, a pendulum, an LC circuit.',
            topic: 'integration',
            advice: 'On the node\'s Numerics tab, set Integration to Semi-implicit Euler, or Verlet for second order.',
            evidence: Object.freeze([Object.freeze({ name: 'Harmonic oscillator', path: 'mechanical/harmonicOscillator' }), Object.freeze({ name: 'Pendulum', path: 'mechanical/pendulum' })])
        }),
        Object.freeze({
            id: 'verletCoupled',
            sign: 'Energy grows across Verlet nodes coupled to each other without damping, or the model check says so.',
            topic: 'integration',
            advice: 'Verlet is for a node on its own or weakly coupled. Each node reads the others a step late, which adds energy at every step across nodes strongly coupled without damping: use Runge–Kutta 4 for the run. Semi-implicit Euler grows it faster.',
            evidence: Object.freeze([Object.freeze({ name: 'Graph split', path: 'coupling/graphSplit' })])
        }),
        Object.freeze({
            id: 'switches',
            sign: 'Results jump or lag at a switch: a PWM, a thermostat, a contact.',
            advice: 'Use Runge–Kutta 4, Adaptive or Stiff: each finds the instant a condition switches and steps to it.',
            evidence: Object.freeze([Object.freeze({ name: 'Switched circuits', path: 'electrical/switchedCircuits' }), Object.freeze({ name: 'Bouncing ball', path: 'mechanical/bouncingBall' })])
        }),
        Object.freeze({
            id: 'coupledNodes',
            sign: 'Tightly coupled nodes need many substeps, or disagree with the same model built as one node.',
            advice: 'Use Runge–Kutta 4, Adaptive or Stiff, which step every node together.',
            evidence: Object.freeze([Object.freeze({ name: 'Graph split', path: 'coupling/graphSplit' })])
        }),
        Object.freeze({
            id: 'stiff',
            sign: 'The model check says the model is stiff, or Adaptive takes tiny steps and rejects many.',
            topic: 'stiff',
            advice: 'Use Stiff.',
            evidence: Object.freeze([Object.freeze({ name: 'Robertson', path: 'chemistry/robertson' }), Object.freeze({ name: 'Van der Pol', path: 'oscillators/vanDerPol' }),
                Object.freeze({ name: 'Prothero–Robinson', path: 'verification/protheroRobinson' })])
        }),
        Object.freeze({
            id: 'tightTolerance',
            sign: 'A stiff model needs a tight tolerance, 1e-6 or tighter, and is slow under Stiff.',
            topic: 'stiff',
            advice: 'Under Stiff, choose Rosenbrock, fifth order: it takes far fewer steps for the same accuracy. Stiff chooses it for you when the relative tolerance is tighter than 1e-6, unless the run already names its solver.',
            evidence: Object.freeze([Object.freeze({ name: 'Robertson', path: 'chemistry/robertson' })])
        }),
        Object.freeze({
            id: 'largeStiff',
            sign: 'A stiff model with thousands of states is slow under Stiff.',
            topic: 'stiff',
            advice: 'Under Stiff, try the BDF solver, which factorises less often. Keep Rosenbrock if the model switches often.',
            evidence: Object.freeze([Object.freeze({ name: 'Stiff network', path: 'scaling/stiffNetwork' })])
        })
    ]),
    methods: Object.freeze([
        Object.freeze({ id: 'nodeByNode', name: 'Euler, node by node', use: 'The default. Each node steps on its own: quick, and fine for a first look. A node\'s Integration can be Explicit, Semi-implicit or Verlet.' }),
        Object.freeze({ id: 'semiImplicit', name: 'Semi-implicit Euler and Verlet', use: 'For a node that oscillates: its energy stays bounded instead of growing. Verlet is second order. Both are for a node on its own or weakly coupled: across strongly coupled nodes without damping, use Runge–Kutta 4.' }),
        Object.freeze({ id: 'rungeKutta4', name: 'Runge–Kutta 4', use: 'Smooth models, accurate at a step you choose.' }),
        Object.freeze({ id: 'adaptive', name: 'Adaptive', use: 'An accurate answer without choosing the step: it keeps the error within a tolerance. Its solver is Tsit5.' }),
        Object.freeze({ id: 'dormandPrince', name: 'Adaptive, Dormand–Prince', use: 'The classic pair (MATLAB\'s ode45, SciPy\'s RK45), Adaptive\'s method before Tsit5: about the same work for a somewhat larger error.' }),
        Object.freeze({ id: 'rosenbrock', name: 'Stiff, Rosenbrock', use: 'Models with very fast and very slow parts together. Best for most stiff models.' }),
        Object.freeze({ id: 'rosenbrock5', name: 'Stiff, Rosenbrock, fifth order', use: 'The same at a tight tolerance, and chosen for you tighter than 1e-6: far fewer steps than Rosenbrock for the same accuracy, each a little dearer.' }),
        Object.freeze({ id: 'bdf', name: 'Stiff, BDF', use: 'Large stiff models, thousands of states, that switch rarely: it factorises less often than Rosenbrock, which pays where factorising is slow.' })
    ]),
    // The page's alone (docs/choosingAMethod.md), not the Run dialog's "?", so it has no translation.
    precision: 'Konjugate currently computes in 64-bit floating point (IEEE 754 double, about 16 significant digits), the same on the desktop, in the browser (the same engine, built to WebAssembly) and from the command line. An FMU\'s variables declared 32-bit (FMI 3.0 Float32) are converted to 64-bit at the FMU\'s boundary: read as doubles, and rounded to 32 bits when a value is set into one. A relative tolerance tighter than about 1e-14 asks for more digits than 64 bits hold, and the run cannot meet it: it takes more steps for no better answer, or stops because its step became too small to take. Such a tolerance is still run, with a warning beside it in the Run dialog, in the model check and on the command line.'
});
// i18n-ignore-end

// The guide as a documentation page (docs/choosingAMethod.md), its evidence linked to the benchmarks beside it.
export function methodGuideMarkdown() {
    const evidence = (item) => item.evidence.map((entry) => `[${entry.name}](../benchmarks/${entry.path})`).join(', ');
    return [
        '---',
        'type: Guide',
        `title: ${methodGuide.title}`,
        'description: When to use each integration method, from the signs a run shows, with the benchmark behind each. Written from src/integrationMethods.mjs (methodGuide), which the Run dialog\'s "?" shows.',
        'tags: [integration, methods, help, in-app]',
        'status: stable',
        '---',
        '',
        `# ${methodGuide.title}`,
        '',
        '<!-- Written by scripts/writeMethodGuide.mjs from src/integrationMethods.mjs (methodGuide); edit it there. -->',
        '',
        methodGuide.lead,
        '',
        '## Signs',
        '',
        ...methodGuide.signs.map((item) => `* **${item.sign}** ${item.advice} Evidence: ${evidence(item)}.`),
        '',
        '## The methods',
        '',
        ...methodGuide.methods.map((item) => `* **${item.name}**: ${item.use}`),
        '',
        '## Precision',
        '',
        methodGuide.precision,
        ''
    ].join('\n');
}

// The method a stiffness finding offers, by its id: "Use Stiff".
export const stiffIntegrationMethod = 'rodas4';

// Stiff's Rosenbrock solver for a tolerance (the user's decision, 25 November 2026, docs/proposals/integrators.md, Rodas5P): Rodas5P
// when the relative tolerance is tighter than 1e-6, where it takes half or less of Rodas4's steps and less time, its error usually
// smaller; Rodas4 at 1e-6 and looser, the default tolerance among them, where the two take about the same time. "Use Stiff" and
// the Run dialog choose by it; a run configuration that names a solver keeps it.
export const tightTolerance = 1e-6;
export function defaultStiffSolver(tolerance) {
    return (tolerance?.relative ?? defaultTolerance.relative) < tightTolerance ? 'rodas5p' : 'rodas4';
}

// Adaptive's tolerances when a run configuration does not say (docs/proposals/integrators.md, decision 4).
export const defaultTolerance = Object.freeze({ relative: 1e-6, absolute: 1e-9 });

export function integrationMethod(id) {
    return integrationMethods.find((method) => method.id === (id ?? defaultIntegrationMethod)) ?? null;
}

// A run configuration's method and its steps per global step, with their defaults.
export function methodOf(configuration) {
    return configuration?.method ?? defaultIntegrationMethod;
}

export function stepsPerGlobalStepOf(configuration) {
    return integrationMethod(methodOf(configuration))?.stepsPerGlobalStep ? (configuration?.stepsPerGlobalStep ?? 1) : 1;
}

// A run configuration's tolerances, each with its default.
export function toleranceOf(configuration) {
    return { relative: configuration?.tolerance?.relative ?? defaultTolerance.relative, absolute: configuration?.tolerance?.absolute ?? defaultTolerance.absolute };
}

// Whether two run configurations say the same, whatever order their fields are written in: withIntegrationMethod writes `method` and the
// fields that go with it last, so a configuration saved from the Run dialog unchanged is the same with its fields in another order.
export function sameRunConfiguration(a, b) {
    const canonical = (value) => (Array.isArray(value) ? value.map(canonical)
        : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value);
    return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

// `configuration` with `recordArrayParts` written only when true (off by default, so models without large arrays save unchanged).
export function withRecordArrayParts(configuration, recordArrayParts) {
    const result = { ...configuration };
    if (recordArrayParts) result.recordArrayParts = true;
    else delete result.recordArrayParts;
    return result;
}

// `configuration` with `method`, `stepsPerGlobalStep` and `tolerance` set as chosen, each written only when the method uses it and it is
// not its default (a tolerance, each of its two numbers on its own).
export function withIntegrationMethod(configuration, method, stepsPerGlobalStep = 1, tolerance = defaultTolerance, jacobian = configuration?.jacobian) {
    const result = { ...configuration };
    delete result.method;
    delete result.stepsPerGlobalStep;
    delete result.tolerance;
    delete result.jacobian;
    // Stiff's Jacobian, only when it is not the default.
    if (stiffSolvers.some((solver) => solver.id === method) && jacobian && jacobian !== defaultStiffJacobian) result.jacobian = jacobian;
    if (method && method !== defaultIntegrationMethod) result.method = method;
    if (integrationMethod(method)?.stepsPerGlobalStep && stepsPerGlobalStep !== 1) result.stepsPerGlobalStep = stepsPerGlobalStep;
    if (integrationMethod(method)?.tolerance) {
        const written = {};
        if (tolerance?.relative !== undefined && tolerance.relative !== defaultTolerance.relative) written.relative = tolerance.relative;
        if (tolerance?.absolute !== undefined && tolerance.absolute !== defaultTolerance.absolute) written.absolute = tolerance.absolute;
        if (Object.keys(written).length) result.tolerance = written;
    }
    return result;
}

// A relative tolerance tighter than this asks for more digits than 64-bit numbers hold: a run takes more steps for no better answer, or
// stops because its step becomes too small to take. Accepted, but warned of, here (the Run dialog) and by the engine
// (tightestRelativeTolerance in engine/include/wholeModelIntegration.hpp, the issue relativeToleranceTooTight); 1e-14 itself is not.
export const tightestRelativeTolerance = 1e-14;
export function toleranceBeyondPrecision(tolerance) {
    const relative = Number(tolerance?.relative);
    return Number.isFinite(relative) && relative > 0 && relative < tightestRelativeTolerance;
}

// What a tolerance says wrong, in plain words, or null: a relative one is a fraction below 1, an absolute one in the state's own unit.
export function toleranceProblem(tolerance) {
    const problem = toleranceProblemPart(tolerance);
    return problem ? t(problem.messageKey, problem.values) : null;
}

// The same, as a message part (src/i18n.mjs), or null.
export function toleranceProblemPart(tolerance) {
    const { relative, absolute } = { ...defaultTolerance, ...tolerance };
    if (!Number.isFinite(relative) || !(relative > 0) || !(relative < 1)) return messagePart('run.method.relativeTolerance');
    if (!Number.isFinite(absolute) || !(absolute > 0)) return messagePart('run.method.absoluteTolerance');
    return null;
}

// What a project document's method, steps per global step and tolerance say wrong, in plain words, or null.
export function integrationMethodProblem(method, stepsPerGlobalStep, tolerance) {
    const problem = integrationMethodProblemPart(method, stepsPerGlobalStep, tolerance);
    return problem ? t(problem.messageKey, problem.values) : null;
}

// The same, as a message part (src/i18n.mjs), or null.
export function integrationMethodProblemPart(method, stepsPerGlobalStep, tolerance) {
    if (!integrationMethod(method)) return messagePart('run.method.unknown', { method });
    if (!Number.isInteger(stepsPerGlobalStep) || stepsPerGlobalStep < 1 || stepsPerGlobalStep > 10000) {
        return messagePart('run.method.steps');
    }
    if (integrationMethod(method).tolerance && tolerance !== undefined) return toleranceProblemPart(tolerance);
    return null;
}

// A state's own absolute tolerance (numerics.absoluteTolerance, docs/proposals/integrators.md), or undefined when it has none.
export function stateAbsoluteToleranceOf(state) {
    return state?.numerics?.absoluteTolerance;
}

// `state` with its own absolute tolerance set, or removed when `value` is undefined; `numerics` is written only while it holds one.
export function withStateAbsoluteTolerance(state, value) {
    const result = { ...state };
    const numerics = { ...(state?.numerics ?? {}) };
    delete numerics.absoluteTolerance;
    if (value !== undefined) numerics.absoluteTolerance = value;
    if (Object.keys(numerics).length) result.numerics = numerics;
    else delete result.numerics;
    return result;
}

// Under a whole-model method, what cannot take part in its stages (docs/proposals/integrators.md, Programs and Nodes that cannot take
// stages): a node that is a program of its own in the older program format (an imported FMU among them) is stepped on its own, and a term
// written as a program in the older format is held, evaluated once per global step; a version 1 program cannot be known to be pure, and a
// version 2 program takes every stage (docs/proposals/programSdkV2.md). Each with the name to show; `older` lists every program in the
// older format with where it is, for "Convert to version 2 ›"; `fmuNodes`, the stepped nodes running an FMU in Co-Simulation ({ name, nodeId }).
export function stageParticipation(document) {
    const nodes = (document?.nodes ?? []).filter((node) => node.enabled !== false);
    const nodeName = new Map(nodes.map((node) => [node.id, node.name || `Node ${node.id}`]));
    const older = (implementation) => (implementation?.kind === 'cpp' || implementation?.kind === 'python')
        && programSourceVersion(implementation.kind, implementation.source) === 1;
    const stepped = [];
    const fmuNodes = [];
    const programs = [];
    const olderPrograms = [];
    for (const node of nodes) {
        // A plugin's node program is in the older format too, and stepped; it is not the person's to convert.
        // An FMU integrated by Konjugate (Model Exchange, docs/proposals/modelExchange.md) takes every stage; one in Co-Simulation is stepped,
        // and listed in `fmuNodes` too, for "Use Model Exchange" where its FMU offers it.
        const exchange = node.implementation?.kind === 'fmi' && node.implementation.interface === 'modelExchange';
        if (node.implementation && !exchange && (node.implementation.kind === 'fmi' || node.implementation.kind === 'plugin' || older(node.implementation))) {
            stepped.push(nodeName.get(node.id));
            if (node.implementation.kind === 'fmi') fmuNodes.push({ name: nodeName.get(node.id), nodeId: node.id });
            if (older(node.implementation)) olderPrograms.push({ name: `${nodeName.get(node.id)}'s program`, target: { type: 'node', nodeId: node.id } });
        }
        for (const term of node.sourceTerms ?? []) {
            if (!term.implementation || term.setsValue === true || !older(term.implementation)) continue;
            const name = `${nodeName.get(node.id)}'s ${term.state ?? 'term'}`;
            programs.push(name);
            olderPrograms.push({ name, target: { type: 'sourceTerm', nodeId: node.id, termId: term.id } });
        }
    }
    for (const edge of document?.edges ?? []) {
        if (edge.enabled === false || !nodeName.has(edge.source?.nodeId) || !nodeName.has(edge.target?.nodeId)) continue;
        if (!edge.implementation || !older(edge.implementation)) continue;
        const name = edge.name || `Relationship ${edge.id}`;
        programs.push(name);
        olderPrograms.push({ name, target: { type: 'edge', edgeId: edge.id } });
    }
    // A relationship array's program, written once for every member (docs/relationshipArrays.md, Programs): named once, by its array, and
    // converted in the code editor on the array's definition.
    for (const record of document?.relationshipArrays ?? []) {
        if (record.definition?.enabled === false || !record.definition?.implementation || !older(record.definition.implementation)) continue;
        const name = record.name || `Relationship ${record.id}`;
        programs.push(name);
        olderPrograms.push({ name, target: { type: 'array', arrayId: record.id } });
    }
    return { stepped, fmuNodes, programs, older: olderPrograms };
}

// The nodes a run cannot go on from `checkpoint` without (docs/proposals/solverPlugins.md, recommendation 4): each enabled node that is a
// program of its own in the older format (a plugin's or an imported FMU's among them) whose state the checkpoint does not keep, because
// the program declines checkpoints (a solver whose state is fields on disk, an FMU that cannot save its state). Their names, in order;
// the engine refuses such a run too, naming the first.
export function nodesWithoutCheckpointState(document, checkpoint) {
    if (!checkpoint) return [];
    const kept = new Set((checkpoint.providerStates ?? []).map((saved) => String(saved.nodeId)));
    return (document?.nodes ?? []).filter((node) => node.enabled !== false && node.implementation && !kept.has(String(node.id)) && (
        node.implementation.kind === 'fmi' || node.implementation.kind === 'plugin' ||
        ((node.implementation.kind === 'cpp' || node.implementation.kind === 'python') && programSourceVersion(node.implementation.kind, node.implementation.source) === 1)
    )).map((node) => node.name || `Node ${node.id}`);
}

// A short list of names: the first few, then how many more.
export function nameList(names, shown = 4) {
    if (names.length <= shown) return formatList(names);
    return t('engine.list.more', { items: joinList(names.slice(0, shown)), more: String(names.length - shown) });
}
