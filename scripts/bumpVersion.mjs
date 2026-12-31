/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Bumps package.json's version, then regenerates the Linux AppStream metainfo from it (see
// scripts/generateAppMetainfo.mjs) -- the two used to be separate manual steps, which meant
// forgetting the second one was only ever caught by release.yml's verifyAppMetainfo job failing a
// real release build, not before. Chained here instead, since they're done together every time
// anyway.
//
// It also redraws the ReadMe's downloads chart (see scripts/releaseStats.mjs). That's done here
// because a bump is run regularly from the maintainer's machine; the release being bumped to isn't
// published yet, so it isn't counted until the next one.
// Offline or rate-limited, that step only warns.
//
// Last, it combines each computer's benchmark results again (benchmarks/combine.mjs), so the report a release publishes names the version
// it is released as: a timing stands for the new version when nothing the engine is built from has changed since the commit it was timed
// from (benchmarks/lib/sourceGuard.mjs, engineSourcesChangedBetween). When something has, the report keeps the version it was timed as, and
// this says which engine files changed, so the benchmarks can be run again before the release.
//
// Then, when every computer's timing stands for the new version, the README's speed table names it: the footnote's "Konjugate <version>"
// in ReadMe.md and each translation (scripts/readmeTranslations.mjs, stampReadmeVersion), a translation up to date before kept so. When
// one does not, the README keeps the version it names, and this says so.
//
// Usage: node scripts/bumpVersion.mjs <newVersion>  (e.g. node scripts/bumpVersion.mjs 1.1.3)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineSourcesChangedBetween } from '../benchmarks/lib/sourceGuard.mjs';
import { stampReadmeVersion } from './readmeTranslations.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(root, '..');

const newVersion = process.argv[2];
if (!newVersion || !/^\d+\.\d+\.\d+$/.test(newVersion)) {
    console.error('Usage: node scripts/bumpVersion.mjs <newVersion>  (e.g. 1.1.3)');
    process.exit(1);
}

const packageJsonPath = join(projectRoot, 'package.json');
const packageJson = JSON.parse(await readFile(packageJsonPath, 'utf8'));
const previousVersion = packageJson.version;
if (previousVersion === newVersion) throw new Error(`package.json is already at ${newVersion}.`);
packageJson.version = newVersion;
await writeFile(packageJsonPath, `${JSON.stringify(packageJson, null, 4)}\n`);
console.log(`package.json: ${previousVersion} -> ${newVersion}`);

execFileSync('node', [join(root, 'generateAppMetainfo.mjs')], { cwd: projectRoot, stdio: 'inherit' });
execFileSync('node', [join(root, 'releaseStats.mjs')], { cwd: projectRoot, stdio: 'inherit' });

const resultsRoot = join(projectRoot, 'benchmarks', 'results');
// Whether each computer's timing stands for the new version: the README names it only when all do.
const standing = [];
for (const machine of existsSync(resultsRoot) ? readdirSync(resultsRoot).sort() : []) {
    const directory = join(resultsRoot, machine);
    if (!existsSync(join(directory, 'sessions'))) continue;
    try {
        execFileSync('node', [join(projectRoot, 'benchmarks', 'combine.mjs'), directory], { cwd: projectRoot, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
        const reason = String(error.stderr ?? error.message).split('\n').find((line) => /Error/.test(line)) ?? 'it failed';
        console.warn(`benchmarks/results/${machine}: not combined again (${reason.trim()}); run npm run benchmark:combine -- benchmarks/results/${machine} before releasing ${newVersion}.`);
        standing.push(false);
        continue;
    }
    const { source } = JSON.parse(readFileSync(join(directory, 'combined.json'), 'utf8'));
    if (!source) continue;
    if (source.currentVersion === newVersion || source.konjugateVersion === newVersion) {
        console.log(`benchmarks/results/${machine}: the timing from commit ${source.gitCommit} stands for ${newVersion}; its report says so.`);
        standing.push(true);
        continue;
    }
    standing.push(false);
    const changed = engineSourcesChangedBetween(source.gitCommit);
    const what = changed === null ? 'it cannot be told whether the engine has changed since (an unknown commit, or not a git checkout)'
        : `the engine has changed since, in ${changed.length} file${changed.length === 1 ? '' : 's'}: ${changed.slice(0, 10).join(', ')}${changed.length > 10 ? ', …' : ''}`;
    console.warn(`benchmarks/results/${machine}: timed from commit ${source.gitCommit} as ${source.konjugateVersion}, and ${what}. Its report still names ${source.konjugateVersion}: run npm run benchmark:performance before releasing ${newVersion}.`);
}

if (standing.length && standing.every(Boolean)) {
    const changed = await stampReadmeVersion(newVersion, projectRoot);
    if (changed === null) console.warn(`ReadMe.md: its speed table's footnote names no "Konjugate <version>", so it was not changed for ${newVersion}.`);
    else console.log(changed.length ? `ReadMe.md: the speed table now names Konjugate ${newVersion} (${changed.length} files).` : `ReadMe.md: the speed table already names Konjugate ${newVersion}.`);
} else if (standing.length) {
    console.warn(`ReadMe.md: the speed table keeps the version it names, since not every timing stands for ${newVersion}; change it when the benchmarks have been run again.`);
}
