/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The command line `konjugateEngine fit` is started with, for both editions (the desktop engine process and the web engine's module):
// one place that turns a tuning setup into arguments, so an option added for one cannot be forgotten by the other. `paths` are where
// the engine will find its files; `objectivePath`, `stopPath` and `progress` are for the editions that have them (the desktop one streams
// progress and is stopped through a file; the web one reports a fit only when it ends).
export function fitArguments({ inputPath, csvPath, reportPath, objectivePath = null, stopPath = null, progress = false, checkPointsPath = null, configurationPath = null }, config = {}) {
    const args = ['fit', inputPath, csvPath, '--report', reportPath];
    // Where the trials' programs and FMUs find their toolchains (a run configuration's `providers`), for the edition that runs them.
    if (configurationPath) args.push('--configuration', configurationPath);
    if (progress) args.push('--progress-stream');
    if (stopPath) args.push('--stop-file', stopPath);
    if (config.backend !== undefined) args.push('--backend', config.backend);
    if (config.maxIterations !== undefined) args.push('--max-iterations', String(config.maxIterations));
    if (config.maxSeconds > 0) args.push('--max-seconds', String(config.maxSeconds));
    // A gradient search takes exact gradients where the model allows them; 'differences' asks for differences everywhere, to compare.
    if (config.gradient === 'differences') args.push('--gradient', 'differences');
    // 'check' fits nothing: the engine writes the gradient a fit would take at the starting values and each point, beside differences.
    if (config.gradient === 'check') {
        args.push('--gradient', 'check');
        if (checkPointsPath) args.push('--check-points', checkPointsPath);
    }
    if (config.objective) {
        if (!objectivePath) throw new Error('A fit with an objective needs somewhere to write the objective.'); // i18n-ignore: for the code calling it (misuse of an API), not for a person
        args.push('--objective-file', objectivePath);
    }
    return args;
}
