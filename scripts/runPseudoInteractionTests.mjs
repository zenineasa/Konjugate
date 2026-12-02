/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The interaction scenarios in the pseudo-languages (docs/proposals/i18n.md, "Tests"; src/pseudoLanguages.mjs): en-XA,
// accented and longer, then ja-XA, in CJK characters, then x-dot, every message one "·". Each run's report
// (out/interaction-<language>/report.md, with a screenshot of every scenario) lists the text still in English, cut off or
// overlapping; the checks that compare English words are recorded rather than failing (tests/interactionLanguage.mjs). Then
// out/interaction-pseudo.md (-web.md for the web edition) puts the runs side by side, a column per language. It reports
// and does not fail.
//
// A language Konjugate has, run with x-dot, is put beside it for its reviewer to skim (docs/translating.md, "Looking at the
// screens"): out/interaction-skim-<code>.md, every scenario's screenshots in both with what was found cut off or overlapping.
//
//   node scripts/runPseudoInteractionTests.mjs            the desktop app, every pseudo-language
//   node scripts/runPseudoInteractionTests.mjs --web      the web edition (out/webShellThreads, built first)
//   node scripts/runPseudoInteractionTests.mjs x-dot      one of them (or several)
//   node scripts/runPseudoInteractionTests.mjs fr x-dot   French beside x-dot: out/interaction-skim-fr.md
//
// KONJUGATE_INTERACTION_ONLY picks scenarios, as for the other runs.

import { spawn } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rootDirectory } from './developmentEnvironment.mjs';
import { pseudoLanguages } from '../src/pseudoLanguages.mjs';
import { pseudoSummary, skimReport } from '../tests/interactionLanguage.mjs';

const web = process.argv.includes('--web');
const asked = process.argv.slice(2).filter((argument) => !argument.startsWith('--'));
const codes = asked.length ? asked : pseudoLanguages.map((language) => language.code);
const { languages } = JSON.parse(await readFile(join(rootDirectory, 'src', 'locales', 'languages.json'), 'utf8'));
const isPseudo = (code) => pseudoLanguages.some((language) => language.code === code);
const real = (code) => code !== 'en' && languages.some((language) => language.code === code);
for (const code of codes) {
    if (!isPseudo(code) && !real(code)) throw new Error(`No pseudo-language or language '${code}' (${[...pseudoLanguages.map((language) => language.code), ...languages.map((language) => language.code).filter(real)].join(', ')}).`);
}

const reports = [];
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
    const json = await readFile(join(directory, 'report.json'), 'utf8').then(JSON.parse).catch(() => null);
    if (json) reports.push(json);
}

const suffix = web ? '-web' : '';
const dot = reports.find((report) => report.language === 'x-dot') ?? null;
for (const report of reports.filter((candidate) => real(candidate.language))) {
    const runs = [report, dot].filter(Boolean);
    const screenshots = Object.fromEntries(await Promise.all(runs.map(async (run) => [run.language, await readdir(join(rootDirectory, 'out', `interaction-${run.language}${suffix}`, 'screenshots')).catch(() => [])])));
    const directories = Object.fromEntries(runs.map((run) => [run.language, `interaction-${run.language}${suffix}`]));
    const skim = join(rootDirectory, 'out', `interaction-skim-${report.language}${suffix}.md`);
    await writeFile(skim, skimReport(report, dot, screenshots, directories));
    console.log(`\n${report.language} on screen${dot ? ', beside x-dot' : ''}: ${skim}`);
}

if (reports.some((report) => isPseudo(report.language))) {
    const summary = join(rootDirectory, 'out', `interaction-pseudo${web ? '-web' : ''}.md`);
    await writeFile(summary, pseudoSummary(reports.filter((report) => isPseudo(report.language))));
    console.log(`\nThe runs side by side: ${summary}`);
}
