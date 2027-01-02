/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The main process's entry (package.json "main"): it loads src/main.mjs. A command-line run (--cli) that cannot load it says why on its
// error output and exits with 1, rather than leave Electron's error box ("A JavaScript error occurred in the main process") waiting for a
// click nobody can give: `git diff` running `konjugate --cli cat` as a textconv would wait for it for ever. The app's windows load it as
// before, and an error loading it there is Electron's to show.
//
// The engine's own commands (`--cli run`, `validate`, `cat`, `batch`, `fit`, `infer` and the rest, src/cliLauncher.mjs engineCommands, which
// this list repeats: tests/cliLauncher.test.mjs checks the two agree) are handed to it before the app is loaded, and the app is loaded only
// when there is no engine, to say so. The launcher is loaded only for them, so a command the app runs itself starts as it always did. A
// test's profile folder (KONJUGATE_INTERACTION_USER_DATA, as src/main.mjs takes it) gives the engine that profile's folders, never the
// person's own.
const engineCommands = ['run', 'validate', 'cat', 'batch', 'batch-merge', 'fit', 'fitTable', 'infer', 'inspect', 'convert', 'capabilities', 'session',
    'describeProgram', 'checkProgram', 'toolchains', 'describeFmu', 'buildFmu', 'resultCsv'];

if (process.argv.includes('--cli')) {
    try {
        const args = process.argv.slice(process.argv.indexOf('--cli') + 1);
        let code = null;
        let app = null;
        if (engineCommands.includes(args[0])) {
            const { appFolders, launchEngineCommand } = await import('./cliLauncher.mjs');
            ({ app } = await import('electron'));
            if (process.env.KONJUGATE_INTERACTION_USER_DATA) app.setPath('userData', process.env.KONJUGATE_INTERACTION_USER_DATA);
            // Git runs cat for each side of a diff: no Dock icon for it.
            if (args[0] === 'cat') app.dock?.hide();
            code = await launchEngineCommand(args, { applicationPath: app.getAppPath(), resourcesPath: process.resourcesPath, packaged: app.isPackaged },
                appFolders(app.getPath('userData')));
        }
        if (code === null) await import('./main.mjs');
        else app.exit(code);
    } catch (error) {
        process.stderr.write(`Konjugate could not start: ${error?.stack ?? error}\n`);
        process.exit(1);
    }
} else {
    await import('./main.mjs');
}
