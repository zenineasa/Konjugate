/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Rebuilds the README's tour GIF (assets/ForReadme/konjugateTour.gif and its still, konjugateTour.png): records the footage by driving
// the app off the screen (record.mjs, through scripts/exploreApp.mjs, so the engine in out/engine is used and nothing appears on the
// screen), then composes and encodes it (compose.mjs). Needs ffmpeg and gifski on the PATH and Playwright's Chromium.
//
//     npm run readme:tour                      every scene
//     npm run readme:tour -- --compose-only    the footage already in out/readmeTour/frames, composed again
//
// Re-run it when the interface changes enough that the GIF no longer matches the app. A scene whose controls have moved fails with
// its step named; fix that step in record.mjs, and its crops in compose.mjs if the layout moved.

import { spawn } from 'node:child_process';

const step = (command, args, env = {}) => new Promise((resolveStep, rejectStep) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('exit', (code) => (code === 0 ? resolveStep() : rejectStep(new Error(`${command} ${args.join(' ')} exited with ${code}.`))));
});

const composeOnly = process.argv.includes('--compose-only');
if (!composeOnly) {
    await step(process.execPath, ['scripts/exploreApp.mjs', 'scripts/readmeTour/record.mjs', '--out', 'out/readmeTour/frames', '--minutes', '20']);
}
await step(process.execPath, ['scripts/readmeTour/compose.mjs']);
