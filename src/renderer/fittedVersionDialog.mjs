/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Make a fitted version… (docs/proposals/fittedParts.md, recommendation 7): the dialog that samples a part on test benches and fits its
// runs. The person ticks the inputs to vary and gives their ranges, ticks the outputs to fit, and chooses how many runs; the runs go to
// the main process (window.engine.fittedParts: src/fittedPartsRunner.mjs), each shown as it finishes, and the fit to the engine's
// fitTable. Every candidate is listed with its held-out error, the preselected one chosen and any other choosable; Keep this fit hands
// the part's `fitted` object to the card, which writes it as one undoable change. What it works out is src/fittedVersion.mjs's.

import { formatNumber, t } from '../i18n.mjs';
import { digitsShown } from './valueFormat.mjs';
import { topUpPoints } from '../fittedSampling.mjs';
import {
    candidateRows, choiceProblems, defaultDegree, defaultSettle, estimatedSeconds, fittedObject, initialInputChoices, initialOutputChoices,
    newPlan, plannedRuns, planMatches, residualsByInput, fitAgainstInput, rowsFitted, suggestedConcurrency, suggestedRunCount, coefficientCount, withMoreRuns, withTopUp
} from '../fittedVersion.mjs';
import { formatBytes } from '../suggestedLocalModels.mjs';
import { fittedChanged, fittedSource } from '../fittedParts.mjs';
import { renderFitChart, renderResidualChart } from './resultPlot.mjs';

const $ = (selector) => document.querySelector(selector);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const numberOf = (text) => (String(text ?? '').trim() === '' ? null : Number(String(text).replace(',', '.')));
// An error as the dialog and the card say it: three significant digits, in scientific notation when it is far from 1 (a fit to rounding
// is 1.3E-16, not sixteen zeros), as a percentage when `percent`.
export function fitNumberText(value, { percent = false } = {}) {
    if (!finite(value)) return '–';
    const size = Math.abs(percent ? value * 100 : value);
    const scientific = size !== 0 && (size < 1e-3 || size >= 1e6);
    return formatNumber(value, { ...(percent ? { style: 'percent' } : {}), maximumSignificantDigits: 3, ...(scientific ? { notation: 'scientific' } : {}) });
}
const shown = (value) => fitNumberText(value);
// A MathJSON expression with each number rounded to `digits` significant digits, for showing it; the equation kept is not touched.
export function roundedCoefficients(mathJson, digits) {
    if (typeof mathJson === 'number') return Number.isFinite(mathJson) && mathJson !== 0 ? Number(mathJson.toPrecision(digits)) : mathJson; // number-display: the setting's digits, for an equation shown
    if (Array.isArray(mathJson)) return mathJson.map((part) => roundedCoefficients(part, digits));
    if (mathJson && typeof mathJson === 'object' && typeof mathJson.num === 'string' && Number.isFinite(Number(mathJson.num))) {
        return { ...mathJson, num: String(Number(Number(mathJson.num).toPrecision(digits))) }; // number-display: the setting's digits, for an equation shown
    }
    return mathJson;
}
const percent = (value) => fitNumberText(value, { percent: true });
// A field's value as it is typed into it: the dot, every digit.
const fieldText = (value) => (finite(value) ? String(value) : '');

function seconds(value) {
    if (!finite(value)) return '–';
    if (value < 90) return t('cards.fitted.dialog.seconds', { seconds: formatNumber(Math.max(1, Math.round(value))) });
    if (value < 5400) return t('cards.fitted.dialog.minutes', { minutes: formatNumber(Math.round(value / 60)) });
    return t('cards.fitted.dialog.hours', { hours: formatNumber(value / 3600, { maximumFractionDigits: 1 }) });
}

function cell(...children) {
    const element = document.createElement('td');
    element.append(...children);
    return element;
}

function numberInput(value, label, onChange) {
    const input = document.createElement('input');
    input.type = 'number';
    input.step = 'any';
    input.value = fieldText(value);
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () => onChange(numberOf(input.value)));
    return input;
}

export class FittedVersionDialog {
    // `engine` is window.engine.fittedParts; `toLatex` writes MathJSON as LaTeX and `readLatex(latex, symbols)` reads a person's form
    // ({ valid, mathJson, errors }); `concurrency` is how many runs go at once.
    constructor({ engine, toLatex, readLatex, concurrency = 1 }) {
        this.engine = engine;
        this.toLatex = toLatex;
        this.readLatex = readLatex;
        this.concurrency = Math.max(1, concurrency);
        // Runs at once as the person set it, kept while the window is open (it is the computer's, not the project's); null for the default.
        this.atOnceChosen = null;
        // What Time a run measured last: { runBytes, available, cores }, for the runs-at-once hint.
        this.capacity = null;
        this.dialog = $('#fittedVersionDialog');
        this.session = null;
        engine?.onSampled((sample) => this.sampled(sample));
        $('#fittedVersionDegree').addEventListener('change', () => { this.session.degree = Number($('#fittedVersionDegree').value); this.updateRuns(); });
        $('#fittedVersionRuns').addEventListener('input', () => { this.session.runsEdited = true; this.updateEstimate(); });
        $('#fittedVersionAtOnce').addEventListener('input', () => {
            const value = Number($('#fittedVersionAtOnce').value);
            this.atOnceChosen = Number.isInteger(value) && value >= 1 ? value : null;
            this.renderAtOnce();
            this.updateEstimate();
        });
        $('#fittedVersionOutsideRange').addEventListener('change', () => { this.session.outsideRange = $('#fittedVersionOutsideRange').value; });
        $('#fittedVersionTrial').addEventListener('click', () => this.trial());
        $('#fittedVersionStart').addEventListener('click', () => this.start());
        $('#fittedVersionStop').addEventListener('click', () => this.engine.stopSampling());
        $('#fittedVersionMore').addEventListener('click', () => this.more());
        $('#fittedVersionTopUp').addEventListener('click', () => this.topUp());
        $('#fittedVersionFit').addEventListener('click', () => this.fit());
        $('#fittedVersionOutput').addEventListener('change', () => this.renderCandidates());
        $('#fittedVersionResidualInput').addEventListener('change', () => this.renderResiduals());
        $('#fittedVersionAddCoefficient').addEventListener('click', () => { this.session.form.coefficients.push({ symbol: '', start: 1, minimum: null, maximum: null }); this.renderForm(); });
        $('#fittedVersionFormLatex').addEventListener('change', () => { this.session.form.latex = $('#fittedVersionFormLatex').value; });
        $('#fittedVersionKeep').addEventListener('click', () => this.keep());
        $('#fittedVersionCancel').addEventListener('click', () => this.cancel());
        this.dialog.addEventListener('cancel', (event) => { event.preventDefault(); this.cancel(); });
    }

    // `part` names it for the bench ({ kind, nodeId, termId, edgeId }); `implementation` is the part's, with any fitted version it has;
    // `units` its ports' units; `values` each input's current value and `ranges` the range its bound state took in the last run;
    // `boundTo` what each input reads, in the model's names; `needsSettling` whether it remembers; `timeStep` the active run's global
    // step; `document()` the project as it is now; `onKeep(fitted)` writes the fitted object into the part.
    open({ title, part, implementation, units, values, ranges, boundTo = {}, needsSettling, timeStep, document: documentNow, onKeep, konjugateVersion = '' }) {
        const previous = implementation.fitted ?? null;
        // Runs of another version of the part are set aside: Start runs the same plan again on the part as it is now.
        const changed = fittedChanged(implementation);
        const source = fittedSource(implementation, konjugateVersion);
        const ports = { inputs: [], outputs: [] };
        for (const binding of implementation.bindings ?? []) ports.inputs.push({ key: binding.key, unit: units?.inputs?.[binding.key] ?? '' });
        const outputs = Array.isArray(implementation.outputs) && implementation.outputs.length ? implementation.outputs : implementation.output ? [implementation.output] : [];
        for (const output of outputs) ports.outputs.push({ key: output.key, unit: units?.outputs?.[output.key] ?? '' });
        const inputs = initialInputChoices(ports, { fitted: previous, values, ranges });
        const varied = inputs.filter((input) => input.vary).length;
        const settle = previous?.plan?.settle ?? defaultSettle(needsSettling, timeStep);
        this.session = {
            title, part, previous, boundTo, needsSettling, timeStep, documentNow, onKeep, source, changed,
            inputs, outputs: initialOutputChoices(ports, previous),
            outsideRange: previous?.outsideRange ?? 'warn',
            degree: previous?.plan?.maximumDegree ?? defaultDegree(Math.max(1, varied)),
            runsEdited: Boolean(previous?.plan),
            plan: previous?.plan ?? null,
            samples: changed ? [] : structuredClone(previous?.samples ?? []),
            samplesWritten: true,
            report: null, choices: {}, sampling: false, mode: null, trialTimes: [], trialMemory: [], secondsPerRun: null,
            form: previous?.plan?.form ? structuredClone(previous.plan.form) : { latex: '', coefficients: [] }
        };
        $('#fittedVersionTitle').textContent = title;
        $('#fittedVersionOutsideRange').value = this.session.outsideRange;
        $('#fittedVersionDegree').value = String(this.session.degree);
        $('#fittedVersionRuns').value = String(previous?.plan ? plannedRuns(previous.plan) : suggestedRunCount(Math.max(1, varied), this.session.degree));
        this.capacity = null;
        $('#fittedVersionAtOnce').value = String(this.atOnceChosen ?? this.concurrency);
        this.renderAtOnce();
        $('#fittedVersionSettle').hidden = !needsSettling;
        $('#fittedVersionSettleNote').textContent = t('cards.fitted.dialog.settleNote');
        $('#fittedVersionSettleDuration').value = fieldText(settle.duration ?? 100 * timeStep);
        $('#fittedVersionSettleWindow').value = fieldText(settle.window ?? 10 * timeStep);
        $('#fittedVersionSettleTolerance').value = fieldText(settle.tolerance ?? 1e-6);
        $('#fittedVersionFormLatex').value = this.session.form.latex;
        $('#fittedVersionForms').open = Boolean(this.session.form.latex);
        $('#fittedVersionError').textContent = changed && previous?.samples?.length ? t('cards.fitted.dialog.changedSetAside', { count: previous.samples.length }) : '';
        $('#fittedVersionEstimate').textContent = '';
        $('#fittedVersionResults').hidden = true;
        $('#fittedVersionKeep').disabled = true;
        this.renderInputs();
        this.renderOutputs();
        this.renderForm();
        this.updateRuns();
        this.renderProgress();
        this.dialog.showModal();
        // A part with runs kept is fitted again at once, so its candidates show without running it again.
        if (this.session.samples.length) this.fit();
    }

    renderInputs() {
        const session = this.session;
        $('#fittedVersionInputs').replaceChildren(...session.inputs.map((input) => {
            const row = document.createElement('tr');
            row.dataset.key = input.key;
            const vary = document.createElement('input');
            vary.type = 'checkbox';
            vary.checked = input.vary;
            vary.setAttribute('aria-label', t('cards.fitted.dialog.varyLabel', { input: input.key }));
            vary.addEventListener('change', () => { input.vary = vary.checked; this.renderInputs(); this.updateRuns(); });
            const name = document.createElement('span');
            name.textContent = input.unit ? `${input.key} (${input.unit})` : input.key;
            const bound = document.createElement('small');
            bound.className = 'fittedVersionBound';
            bound.textContent = session.boundTo[input.key] ? ` ${session.boundTo[input.key]}` : '';
            const minimum = numberInput(input.minimum, t('cards.fitted.dialog.minimumLabel', { input: input.key }), (value) => { input.minimum = value; });
            const maximum = numberInput(input.maximum, t('cards.fitted.dialog.maximumLabel', { input: input.key }), (value) => { input.maximum = value; });
            const held = numberInput(input.value, t('cards.fitted.dialog.heldLabel', { input: input.key }), (value) => { input.value = value; });
            minimum.dataset.field = 'minimum';
            maximum.dataset.field = 'maximum';
            held.dataset.field = 'held';
            minimum.disabled = maximum.disabled = !input.vary;
            held.disabled = input.vary;
            row.append(cell(vary), cell(name, bound), cell(minimum), cell(maximum), cell(held));
            return row;
        }));
    }

    renderOutputs() {
        const session = this.session;
        $('#fittedVersionOutputs').replaceChildren(...session.outputs.map((output) => {
            const row = document.createElement('tr');
            row.dataset.key = output.key;
            const fit = document.createElement('input');
            fit.type = 'checkbox';
            fit.checked = output.fit;
            fit.setAttribute('aria-label', t('cards.fitted.dialog.fitLabel', { output: output.key }));
            fit.addEventListener('change', () => { output.fit = fit.checked; this.renderOutputs(); });
            const name = document.createElement('span');
            name.textContent = output.unit ? `${output.key} (${output.unit})` : output.key;
            const deviation = document.createElement('select');
            deviation.setAttribute('aria-label', t('cards.fitted.dialog.deviationLabel', { output: output.key }));
            deviation.append(new Option(t('cards.fitted.dialog.noDeviation'), ''), ...session.outputs.filter((other) => other.key !== output.key).map((other) => new Option(other.key, other.key)));
            deviation.value = output.standardDeviation;
            deviation.disabled = !output.fit;
            deviation.addEventListener('change', () => { output.standardDeviation = deviation.value; });
            row.append(cell(fit), cell(name), cell(deviation));
            return row;
        }));
    }

    renderForm() {
        const form = this.session.form;
        $('#fittedVersionFormCoefficients').replaceChildren(...form.coefficients.map((coefficient, index) => {
            const row = document.createElement('tr');
            const symbol = document.createElement('input');
            symbol.value = coefficient.symbol;
            symbol.spellcheck = false;
            symbol.setAttribute('aria-label', t('cards.fitted.dialog.coefficient'));
            symbol.addEventListener('change', () => { coefficient.symbol = symbol.value.trim(); });
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '×';
            remove.title = t('common.remove');
            remove.addEventListener('click', () => { form.coefficients.splice(index, 1); this.renderForm(); });
            row.append(cell(symbol), cell(numberInput(coefficient.start, t('cards.fitted.dialog.start'), (value) => { coefficient.start = value; })),
                cell(numberInput(coefficient.minimum, t('cards.fitted.dialog.minimum'), (value) => { coefficient.minimum = value; })),
                cell(numberInput(coefficient.maximum, t('cards.fitted.dialog.maximum'), (value) => { coefficient.maximum = value; })), cell(remove));
            return row;
        }));
    }

    // The runs suggested for the inputs varied and the highest degree, written into the field unless the person wrote their own.
    updateRuns() {
        const session = this.session;
        const varied = Math.max(1, session.inputs.filter((input) => input.vary).length);
        const suggested = suggestedRunCount(varied, session.degree);
        if (!session.runsEdited) $('#fittedVersionRuns').value = String(suggested);
        $('#fittedVersionRunsHint').textContent = t('cards.fitted.dialog.runsHint', { runs: suggested, coefficients: coefficientCount(varied, session.degree) });
        this.updateEstimate();
    }

    updateEstimate() {
        const session = this.session;
        if (!session || !finite(session.secondsPerRun)) return;
        const runs = Number($('#fittedVersionRuns').value) || 0;
        const left = Math.max(0, runs - session.samples.length);
        const atOnce = this.atOnce();
        // Every run asked for has been made: said so, rather than "0 more at 8 at once".
        $('#fittedVersionEstimate').textContent = left === 0 && session.samples.length
            ? t('cards.fitted.dialog.estimateDone', { run: seconds(session.secondsPerRun), runs: session.samples.length })
            : t('cards.fitted.dialog.estimate', { run: seconds(session.secondsPerRun), runs: left, total: seconds(estimatedSeconds(session.secondsPerRun, left, atOnce)), atOnce });
    }

    // How many runs go at once: the field's, else one per core.
    atOnce() {
        const value = Number($('#fittedVersionAtOnce').value);
        return Number.isInteger(value) && value >= 1 ? value : this.concurrency;
    }

    // What the memory Time a run measured says of the runs at once: how much they need of what is free, and how many fit when they do not.
    renderAtOnce() {
        const hint = $('#fittedVersionAtOnceHint');
        const capacity = this.capacity;
        if (!capacity) {
            hint.textContent = '';
            return;
        }
        const count = this.atOnce();
        const { fits } = suggestedConcurrency(capacity);
        const values = { run: formatBytes(capacity.runBytes), count, need: formatBytes(capacity.runBytes * count), free: formatBytes(capacity.available) };
        hint.textContent = count > fits ? t('cards.fitted.dialog.atOnceTooMany', { ...values, fits }) : t('cards.fitted.dialog.atOnceFits', values);
        hint.classList.toggle('fittedVersionWarning', count > fits);
    }

    settleRule() {
        if (!this.session.needsSettling) return { rule: 'none' };
        return { rule: 'window', duration: numberOf($('#fittedVersionSettleDuration').value), window: numberOf($('#fittedVersionSettleWindow').value), tolerance: numberOf($('#fittedVersionSettleTolerance').value) };
    }

    // What is wrong with the choices, said in words; empty when they can be run.
    problems(runs) {
        const problems = choiceProblems(this.session.inputs, this.session.outputs, runs).map((problem) => t(`cards.fitted.dialog.problem.${problem.code}`, { key: problem.key ?? '' }));
        const settle = this.settleRule();
        if (settle.rule === 'window' && !(settle.duration > 0 && settle.window >= 0 && settle.window <= settle.duration && settle.tolerance > 0)) problems.push(t('cards.fitted.dialog.problem.settle'));
        return problems;
    }

    // The fitted object for the runs: what the choices say, with the runs so far.
    working(plan = this.session.plan) {
        const session = this.session;
        return fittedObject({ previous: session.previous, inputs: session.inputs, outputs: session.outputs, outsideRange: session.outsideRange, plan, samples: session.samples, source: session.source });
    }

    async run(plan, mode, { concurrency } = {}) {
        const session = this.session;
        session.sampling = true;
        session.mode = mode;
        this.renderProgress();
        try {
            const fitted = mode === 'trial' ? { ...this.working(plan), samples: [] } : this.working(plan);
            const samples = await this.engine.sample(JSON.stringify(session.documentNow()), session.part, fitted,
                mode === 'trial' ? { concurrency: 1, measureMemory: true } : { concurrency: concurrency ?? this.atOnce() });
            if (this.session !== session) return null;
            return samples;
        } catch (error) {
            if (this.session === session) $('#fittedVersionError').textContent = t('cards.fitted.dialog.runsFailed', { reason: error?.message ?? String(error) });
            return null;
        } finally {
            if (this.session === session) {
                session.sampling = false;
                session.mode = null;
                this.renderProgress();
            }
        }
    }

    sampled(sample) {
        const session = this.session;
        if (!session?.sampling) return;
        if (session.mode === 'trial') {
            session.trialTimes.push(performance.now());
            if (sample.peakMemory > 0) session.trialMemory.push(sample.peakMemory);
            return;
        }
        session.samples = [...session.samples.filter((entry) => entry.index !== sample.index), sample];
        session.samplesWritten = false;
        this.renderProgress();
    }

    // Two runs at the middle of the ranges, one after the other: the first builds the program or loads the FMU, so the second is what a
    // run costs.
    async trial() {
        const session = this.session;
        const problems = this.problems(Number($('#fittedVersionRuns').value));
        $('#fittedVersionError').textContent = problems.join(' ');
        if (problems.length || session.sampling) return;
        const plan = newPlan({ inputs: session.inputs, count: 0, timeStep: session.timeStep, settle: this.settleRule() });
        const middle = Object.fromEntries(plan.ranges.map((range) => [range.key, (range.minimum + range.maximum) / 2]));
        session.trialTimes = [];
        session.trialMemory = [];
        $('#fittedVersionEstimate').textContent = t('cards.fitted.dialog.timing');
        const done = await this.run({ ...plan, blocks: [{ kind: 'topUp', points: [middle, middle] }] }, 'trial', { concurrency: 1 });
        if (!done || session.trialTimes.length < 2) {
            $('#fittedVersionEstimate').textContent = '';
            return;
        }
        session.secondsPerRun = (session.trialTimes[1] - session.trialTimes[0]) / 1000;
        // The second run's memory, as its time: the first also built the program. With it and what is free, as many at once as fit.
        const runBytes = session.trialMemory.at(-1);
        const capacity = runBytes > 0 && this.engine.capacity ? await this.engine.capacity().catch(() => null) : null;
        if (this.session !== session) return;
        this.capacity = capacity ? { runBytes, available: capacity.available, cores: capacity.cores } : null;
        if (this.capacity && this.atOnceChosen === null) $('#fittedVersionAtOnce').value = String(suggestedConcurrency(this.capacity).count);
        this.renderAtOnce();
        this.updateEstimate();
    }

    async start() {
        const session = this.session;
        const runs = Number($('#fittedVersionRuns').value);
        const problems = this.problems(runs);
        $('#fittedVersionError').textContent = problems.join(' ');
        if (problems.length || session.sampling) return;
        const settle = this.settleRule();
        const sameSettle = JSON.stringify(session.plan?.settle ?? null) === JSON.stringify(settle);
        if (session.plan && planMatches(session.plan, session.inputs) && sameSettle) {
            const planned = plannedRuns(session.plan);
            session.plan = runs > planned ? withMoreRuns(session.plan, runs - planned) : session.plan;
        } else {
            // Other inputs or ranges: the runs kept were of another plan, and are set aside.
            if (session.samples.length) $('#fittedVersionProgressText').textContent = t('cards.fitted.dialog.setAside', { count: session.samples.length });
            session.samples = [];
            session.report = null;
            session.plan = newPlan({ inputs: session.inputs, count: runs, seed: 1, timeStep: session.timeStep, settle });
        }
        session.plan = { ...session.plan, maximumDegree: session.degree };
        await this.sampleAndFit();
    }

    async sampleAndFit() {
        const session = this.session;
        const samples = await this.run(session.plan, 'runs');
        if (samples) session.samples = samples;
        if (this.session === session && session.samples.length) await this.fit();
    }

    async more() {
        const session = this.session;
        if (!session.plan || session.sampling) return;
        session.plan = withMoreRuns(session.plan, Math.max(4, Math.ceil(plannedRuns(session.plan) / 2)));
        $('#fittedVersionRuns').value = String(plannedRuns(session.plan));
        await this.sampleAndFit();
    }

    // More runs where the chosen candidate of the output shown is furthest from its runs, or where there are fewest runs.
    async topUp() {
        const session = this.session;
        const output = this.outputReport();
        const candidate = this.chosenCandidate(output);
        if (!session.plan || session.sampling || !candidate?.heldOutPredictions) return;
        const inputKeys = session.plan.ranges.map((range) => range.key);
        const rows = rowsFitted(session.samples, inputKeys, output.key, output.weighted);
        const points = topUpPoints({ ranges: session.plan.ranges, samples: rows, predictions: candidate.heldOutPredictions, outputKey: output.key,
            count: Math.max(4, Math.ceil(plannedRuns(session.plan) / 4)), seed: session.plan.seed + session.plan.blocks.length });
        session.plan = withTopUp(session.plan, points);
        $('#fittedVersionRuns').value = String(plannedRuns(session.plan));
        await this.sampleAndFit();
    }

    // The person's form for fitTable, or null when there is none; a form that cannot be read is said, and left out.
    formSetting() {
        const form = this.session.form;
        form.latex = $('#fittedVersionFormLatex').value.trim();
        $('#fittedVersionFormError').textContent = '';
        if (!form.latex) return null;
        const coefficients = form.coefficients.filter((coefficient) => coefficient.symbol);
        const inputKeys = (this.session.plan?.ranges ?? []).map((range) => range.key);
        const read = this.readLatex(form.latex, [...inputKeys, ...coefficients.map((coefficient) => coefficient.symbol)]);
        if (!coefficients.length || !read.valid) {
            $('#fittedVersionFormError').textContent = coefficients.length ? (read.errors ?? []).join(' ') || t('cards.fitted.dialog.formUnreadable') : t('cards.fitted.dialog.formNoCoefficients');
            return null;
        }
        return {
            name: t('cards.fitted.dialog.formName'),
            mathJson: read.mathJson,
            coefficients: coefficients.map((coefficient) => ({ symbol: coefficient.symbol, start: finite(coefficient.start) ? coefficient.start : 1,
                ...(finite(coefficient.minimum) ? { minimum: coefficient.minimum } : {}), ...(finite(coefficient.maximum) ? { maximum: coefficient.maximum } : {}) }))
        };
    }

    async fit() {
        const session = this.session;
        if (!session.plan || session.sampling) return;
        const form = this.formSetting();
        session.plan = { ...session.plan, ...(form ? { form: { latex: session.form.latex, coefficients: session.form.coefficients } } : {}) };
        $('#fittedVersionProgressText').textContent = t('cards.fitted.dialog.fitting');
        try {
            const answer = await this.engine.fit(this.working(), { maximumDegree: session.degree, ...(form ? { forms: [form] } : {}) });
            if (this.session !== session) return;
            if (!answer?.available) throw new Error(t('cards.fitted.dialog.engineUnavailable'));
            session.report = answer.report;
            session.choices = Object.fromEntries(Object.entries(session.choices).filter(([key, id]) => answer.report.outputs.some((output) => output.key === key && output.candidates.some((candidate) => candidate.id === id))));
            $('#fittedVersionError').textContent = answer.report.outputs.filter((output) => output.error).map((output) => output.error).join(' ');
            // A form the engine could not fit is left out of the table: why is said under the form, in the engine's words.
            const formName = `${t('cards.fitted.dialog.formName')}: `;
            const formErrors = answer.report.outputs.flatMap((output) => output.formErrors ?? []).map((error) => (error.startsWith(formName) ? error.slice(formName.length) : error));
            if (formErrors.length) $('#fittedVersionFormError').textContent = t('cards.fitted.dialog.formFailed', { reason: [...new Set(formErrors)].join(' ') });
            this.renderResults();
        } catch (error) {
            if (this.session === session) $('#fittedVersionError').textContent = t('cards.fitted.dialog.fitFailed', { reason: error?.message ?? String(error) });
        } finally {
            if (this.session === session) this.renderProgress();
        }
    }

    renderProgress() {
        const session = this.session;
        const planned = plannedRuns(session.plan);
        const done = session.samples.length;
        const failed = session.samples.filter((sample) => sample.failed).length;
        const unsettled = session.samples.filter((sample) => !sample.failed && !sample.settled).length;
        const progress = $('#fittedVersionProgress');
        progress.hidden = !session.plan;
        progress.max = Math.max(1, planned);
        progress.value = Math.min(done, planned);
        const busy = session.sampling;
        $('#fittedVersionStart').hidden = busy;
        $('#fittedVersionStart').textContent = done && session.plan ? t('cards.fitted.dialog.continue') : t('cards.fitted.dialog.start2');
        $('#fittedVersionStop').hidden = !busy || session.mode === 'trial';
        $('#fittedVersionTrial').disabled = busy;
        $('#fittedVersionAtOnce').disabled = busy;
        $('#fittedVersionMore').hidden = busy || !done;
        $('#fittedVersionFit').hidden = busy || !done;
        $('#fittedVersionTopUp').hidden = busy || !session.report;
        if (session.mode === 'trial') return;
        this.updateEstimate();
        const parts = [];
        if (session.plan) parts.push(t('cards.fitted.dialog.progress', { done, planned }));
        if (failed) parts.push(t('cards.fitted.dialog.failedRuns', { count: failed }));
        if (unsettled) parts.push(t('cards.fitted.dialog.unsettledRuns', { count: unsettled }));
        // A failed run keeps why it failed (src/fittedSampling.mjs): the program's own error, so the person sees what to fix.
        const failure = session.samples.find((sample) => typeof sample.failed === 'string' || (sample.failed && sample.error));
        const firstFailure = failure ? (typeof failure.failed === 'string' ? failure.failed : failure.error) : null;
        if (firstFailure) parts.push(t('cards.fitted.dialog.firstFailure', { reason: firstFailure }));
        $('#fittedVersionProgressText').textContent = parts.join(' ');
    }

    outputReport() {
        return (this.session.report?.outputs ?? []).find((output) => output.key === $('#fittedVersionOutput').value) ?? this.session.report?.outputs?.[0] ?? null;
    }

    chosenCandidate(output) {
        if (!output) return null;
        const id = this.session.choices[output.key] ?? output.preselected;
        return output.candidates.find((candidate) => candidate.id === id) ?? null;
    }

    renderResults() {
        const session = this.session;
        const outputs = session.report?.outputs ?? [];
        $('#fittedVersionResults').hidden = !outputs.length;
        const select = $('#fittedVersionOutput');
        const previous = select.value;
        select.replaceChildren(...outputs.map((output) => new Option(output.key, output.key)));
        if (outputs.some((output) => output.key === previous)) select.value = previous;
        select.closest('label').hidden = outputs.length < 2;
        const inputs = session.report?.inputs ?? [];
        const residualInput = $('#fittedVersionResidualInput');
        const before = residualInput.value;
        residualInput.replaceChildren(...inputs.map((key) => new Option(key, key)));
        if (inputs.includes(before)) residualInput.value = before;
        $('#fittedVersionResidualInputField').hidden = inputs.length < 2;
        $('#fittedVersionKeep').disabled = !outputs.length || outputs.some((output) => !this.chosenCandidate(output));
        this.renderCandidates();
    }

    // The output's candidates: the best twelve by held-out score, the preselected and chosen ones, and every one within the noise of
    // the preselected one; each pickable.
    renderCandidates() {
        const session = this.session;
        const output = this.outputReport();
        if (!output) return;
        const chosen = this.chosenCandidate(output);
        const rows = candidateRows(output);
        // The person's own equation is always listed, however it scored.
        const shownRows = rows.filter((row, index) => index < 12 || row.withinNoise || row.preselected || row.family === 'form' || row.id === chosen?.id);
        $('#fittedVersionErrorHeading').textContent = output.weighted ? t('cards.fitted.dialog.standardisedError') : t('cards.fitted.dialog.heldOutError');
        const unit = session.outputs.find((entry) => entry.key === output.key)?.unit ?? '';
        $('#fittedVersionFitSummary').textContent = t('cards.fitted.dialog.fitSummary', { rows: output.rows, folds: session.report.folds, left: output.rowsLeftOut ?? 0, candidates: rows.length });
        $('#fittedVersionCandidates').replaceChildren(...shownRows.map((row) => {
            const line = document.createElement('tr');
            line.dataset.candidate = row.id;
            line.classList.toggle('withinNoise', row.withinNoise);
            line.classList.toggle('chosen', row.id === chosen?.id);
            const pick = document.createElement('input');
            pick.type = 'radio';
            pick.name = `fittedCandidate-${output.key}`;
            pick.checked = row.id === chosen?.id;
            pick.setAttribute('aria-label', t('cards.fitted.dialog.pick', { candidate: row.description }));
            pick.addEventListener('change', () => { session.choices[output.key] = row.id; this.renderResults(); });
            const name = document.createElement('span');
            name.textContent = row.description;
            const tags = [];
            if (row.preselected) tags.push(t('cards.fitted.dialog.preselected'));
            if (row.signChange) tags.push(t('cards.fitted.dialog.signChange'));
            const tag = document.createElement('small');
            tag.className = 'fittedVersionTags';
            tag.textContent = tags.length ? ` ${tags.join(' · ')}` : '';
            const error = output.weighted ? shown(row.errors?.standardisedRms) : `${shown(row.errors?.rms)}${unit ? ` ${unit}` : ''} (${percent(row.errors?.rmsOfSpread)})`;
            line.append(cell(pick), cell(name, tag), cell(String(row.coefficientCount)), cell(error), cell(`${shown(row.errors?.maximum)} (${percent(row.errors?.maximumOfSpread)})`), cell(percent(row.errors?.largestRelative)));
            return line;
        }));
        const within = rows.filter((row) => row.withinNoise).length;
        $('#fittedVersionNoiseNote').textContent = within > 1 ? t('cards.fitted.dialog.withinNoise', { count: within }) : '';
        // The chosen equation, drawn as the equation editor draws one, read-only.
        const equation = $('#fittedVersionEquation');
        equation.replaceChildren();
        if (chosen) {
            const field = document.createElement('math-field');
            field.setAttribute('read-only', '');
            field.className = 'fittedVersionEquationField';
            field.setAttribute('aria-label', t('cards.fitted.dialog.equationOf', { output: output.key }));
            equation.append(`${output.key} = `, field);
            // Its coefficients as every shown number is written, the setting's digits; every digit, as the node keeps and exports the
            // equation, in its tooltip (docs/proposals/numberDisplay.md, decision 4).
            field.value = this.latexOf(roundedCoefficients(chosen.mathJson, digitsShown()));
            field.title = `${output.key} = ${this.latexOf(chosen.mathJson)}`;
        }
        this.renderResiduals();
    }

    latexOf(mathJson) {
        try {
            return this.toLatex(mathJson);
        } catch {
            return JSON.stringify(mathJson);
        }
    }

    async renderResiduals() {
        const session = this.session;
        const output = this.outputReport();
        const candidate = this.chosenCandidate(output);
        const element = $('#fittedVersionResidualPlot');
        const fitElement = $('#fittedVersionFitPlot');
        const key = $('#fittedVersionResidualInput').value || session.report.inputs[0];
        const residuals = candidate ? residualsByInput(session.samples, session.report.inputs, output, candidate) : null;
        const chart = candidate ? fitAgainstInput(session.samples, session.report.inputs, output, candidate, key) : null;
        $('#fittedVersionResidualNote').hidden = Boolean(residuals) || !candidate;
        element.hidden = !residuals;
        fitElement.hidden = !chart;
        const unit = session.outputs.find((entry) => entry.key === output.key)?.unit ?? '';
        if (chart) {
            try {
                await renderFitChart(fitElement, chart, { inputLabel: key, outputLabel: output.key, unit, runsLabel: t('cards.fitted.dialog.chartRuns'),
                    fitLabel: t('cards.fitted.dialog.chartFit'), fitAtRunsLabel: t('cards.fitted.dialog.chartFitAtRuns') });
            } catch (error) {
                console.error('The fit chart could not be drawn.', error);
                fitElement.hidden = true;
            }
        }
        if (!residuals) return;
        try {
            await renderResidualChart(element, residuals[key] ?? [], { inputLabel: key, residualLabel: t('cards.fitted.dialog.residual'), unit });
        } catch (error) {
            console.error('The residual chart could not be drawn.', error);
            element.hidden = true;
        }
    }

    keep() {
        const session = this.session;
        if (!session.report) return;
        const fitted = fittedObject({ previous: session.previous, inputs: session.inputs, outputs: session.outputs, outsideRange: session.outsideRange,
            plan: session.plan, samples: session.samples, report: session.report, choices: session.choices, toLatex: this.toLatex, source: session.source });
        this.close();
        session.onKeep(fitted, { made: !session.previous?.outputs?.some((output) => output.equation) });
    }

    // Closing keeps the runs made, written into the part without a fit, so a later Make a fitted version… goes on from them; unless the
    // part has a fit of another plan, which they would not match, or has changed since its fit.
    cancel() {
        const session = this.session;
        if (!session) return;
        if (session.sampling) this.engine.stopSampling();
        const previousFit = session.previous?.outputs?.some((output) => output.equation);
        const samePlan = session.previous?.plan && session.plan && JSON.stringify(session.previous.plan.ranges) === JSON.stringify(session.plan.ranges);
        // A part changed since its fit keeps that fit as it was, out of date, rather than its equations beside runs of another version.
        const keepRuns = !session.changed && !session.samplesWritten && session.samples.length && (!previousFit || samePlan);
        this.close();
        if (keepRuns) {
            const fitted = fittedObject({ previous: session.previous, inputs: session.inputs, outputs: session.outputs, outsideRange: session.outsideRange, plan: session.plan, samples: session.samples, source: session.source });
            if (fitted.use === 'fitted' && !fitted.outputs.every((output) => output.equation)) fitted.use = 'live';
            session.onKeep(fitted, { runsOnly: true });
        }
    }

    close() {
        this.session = null;
        if (this.dialog.open) this.dialog.close();
    }
}
