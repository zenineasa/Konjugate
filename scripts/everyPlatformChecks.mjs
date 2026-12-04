/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The release's crossBuiltFmus check, gathered (docs/proposals/oneCompilerEveryPlatform.md, "The release check", recommendation 16): the
// reports tests/engine/crossBuiltFmus.mjs wrote on each CI runner become one table, per platform: matched, differs (with the largest
// relative difference) or not run. Printed as Markdown (and appended to GitHub's job summary when there is one), and, with --write, put into
// src/everyPlatformChecks.mjs, which the export dialog reads ("Konjugate v2.4.0 checked them on …"). A release's maintainer commits that
// file after the release, so the next release's app says what this one checked.
//
//   node scripts/everyPlatformChecks.mjs <folder of report .json files> [--release v2.4.0] [--write]

import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { everyPlatformTargets } from '../src/fmiExport.mjs';

// The table from the reports: { release, checked, platforms: { 'darwin-arm64': 'matched' | 'differs' }, largestRelative, cases }.
export function gatherReports(reports, { release = null, checked = new Date().toISOString().slice(0, 10) } = {}) {
    const platforms = {};
    const largestRelative = {};
    const cases = {};
    for (const report of reports) {
        if (!report?.platform || report.verdict === 'notRun' || report.skipped || report.error) continue;
        platforms[report.platform] = report.verdict === 'matched' ? 'matched' : 'differs';
        largestRelative[report.platform] = report.largestRelative ?? 0;
        cases[report.platform] = report.cases.filter((entry) => !entry.matched).map((entry) => `${entry.name} FMI ${entry.fmiVersion}`);
    }
    return { release, checked, platforms, largestRelative, cases };
}

export function markdownTable(table) {
    const rows = everyPlatformTargets.map(({ platform, arch }) => {
        const key = `${platform}-${arch}`;
        const verdict = table.platforms[key];
        const shown = verdict === 'matched' ? 'matched' : verdict === 'differs' ? `differs (≤ ${table.largestRelative[key].toExponential(2)} relative; ${table.cases[key].join(', ')})` : 'built, not run';
        return `| ${key} | ${shown} |`;
    });
    return [`### Every platform FMUs${table.release ? ` (${table.release})` : ''}`, '', '| Platform | Against its engine, its own export and a build from the sources |', '|---|---|', ...rows, ''].join('\n');
}

export function moduleSource(table) {
    const { cases, ...kept } = table;
    return `/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a release of Konjugate has checked of an Every platform FMU (docs/proposals/oneCompilerEveryPlatform.md, the release check,
// recommendation 16), written by scripts/everyPlatformChecks.mjs from that release's crossBuiltFmus reports. Per platform
// (\`\${platform}-\${arch}\`): 'matched' (every case: to the bit where that platform's own export is, else within 1e-6), 'differs', or
// absent (built, not run: no runner has that platform).
export const everyPlatformChecks = ${JSON.stringify(kept, null, 4)};
`;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const args = process.argv.slice(2);
    const folder = resolve(args.find((arg, index) => !arg.startsWith('--') && !(index > 0 && args[index - 1] === '--release')) ?? 'out/crossBuiltChecks');
    const release = args.includes('--release') ? args[args.indexOf('--release') + 1] : null;
    const reports = [];
    for (const name of (await readdir(folder, { recursive: true })).filter((entry) => entry.endsWith('.json'))) {
        reports.push(JSON.parse(await readFile(join(folder, name), 'utf8')));
    }
    const table = gatherReports(reports, { release });
    const markdown = markdownTable(table);
    console.log(markdown);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
    if (args.includes('--write')) await writeFile(join(import.meta.dirname, '..', 'src', 'everyPlatformChecks.mjs'), moduleSource(table));
}
