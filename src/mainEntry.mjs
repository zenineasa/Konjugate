/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The main process's entry (package.json "main"): it loads src/main.mjs. A command-line run (--cli) that cannot load it says why on its
// error output and exits with 1, rather than leave Electron's error box ("A JavaScript error occurred in the main process") waiting for a
// click nobody can give: `git diff` running `konjugate --cli cat` as a textconv would wait for it for ever. The app's windows load it as
// before, and an error loading it there is Electron's to show.
//
// `--cli run`, `--cli validate`, `--cli cat`, `--cli describeFmu`, `--cli batch` and `--cli batch-merge` are the engine's own commands
// (src/cliLauncher.mjs): they are handed to it before the app is loaded, and the app is loaded only when there is no engine, to say so. The
// launcher is loaded only for them, so a command the app runs itself starts as it always did.

if (process.argv.includes('--cli')) {
    try {
        const args = process.argv.slice(process.argv.indexOf('--cli') + 1);
        let code = null;
        let app = null;
        if (['run', 'validate', 'cat', 'describeFmu', 'batch', 'batch-merge'].includes(args[0])) {
            const { appFolders, launchEngineCommand } = await import('./cliLauncher.mjs');
            ({ app } = await import('electron'));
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
