/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Rebuilds the README's tour, an animated WebP (assets/ForReadme/konjugateTour.webp, and its still, konjugateTour.png): records the footage by driving
// the app off the screen (record.mjs, through scripts/exploreApp.mjs, so the engine in out/engine is used and nothing appears on the
// screen), then composes and encodes it (compose.mjs). Needs ffmpeg, gifski and gif2webp (libwebp) on the PATH and Playwright's Chromium.
//
//     npm run generate:readmeTour                      every scene
//     npm run generate:readmeTour -- --compose-only    the footage already in out/readmeTour/frames, composed again
//     npm run generate:readmeTour -- --lang de         the German tour, konjugateTour.de.webp, for readme/ReadMe.de.md: the app in German,
//                                              the captions from readme/translations/de.json (--lang de,fr for several, --lang all
//                                              for every language the README is translated into; their footage is kept in
//                                              out/readmeTour/<code>/frames)
//
// Re-run it when the interface changes enough that the tour no longer matches the app. A scene whose controls have moved fails with
// its step named; fix that step in record.mjs, and its crops in compose.mjs if the layout moved.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

const step = (command, args, env = {}) => new Promise((resolveStep, rejectStep) => {
    const child = spawn(command, args, { stdio: 'inherit', env: { ...process.env, ...env } });
    child.on('exit', (code) => (code === 0 ? resolveStep() : rejectStep(new Error(`${command} ${args.join(' ')} exited with ${code}.`))));
});

const composeOnly = process.argv.includes('--compose-only');
const langIndex = process.argv.findIndex((argument) => argument === '--lang' || argument.startsWith('--lang='));
const langArgument = langIndex < 0 ? 'en' : process.argv[langIndex].startsWith('--lang=') ? process.argv[langIndex].slice('--lang='.length) : process.argv[langIndex + 1];
const { languages } = JSON.parse(await readFile('src/locales/languages.json', 'utf8'));
const codes = langArgument === 'all' ? languages.map((language) => language.code).filter((code) => code !== 'en') : (langArgument ?? '').split(',').filter(Boolean);
for (const code of codes) {
    if (!languages.some((language) => language.code === code)) throw new Error(`--lang ${code}: Konjugate has no such language (src/locales/languages.json).`);
}

for (const code of codes) {
    const frames = code === 'en' ? 'out/readmeTour/frames' : `out/readmeTour/${code}/frames`;
    if (!composeOnly) {
        await step(process.execPath, ['scripts/exploreApp.mjs', 'scripts/readmeTour/record.mjs', '--out', frames, '--minutes', '20', ...(code === 'en' ? [] : ['--lang', code])]);
    }
    await step(process.execPath, ['scripts/readmeTour/compose.mjs', '--frames', frames, ...(code === 'en' ? [] : ['--lang', code])]);
}
