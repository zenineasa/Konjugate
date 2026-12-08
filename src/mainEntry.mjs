/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The main process's entry (package.json "main"): it loads src/main.mjs. A command-line run (--cli) that cannot load it says why on its
// error output and exits with 1, rather than leave Electron's error box ("A JavaScript error occurred in the main process") waiting for a
// click nobody can give: `git diff` running `konjugate --cli cat` as a textconv would wait for it for ever. The app's windows load it as
// before, and an error loading it there is Electron's to show.

if (process.argv.includes('--cli')) {
    try {
        await import('./main.mjs');
    } catch (error) {
        process.stderr.write(`Konjugate could not start: ${error?.stack ?? error}\n`);
        process.exit(1);
    }
} else {
    await import('./main.mjs');
}
