/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Finding the pages of the person's documents a request needs (docs/proposals/assistantDocuments.md, "Finding the pages"): a search of
// their text, in memory, by the request's words, the names and units of the model's quantities and the part numbers the request
// gives; no embeddings and no index on disk. A document the request names (by its file name or a word of its title) is searched
// first, and when it names one only that one is searched; pages are sent whole, best first, within a budget of characters, so a
// request costs what the budget allows however long the manual is.
//
// documentPages({ documents, texts, request, quantities, budget, pictures }) → [{ document, page, text }], `documents` the linked
// documents ({ id, name, firstLines }), `texts` a Map of id → { pages }, `quantities` words of the model (its states' and parameters'
// names and units). pagesAskedFor(...) gives the pages asked for by number, as the model's second round asks.
//
// A page with no text (a scan, a drawing, a photo of a nameplate: stage 2) cannot be searched. It goes as a picture,
// { document, page, picture: true }, when its document is named, when the model asks for it by number, or, when nothing is named and
// no page matches, for a document that is all pictures; at most `pictures` of them. With `pictures` 0 (a model that does not read
// pictures) such a page is { document, page, skipped: true } instead, so the person is told it was not read.

export const documentPageBudget = Object.freeze({ hosted: 40_000, local: 8_000 });
// Pictures sent with one request: each costs a model about as much as a page or two of text.
export const documentPictureBudget = Object.freeze({ hosted: 6, local: 2 });

// Words a page is not chosen for.
const stopWords = new Set(('the a an and or of to in on at for from with by as is are be it its this that these those take use set put make give get '
    + 'what which how much many value values parameter parameters please from into using datasheet document documents drawing paper manual report page pages '
    + 'model node nodes relationship state states new add change update').split(' '));

const wordsOf = (text) => String(text ?? '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}³²µ°/.-]+/u)
    .map((word) => word.replace(/^[.\-/]+|[.\-/]+$/g, '')).filter(Boolean);
// A part number or a model designation: letters and digits together (CP-40, 6205-2RS, A320).
const partNumber = (word) => /\p{L}/u.test(word) && /\d/.test(word) && word.length >= 3;

// The documents a request names: by a word of its file name (without the extension), its title or the name of the folder it was found in
// (stage 3: "from the vendor package"), of four letters or more.
const folderWords = new Set(['docs', 'documents', 'documentation', 'manuals', 'datasheets', 'sheets', 'files', 'papers', 'reports', 'drawings', 'specs', 'vendor', 'vendors', 'downloads', 'library', 'resources', 'references', 'supplier', 'suppliers', 'pdfs']);
export function documentsNamed(documents, request) {
    const asked = new Set(wordsOf(request).filter((word) => word.length >= 4 && !stopWords.has(word)));
    const nameWords = (name) => wordsOf(String(name ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '));
    const named = documents.filter((document) => {
        // A folder named for what it holds ("docs", "manuals") names none of its documents: only its own words do ("cell-supplier").
        const own = [...nameWords(document.name), ...wordsOf((document.firstLines ?? [])[0]), ...nameWords(document.folderName).filter((word) => !folderWords.has(word))];
        return own.some((word) => word.length >= 4 && !stopWords.has(word) && asked.has(word));
    });
    return named;
}

// How much a word held by `count` of `pages` pages tells them apart: 1 for a word on one page of many, less for a common one, never 0 for
// one that is there (a single document of a few pages has every word on most of them, and is searched all the same).
function rarity(count, pages) {
    if (!count || pages <= 1) return 1;
    return Math.max(0.2, Math.log(1 + pages / count) / Math.log(1 + pages));
}

function pageScore(pageWords, terms) {
    let score = 0;
    for (const [term, weight] of terms) {
        const count = pageWords.get(term) ?? 0;
        if (count) score += weight * (1 + Math.log(count));
    }
    return score;
}

export function documentPages({ documents = [], texts = new Map(), request = '', quantities = [], budget = documentPageBudget.hosted, pictures = 0 } = {}) {
    const available = documents.filter((document) => texts.get(document.id)?.pages?.length);
    if (!available.length) return [];
    const named = documentsNamed(available, request);
    const searched = named.length ? named : available;
    const terms = new Map();
    for (const word of wordsOf(request)) if (word.length >= 3 && !stopWords.has(word)) terms.set(word, partNumber(word) ? 6 : 3);
    for (const word of quantities.flatMap(wordsOf)) if (word.length >= 3 && !stopWords.has(word) && !terms.has(word)) terms.set(word, 1);
    // Every document is searched when the request names none (stage 3): a word is weighted by how few of the pages searched hold it, so
    // a word every page has (a vendor's name across its whole package) chooses none, and a part number on one page chooses it.
    const read = [];
    for (const document of searched) {
        const record = texts.get(document.id);
        record.pages.forEach((text, index) => {
            if (isPicturePageOf(record, index + 1)) return;
            const pageWords = new Map();
            for (const word of wordsOf(text)) pageWords.set(word, (pageWords.get(word) ?? 0) + 1);
            read.push({ document: document.id, page: index + 1, text, pageWords });
        });
    }
    const holding = new Map();
    for (const term of terms.keys()) holding.set(term, read.filter((page) => page.pageWords.has(term)).length);
    const weighted = new Map([...terms].map(([term, weight]) => [term, weight * rarity(holding.get(term), read.length)]));
    const scored = read.map(({ pageWords, ...page }) => ({ ...page, score: pageScore(pageWords, weighted) }));
    // Pages that match, best first; with none, each named document's first page (a datasheet's summary is usually there).
    let chosen = scored.filter((page) => page.score > 0).sort((a, b) => b.score - a.score || a.page - b.page);
    if (!chosen.length) chosen = scored.filter((page) => page.page === 1 && (named.length ? named.some((document) => document.id === page.document) : searched.length === 1));
    // Pages without text: of the named documents; with nothing named and nothing matched, of the documents that are all pictures.
    const pictured = named.length ? named : chosen.length ? [] : available.filter((document) => texts.get(document.id).pages.every((text, index) => isPicturePageOf(texts.get(document.id), index + 1)));
    const picturePages = pictured.flatMap((document) => picturePagesOf(document.id, texts));
    return [...withinBudget(chosen, budget), ...picturesWithin(picturePages, pictures)];
}

// A page with fewer characters than this (spaces aside) is a page without text: a scan, a drawing, a page number at most (src/documentText.mjs).
const pictureTextThreshold = 16;
export const isPicturePage = (text) => String(text ?? '').replace(/\s+/g, '').length < pictureTextThreshold;
// Whether page `page` (from 1) of a document's text (`record`: { pages, kind? }) is a page without text. A document read as text (a
// spreadsheet, plain text, Word: stage 6) has none, however little a page holds: there is no picture of it to send.
const readAsText = new Set(['sheet', 'text', 'word']);
export const isPicturePageOf = (record, page) => !readAsText.has(record?.kind) && isPicturePage(record?.pages?.[page - 1]);
const picturePagesOf = (id, texts) => (texts.get(id)?.pages ?? []).flatMap((text, index) => (isPicturePageOf(texts.get(id), index + 1) ? [{ document: id, page: index + 1 }] : []));

// At most `pictures` pages as pictures; with none allowed, each as skipped (the model does not read pictures), so the person is told.
function picturesWithin(pages, pictures) {
    if (pictures <= 0) return pages.map((page) => ({ document: page.document, page: page.page, skipped: true }));
    return pages.slice(0, pictures).map((page) => ({ document: page.document, page: page.page, picture: true }));
}

// Pages whole, in the order given, while they fit; a page longer than the whole budget is cut to it, so one is always sent.
function withinBudget(pages, budget) {
    const sent = [];
    let used = 0;
    for (const page of pages) {
        const text = String(page.text ?? '');
        if (used + text.length > budget) {
            // The budget is then spent: nothing more goes with it.
            if (!sent.length) {
                sent.push({ document: page.document, page: page.page, text: text.slice(0, budget), cut: true });
                used = budget;
            }
            continue;
        }
        sent.push({ document: page.document, page: page.page, text });
        used += text.length;
    }
    return sent;
}

// The pages the model asked for by number ({ document, page }) and by what it is looking for ({ document?, lookingFor }), not already sent.
export function pagesAskedFor({ asked = [], documents = [], texts = new Map(), sent = [], quantities = [], budget = documentPageBudget.hosted, pictures = 0 } = {}) {
    const already = new Set(sent.filter((page) => !page.skipped).map((page) => `${page.document}:${page.page}`));
    const pages = [];
    const picturePages = [];
    for (const item of asked) {
        const documentList = item.document !== undefined ? documents.filter((document) => document.id === item.document) : documents;
        if (Number.isInteger(item.page)) {
            // Only of a document that may be sent: one kept to this computer and not allowed stays out, asked for by number or not.
            if (!documentList.length) continue;
            const text = texts.get(item.document)?.pages?.[item.page - 1];
            if (text === undefined) continue;
            if (isPicturePageOf(texts.get(item.document), item.page)) picturePages.push({ document: item.document, page: item.page });
            else pages.push({ document: item.document, page: item.page, text });
        } else if (item.lookingFor) {
            for (const page of documentPages({ documents: documentList, texts, request: item.lookingFor, quantities, budget, pictures: Infinity })) {
                if (page.text !== undefined) pages.push(page);
                else picturePages.push({ document: page.document, page: page.page });
            }
        }
    }
    const isFresh = (page) => !already.has(`${page.document}:${page.page}`) && (already.add(`${page.document}:${page.page}`), true);
    return [...withinBudget(pages.filter(isFresh), budget), ...picturesWithin(picturePages.filter(isFresh), pictures)];
}

// The words of a model a page is chosen for besides the request's: its states', parameters' and shared parameters' names and units.
export function modelQuantityWords(document) {
    const words = [];
    const parameters = (list) => { for (const parameter of list ?? []) words.push(parameter.name, parameter.unit ?? ''); };
    for (const node of document?.nodes ?? []) {
        for (const state of node.states ?? []) words.push(state.name, state.unit ?? '');
        for (const term of node.sourceTerms ?? []) parameters(term.parameters);
        parameters((node.conditions ?? []).flatMap((condition) => condition.parameters ?? []));
    }
    for (const edge of document?.edges ?? []) parameters(edge.parameters);
    parameters(document?.sharedParameters);
    return words.filter((word) => typeof word === 'string' && word);
}
