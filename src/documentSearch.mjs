/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Finding the pages of the person's documents a request needs (docs/proposals/assistantDocuments.md, "Finding the pages"): a search of
// their text, in memory, by the request's words, the names and units of the model's quantities and the part numbers the request
// gives; no embeddings and no index on disk. A document the request names (by its file name or a word of its title) is searched
// first, and when it names one only that one is searched; pages are sent whole, best first, within a budget of characters, so a
// request costs what the budget allows however long the manual is.
//
// documentPages({ documents, texts, request, quantities, budget }) → [{ document, page, text }], `documents` the linked documents
// ({ id, name, firstLines }), `texts` a Map of id → { pages }, `quantities` words of the model (its states' and parameters' names and
// units). pagesByNumber(...) gives the pages asked for by number, as the model's second round asks.

export const documentPageBudget = Object.freeze({ hosted: 40_000, local: 8_000 });

// Words a page is not chosen for.
const stopWords = new Set(('the a an and or of to in on at for from with by as is are be it its this that these those take use set put make give get '
    + 'what which how much many value values parameter parameters please from into using datasheet document documents drawing paper manual report page pages '
    + 'model node nodes relationship state states new add change update').split(' '));

const wordsOf = (text) => String(text ?? '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}³²µ°/.-]+/u)
    .map((word) => word.replace(/^[.\-/]+|[.\-/]+$/g, '')).filter(Boolean);
// A part number or a model designation: letters and digits together (CP-40, 6205-2RS, A320).
const partNumber = (word) => /\p{L}/u.test(word) && /\d/.test(word) && word.length >= 3;

// The documents a request names: by a word of its file name (without the extension) or its title, of four letters or more.
export function documentsNamed(documents, request) {
    const asked = new Set(wordsOf(request).filter((word) => word.length >= 4 && !stopWords.has(word)));
    const named = documents.filter((document) => {
        const own = [...wordsOf(String(document.name ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ')), ...wordsOf((document.firstLines ?? [])[0])];
        return own.some((word) => word.length >= 4 && !stopWords.has(word) && asked.has(word));
    });
    return named;
}

function pageScore(pageWords, terms) {
    let score = 0;
    for (const [term, weight] of terms) {
        const count = pageWords.get(term) ?? 0;
        if (count) score += weight * (1 + Math.log(count));
    }
    return score;
}

export function documentPages({ documents = [], texts = new Map(), request = '', quantities = [], budget = documentPageBudget.hosted } = {}) {
    const available = documents.filter((document) => texts.get(document.id)?.pages?.length);
    if (!available.length) return [];
    const named = documentsNamed(available, request);
    const searched = named.length ? named : available;
    const terms = new Map();
    for (const word of wordsOf(request)) if (word.length >= 3 && !stopWords.has(word)) terms.set(word, partNumber(word) ? 6 : 3);
    for (const word of quantities.flatMap(wordsOf)) if (word.length >= 3 && !stopWords.has(word) && !terms.has(word)) terms.set(word, 1);
    const scored = [];
    for (const document of searched) {
        texts.get(document.id).pages.forEach((text, index) => {
            const pageWords = new Map();
            for (const word of wordsOf(text)) pageWords.set(word, (pageWords.get(word) ?? 0) + 1);
            scored.push({ document: document.id, page: index + 1, text, score: pageScore(pageWords, terms) });
        });
    }
    // Pages that match, best first; with none, each named document's first page (a datasheet's summary is usually there).
    let chosen = scored.filter((page) => page.score > 0).sort((a, b) => b.score - a.score || a.page - b.page);
    if (!chosen.length) chosen = scored.filter((page) => page.page === 1 && (named.length ? named.some((document) => document.id === page.document) : searched.length === 1));
    return withinBudget(chosen, budget);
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
export function pagesAskedFor({ asked = [], documents = [], texts = new Map(), sent = [], quantities = [], budget = documentPageBudget.hosted } = {}) {
    const already = new Set(sent.map((page) => `${page.document}:${page.page}`));
    const pages = [];
    for (const item of asked) {
        const documentList = item.document !== undefined ? documents.filter((document) => document.id === item.document) : documents;
        if (Number.isInteger(item.page)) {
            // Only of a document that may be sent: one kept to this computer and not allowed stays out, asked for by number or not.
            if (!documentList.length) continue;
            const text = texts.get(item.document)?.pages?.[item.page - 1];
            if (text !== undefined) pages.push({ document: item.document, page: item.page, text });
        } else if (item.lookingFor) {
            pages.push(...documentPages({ documents: documentList, texts, request: item.lookingFor, quantities, budget }));
        }
    }
    const fresh = pages.filter((page) => !already.has(`${page.document}:${page.page}`) && (already.add(`${page.document}:${page.page}`), true));
    return withinBudget(fresh, budget);
}

// The words of a model a page is chosen for besides the request's: its states', parameters' and shared parameters' names and units.
export function modelQuantityWords(document) {
    const words = [];
    const parameters = (list) => { for (const parameter of list ?? []) words.push(parameter.name, parameter.unit ?? ''); };
    for (const node of document?.nodes ?? []) {
        for (const state of node.states ?? []) words.push(state.name, state.unit ?? '');
        for (const term of node.sourceTerms ?? []) parameters(term.parameters);
    }
    for (const edge of document?.edges ?? []) parameters(edge.parameters);
    parameters(document?.sharedParameters);
    return words.filter((word) => typeof word === 'string' && word);
}
