/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Open this example" links (docs/proposals/openExampleLinks.md): https://web.konjugate.com/open?example=papers/braessPowerGrid on the
// web, konjugate://open?example=… for the desktop app. A link names a bundled example and nothing else: no path, no file, no address.
// Used by the web edition's page, its build (scripts/buildWebShell.mjs), scripts/exampleLink.mjs and, on the desktop, src/main.mjs, so
// it has no DOM and no Node.

// Collections: examples kept together in a folder of their own under examples/ (examples/papers/, models rebuilt from published
// papers), listed with the others under the id "<collection>/<name>.kjt"; the explorer finds them by their categories (manifest topics).
// Only these folders: the others under examples/ (dataSources/, pidController/, fmi/, ...) hold what tutorials and tests use, not examples.
export const exampleCollections = ['papers'];

export const EXAMPLE_LINK_PAGE = 'https://web.konjugate.com/open';
export const EXAMPLE_LINK_SCHEME = 'konjugate';
// Whether the web edition offers the desktop app beside a linked example: from the release whose app first opens konjugate:// links,
// which is the release this web edition is published with (release.yml deploys it on the same tag).
export const APP_LINKS_AVAILABLE = true;
// What this browser chose about links: 'app' when the person asked for them to open in the desktop app from now on (the /open page then
// tries the app first, and offers the browser instead).
export const OPEN_LINKS_IN_KEY = 'konjugate.openLinksIn';

// The pattern an example's value in a link must match, as source text too, for the /open page (scripts/webEditionMetadata.mjs).
export const exampleLinkPatternSource = `^(?:(?:${exampleCollections.join('|')})/)?[a-z][A-Za-z0-9]{0,63}$`;
const linkPattern = new RegExp(exampleLinkPatternSource);

// The example file id ("papers/braessPowerGrid.kjt") a link's value names, or null when it is not one a link may name: the value as the
// address gives it (decoded once, by URLSearchParams), never decoded again, so "%2e%2e" stays text the pattern refuses.
export function exampleFileFromLinkValue(value) {
    return typeof value === 'string' && linkPattern.test(value) ? `${value}.kjt` : null;
}

// What an address's query says about an example: null when it names none, else { value, fileId } with fileId null when the value is not
// one a link may name (two example parameters included: refused, not resolved).
export function exampleLinkFromSearch(search) {
    const values = new URLSearchParams(search).getAll('example');
    if (!values.length) return null;
    return { value: values[0], fileId: values.length === 1 ? exampleFileFromLinkValue(values[0]) : null };
}

// A link's file id resolved against the bundled examples: `examples` are the catalog's entries ({ id, formerIds? }), add-on examples
// left out by the caller. An example renamed since a link was published is found by its former id. Null when none is.
export function resolveLinkedExample(fileId, examples) {
    if (!fileId) return null;
    const stem = fileId.replace(/\.kjt$/, '');
    return examples.find((example) => example.id === fileId)
        ?? examples.find((example) => (example.formerIds ?? []).includes(stem))
        ?? null;
}

// The value a link carries for a bundled example id ("papers/braessPowerGrid.kjt" → "papers/braessPowerGrid"), or null when the id is
// not one a link can name.
export function linkValueForExample(id) {
    const value = String(id ?? '').replace(/\.kjt$/, '');
    return exampleFileFromLinkValue(value) ? value : null;
}

// The https link to share: the slash in a collection's id is left as it is (it needs no escaping in a query, and reads better).
export function exampleLinkUrl(id, { language = null } = {}) {
    const value = linkValueForExample(id);
    if (!value) throw new Error(`"${id}" is not an example a link can name.`); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    return `${EXAMPLE_LINK_PAGE}?example=${value}${language ? `&lang=${encodeURIComponent(language)}` : ''}`;
}

// The same example for the desktop app.
export function exampleAppLinkUrl(id) {
    const value = linkValueForExample(id);
    if (!value) throw new Error(`"${id}" is not an example a link can name.`); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    return `${EXAMPLE_LINK_SCHEME}://open?example=${value}`;
}

// The website's language code for an app language: the website writes Simplified Chinese as zh-CN.
const websiteLanguages = { de: 'de', 'zh-Hans': 'zh-CN', ja: 'ja', es: 'es', 'pt-BR': 'pt-BR', fr: 'fr', ko: 'ko', it: 'it' };
// Where Get Konjugate goes: the website's download section, in the page's language where the website has it (English otherwise, a
// pseudo-locale included).
export function downloadPageUrl(language) {
    const code = websiteLanguages[language];
    return !code ?'https://www.konjugate.com/#download' : `https://www.konjugate.com/?hl=${encodeURIComponent(code)}#download`;
}

// What a konjugate:// address asks of the desktop app: null when it is not one; else { action, value, fileId }. The one action is
// "open" (konjugate://open?example=…, with or without the slash Windows and some browsers add, the host in any case); for anything else
// action is null, and the app only comes to the front. fileId is null when there is no example or it is not one a link may name.
export function parseAppLink(text) {
    if (typeof text !== 'string' || !text.toLowerCase().startsWith(`${EXAMPLE_LINK_SCHEME}:`)) return null;
    let url;
    try { url = new URL(text); } catch { return { action: null, value: null, fileId: null }; }
    const open = url.hostname.toLowerCase() === 'open' && (url.pathname === '' || url.pathname === '/');
    const link = open ? exampleLinkFromSearch(url.search) : null;
    return { action: open ? 'open' : null, value: link?.value ?? null, fileId: link?.fileId ?? null };
}
