// Copyright © 2026 Zenin Easa Panthakkalakath

// Search and link-preview metadata for the web edition (scripts/buildWebShell.mjs). The root page of a static host
// redirects client-side to renderer/index.html (see the comment in buildWebShell.mjs), and that page is a canvas
// application, so a crawler otherwise sees a bare title and nothing else -- which is exactly what search results showed
// ("We cannot provide a description for this page right now"). Everything here is plain static HTML a crawler reads
// without running the app. Pure functions of their arguments so tests/webEditionMetadata.test.mjs can check them.

// The title leads with the product name and carries the phrase people search for ("graph simulation", plus "in your browser"
// for the intent this page serves). The name alone is no help: "Konjugate" is also the German word for "conjugate", so a search
// for it mostly returns verb-conjugation sites. The description holds the second phrase, "dynamic systems modeling" (US spelling,
// which is how it is searched). Keep the title to 60 characters and the description to 160 or search results cut them off.
export const WEB_EDITION_TITLE = 'Konjugate Web Edition: graph simulation in your browser';
export const WEB_EDITION_DESCRIPTION = 'Try Konjugate, open-source graph simulation software, in your browser. Model dynamic systems as components and relationships and explore results over time.';
export const WEB_EDITION_IMAGE_ALT = 'The Konjugate Web Edition showing a dynamic system modeled as a graph of components and relationships';
export const WEB_EDITION_SITE_URL = 'https://konjugate.com/';
export const WEB_EDITION_REPO_URL = 'https://github.com/zenineasa/Konjugate';
export const WEB_EDITION_DOWNLOAD_URL = 'https://github.com/zenineasa/Konjugate/releases/latest';
// The browser-tab icon, copied from assets/icons/favicon.ico to the root of the build (where browsers look for it by default).
export const WEB_EDITION_FAVICON = 'favicon.ico';
// The screenshot the README already uses, copied into the build as assets/social-preview.png.
export const WEB_EDITION_IMAGE = { path: 'assets/social-preview.png', width: 1920, height: 1080 };

// What the installed app is called, the colour behind it while it starts and the bar above it, and where it opens. The manifest sits at
// the root of the site and the app is one folder down, so start_url and scope are relative to the manifest. The icons are the desktop
// app's own, served from the site (the page's Content-Security-Policy allows images only from its own origin).
export const WEB_EDITION_MANIFEST = 'manifest.webmanifest';
export const WEB_EDITION_THEME_COLOR = '#081018';

export function webEditionManifest({ target = 'renderer/index.html' } = {}) {
    return {
        id: target,
        name: 'Konjugate Web Edition',
        short_name: 'Konjugate',
        description: WEB_EDITION_DESCRIPTION,
        start_url: target,
        scope: './',
        display: 'standalone',
        orientation: 'any',
        background_color: WEB_EDITION_THEME_COLOR,
        theme_color: WEB_EDITION_THEME_COLOR,
        icons: [
            { src: 'assets/icons/png/256.png', sizes: '256x256', type: 'image/png', purpose: 'any' },
            { src: 'assets/icons/png/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }
        ]
    };
}

const escapeHtml = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// JSON for an inline <script type="application/ld+json">: the characters that could end the script or the markup around it are
// written as \u escapes, which a JSON parser reads back as the same characters.
const jsonForScript = (value) => JSON.stringify(value)
    .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');

// Structured data (schema.org) that tells a search engine this is a free, open-source application that runs in the browser,
// rather than leaving it to guess from a canvas page. The page's Content-Security-Policy does not block it: it is a data block,
// not executable script.
export function webEditionStructuredData({ url }) {
    const imageUrl = new URL(WEB_EDITION_IMAGE.path, url).href;
    return jsonForScript({
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: 'Konjugate Web Edition',
        alternateName: 'Konjugate',
        url,
        description: WEB_EDITION_DESCRIPTION,
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'Graph simulation and dynamic systems modeling',
        operatingSystem: 'Any (modern web browser)',
        browserRequirements: 'Requires JavaScript and WebAssembly',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        license: 'https://www.mozilla.org/MPL/2.0/',
        image: imageUrl,
        screenshot: imageUrl,
        creator: { '@type': 'Person', name: 'Zenin Easa Panthakkalakath' },
        sameAs: [WEB_EDITION_SITE_URL, WEB_EDITION_REPO_URL]
    });
}

// The desktop page's own <title>, which the web edition's head replaces: matched whatever its attributes (it is marked
// translate="no", the name being the same in every language).
export const RENDERER_TITLE_PATTERN = /<title(?:\s[^>]*)?>Konjugate<\/title>/;

// `url` is the public address of the root page (it ends with a slash). The same tags go on the app page and on the root
// redirect page, so whichever one a crawler or link-preview bot reads carries them, and both name the root as canonical.
// `assetPrefix` is the path from the page being written to the root of the site ('' for the root page, '../' for the app page),
// which is how the icon links reach the files at the root and under assets/. The icons are served from the site itself: the page's
// Content-Security-Policy allows images only from its own origin, so an icon on another site would be blocked, and browsers
// ask for /favicon.ico at the root when a page declares nothing, which a static host answers with a 404.
export function webEditionHead({ url, indent = '    ', assetPrefix = '' }) {
    const imageUrl = new URL(WEB_EDITION_IMAGE.path, url).href;
    const tags = [
        `<title>${escapeHtml(WEB_EDITION_TITLE)}</title>`,
        `<link rel="icon" href="${assetPrefix}${WEB_EDITION_FAVICON}" sizes="any">`,
        `<link rel="icon" type="image/png" sizes="32x32" href="${assetPrefix}assets/icons/favicon32.png">`,
        `<link rel="icon" type="image/png" sizes="16x16" href="${assetPrefix}assets/icons/favicon16.png">`,
        `<link rel="apple-touch-icon" href="${assetPrefix}assets/icons/appleTouchIcon.png">`,
        `<link rel="manifest" href="${assetPrefix}${WEB_EDITION_MANIFEST}">`,
        `<meta name="theme-color" content="${WEB_EDITION_THEME_COLOR}">`,
        // Safari's own spelling of the same thing, which it reads rather than the manifest when a page is added to the home screen.
        '<meta name="mobile-web-app-capable" content="yes">',
        '<meta name="apple-mobile-web-app-capable" content="yes">',
        '<meta name="apple-mobile-web-app-title" content="Konjugate">',
        '<meta name="apple-mobile-web-app-status-bar-style" content="black">',
        `<meta name="description" content="${escapeHtml(WEB_EDITION_DESCRIPTION)}">`,
        // Index and follow, and allow the large preview image and full snippets the tags below are written for.
        '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">',
        `<link rel="canonical" href="${escapeHtml(url)}">`,
        '<meta property="og:type" content="website">',
        '<meta property="og:site_name" content="Konjugate">',
        '<meta property="og:locale" content="en_US">',
        `<meta property="og:title" content="${escapeHtml(WEB_EDITION_TITLE)}">`,
        `<meta property="og:description" content="${escapeHtml(WEB_EDITION_DESCRIPTION)}">`,
        `<meta property="og:url" content="${escapeHtml(url)}">`,
        `<meta property="og:image" content="${escapeHtml(imageUrl)}">`,
        `<meta property="og:image:width" content="${WEB_EDITION_IMAGE.width}">`,
        `<meta property="og:image:height" content="${WEB_EDITION_IMAGE.height}">`,
        '<meta property="og:image:type" content="image/png">',
        `<meta property="og:image:alt" content="${escapeHtml(WEB_EDITION_IMAGE_ALT)}">`,
        '<meta name="twitter:card" content="summary_large_image">',
        `<meta name="twitter:title" content="${escapeHtml(WEB_EDITION_TITLE)}">`,
        `<meta name="twitter:description" content="${escapeHtml(WEB_EDITION_DESCRIPTION)}">`,
        `<meta name="twitter:image" content="${escapeHtml(imageUrl)}">`,
        `<meta name="twitter:image:alt" content="${escapeHtml(WEB_EDITION_IMAGE_ALT)}">`,
        `<script type="application/ld+json">${webEditionStructuredData({ url })}</script>`
    ];
    return tags.join(`\n${indent}`);
}

// The text a crawler can read without running the application, written as the page's visible fallback. It says what the thing
// is and how it works in plain words, and names the limits honestly: this is a preview, and the desktop app has the full feature set.
function webEditionSummary(indent) {
    return [
        `<p>${escapeHtml(WEB_EDITION_DESCRIPTION)}</p>`,
        '<h2>How it works</h2>',
        '<ul>',
        '    <li>Components hold state, such as a temperature or a stock level.</li>',
        '    <li>Relationships are equations that define how one component affects another.</li>',
        '    <li>Run the simulation to see how every state changes over time.</li>',
        '</ul>',
        '<p>This browser edition is a lightweight preview. The desktop app for macOS, Windows and Linux has the full feature set: ' +
        `<a href="${WEB_EDITION_DOWNLOAD_URL}">download the desktop app</a>, read more at <a href="${WEB_EDITION_SITE_URL}">konjugate.com</a> ` +
        `or browse the <a href="${WEB_EDITION_REPO_URL}">source code on GitHub</a>.</p>`
    ].join(`\n${indent}`);
}

// Shown only when scripts are off, and read by crawlers that do not run the application.
export function webEditionNoscript() {
    return '<noscript>\n' +
        '        <h1>Konjugate Web Edition</h1>\n' +
        `        ${webEditionSummary('        ')}\n` +
        '        <p>The web edition needs JavaScript and WebAssembly.</p>\n' +
        '    </noscript>';
}

// The page at the root of the static host: sends people straight to the application, and gives anything that does not
// follow the redirect the same metadata, the same summary and a plain link. The address's query and fragment go along, so
// ?lang=de (docs/translating.md) works from the root too.
export function webEditionRootPage({ url, target = 'renderer/index.html' }) {
    return '<!doctype html>\n' +
        '<html lang="en"><head><meta charset="utf-8">\n' +
        `<meta http-equiv="refresh" content="0; url=${target}">\n` +
        `<script>location.replace('${target}' + location.search + location.hash);</script>\n` +
        `${webEditionHead({ url, indent: '' })}\n` +
        '</head><body>\n' +
        '<h1>Konjugate Web Edition</h1>\n' +
        `${webEditionSummary('')}\n` +
        `<p><a href="${target}">Open the web edition</a></p>\n` +
        '</body></html>\n';
}

// The page an "Open this example" link goes to (docs/proposals/openExampleLinks.md): https://web.konjugate.com/open?example=<id>. It
// sends the browser on to the application with the same query, which opens the example (src/renderer/renderer.mjs openLinkedExample).
// Written twice, as open.html and open/index.html (`target` then one folder up), so /open and /open/ both arrive. Not to be indexed:
// it is only a way in. A meta refresh could not carry the query, so the forwarding is the script's; without scripts the web edition
// cannot run either, and the page says so with the two ways on.
//
// When this browser chose to open links in the desktop app (the bar's "Always open links in the app", kept under `choiceKey`), the page
// tries konjugate://open?example=… first and stays, saying so, with the browser and the download a click away. Its words are the
// catalogs' web.openPage.* (`messages`, by language code; English for any missing), in the language the application would pick:
// ?lang=, else the one picked in this browser (`languageKey`), else the browser's own.
export function webEditionOpenPage({
    target = 'renderer/index.html', downloadUrl = 'https://www.konjugate.com/#download', messages = {}, pattern = '^$',
    choiceKey = 'konjugate.openLinksIn', languageKey = 'konjugate.language'
} = {}) {
    const script = `(() => {
    const target = ${JSON.stringify(target)};
    const go = () => location.replace(target + location.search + location.hash);
    const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
    const query = new URLSearchParams(location.search);
    const value = query.get('example');
    if (stored(${JSON.stringify(choiceKey)}) !== 'app' || query.getAll('example').length !== 1 || !new RegExp(${JSON.stringify(pattern)}).test(value)) { go(); return; }
    const messages = ${JSON.stringify(messages).replace(/</g, '\\u003c')};
    const codes = Object.keys(messages);
    const match = (wanted) => {
        if (!wanted) return null;
        const lower = String(wanted).toLowerCase();
        return codes.find((code) => code.toLowerCase() === lower) ?? codes.find((code) => code.split('-')[0].toLowerCase() === lower.split('-')[0]) ?? null;
    };
    const language = match(query.get('lang')) ?? match(stored(${JSON.stringify(languageKey)})) ?? (navigator.languages ?? [navigator.language]).map(match).find(Boolean) ?? 'en';
    const words = { ...messages.en, ...messages[language] };
    const show = () => {
        document.documentElement.lang = language;
        for (const element of document.querySelectorAll('[data-words]')) element.textContent = words[element.dataset.words];
        document.getElementById('appChoice').hidden = false;
        document.getElementById('here').addEventListener('click', (event) => {
            event.preventDefault();
            if (document.getElementById('fromNowOn').checked) { try { localStorage.removeItem(${JSON.stringify(choiceKey)}); } catch {} }
            go();
        });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
    location.href = 'konjugate://open?example=' + value;
})();`;
    return '<!doctype html>\n' +
        '<html lang="en"><head><meta charset="utf-8">\n' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
        '<meta name="robots" content="noindex, follow">\n' +
        '<title>Open an example · Konjugate</title>\n' +
        '<style>body { margin: 0; padding: 48px 24px; color: #d8e5ea; background: #08111f; font: 15px/1.5 system-ui, sans-serif; text-align: center; } ' +
        'a { color: #74ddd3; } h1 { font-size: 20px; font-weight: 600; } label { color: #b9c9cf; font-size: 13px; }</style>\n' +
        `<script>${script}</script>\n` +
        '</head><body>\n' +
        '<div id="appChoice" hidden>\n' +
        '<h1 data-words="web.openPage.opening"></h1>\n' +
        `<p><a id="here" href="${escapeHtml(target)}" data-words="web.openPage.here"></a> <label><input id="fromNowOn" type="checkbox"> <span data-words="web.openPage.fromNowOn"></span></label></p>\n` +
        `<p><a href="${escapeHtml(downloadUrl)}" data-words="web.openPage.get"></a></p>\n` +
        '</div>\n' +
        '<noscript><h1>Open an example in Konjugate</h1><p>The web edition needs JavaScript and WebAssembly.</p>\n' +
        `<p><a href="${escapeHtml(target)}">Open the web edition</a> · <a href="${escapeHtml(downloadUrl)}">Get the free desktop app</a></p></noscript>\n` +
        '</body></html>\n';
}
