/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The test coverage report as a static page, put on the web edition's site at web.konjugate.com/coverage/ with each release
// (.github/workflows/coverage.yml builds it; release.yml's webDeploy adds it to the site), beside the benchmark reports and the FMI page:
//
//   node scripts/coveragePage.mjs <coverage folder> <site directory>
//
// reads the summaries the two coverage runs write, the JavaScript's (scripts/coverageReport.mjs, <coverage folder>/summary.json) and
// the C++ engine's (scripts/engineCoverage.mjs, <coverage folder>/engine/summary.json), and writes an index.html showing them, file by
// file, under the same Konjugate bar and About box as the benchmark reports (benchmarks/lib/brand.mjs), with the two summaries beside it
// to download. Either may be missing, and the page then says that part was not measured; with neither, it stops. A suite that did not
// run or failed is said, not hidden: its 0% is not a measurement. No dependencies.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aboutFooter, brandBar, brandHead, brandStyles, links, taglineHtml } from '../benchmarks/lib/brand.mjs';

export const pageUrl = 'https://web.konjugate.com/coverage/';
const escapeXml = (text) => String(text).replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
const ratio = (covered, count) => (count ? covered / count : null);
const percentText = (value) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
const sourceLink = (path, commit) => `${links.source}/blob/${commit ?? 'master'}/${path}`;
const suiteWords = { ran: 'ran', failed: 'ran, with failures (what ran is counted)', notRun: 'not run in this report' };

// A percentage as a bar and its number; an empty bar with a dash when there is nothing to count.
function meter(value) {
    const width = value === null ? 0 : Math.round(value * 1000) / 10;
    return `<span class="meter"><span class="bar"><span style="width:${width}%"></span></span><span class="value">${percentText(value)}</span></span>`;
}

function provenance(summary) {
    const commit = summary.commit ? `<a href="${escapeXml(`${links.source}/commit/${summary.commit}`)}"><code>${escapeXml(summary.commit.slice(0, 10))}</code></a>` : 'an unrecorded commit';
    return `Konjugate ${escapeXml(summary.version ?? '')}, ${commit}, measured on ${escapeXml(summary.platform ?? 'an unrecorded platform')} on ${escapeXml((summary.generatedAt ?? '').replace('T', ' ').replace(/\.\d+Z$/, ' UTC'))}`;
}

function javaScriptSection(summary) {
    if (!summary) return '<section id="javascript"><h2>JavaScript (src/)</h2><p class="missing">Not measured in this report.</p></section>';
    // A suite that did not run shows a dash, not 0%: nothing was measured.
    const { totals, suites = {} } = summary;
    const rows = summary.files.map((row) => `<tr><td><a href="${escapeXml(sourceLink(row.file, summary.commit))}"><code>${escapeXml(row.file)}</code></a></td><td class="number">${row.lines}</td><td>${meter(ratio(row.unit, row.lines))}</td><td>${meter(ratio(row.interaction, row.lines))}</td><td>${meter(ratio(row.either, row.lines))}</td><td class="number">${row.lines - row.either}</td></tr>`).join('\n');
    return `<section id="javascript"><h2>JavaScript (src/)</h2>
<p class="figure">${meter(ratio(totals.either, totals.lines))} <span>of ${totals.lines.toLocaleString('en')} lines of code run by the tests</span></p>
<ul class="suites">
<li>Unit tests (<code>npm test</code>): ${meter(suites.unit === 'notRun' ? null : ratio(totals.unit, totals.lines))} ${escapeXml(suiteWords[suites.unit] ?? '')}</li>
<li>Interaction tests, the windows driven as a person would, and the command line: ${meter(suites.interaction === 'notRun' ? null : ratio(totals.interaction, totals.lines))} ${escapeXml(suiteWords[suites.interaction] ?? '')}</li>
<li>The web edition's interaction tests: ${escapeXml(suiteWords[suites.web] ?? suiteWords.notRun)}</li>
</ul>
<p class="meta">${provenance(summary)}. A line counts when any of its code ran; blank lines and comments are left out.</p>
<details><summary>Every file (${summary.files.length})</summary><div class="scroll"><table><thead><tr><th>File</th><th>Lines</th><th>Unit</th><th>Interaction</th><th>Either</th><th>Not run</th></tr></thead><tbody>
${rows}
</tbody></table></div></details>
</section>`;
}

function engineSection(summary) {
    if (!summary) return '<section id="engine"><h2>C++ engine</h2><p class="missing">Not measured in this report.</p></section>';
    const { totals } = summary;
    const rows = summary.files.map((row) => `<tr><td><a href="${escapeXml(sourceLink(row.file, summary.commit))}"><code>${escapeXml(row.file)}</code></a></td><td class="number">${row.lines.count}</td><td>${meter(ratio(row.lines.covered, row.lines.count))}</td><td>${meter(ratio(row.functions.covered, row.functions.count))}</td><td>${meter(ratio(row.branches.covered, row.branches.count))}</td><td class="number">${row.lines.count - row.lines.covered}</td></tr>`).join('\n');
    const failed = summary.failed?.length ? `<p class="warning">Tests that failed in this run (what they ran is still counted): ${summary.failed.map((name) => `<code>${escapeXml(name)}</code>`).join(', ')}.</p>` : '';
    const notBuiltIn = summary.notBuiltIn?.length ? `<details><summary>Not measured: not in any executable the tests run (${summary.notBuiltIn.length})</summary><p>Compiled at run time into what a person builds (a C++ provider, an objective program, an exported FMU), or only for the web edition.</p><ul>${summary.notBuiltIn.map((path) => `<li><code>${escapeXml(path)}</code></li>`).join('')}</ul></details>` : '';
    return `<section id="engine"><h2>C++ engine</h2>
<p class="figure">${meter(ratio(totals.lines.covered, totals.lines.count))} <span>of ${totals.lines.count.toLocaleString('en')} lines run by the tests</span></p>
<ul class="suites">
<li>Functions: ${meter(ratio(totals.functions.covered, totals.functions.count))} of ${totals.functions.count.toLocaleString('en')}</li>
<li>Branches: ${meter(ratio(totals.branches.covered, totals.branches.count))} of ${totals.branches.count.toLocaleString('en')}</li>
</ul>
${failed}
<p class="meta">${provenance(summary)}, with ${escapeXml(summary.compiler ?? 'Clang')}. The engine's C++ tests (<code>ctest</code>) and every script that runs the engine (<code>npm run test:engine</code> and the release checks: code and FMU export, the FMU round trip, FMU import) are counted, with Clang's source-based coverage; the engine's own tests and the vendored FMI headers are left out.</p>
${notBuiltIn}
<details><summary>Every file (${summary.files.length})</summary><div class="scroll"><table><thead><tr><th>File</th><th>Lines</th><th>Lines run</th><th>Functions</th><th>Branches</th><th>Not run</th></tr></thead><tbody>
${rows}
</tbody></table></div></details>
</section>`;
}

// The share of all the code measured that the tests run: the JavaScript's lines and the engine's together, when both were measured.
export function overall(javaScript, engine) {
    if (!javaScript || !engine) return null;
    return ratio(javaScript.totals.either + engine.totals.lines.covered, javaScript.totals.lines + engine.totals.lines.count);
}

export function renderPage(javaScript, engine) {
    const title = 'Konjugate test coverage';
    const description = 'How much of Konjugate\'s code its automated tests run: the JavaScript of the app and the C++ engine, file by file, measured with each release.';
    const all = overall(javaScript, engine);
    const lines = (javaScript?.totals.lines ?? 0) + (engine?.totals.lines.count ?? 0);
    const downloads = [javaScript && '<a href="javascript.json">javascript.json</a>', engine && '<a href="engine.json">engine.json</a>'].filter(Boolean).join(' · ');
    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
${brandHead({ title, description, url: pageUrl, image: null })}
<style>
:root { color-scheme: light dark; --brand-width: 1100px; --accent: #1a9e8f; --line: color-mix(in srgb, currentColor 14%, transparent); }
body { margin: 0; font: 15px/1.5 system-ui, -apple-system, sans-serif; } main { max-width: 1100px; margin: 0 auto; padding: 24px; }
h2 { margin-top: 36px; padding-top: 12px; border-top: 1px solid var(--line); }
.figure { font-size: 18px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; } .figure .meter .bar { width: 220px; height: 12px; }
.meter { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; } .meter .bar { display: inline-block; width: 90px; height: 8px; border-radius: 4px; background: var(--line); overflow: hidden; }
.meter .bar span { display: block; height: 100%; background: var(--accent); } .meter .value { font-variant-numeric: tabular-nums; min-width: 4.5em; }
.suites { padding-left: 20px; } .suites li { margin: 4px 0; } .meta { font-size: 13px; opacity: 0.8; } .missing { font-style: italic; opacity: 0.8; }
.warning { border-left: 3px solid #d98b00; padding: 4px 10px; }
table { border-collapse: collapse; width: 100%; font-size: 13px; } th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
td.number { text-align: right; font-variant-numeric: tabular-nums; } .scroll { overflow-x: auto; } details { margin: 12px 0; } summary { cursor: pointer; font-weight: 600; }
a { color: inherit; } td a { text-decoration: none; } td a:hover, td a:focus-visible { text-decoration: underline; }
${brandStyles}</style></head>
<body>
${brandBar({ homeLink: true })}
<main>
<h1>${title}</h1>
${taglineHtml}
<p>How much of Konjugate's code its automated tests run, measured with each release. It is a map of what is tested and what is not, not a measure of how well: a line can run without its result being checked.</p>
<p class="figure">${all === null ? '' : `${meter(all)} <span>of all ${lines.toLocaleString('en')} lines measured, the JavaScript and the C++ together</span>`}</p>
${javaScriptSection(javaScript)}
${engineSection(engine)}
<section id="reproduce"><h2>Reproduce it</h2>
<p>From a clone of <a href="${links.source}">the repository</a>, set up as <a href="${links.source}/blob/master/docs/developmentSetup.md">Development setup</a> describes: <code>npm run coverage</code> measures both and writes this page to <code>out/coverageSite/</code>. One at a time: <code>npm run coverage:js</code> measures the JavaScript (<code>-- --without-interaction</code> for the unit tests alone), <code>npm run coverage:engine</code> the C++ engine (macOS or Linux, with Clang), and <code>npm run coverage:page</code> writes the page.${downloads ? ` The data behind this page: ${downloads}.` : ''}</p>
</section>
</main>
${aboutFooter(`Get it from the <a href="${links.home}">Konjugate home page</a>, <a href="${links.web}">try it in your browser</a> or read <a href="${links.source}">its source</a>.</p>
<p>Something on this page you could not reproduce? <a href="${links.issues}">Open an issue</a>.`)}
</body></html>
`;
}

const readSummary = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);

// Writes the site from the summaries in `folder`; returns its files.
export function writeCoverageSite(folder, site) {
    const javaScript = readSummary(join(folder, 'summary.json'));
    const engine = readSummary(join(folder, 'engine', 'summary.json'));
    if (!javaScript && !engine) throw new Error(`No coverage summaries in ${folder}: run npm run coverage:js or npm run coverage:engine.`);
    rmSync(site, { recursive: true, force: true });
    mkdirSync(site, { recursive: true });
    writeFileSync(join(site, 'index.html'), renderPage(javaScript, engine));
    const files = ['index.html'];
    if (javaScript) { writeFileSync(join(site, 'javascript.json'), `${JSON.stringify(javaScript, null, 1)}\n`); files.push('javascript.json'); }
    if (engine) { writeFileSync(join(site, 'engine.json'), `${JSON.stringify(engine, null, 1)}\n`); files.push('engine.json'); }
    return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [folder, site] = process.argv.slice(2);
    if (!folder || !site) {
        console.error('Name the coverage folder and the site directory: node scripts/coveragePage.mjs out/coverage out/coverageSite');
        process.exitCode = 1;
    } else {
        const files = writeCoverageSite(folder, site);
        console.log(`Wrote ${files.map((file) => join(site, file)).join(', ')}.`);
    }
}
