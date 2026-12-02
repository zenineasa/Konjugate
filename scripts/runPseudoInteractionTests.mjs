/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The interaction scenarios in the pseudo-languages (docs/proposals/i18n.md, "Tests"; src/pseudoLanguages.mjs): en-XA,
// accented and longer, then ja-XA, in CJK characters. Each run's report (out/interaction-<language>/report.md, with a
// screenshot of every scenario) lists the text still in English, cut off or overlapping; the checks that compare English
// words are recorded rather than failing (tests/interactionLanguage.mjs). It reports and does not fail.
//
//   node scripts/runPseudoInteractionTests.mjs            the desktop app, both pseudo-languages
//   node scripts/runPseudoInteractionTests.mjs --web      the web edition (out/webShellThreads, built first)
//   node scripts/runPseudoInteractionTests.mjs ja-XA      one of them
//
// KONJUGATE_INTERACTION_ONLY picks scenarios, as for the other runs.

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rootDirectory } from './developmentEnvironment.mjs';
import { pseudoLanguages } from '../src/pseudoLanguages.mjs';

const web = process.argv.includes('--web');
const asked = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
const codes = asked.length ? asked : pseudoLanguages.map((language) => language.code);
for (const code of codes) {
    if (!pseudoLanguages.some((language) => language.code === code)) throw new Error(`No pseudo-language '${code}' (${pseudoLanguages.map((language) => language.code).join(', ')}).`);
}

for (const code of codes) {
    const directory = join(rootDirectory, 'out', `interaction-${code}${web ? '-web' : ''}`);
    console.log(`\n=== The interaction scenarios in ${code}${web ? ', the web edition' : ''} ===`);
    const status = await new Promise((resolve) => {
        const child = spawn(process.execPath, [join(rootDirectory, 'scripts', web ? 'runWebInteractionTests.mjs' : 'runInteractionTests.mjs')], {
            cwd: rootDirectory,
            stdio: 'inherit',
            env: { ...process.env, KONJUGATE_INTERACTION_LANG: code, KONJUGATE_INTERACTION_ARTIFACTS: directory }
        });
        child.once('close', (exitCode) => resolve(exitCode));
    });
    const report = await readFile(join(directory, 'report.md'), 'utf8').catch(() => null);
    if (!report) {
        console.error(`The run in ${code} ended (status ${status}) without a report: see its output above.`);
        process.exitCode = 1;
        continue;
    }
    console.log(`\n${code}: ${report.split('\n')[2]}\nThe report: ${join(directory, 'report.md')}`);
}
