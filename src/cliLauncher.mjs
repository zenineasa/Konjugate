/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's `konjugate --cli <command>` for the engine's commands as a launcher (docs/proposals/engineCommandLine.md, stages 1, 4, 5 and 7,
// recommendation 3): the engine itself runs the command, with the same arguments, standard input, output and error, so a project gives the
// same files and the same answers from the app as from the engine on its own, and nothing here computes them. The commands are the
// proposal's list, every one a person or a script uses (`run`, `validate`, `cat`, `batch`, `batch-merge`, `fit`, `fitTable`, `infer`,
// `inspect`, `convert`, `capabilities`, `session`, `describeProgram`, `checkProgram`, `toolchains`, `describeFmu`), and `buildFmu` and
// `resultCsv`, the engine's too. src/mainEntry.mjs starts it before the app is loaded at all.
//
// For the commands that read a model, a program or an FMU it passes the app's folders (stage 3; docs/proposals/engineCommandLine.md,
// Folders): --library, where the app installs plugins and FMUs, which the engine resolves a project's plugins and FMUs from and never writes;
// --toolchains, where Konjugate's compiler and Python are unpacked and its Python environment made, which the engine finds or makes ready
// when a program needs them; --cache, where programs are built, the FMUs a project keeps are unpacked and FMUs built from their sources
// (--build-fmus) are kept. KONJUGATE_PROVIDER_SETTINGS names the app's Settings › Providers file, which the engine chooses the compiler and
// Python by, as the app's windows do. `toolchains` is given the toolchains folder only; `cat`, `batch-merge`, `inspect`, `convert`, `infer`,
// `fitTable`, `capabilities` and `resultCsv` read nothing but their files. The engine is started under the name `konjugate`, which its usage
// lines say, as the engine on its own is named.
//
// The engine prepares every project itself (stage 5: FMUs too): the app runs none of these commands on a path of its own. Without an engine
// the launcher answers null, and src/main.mjs's runCliMode says the engine is unavailable. A signal that asks the launcher to stop (Ctrl-C, a
// scheduler's SIGTERM, `timeout`) is passed on to the engine, which ends the programs it started and stops; the launcher exits when it has.
//
// Exit statuses are today's --cli ones (docs/engineCli.md): 0 done, 2 a command that was wrong or a validation that found errors, 1 anything
// else; the engine's own (3 input, 4 password, 5 failed, 64 usage) are said that way.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { resolveEnginePath } from './enginePath.mjs';
import { snapLayout } from './snapEnvironment.mjs';

export const engineCommands = Object.freeze(['run', 'validate', 'cat', 'batch', 'batch-merge', 'fit', 'fitTable', 'infer', 'inspect', 'convert', 'capabilities',
    'session', 'describeProgram', 'checkProgram', 'toolchains', 'describeFmu', 'buildFmu', 'resultCsv']);
// The folders each command is given: all three to those that read a model's plugins, programs and FMUs, or an FMU's builds; the toolchains
// folder to `toolchains install`, which takes no other.
const foldersOf = Object.freeze({
    run: ['library', 'toolchains', 'cache'], validate: ['library', 'toolchains', 'cache'], batch: ['library', 'toolchains', 'cache'],
    fit: ['library', 'toolchains', 'cache'], session: ['library', 'toolchains', 'cache'], describeProgram: ['library', 'toolchains', 'cache'],
    checkProgram: ['library', 'toolchains', 'cache'], describeFmu: ['library', 'toolchains', 'cache'], buildFmu: ['library', 'toolchains', 'cache'],
    toolchains: ['toolchains']
});
// The signals passed on to the engine (those a terminal, `timeout` or a scheduler sends to stop a command).
const forwardedSignals = Object.freeze(process.platform === 'win32' ? ['SIGINT', 'SIGTERM'] : ['SIGINT', 'SIGTERM', 'SIGHUP']);

export function cliExitCode(command, engineStatus) {
    if (engineStatus === 0) return 0;
    if (engineStatus === 64) return 2;
    if (engineStatus === 2) return command === 'validate' ? 2 : 1;
    return 1;
}

// The app's folders for the engine, from its data folder (src/main.mjs engineFolders gives the same): { library, toolchains, cache,
// settings }. In the strict snap programs are built in $SNAP_USER_COMMON, kept across refreshes (src/snapEnvironment.mjs).
export function appFolders(dataDirectory, env = process.env) {
    const snap = snapLayout(env);
    return {
        library: join(dataDirectory, 'packages'),
        toolchains: join(dataDirectory, 'toolchains'),
        cache: snap ? env.SNAP_USER_COMMON : join(dataDirectory, 'engineCache'),
        settings: join(dataDirectory, 'providers', 'toolchains.json')
    };
}

// The engine's arguments for a command: the person's, then the app's folders the command takes (all three unless `names` says fewer),
// unless the person named one.
export function engineArguments(args, folders, names = ['library', 'toolchains', 'cache']) {
    const given = new Set(args.filter((arg) => ['--library', '--toolchains', '--cache'].includes(arg)));
    return [
        ...args,
        ...names.flatMap((name) => (!given.has(`--${name}`) && folders[name] ? [`--${name}`, folders[name]] : []))
    ];
}

// The exit code of the command the engine ran, or null when it cannot run it: a command that is not the engine's, or no engine.
// `folders`: appFolders() of the app's data folder.
export async function launchEngineCommand(args, locations, folders = null) {
    const [command] = args;
    if (!engineCommands.includes(command)) return null;
    const names = foldersOf[command] ?? [];
    // Settings › Providers for the commands that choose a compiler or a Python (not `toolchains install`, which only unpacks them).
    const settings = names.includes('library') && folders?.settings && !process.env.KONJUGATE_PROVIDER_SETTINGS ? { KONJUGATE_PROVIDER_SETTINGS: folders.settings } : {};
    const executable = await resolveEnginePath(locations);
    if (!executable) return null;
    return new Promise((resolve) => {
        const child = spawn(executable, folders && names.length ? engineArguments(args, folders, names) : args, {
            argv0: 'konjugate',
            stdio: 'inherit',
            // The packaged app starts as a windowed program: without this, Windows could open a console window of its own for the engine.
            windowsHide: true,
            env: { ...process.env, ...settings }
        });
        const forward = (signal) => { child.kill(signal); };
        for (const signal of forwardedSignals) process.on(signal, forward);
        // The launcher ending first (its own parent gone) takes the engine with it.
        const endEngine = () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM'); };
        process.once('exit', endEngine);
        const settle = (code) => {
            for (const signal of forwardedSignals) process.off(signal, forward);
            process.off('exit', endEngine);
            resolve(code);
        };
        child.once('error', () => settle(null));
        child.once('exit', (status, signal) => settle(signal ? 1 : cliExitCode(command, status)));
    });
}
