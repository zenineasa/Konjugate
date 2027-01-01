/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's `konjugate --cli run`, `konjugate --cli validate`, `konjugate --cli cat`, `konjugate --cli describeFmu`, `konjugate --cli batch`
// and `konjugate --cli batch-merge` as a launcher (docs/proposals/engineCommandLine.md, stages 1, 4, 5 and 7, recommendation 3): the engine itself runs the command, with the same arguments,
// standard input, output and error, so a project gives the same files and the same answers from the app as from the engine on its own, and
// nothing here computes them. src/mainEntry.mjs starts it before the app is loaded at all.
//
// For the commands that read a model or an FMU it passes the app's folders (stage 3; docs/proposals/engineCommandLine.md, Folders):
// --library, where the app installs plugins and FMUs, which the engine resolves a project's plugins and FMUs from and never writes;
// --toolchains, where Konjugate's compiler and Python are unpacked and its Python environment made, which the engine finds or makes ready
// when a program needs them; --cache, where programs are built, the FMUs a project keeps are unpacked and FMUs built from their sources
// (--build-fmus) are kept. KONJUGATE_PROVIDER_SETTINGS names the app's Settings › Providers file, which the engine chooses the compiler and
// Python by, as the app's windows do. `cat` reads nothing but the project, and `batch-merge` nothing but batch folders. The engine is
// started under the name `konjugate`, which its usage lines say, as the engine on its own is named.
//
// The engine prepares every project itself (stage 5: FMUs too): the app runs none of these commands on a path of its own. Without an engine
// the launcher answers null, and src/main.mjs's runCliMode says the engine is unavailable.
//
// Exit statuses are today's --cli ones (docs/engineCli.md): 0 done, 2 a command that was wrong or a validation that found errors, 1 anything
// else; the engine's own (3 input, 4 password, 5 failed, 64 usage) are said that way.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { resolveEnginePath } from './enginePath.mjs';
import { snapLayout } from './snapEnvironment.mjs';

export const engineCommands = Object.freeze(['run', 'validate', 'cat', 'describeFmu', 'batch', 'batch-merge']);
// The commands given the app's folders: those that read a model's plugins, programs and FMUs, or an FMU's builds.
const commandsWithFolders = Object.freeze(['run', 'validate', 'describeFmu', 'batch']);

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

// The exit code of the command the engine ran, or null when it cannot run it: a command that is not the engine's, or no engine.
// `folders`: appFolders() of the app's data folder.
export async function launchEngineCommand(args, locations, folders = null) {
    const [command] = args;
    const withFolders = commandsWithFolders.includes(command);
    if (!engineCommands.includes(command)) return null;
    const executable = await resolveEnginePath(locations);
    if (!executable) return null;
    return new Promise((resolve) => {
        const child = spawn(executable, folders && withFolders ? engineArguments(args, folders) : args, {
            argv0: 'konjugate',
            stdio: 'inherit',
            env: { ...process.env, ...(withFolders && folders?.settings && !process.env.KONJUGATE_PROVIDER_SETTINGS ? { KONJUGATE_PROVIDER_SETTINGS: folders.settings } : {}) }
        });
        child.once('error', () => resolve(null));
        child.once('exit', (status, signal) => resolve(signal ? 1 : cliExitCode(command, status)));
    });
}
