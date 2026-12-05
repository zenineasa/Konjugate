/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A true bouncing ball (docs/proposals/resetAtEvent.md, Verification): h0 = 1 m, g = 9.81 m/s², e = 0.8, one node, its bounce a reset,
//     dh/dt = v        dv/dt = -g        when h < 0: v⁺ = -e v
// The first impact is at t1 = √(2 h0 / g), the k-th flight after it lasts 2 e^k t1, and the speed leaving impact k is e^k g t1. A parabola
// is integrated exactly by every method of order two or more, so under Runge–Kutta 4, Adaptive and Stiff the error is the location's alone:
// impact times within the bisection's tolerance, and each bounce leaving at exactly e times its speed. The plain ball asks for infinitely
// many bounces before t∞ = t1 (1 + e) / (1 - e) = 4.0637 s and stops there by name (resetsZeno), its message pointing at t∞; with a rest
// speed and gravity off while it rests, it comes to rest and runs on. Under Euler, node by node, each impact is late by at most a substep.

import { join } from 'node:path';
import { createModel, negate, parameter, product, state } from '../../lib/project.mjs';
import { createChecks, engineRun, linePlot, methodName, resultRow, series } from '../../lib/study.mjs';

export const directory = import.meta.dirname;
export const constants = Object.freeze({ height: 1, gravity: 9.81, restitution: 0.8, restSpeed: 0.1 });
const paths = { plain: join(directory, 'bouncingBallRestitution.kjt'), resting: join(directory, 'bouncingBallResting.kjt') };

function build({ rest }) {
    const model = createModel(rest ? 'Benchmark: bouncing ball that comes to rest' : 'Benchmark: bouncing ball with restitution');
    const ball = model.node('Ball', { type: 'Point mass', color: '#c0613f', shape: 'sphere', states: [['height', 'Height', constants.height, 'm'], ['velocity', 'Velocity', 0, 'm/s']] });
    model.sourceTerm(ball, 'height', 'velocity', { velocity: state(ball, 'velocity') });
    const gravity = rest ? ['Which', ['Or', ['Greater', 'height', 0], ['Greater', 'velocity', 0]], negate('gravity'), 'True', 0] : negate('gravity');
    model.sourceTerm(ball, 'velocity', gravity, { gravity: parameter('Gravity', constants.gravity, 'm/s²'), ...(rest ? { height: state(ball, 'height'), velocity: state(ball, 'velocity') } : {}) });
    const bounced = negate(product('restitution', 'velocity'));
    model.reset(ball, 'velocity', ['Less', 'height', 0], rest ? ['Which', ['Greater', bounced, 'restSpeed'], bounced, 'True', 0] : bounced, {
        height: state(ball, 'height'), velocity: state(ball, 'velocity'), restitution: parameter('Restitution', constants.restitution, ''),
        ...(rest ? { restSpeed: parameter('Rest speed', constants.restSpeed, 'm/s') } : {})
    });
    return { document: model.document({ runConfiguration: { name: 'Benchmark', globalTimeStep: 2 ** -7, outputInterval: 2 ** -7 } }), ids: ball.stateIds };
}

export const models = { bouncingBallRestitution: () => build({ rest: false }).document, bouncingBallResting: () => build({ rest: true }).document };

// The exact impacts: instants and the speed arriving at each.
export function impacts(count) {
    const { height, gravity, restitution } = constants;
    const first = Math.sqrt(2 * height / gravity);
    const times = [first];
    while (times.length < count) times.push(times.at(-1) + 2 * restitution ** times.length * first);
    return { times, arriving: times.map((_unused, index) => restitution ** index * gravity * first), accumulation: first * (1 + restitution) / (1 - restitution) };
}

const key = (variant) => {
    const name = variant.method ?? variant.integration ?? 'explicit';
    return `${name[0].toUpperCase()}${name.slice(1)}`;
};

export async function evaluate({ engine, config }) {
    const { add, checks } = createChecks(config.thresholds);
    const rows = [];
    const plots = [];
    const exact = impacts(60);
    const { ids } = build({ rest: false });
    const timeErrors = [];
    for (const variant of config.methods) {
        const run = engineRun(config.run);
        const result = await engine.run(paths.plain, variant, run);
        const fired = (result.integration?.eventList ?? []).filter((event) => event.resetId !== undefined);
        const timeError = Math.max(...fired.map((event, index) => Math.abs(event.time - exact.times[index])));
        const ratioError = Math.max(...fired.map((event) => Math.abs(event.after / event.before + constants.restitution)));
        const speedError = Math.max(...fired.map((event, index) => Math.abs(-event.before - exact.arriving[index]) / exact.arriving[index]));
        timeErrors.push([methodName(variant), fired.map((event, index) => Math.abs(event.time - exact.times[index]))]);
        rows.push(resultRow({ caseName: 'Restitution ball: impacts', model: 'bouncingBallRestitution', variant, run, work: result.work, unit: 's',
            errors: { relativeError: speedError }, note: `${fired.length} bounces before ${run.targetTime} s; largest impact-time error ${timeError.toExponential(2)} s; bounce ratio within ${ratioError.toExponential(2)} of e` }));
        add(`impactTimeError${key(variant)}`, timeError, `Largest error in an impact's instant over ${fired.length} bounces (s), ${methodName(variant)}`);
        add(`bounceRatioError${key(variant)}`, ratioError, `Largest difference of a bounce's speed after over before from -e, ${methodName(variant)}`);
        add(`bounces${key(variant)}`, fired.length, `Bounces before ${run.targetTime} s, ${methodName(variant)} (exact: ${exact.times.filter((time) => time < run.targetTime).length})`);
        if (variant.method === 'rungeKutta4') {
            const heights = result.values.get(ids.height);
            const peak = Math.max(...result.times.map((time, index) => (time > exact.times[0] && time < exact.times[1] ? heights[index] : -Infinity)));
            add('firstPeakError', Math.abs(peak - constants.restitution ** 2 * constants.height), 'The first rebound\'s peak against e² h0 (m), Runge–Kutta 4, read at the samples');
            plots.push(linePlot({ id: 'bouncingBallRestitutionHeight', title: 'Restitution ball: height against time', subtitle: 'Runge–Kutta 4, each bounce a reset located at its instant',
                xLabel: 'Time (s)', yLabel: 'Height (m)', series: [series('Konjugate, Runge–Kutta 4', 'rungeKutta4', result.times, heights)] }));
        }
    }
    plots.push(linePlot({ id: 'bouncingBallRestitutionImpactError', title: 'Restitution ball: error in each impact\'s instant', subtitle: 'Against the exact impacts, bounce by bounce',
        xLabel: 'Bounce', yLabel: 'Error (s)', logY: true, series: timeErrors.map(([name, errors]) => series(`Konjugate, ${name}`, 'rungeKutta4', errors.map((_unused, index) => index + 1), errors.map((error) => Math.max(error, 1e-17)))) }));

    // The plain ball's Zeno point: the run stops there, by name, its message pointing at t∞.
    for (const variant of config.zeno.methods) {
        let piled = NaN;
        try {
            await engine.run(paths.plain, variant, engineRun(config.run, { targetTime: config.zeno.targetTime }));
        } catch (error) {
            const match = /pile up at about ([\d.]+) s/.exec(error.message);
            if (match) piled = Number(match[1]);
        }
        add(`zenoInstantError${key(variant)}`, Math.abs(piled - exact.accumulation), `The run's stop: where it says the bounces pile up against t∞ = ${exact.accumulation.toFixed(4)} s, ${methodName(variant)}`);
    }

    // With a rest speed the ball comes to rest and runs on.
    const resting = await engine.run(paths.resting, { method: 'rungeKutta4' }, engineRun(config.run, { targetTime: config.rest.targetTime }));
    const restIds = build({ rest: true }).ids;
    add('restHeight', Math.abs(resting.values.get(restIds.height).at(-1)), `Height at ${config.rest.targetTime} s with a rest speed (m), Runge–Kutta 4`);
    add('restVelocity', Math.abs(resting.values.get(restIds.velocity).at(-1)), `Velocity at ${config.rest.targetTime} s with a rest speed (m/s), Runge–Kutta 4`);

    // Euler, node by node: the reset at the end of the substep in which the ball went below the floor, so the first impact is late by at most
    // a step beyond the method's own error before it, and the impacts' error is first order, halving with the step.
    const thirdImpactErrors = [];
    for (const globalTimeStep of config.euler.globalTimeSteps) {
        const run = engineRun(config.run, { globalTimeStep, targetTime: config.euler.targetTime });
        const result = await engine.run(paths.plain, {}, run);
        const fired = result.resetsAtSubsteps?.eventList ?? [];
        const firstLateness = (fired[0].time - exact.times[0]) / globalTimeStep;
        thirdImpactErrors.push(Math.abs(fired[2].time - exact.times[2]));
        rows.push(resultRow({ caseName: 'Restitution ball: Euler at substep ends', model: 'bouncingBallRestitution', variant: {}, run, work: result.work, unit: 's',
            note: `first impact ${firstLateness.toFixed(3)} global steps late; third impact ${thirdImpactErrors.at(-1).toExponential(3)} s off` }));
        if (globalTimeStep === config.euler.globalTimeSteps.at(-1)) add('eulerFirstImpactInSteps', firstLateness, `Euler: the first impact's lateness, in global steps of ${globalTimeStep} s`);
    }
    add('eulerOrder', Math.log2(thirdImpactErrors[0] / thirdImpactErrors[1]), 'Euler: the third impact\'s error halving with the step (observed order over one halving)');
    return { rows, checks, plots, notes: [`The exact ball reaches the floor at ${exact.times.slice(0, 4).map((time) => time.toFixed(6)).join(', ')} s, ...; its bounces pile up at t∞ = ${exact.accumulation.toFixed(6)} s.`] };
}
