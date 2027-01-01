/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's `konjugate --cli run`, `konjugate --cli validate` and `konjugate --cli cat` as a launcher (docs/proposals/engineCommandLine.md,
// stages 1 and 4, recommendation 3): the engine itself runs the command, with the same arguments, standard input, output and error, so a
// project gives the same files and the same answers from the app as from the engine on its own, and nothing here computes them.
// src/mainEntry.mjs starts it before the app is loaded at all.
//
// For run and validate it passes the app's folders (stage 3; docs/proposals/engineCommandLine.md, Folders): --library, where the app
// installs plugins, which the engine resolves a project's plugins from; --toolchains, where Konjugate's compiler and Python are unpacked and
// its Python environment made, which the engine finds or makes ready when a program needs them; --cache, where programs are built.
// KONJUGATE_PROVIDER_SETTINGS names the app's Settings › Providers file, which the engine chooses the compiler and Python by, as the app's
// windows do. `cat` reads nothing but the project.
//
// Until the later stages move the rest of a run's preparation into the engine, the app still prepares some projects itself (FMUs, a
// project that keeps files): started with KONJUGATE_CLI_LAUNCHER=1, the engine
// refuses one of those with exit status 75 and says nothing, and the launcher answers null, for src/main.mjs's runCliMode to run it on the
// app's own path as before. `cat` has no path of the app's any more (stage 4): it is always the engine's.
//
// Exit statuses are today's --cli ones (docs/engineCli.md): 0 done, 2 a command that was wrong or a validation that found errors, 1 anything
// else; the engine's own (3 input, 4 password, 5 failed, 64 usage) are said that way.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { resolveEnginePath } from './enginePath.mjs';
import { snapLayout } from './snapEnvironment.mjs';

export const engineCommands = Object.freeze(['run', 'validate', 'cat']);
// The commands the app's folders are given to, and that the app can still run itself.
const commandsWithFolders = Object.freeze(['run', 'validate']);
// The engine's answer for a project the app still prepares itself.
export const appPreparesExitStatus = 75;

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

// The engine's arguments for a command: the person's, then the app's folders, unless the person named one.
export function engineArguments(args, folders) {
    const given = new Set(args.filter((arg) => ['--library', '--toolchains', '--cache'].includes(arg)));
    return [
        ...args,
        ...(!given.has('--library') ? ['--library', folders.library] : []),
        ...(!given.has('--toolchains') ? ['--toolchains', folders.toolchains] : []),
        ...(!given.has('--cache') ? ['--cache', folders.cache] : [])
    ];
}

// The exit code of the command the engine ran, or null when the app runs it itself: a command the engine does not take, no engine, or a
// project the app still prepares. KONJUGATE_CLI_PREPARE_IN_APP=1 answers null for run and validate, for the tests that compare the two
// paths (tests/cliMode.e2e.mjs).
// `folders`: appFolders() of the app's data folder.
export async function launchEngineCommand(args, locations, folders = null) {
    const [command] = args;
    const withFolders = commandsWithFolders.includes(command);
    if (!engineCommands.includes(command) || (withFolders && process.env.KONJUGATE_CLI_PREPARE_IN_APP === '1')) return null;
    const executable = await resolveEnginePath(locations);
    if (!executable) return null;
    return new Promise((resolve) => {
        const child = spawn(executable, folders && withFolders ? engineArguments(args, folders) : args, {
            stdio: 'inherit',
            env: { ...process.env, KONJUGATE_CLI_LAUNCHER: '1', ...(withFolders && folders?.settings && !process.env.KONJUGATE_PROVIDER_SETTINGS ? { KONJUGATE_PROVIDER_SETTINGS: folders.settings } : {}) }
        });
        child.once('error', () => resolve(null));
        child.once('exit', (status, signal) => {
            if (status === appPreparesExitStatus) resolve(null);
            else resolve(signal ? 1 : cliExitCode(command, status));
        });
    });
}
