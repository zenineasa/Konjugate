/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The release's crossBuiltFmus check, gathered (docs/proposals/oneCompilerEveryPlatform.md, "The release check", recommendation 16): the
// reports tests/engine/crossBuiltFmus.mjs wrote on each CI runner become one table, per platform: matched, differs (with the largest
// relative difference) or not run. Printed as Markdown (and appended to GitHub's job summary when there is one), and, with --write, put into
// src/everyPlatformChecks.mjs, which the export dialog reads ("Konjugate v2.4.0 checked them on …"). A release's maintainer commits that
// file after the release, so the next release's app says what this one checked. It only reports, so it never fails a run: with no report
// (the FMUs were not built, or no runner's check started) it says so, writes nothing, and exits 0.
//
//   node scripts/everyPlatformChecks.mjs <folder of report .json files> [--release v2.4.0] [--write]
//
// It imports nothing that needs a build (src/everyPlatformTargets.mjs, not the export): the summary job builds no engine.

import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { everyPlatformTargets } from '../src/everyPlatformTargets.mjs';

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
    const heading = `### Every platform FMUs${table.release ? ` (${table.release})` : ''}`;
    if (!Object.keys(table.platforms).length) {
        return [heading, '', 'Not run: no runner reported (the FMUs were not built, or no runner\'s check started). Nothing was written; the app keeps what the last checked release said.', ''].join('\n');
    }
    const rows = everyPlatformTargets.map(({ platform, arch }) => {
        const key = `${platform}-${arch}`;
        const verdict = table.platforms[key];
        const shown = verdict === 'matched' ? 'matched' : verdict === 'differs' ? `differs (≤ ${table.largestRelative[key].toExponential(2)} relative; ${table.cases[key].join(', ')})` : 'built, not run';
        return `| ${key} | ${shown} |`;
    });
    return [heading, '', '| Platform | Against its engine, its own export and a build from the sources |', '|---|---|', ...rows, ''].join('\n');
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

// The reports in `folder` (each runner's in a folder of its own, as the artifacts download), the table, and, with `write`, the module
// written to `modulePath`, only when some runner reported. A missing folder, or a report that cannot be read, is a runner that did not
// report. { table, markdown, written }.
export async function summarize({ folder, release = null, write = false, modulePath = join(import.meta.dirname, '..', 'src', 'everyPlatformChecks.mjs') }) {
    const names = await readdir(folder, { recursive: true }).catch(() => []);
    const reports = [];
    for (const name of names.filter((entry) => entry.endsWith('.json'))) {
        try {
            reports.push(JSON.parse(await readFile(join(folder, name), 'utf8')));
        } catch (error) {
            console.warn(`${name}: not a report (${error.message}); counted as not run.`);
        }
    }
    const table = gatherReports(reports, { release });
    const written = write && Object.keys(table.platforms).length > 0;
    if (written) await writeFile(modulePath, moduleSource(table));
    return { table, markdown: markdownTable(table), written };
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    const args = process.argv.slice(2);
    const folder = resolve(args.find((arg, index) => !arg.startsWith('--') && !(index > 0 && args[index - 1] === '--release')) ?? 'out/crossBuiltChecks');
    const release = args.includes('--release') ? args[args.indexOf('--release') + 1] : null;
    const { markdown, written } = await summarize({ folder, release, write: args.includes('--write') });
    console.log(markdown);
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
    // For the workflow: upload the module only when this run wrote one.
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `written=${written}\n`);
}
