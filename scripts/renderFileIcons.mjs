/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The icons of the files Konjugate opens (src/fileTypes.mjs): a .kjt, an .ssp, an .fmu, a .kja and a .kjp show Konjugate's icon with a box at the
// bottom right saying which they are. Written from assets/icon.svg, then rendered as the app's icons are (the Makefile's
// icon notes): PNGs at every size by rsvg-convert, an .icns for macOS, an .ico for Windows, and the MSIX association logo. All of it is
// committed, so no build needs rsvg-convert; run this again after changing assets/icon.svg or the boxes:
//   node scripts/renderFileIcons.mjs
// (needs rsvg-convert, and python3 for scripts/pngToIco.py).

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_FILE_TYPES } from '../src/fileTypes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

// The box: the file's extension in capitals, dark on a colour of the icon's own, with a ring of the icon's background around it so it
// stands apart from the K beneath.
export function fileIconSvg(appIconSvg, { label, fill }) {
    const box = [
        `  <g aria-hidden="true">`,
        `    <rect x="104" y="160" width="146" height="90" rx="20" fill="#08111f"/>`,
        `    <rect x="112" y="168" width="130" height="74" rx="14" fill="${fill}"/>`,
        `    <text x="177" y="219" text-anchor="middle" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="46" font-weight="800" letter-spacing="1" fill="#08111f">${label}</text>`,
        `  </g>`
    ].join('\n');
    return appIconSvg
        .replace(/<title id="title">[^<]*<\/title>/, `<title id="title">Konjugate ${label} file icon</title>`)
        .replace(/<desc id="description">[\s\S]*?<\/desc>/, `<desc id="description">\n    Konjugate's icon with a box at the bottom right saying ${label}.\n  </desc>`)
        .replace(/<\/svg>\s*$/, `${box}\n</svg>\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    const appIcon = await readFile(join(root, 'assets', 'icon.svg'), 'utf8');
    for (const type of ALL_FILE_TYPES) {
        const svgPath = join(root, 'assets', 'fileIcons', `${type.icon}.svg`);
        await mkdir(dirname(svgPath), { recursive: true });
        await writeFile(svgPath, fileIconSvg(appIcon, type.iconBox));
        const pngDirectory = join(root, 'assets', 'icons', 'files', type.icon);
        await mkdir(pngDirectory, { recursive: true });
        for (const size of sizes) execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', join(pngDirectory, `${size}.png`), svgPath]);
        execFileSync('node', [join(root, 'scripts', 'pngToIcns.mjs'), `--icons=${pngDirectory}`, `--output=${join(root, 'assets', 'icons', 'files', `${type.icon}.icns`)}`], { stdio: 'inherit' });
        execFileSync('python3', [join(root, 'scripts', 'pngToIco.py'), ...[16, 24, 32, 48, 64, 128, 256].map((size) => join(pngDirectory, `${size}.png`)), '--output', join(root, 'assets', 'icons', 'files', `${type.icon}.ico`)], { stdio: 'inherit' });
        // MSIX: a file type association's logo, at the 44 px the manifest's Square44x44Logo uses.
        execFileSync('rsvg-convert', ['-w', '44', '-h', '44', '-o', join(root, 'assets', 'icons', 'msix', `${type.msixLogo}`), svgPath]);
        console.log(`${type.extension}: ${svgPath} and its PNGs, .icns, .ico and MSIX logo`);
    }
}
