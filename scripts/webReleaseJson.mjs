// Copyright © 2026 Zenin Easa Panthakkalakath

// The newest release's installers as web.konjugate.com/release.json, which the website's Download panel reads instead of asking
// GitHub's API (60 requests an hour for each visitor's address). release.yml's webDeploy job runs this after the GitHub release is
// published, so the file, like the web edition deployed with it, only ever names a release whose every platform built.
//
//   node scripts/webReleaseJson.mjs <tag> <site folder>
//
// Environment: GH_TOKEN and GITHUB_REPOSITORY (set by Actions) to read the release; KONJUGATE_WEB_URL, the published site, defaults
// to https://web.konjugate.com/. Writes deploy=true or deploy=false to GITHUB_OUTPUT when it is set: false when the tag is not a plain
// vX.Y.Z, or is older than the release the site already names (a hotfix on an older line, or an old tag's run re-run), so the
// newer web edition and release.json stay up. The same version again deploys, so a failed deploy can be re-run.

import { appendFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Only installers: the website matches them to its own download buttons by the end of the file name, so a new kind of installer
// needs no change here.
const INSTALLER_PATTERN = /(\.exe|\.dmg|\.AppImage|\.deb)$/;

export function parseVersion(tag) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag ?? '');
    return match ? match.slice(1).map(Number) : null;
}

// Whether a site naming publishedVersion (null when it names none) should move to tag.
export function shouldDeploy(tag, publishedVersion) {
    const next = parseVersion(tag);
    if (!next) return false;
    const current = parseVersion(publishedVersion);
    if (!current) return true;
    for (let index = 0; index < 3; index += 1) {
        if (next[index] !== current[index]) return next[index] > current[index];
    }
    return true;
}

// release.json from the release's assets as GitHub's API gives them ({ name, browser_download_url }).
export function releaseJson({ tag, repository, assets }) {
    const installers = assets
        .filter((asset) => INSTALLER_PATTERN.test(asset.name))
        .map((asset) => ({ name: asset.name, url: asset.browser_download_url }));
    if (!installers.length) throw new Error(`The release ${tag} has no installers.`);
    return { version: tag.replace(/^v/, ''), tag, releaseUrl: `https://github.com/${repository}/releases/tag/${tag}`, assets: installers };
}

async function publishedVersion(siteUrl) {
    try {
        const response = await fetch(new URL('release.json', siteUrl), { cache: 'no-store' });
        if (!response.ok) return null;
        return (await response.json()).version ?? null;
    } catch {
        return null;
    }
}

async function main([tag, folder]) {
    if (!tag || !folder) throw new Error('Usage: node scripts/webReleaseJson.mjs <tag> <site folder>');
    const setOutput = (value) => (process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `deploy=${value}\n`) : undefined);
    const siteUrl = process.env.KONJUGATE_WEB_URL ?? 'https://web.konjugate.com/';
    const published = await publishedVersion(siteUrl);
    if (!shouldDeploy(tag, published)) {
        console.log(`::notice::Not deploying ${tag}: ${parseVersion(tag) ? `${siteUrl} already has the newer ${published}` : 'not a vX.Y.Z release'}.`);
        await setOutput(false);
        return;
    }
    const repository = process.env.GITHUB_REPOSITORY;
    if (!repository) throw new Error('GITHUB_REPOSITORY is not set.');
    const response = await fetch(`https://api.github.com/repos/${repository}/releases/tags/${tag}`, {
        headers: { Accept: 'application/vnd.github+json', ...(process.env.GH_TOKEN ? { Authorization: `Bearer ${process.env.GH_TOKEN}` } : {}) }
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status} for the release ${tag}: ${(await response.text()).slice(0, 500)}`);
    const data = releaseJson({ tag, repository, assets: (await response.json()).assets });
    await writeFile(join(resolve(folder), 'release.json'), `${JSON.stringify(data, null, 1)}\n`);
    console.log(`release.json names ${tag} with ${data.assets.length} installers (the site had ${published ?? 'none'}).`);
    await setOutput(true);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(error.message);
        process.exit(1);
    });
}
