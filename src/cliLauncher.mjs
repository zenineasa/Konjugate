/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The app's `konjugate --cli run` and `konjugate --cli validate` as a launcher (docs/proposals/engineCommandLine.md, stage 1,
// recommendation 3): the engine itself runs the command, with the same arguments, standard input, output and error, so a project gives the
// same files and the same answers from the app as from the engine on its own, and nothing here computes them. src/mainEntry.mjs starts it
// before the app is loaded at all.
//
// Until the later stages move the rest of a run's preparation into the engine, the app still prepares some projects itself (subsystems,
// relationship groups and arrays, plugins, programs, FMUs, a project that keeps files): started with KONJUGATE_CLI_LAUNCHER=1, the engine
// refuses one of those with exit status 75 and says nothing, and the launcher answers null, for src/main.mjs's runCliMode to run it on the
// app's own path as before.
//
// Exit statuses are today's --cli ones (docs/engineCli.md): 0 done, 2 a command that was wrong or a validation that found errors, 1 anything
// else; the engine's own (3 input, 4 password, 5 failed, 64 usage) are said that way.
import { spawn } from 'node:child_process';
import { resolveEnginePath } from './enginePath.mjs';

export const engineCommands = Object.freeze(['run', 'validate']);
// The engine's answer for a project the app still prepares itself.
export const appPreparesExitStatus = 75;

export function cliExitCode(command, engineStatus) {
    if (engineStatus === 0) return 0;
    if (engineStatus === 64) return 2;
    if (engineStatus === 2) return command === 'validate' ? 2 : 1;
    return 1;
}

// The exit code of the command the engine ran, or null when the app runs it itself: a command the engine does not take, no engine, or a
// project the app still prepares. KONJUGATE_CLI_PREPARE_IN_APP=1 always answers null, for the tests that compare the two paths
// (tests/cliMode.e2e.mjs).
export async function launchEngineCommand(args, locations) {
    const [command] = args;
    if (!engineCommands.includes(command) || process.env.KONJUGATE_CLI_PREPARE_IN_APP === '1') return null;
    const executable = await resolveEnginePath(locations);
    if (!executable) return null;
    return new Promise((resolve) => {
        const child = spawn(executable, args, { stdio: 'inherit', env: { ...process.env, KONJUGATE_CLI_LAUNCHER: '1' } });
        child.once('error', () => resolve(null));
        child.once('exit', (status, signal) => {
            if (status === appPreparesExitStatus) resolve(null);
            else resolve(signal ? 1 : cliExitCode(command, status));
        });
    });
}
