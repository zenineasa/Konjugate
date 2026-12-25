/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Puts the README's tour together from the footage scripts/readmeTour/record.mjs recorded (out/readmeTour/frames): each scene is a
// slide, a caption above a window onto the real app, the window easing between the crops that matter, the scenes crossfading, a
// progress bar along the bottom as a slide deck has. The frames are drawn on a canvas in Chromium (Playwright), scaled down by ffmpeg
// and encoded as an animated WebP by img2webp (libwebp) from those full-colour frames: a GIF's 256 colours and dithering would cost
// either sharpness or size.
//
//     node scripts/readmeTour/compose.mjs [--frames out/readmeTour/frames] [--out assets/ForReadme] [--lang <code>]
//
// Writes konjugateTour.webp, and konjugateTour.png, one frame of it for those who ask for reduced motion. With --lang, the captions
// are that language's, from readme/translations/<code>.json ("tour"; an English caption it lacks stays English), and the files are
// konjugateTour.<code>.webp and .png, for readme/ReadMe.<code>.md; they are encoded smaller than the English (fewer frames a second,
// a lower WebP quality), as a translated README is read by fewer. KONJUGATE_TOUR_QUALITY (the WebP quality, 0 to 100),
// KONJUGATE_TOUR_FPS and KONJUGATE_TOUR_WIDTH override them.

import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const argument = (name, fallback) => {
    const index = process.argv.indexOf(name);
    return index > 0 ? process.argv[index + 1] : fallback;
};
const lang = argument('--lang', 'en');
const framesFolder = resolve(argument('--frames', lang === 'en' ? 'out/readmeTour/frames' : `out/readmeTour/${lang}/frames`));
const outputFolder = resolve(argument('--out', 'assets/ForReadme'));
const workFolder = resolve(lang === 'en' ? 'out/readmeTour/composed' : `out/readmeTour/${lang}/composed`);
const outputName = lang === 'en' ? 'konjugateTour' : `konjugateTour.${lang}`;
const img2webp = process.env.IMG2WEBP ?? 'img2webp';
const translated = lang === 'en' ? {} : JSON.parse(await readFile(resolve('readme/translations', `${lang}.json`), 'utf8')).tour ?? {};

const FPS = Number(process.env.KONJUGATE_TOUR_FPS ?? (lang === 'en' ? 12 : 10));
const QUALITY = process.env.KONJUGATE_TOUR_QUALITY ?? (lang === 'en' ? '90' : '80');
const FADE = 0.35;
// The canvas is drawn at twice the tour's size and scaled down by ffmpeg, so text is smooth.
const WIDTH = 960;
const HEIGHT = 600;
const SCALE = 2;
const BOX = { x: 40, y: 108, width: 880, height: 452 };

// x, y and w are in the recorded window's CSS pixels (1280 × 800); the height follows the window's shape. `at` is the recording's
// own time in milliseconds (frames.json), where the window has eased to that crop.
const scenes = [
    {
        footage: 'graph', from: 1900, to: 5600, speed: 1.25,
        caption: 'The graph is the model',
        note: 'Four climate tipping elements, and how each pushes on the others',
        crops: [{ at: 1900, x: 0, y: 40, w: 1280 }, { at: 2700, x: 0, y: 40, w: 1280 }, { at: 4400, x: 305, y: 222, w: 820 }]
    },
    {
        footage: 'equation', from: 500, to: 3600, speed: 1,
        caption: 'Every relationship is an equation you can read',
        note: 'Written and shown in LaTeX',
        crops: [{ at: 500, x: 60, y: 215, w: 820 }, { at: 1100, x: 150, y: 90, w: 1130 }, { at: 2200, x: 745, y: 215, w: 535 }]
    },
    {
        footage: 'result', from: 5000, to: 11076, speed: 2.0, hold: 500,
        caption: 'Rebuild published results',
        note: 'Wunderling et al. (2021): at 1.6 °C of warming, Greenland tips',
        crops: [{ at: 5000, x: 140, y: 92, w: 1135 }]
    },
    {
        footage: 'live', from: 5200, to: 16882, speed: 3.4,
        caption: 'Change it while it runs',
        note: 'A setpoint moved by hand mid-run, and the joint follows',
        crops: [{ at: 5200, x: 56, y: 92, w: 1214 }]
    },
    {
        footage: 'fork', from: 16884, to: 26219, speed: 3.0, hold: 400,
        caption: 'Fork a run and compare the branches',
        note: 'The same run, with a different setpoint from 15 s',
        crops: [{ at: 16884, x: 56, y: 92, w: 1214 }, { at: 23000, x: 56, y: 92, w: 1214 }, { at: 25000, x: 635, y: 195, w: 640 }]
    },
    {
        footage: 'fit', from: 4900, to: 9490, speed: 1.5, hold: 300,
        caption: 'Fit parameters to measured data',
        note: 'Both unknowns of a heated tank, from eight hours of readings',
        crops: [{ at: 4900, x: 380, y: 92, w: 890 }, { at: 6400, x: 380, y: 92, w: 890 }, { at: 8200, x: 820, y: 412, w: 460 }]
    },
    {
        footage: 'causal', from: 900, to: 10354, speed: 2.6,
        caption: 'Let the data propose the structure',
        note: 'Causal inference on a CSV, reviewed before anything is added',
        crops: [{ at: 900, x: 380, y: 92, w: 890 }, { at: 2944, x: 380, y: 92, w: 890 }, { at: 4200, x: 380, y: 285, w: 890 }, { at: 5687, x: 380, y: 285, w: 890 }, { at: 6600, x: 300, y: 190, w: 820 }]
    },
    {
        footage: 'export', from: 600, to: 5466, speed: 1.8, hold: 300,
        caption: 'Export C++, Python or an FMU',
        note: 'Standalone code, or FMI 2.0 and 3.0 Co-Simulation',
        crops: [{ at: 600, x: 200, y: 150, w: 880 }]
    },
    {
        card: 'checks', duration: 2600,
        caption: 'Checked, not just claimed',
        note: 'Every number, plot and the raw data are published',
        columns: [
            ['584 / 584', 'accuracy checks pass,', 'on every release'],
            ['226', 'of them against references', 'published by others'],
            ['SciPy · Julia', 'timed against, at', 'matched accuracy']
        ]
    },
    {
        card: 'end', duration: 3200,
        caption: '',
        note: '',
        tagline: 'Dynamical systems as graphs, on a native C++ engine',
        platforms: 'Free and open source · macOS, Windows, Linux and in your browser'
    }
];

// The words of each scene a translation gives, by the scene's footage or card: { caption, note } and, for the cards, columns
// (each [figure, line, line]), tagline and platforms.
export const tourWords = (scene) => ({ caption: scene.caption, note: scene.note, ...(scene.columns ? { columns: scene.columns } : {}), ...(scene.tagline ? { tagline: scene.tagline, platforms: scene.platforms } : {}) });
export const sceneName = (scene) => scene.footage ?? scene.card;
const english = structuredClone(Object.fromEntries(scenes.map((scene) => [sceneName(scene), tourWords(scene)])));
export const englishTour = () => english;
for (const scene of scenes) Object.assign(scene, translated[sceneName(scene)] ?? {});

async function loadFootage(scene) {
    const { frames } = JSON.parse(await readFile(join(framesFolder, scene.footage, 'frames.json'), 'utf8'));
    return frames.filter((frame) => frame.file).map((frame) => ({ t: frame.t, url: `/frames/${scene.footage}/${frame.file}` }));
}

// Every output frame: which scene and when in it, and the next scene with its share while they crossfade.
function timeline(durations) {
    const starts = [];
    let total = 0;
    durations.forEach((duration, index) => {
        starts.push(total);
        total += duration - (index < durations.length - 1 ? FADE : 0);
    });
    const frames = [];
    for (let frame = 0; frame < Math.round(total * FPS); frame += 1) {
        const time = frame / FPS;
        let index = starts.findLastIndex((start) => start <= time);
        const local = time - starts[index];
        const next = index + 1 < durations.length && time >= starts[index + 1] ? index + 1 : null;
        const entry = { a: { scene: index, t: local } };
        if (next !== null) {
            entry.b = { scene: next, t: time - starts[next] };
            entry.mix = Math.min(1, (time - starts[next]) / FADE);
        }
        // Progress through the whole tour, by scene, for the bar along the bottom.
        entry.progress = { scene: next ?? index, of: durations.length };
        frames.push(entry);
    }
    // The last scene's end fades into the first one's start, so the loop has no jump.
    const loopFrames = Math.round(FADE * FPS);
    for (let index = 0; index < loopFrames; index += 1) {
        const entry = frames[frames.length - loopFrames + index];
        entry.b = { scene: 0, t: index / FPS };
        entry.mix = (index + 1) / (loopFrames + 1);
    }
    return { frames, total };
}

const page = String.raw`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#081018}</style></head><body>
<canvas id="out" width="${WIDTH * SCALE}" height="${HEIGHT * SCALE}"></canvas>
<script>
const W = ${WIDTH}, H = ${HEIGHT}, S = ${SCALE}, BOX = ${JSON.stringify(BOX)};
const ASPECT = BOX.width / BOX.height;
const FONT = '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif';
const TEAL = '#5fd3bc';
const images = new Map();
function image(url) {
    if (!images.has(url)) {
        images.set(url, new Promise((done, fail) => { const element = new Image(); element.onload = () => done(element); element.onerror = fail; element.src = url; }));
        if (images.size > 40) images.delete(images.keys().next().value);
    }
    return images.get(url);
}
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
function cropAt(crops, at) {
    if (at <= crops[0].at) return crops[0];
    for (let index = 1; index < crops.length; index += 1) {
        const from = crops[index - 1], to = crops[index];
        if (at <= to.at) {
            const k = ease((at - from.at) / (to.at - from.at));
            return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, w: from.w + (to.w - from.w) * k };
        }
    }
    return crops.at(-1);
}
function background(ctx) {
    ctx.fillStyle = '#081018';
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(120, -40, 10, 120, -40, 620);
    glow.addColorStop(0, 'rgba(95, 211, 188, 0.16)');
    glow.addColorStop(1, 'rgba(95, 211, 188, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
}
// The largest font up to \`size\` at which every line fits in \`width\`: a caption longer in another language is set smaller, not cut.
function fitFont(ctx, weight, size, lines, width) {
    let px = size;
    for (;;) {
        ctx.font = weight + ' ' + px + 'px ' + FONT;
        if (px <= size * 0.6 || lines.every((line) => ctx.measureText(line ?? '').width <= width)) return;
        px -= 0.5;
    }
}
function header(ctx, scene) {
    ctx.textBaseline = 'alphabetic';
    // The caption's room: the box's width, less the logo and name at the top right.
    if (scene.caption) {
        ctx.fillStyle = '#f2f7f8';
        fitFont(ctx, 650, 30, [scene.caption], BOX.width - 130);
        ctx.fillText(scene.caption, BOX.x + 2, 56);
    }
    if (scene.note) {
        ctx.fillStyle = '#8ea3b0';
        fitFont(ctx, 400, 16, [scene.note], BOX.width - 4);
        ctx.fillText(scene.note, BOX.x + 2, 84);
    }
}
function frameBox(ctx, draw) {
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = '#0b141c';
    ctx.beginPath(); ctx.roundRect(BOX.x, BOX.y, BOX.width, BOX.height, 14); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.roundRect(BOX.x, BOX.y, BOX.width, BOX.height, 14); ctx.clip();
    draw();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(BOX.x + 0.5, BOX.y + 0.5, BOX.width - 1, BOX.height - 1, 14); ctx.stroke();
}
let logo = null;
async function card(ctx, scene) {
    if (scene.card === 'checks') {
        frameBox(ctx, () => {
            ctx.fillStyle = '#0d1822';
            ctx.fillRect(BOX.x, BOX.y, BOX.width, BOX.height);
            const columns = scene.columns;
            columns.forEach(([big, line1, line2], index) => {
                const centre = BOX.x + BOX.width * (index + 0.5) / 3;
                ctx.textAlign = 'center';
                ctx.fillStyle = TEAL;
                ctx.font = '700 ' + (big.length > 9 ? 34 : 44) + 'px ' + FONT;
                ctx.fillText(big, centre, BOX.y + 200);
                ctx.fillStyle = '#c9d6dc';
                fitFont(ctx, 400, 17, [line1, line2], BOX.width / 3 - 24);
                ctx.fillText(line1, centre, BOX.y + 240);
                ctx.fillText(line2, centre, BOX.y + 264);
                if (index) {
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
                    ctx.beginPath(); ctx.moveTo(BOX.x + BOX.width * index / 3, BOX.y + 120); ctx.lineTo(BOX.x + BOX.width * index / 3, BOX.y + 320); ctx.stroke();
                }
            });
            ctx.textAlign = 'left';
        });
    } else if (scene.card === 'end') {
        logo ??= await image('/logo.svg');
        const size = 112;
        ctx.drawImage(logo, W / 2 - size / 2, 120, size, size);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f2f7f8';
        ctx.font = '700 50px ' + FONT;
        ctx.fillText('Konjugate', W / 2, 300);
        ctx.fillStyle = '#c9d6dc';
        fitFont(ctx, 400, 20, [scene.tagline], W - 80);
        ctx.fillText(scene.tagline, W / 2, 340);
        ctx.fillStyle = '#8ea3b0';
        fitFont(ctx, 400, 17, [scene.platforms], W - 80);
        ctx.fillText(scene.platforms, W / 2, 372);
        ctx.fillStyle = TEAL;
        ctx.font = '600 24px ' + FONT;
        ctx.fillText('web.konjugate.com', W / 2, 440);
        ctx.textAlign = 'left';
    }
}
async function sceneFrame(scene, t) {
    const canvas = new OffscreenCanvas(W * S, H * S);
    const ctx = canvas.getContext('2d');
    ctx.scale(S, S);
    background(ctx);
    header(ctx, scene);
    if (scene.card) {
        await card(ctx, scene);
        return canvas;
    }
    const at = Math.min(scene.from + t * 1000 * scene.speed, scene.to);
    let frame = scene.frames[0];
    for (const candidate of scene.frames) { if (candidate.t <= at) frame = candidate; else break; }
    const source = await image(frame.url);
    const crop = cropAt(scene.crops, at);
    const height = crop.w / ASPECT;
    // Frames are the window at twice its CSS size.
    const k = source.naturalWidth / 1280;
    frameBox(ctx, () => ctx.drawImage(source, crop.x * k, crop.y * k, crop.w * k, height * k, BOX.x, BOX.y, BOX.width, BOX.height));
    return canvas;
}
function brand(ctx) {
    ctx.globalAlpha = 0.9;
    if (logo) ctx.drawImage(logo, W - 40 - 20, 36, 20, 20);
    ctx.fillStyle = '#8ea3b0';
    ctx.font = '600 14px ' + FONT;
    ctx.textAlign = 'right';
    ctx.fillText('Konjugate', W - 40 - 28, 51);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
}
function progress(ctx, { scene, of }) {
    const gap = 6, y = 578, width = (BOX.width - gap * (of - 1)) / of;
    for (let index = 0; index < of; index += 1) {
        ctx.fillStyle = index <= scene ? TEAL : 'rgba(255, 255, 255, 0.12)';
        ctx.globalAlpha = index === scene ? 1 : index < scene ? 0.45 : 1;
        ctx.beginPath(); ctx.roundRect(BOX.x + index * (width + gap), y, width, 4, 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
}
window.render = async (scenes, entry) => {
    logo ??= await image('/logo.svg');
    const out = document.getElementById('out');
    const ctx = out.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(await sceneFrame(scenes[entry.a.scene], entry.a.t), 0, 0);
    if (entry.b) {
        ctx.globalAlpha = entry.mix;
        ctx.drawImage(await sceneFrame(scenes[entry.b.scene], entry.b.t), 0, 0);
        ctx.globalAlpha = 1;
    }
    ctx.scale(S, S);
    const last = scenes.length - 1;
    if (entry.a.scene !== last || entry.b) brand(ctx);
    progress(ctx, entry.progress);
    const blob = await out.convertToBlob?.() ?? await new Promise((done) => out.toBlob(done, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return btoa(text);
};
</script></body></html>`;

async function main() {
    for (const scene of scenes) {
        if (scene.footage) {
            scene.frames = await loadFootage(scene);
            scene.duration = (scene.to - scene.from) / scene.speed + (scene.hold ?? 0);
        } else {
            scene.duration = scene.duration ?? 2500;
        }
    }
    const { frames, total } = timeline(scenes.map((scene) => scene.duration / 1000));
    console.log(`${scenes.length} scenes, ${total.toFixed(1)} s, ${frames.length} frames at ${FPS} fps.`);

    await rm(workFolder, { recursive: true, force: true });
    await mkdir(workFolder, { recursive: true });
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ ...(process.env.KONJUGATE_CHROMIUM_PATH ? { executablePath: process.env.KONJUGATE_CHROMIUM_PATH } : {}) });
    try {
        const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
        const tab = await context.newPage();
        // One made-up origin serves the page, the footage and the logo, so the canvas may read what it drew.
        await tab.route('http://tour.local/**', async (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path === '/') return route.fulfill({ contentType: 'text/html', body: page });
            if (path === '/logo.svg') return route.fulfill({ contentType: 'image/svg+xml', body: await readFile(resolve('assets/icon.svg')) });
            if (path.startsWith('/frames/')) return route.fulfill({ contentType: 'image/jpeg', body: await readFile(join(framesFolder, path.slice('/frames/'.length))) });
            return route.fulfill({ status: 404 });
        });
        await tab.goto('http://tour.local/');
        const plain = scenes.map(({ frames: footage, ...rest }) => ({ ...rest, frames: footage }));
        for (const [index, entry] of frames.entries()) {
            const png = await tab.evaluate(([all, one]) => window.render(all, one), [plain, entry]);
            await writeFile(join(workFolder, `${String(index).padStart(5, '0')}.png`), Buffer.from(png, 'base64'));
            if (index % 60 === 0) console.log(`  frame ${index} of ${frames.length}`);
        }
        // The still for reduced motion: the result scene, its plot drawn.
        const stillScene = scenes.findIndex((scene) => scene.footage === 'result');
        const still = await tab.evaluate(([all, one]) => window.render(all, one), [plain, { a: { scene: stillScene, t: scenes[stillScene].duration / 1000 - 0.1 }, progress: { scene: stillScene, of: scenes.length } }]);
        await mkdir(outputFolder, { recursive: true });
        await writeFile(join(workFolder, 'still.png'), Buffer.from(still, 'base64'));
        await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(workFolder, 'still.png'), '-vf', `scale=${WIDTH}:-1:flags=lanczos`, join(outputFolder, `${outputName}.png`)]);
    } finally {
        await browser.close();
    }
    // Scaled with Lanczos, then encoded lossy with sharp RGB to YUV conversion (thin text and plot lines keep their colour); each frame
    // lasts until the next one's instant, so the durations, whole milliseconds, add up to the timeline's.
    const scaled = join(workFolder, 'scaled');
    await mkdir(scaled, { recursive: true });
    await run('ffmpeg', ['-loglevel', 'error', '-y', '-i', join(workFolder, '%05d.png'), '-vf', `scale=${process.env.KONJUGATE_TOUR_WIDTH ?? WIDTH}:-1:flags=lanczos`, '-start_number', '0', join(scaled, '%05d.png')]);
    const webp = join(outputFolder, `${outputName}.webp`);
    const instant = (index) => Math.round((index * 1000) / FPS);
    const frameArguments = frames.flatMap((_, index) => ['-d', String(instant(index + 1) - instant(index)), join(scaled, `${String(index).padStart(5, '0')}.png`)]);
    await run(img2webp, ['-loop', '0', '-min_size', '-sharp_yuv', '-lossy', '-q', QUALITY, '-m', '6', ...frameArguments, '-o', webp], { maxBuffer: 64 * 1024 * 1024 });
    console.log(`Wrote ${webp} and ${outputName}.png.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
    console.error(error);
    process.exit(1);
});
