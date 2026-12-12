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
// Usage: node scripts/bumpVersion.mjs <newVersion>  (e.g. node scripts/bumpVersion.mjs 1.1.3)

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineSourcesChangedBetween } from '../benchmarks/lib/sourceGuard.mjs';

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
for (const machine of existsSync(resultsRoot) ? readdirSync(resultsRoot).sort() : []) {
    const directory = join(resultsRoot, machine);
    if (!existsSync(join(directory, 'sessions'))) continue;
    try {
        execFileSync('node', [join(projectRoot, 'benchmarks', 'combine.mjs'), directory], { cwd: projectRoot, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
        const reason = String(error.stderr ?? error.message).split('\n').find((line) => /Error/.test(line)) ?? 'it failed';
        console.warn(`benchmarks/results/${machine}: not combined again (${reason.trim()}); run npm run benchmark:combine -- benchmarks/results/${machine} before releasing ${newVersion}.`);
        continue;
    }
    const { source } = JSON.parse(readFileSync(join(directory, 'combined.json'), 'utf8'));
    if (!source) continue;
    if (source.currentVersion === newVersion || source.konjugateVersion === newVersion) {
        console.log(`benchmarks/results/${machine}: the timing from commit ${source.gitCommit} stands for ${newVersion}; its report says so.`);
        continue;
    }
    const changed = engineSourcesChangedBetween(source.gitCommit);
    const what = changed === null ? 'it cannot be told whether the engine has changed since (an unknown commit, or not a git checkout)'
        : `the engine has changed since, in ${changed.length} file${changed.length === 1 ? '' : 's'}: ${changed.slice(0, 10).join(', ')}${changed.length > 10 ? ', …' : ''}`;
    console.warn(`benchmarks/results/${machine}: timed from commit ${source.gitCommit} as ${source.konjugateVersion}, and ${what}. Its report still names ${source.konjugateVersion}: run npm run benchmark:performance before releasing ${newVersion}.`);
}
