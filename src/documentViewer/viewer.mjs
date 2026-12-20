/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's own document viewer (docs/proposals/assistantDocuments.md, stage 4): the document a value was taken from, opened at the page
// its quote is on with the quote's words marked where they stand. The page is drawn with PDF.js and its text laid over it, invisible, as
// PDF.js's own viewer does; the quote is found in the page's text as Konjugate reads it (src/documentPageText.mjs), the same way the
// citation check finds it, and marked over the pieces of text it came from. A value read from a picture of a page cannot be marked, so
// the viewer says so and opens the page for the person to look.
//
// A document read as text (a spreadsheet, plain text, Word: stage 6, src/documentFormats.mjs) comes with its pages as Konjugate read them,
// and is drawn from them: a spreadsheet's page as a table of its rows under the sheet's name and the rows it holds, another's as its lines.
// Its quote is found and marked the same way, over the cells or lines it is in.

// First, so the window's language is set before anything below builds text (docs/proposals/i18n.md).
import '../renderer/startLanguage.mjs';
import { t } from '../i18n.mjs';
import { loadPdfjs, pdfDocumentOptions } from '../renderer/documentPictures.mjs';
import { pageLayout, textPageLayout } from '../documentPageText.mjs';
import { quoteMarks } from '../documentQuoteMarks.mjs';

const $ = (selector) => document.querySelector(selector);
const pagesView = $('#pages');
const banner = $('#quoteBanner');

// PDF.js's 100%: a point of the page as 96/72 CSS pixels.
const cssPerPoint = 96 / 72;
const zoomSteps = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
// A page drawn at most this many pixels, so a large zoom does not ask for a canvas the window cannot have.
const maximumCanvasPixels = 16_777_216;
const pageGap = 14;
// The kinds drawn from their text (src/documentKinds.mjs's textKinds).
const textKinds = new Set(['sheet', 'text', 'word']);
const isTextKind = () => textKinds.has(viewer.kind);
// A text page's measures in points at 100%: its type, a spreadsheet row's height, the page's margin and a sheet's caption.
const textMeasures = Object.freeze({ row: 17, margin: 24, caption: 24, character: 6.2, cellPadding: 14 });

const viewer = {
    kind: null, pdf: null, pictureUrl: null, sha256: null, failed: false,
    // A document read as text: { pages, pageNames }.
    text: null,
    // Counts the places asked for, so a slower earlier one does not overwrite a later one.
    showing: 0,
    // One entry per page: { number, div, width, height (in points at 100%), page (PDF.js's), content, layout, drawn, token, textLayer }.
    pages: [],
    // 'fit' (the pages' width filling the window) or a zoom from zoomSteps.
    zoom: 'fit', scale: 1,
    // Where the window was asked to open: { page, quote, onPicture }, and the quote's marks once found ({ page, marks } or null).
    place: { page: 1, quote: '', onPicture: false }, found: null,
    // Scroll to the quote's mark once its page is drawn.
    scrollToMark: false
};

function message(text) {
    const paragraph = document.createElement('p');
    paragraph.className = 'viewerMessage';
    paragraph.textContent = text;
    pagesView.replaceChildren(paragraph);
}

// ---- Pages ------------------------------------------------------------------------------------------------------------------------

// The pages' width filling the window; a page of text no larger than 100%, so a wide window does not make its type huge.
const fitted = (widest) => {
    const scale = Math.max(0.1, (pagesView.clientWidth - 40) / Math.max(1, widest));
    return isTextKind() ? Math.min(scale, cssPerPoint) : scale;
};
function fitScale() {
    return fitted(Math.max(1, ...viewer.pages.map((entry) => entry.width)));
}

function currentScale() {
    return viewer.zoom === 'fit' ? fitScale() : viewer.zoom * cssPerPoint;
}

// A PDF's page and a picture are sized before they are drawn. A page of a document read as text is as tall as it draws: a spreadsheet's
// page at least as tall as its rows are reckoned to make it (so pages far down are placed before they are drawn), a page of plain text
// or Word (`flow`) as tall as its lines make it.
function sizePage(entry) {
    entry.div.style.width = `${Math.floor(entry.width * viewer.scale)}px`;
    if (isTextKind()) {
        entry.div.style.height = '';
        entry.div.style.minHeight = entry.flow ? '' : `${Math.floor(entry.height * viewer.scale)}px`;
    } else entry.div.style.height = `${Math.floor(entry.height * viewer.scale)}px`;
}
const setPageScale = () => pagesView.style.setProperty('--page-scale', String(viewer.scale));

function makePages(sizes) {
    viewer.pages = sizes.map((size, index) => {
        const div = document.createElement('div');
        div.className = 'documentPage';
        div.dataset.page = String(index + 1);
        div.setAttribute('role', 'region');
        div.setAttribute('aria-label', t('documents.viewer.pageLabel', { page: index + 1 }));
        const number = document.createElement('span');
        number.className = 'documentPageNumber';
        number.textContent = String(index + 1);
        div.append(number);
        if (size.flow) div.classList.add('flowPage');
        return { number: index + 1, div, width: size.width, height: size.height, flow: Boolean(size.flow), page: size.page ?? null, content: null, layout: null, drawn: 0, token: 0, textLayer: null };
    });
    // Sized once in the window, so fitting to its width counts a scroll bar the pages bring.
    viewer.scale = viewer.zoom === 'fit' ? fitted(Math.max(1, ...sizes.map((size) => size.width))) : currentScale();
    setPageScale();
    for (const entry of viewer.pages) sizePage(entry);
    pagesView.replaceChildren(...viewer.pages.map((entry) => entry.div));
    viewer.scale = currentScale();
    setPageScale();
    for (const entry of viewer.pages) sizePage(entry);
    $('#pageCount').textContent = t('documents.viewer.pageCount', { count: viewer.pages.length });
    for (const entry of viewer.pages) visibility.observe(entry.div);
}

// A page as PDF.js has it, fetched when first needed: its size, taken as the first page's until then, set to its own, the pages above
// the window moving the view by what they grew so what is in view stays.
async function pageOf(entry) {
    if (entry.page) return entry.page;
    entry.page = await viewer.pdf.getPage(entry.number);
    const viewport = entry.page.getViewport({ scale: 1 });
    if (Math.abs(viewport.width - entry.width) > 0.5 || Math.abs(viewport.height - entry.height) > 0.5) {
        const above = entry.div.offsetTop < pagesView.scrollTop + pagesView.offsetTop;
        const before = entry.div.offsetHeight;
        entry.width = viewport.width;
        entry.height = viewport.height;
        sizePage(entry);
        if (above) pagesView.scrollTop += entry.div.offsetHeight - before;
    }
    return entry.page;
}

// A page's text (PDF.js's items) and its layout as Konjugate reads it, fetched once.
async function pageText(entry) {
    if (!entry.layout && isTextKind()) entry.layout = textPageLayout(viewer.text.pages[entry.number - 1] ?? '', viewer.kind);
    if (!entry.layout) {
        await pageOf(entry);
        entry.content = await entry.page.getTextContent();
        entry.layout = pageLayout(entry.content.items);
    }
    return entry.layout;
}

async function drawPdfPage(entry) {
    const token = ++entry.token;
    await pageOf(entry);
    if (token !== entry.token) return;
    const scale = viewer.scale;
    const viewport = entry.page.getViewport({ scale });
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(maximumCanvasPixels / Math.max(1, viewport.width * viewport.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
    const context = canvas.getContext('2d');
    entry.renderTask?.cancel();
    entry.renderTask = entry.page.render({ canvas, canvasContext: context, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined, background: '#ffffff' });
    try {
        await entry.renderTask.promise;
    } catch (error) {
        if (error?.name === 'RenderingCancelledException') return;
        throw error;
    }
    if (token !== entry.token) return;
    await pageText(entry);
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    entry.div.style.setProperty('--total-scale-factor', String(scale));
    entry.div.style.setProperty('--scale-round-x', '1px');
    entry.div.style.setProperty('--scale-round-y', '1px');
    const marks = document.createElement('div');
    marks.className = 'quoteMarks';
    const number = entry.div.querySelector('.documentPageNumber');
    entry.div.replaceChildren(canvas, layer, marks, number);
    const textLayer = new pdfjs.TextLayer({ textContentSource: entry.content, container: layer, viewport });
    await textLayer.render();
    if (token !== entry.token) return;
    entry.textLayer = textLayer;
    entry.drawn = scale;
    markQuote(entry);
}

// What a page of a document read as text is called on it: a spreadsheet's sheet and the rows the page holds.
function textPageCaption(entry) {
    const name = viewer.text?.pageNames?.[entry.number - 1];
    if (viewer.kind !== 'sheet' || !name) return '';
    return name.sheet ? t('documents.viewer.sheetRows', { sheet: name.sheet, from: name.from, to: name.to }) : t('documents.viewer.rows', { from: name.from, to: name.to });
}

// A page of a document read as text, drawn once from its layout (its size follows the zoom by itself, through --page-scale): a
// spreadsheet's rows as a table, its header row marked, another document's lines. Each piece of text is a span, so the quote's marks
// are found over it as over a PDF's text layer.
function drawTextPage(entry) {
    if (!entry.spans) {
        const layout = textPageLayout(viewer.text.pages[entry.number - 1] ?? '', viewer.kind);
        entry.layout = layout;
        const spans = [];
        const piece = (part) => {
            const span = document.createElement('span');
            span.textContent = part.text;
            if (part.item !== null) spans[part.item] = span;
            return span;
        };
        const content = document.createElement('div');
        content.className = 'textPage';
        const caption = textPageCaption(entry);
        if (caption) content.append(Object.assign(document.createElement('div'), { className: 'sheetCaption', textContent: caption }));
        if (viewer.kind === 'sheet') {
            const table = document.createElement('table');
            table.className = 'sheetTable';
            const header = Boolean(viewer.text.pageNames?.[entry.number - 1]?.header);
            const width = Math.max(1, ...layout.lines.map((line) => line.length));
            layout.lines.forEach((line, index) => {
                const row = table.insertRow();
                if (header && index === 0) row.className = 'sheetHeader';
                for (let column = 0; column < width; column += 1) {
                    const cell = row.insertCell();
                    const part = line[column];
                    if (part?.text) cell.append(piece(part));
                    // Numbers right-aligned, as a spreadsheet shows them.
                    if (part?.text && /^[-+]?[\d.,\s']+(?:[eE][-+]?\d+)?%?$/.test(part.text) && /\d/.test(part.text)) cell.className = 'number';
                }
            });
            content.append(table);
        } else {
            const lines = document.createElement('div');
            lines.className = 'textLines';
            for (const line of layout.lines) {
                const paragraph = document.createElement('p');
                paragraph.className = 'textLine';
                if (line[0]?.text) paragraph.append(piece(line[0]));
                else paragraph.textContent = '\u00a0';
                lines.append(paragraph);
            }
            content.append(lines);
        }
        const marks = document.createElement('div');
        marks.className = 'quoteMarks';
        entry.div.replaceChildren(content, marks, entry.div.querySelector('.documentPageNumber'));
        entry.spans = spans;
    }
    entry.textLayer = { textDivs: entry.spans };
    entry.drawn = viewer.scale;
    markQuote(entry);
}

// A text page's size in points at 100%: a spreadsheet's as wide as its columns and as tall as its rows; a page of lines a sheet of paper
// wide and as tall as its lines make it.
function textPageSize(text, number) {
    if (viewer.kind !== 'sheet') return { width: 612, height: 792, flow: true };
    const { lines } = textPageLayout(text, 'sheet');
    const widths = [];
    for (const line of lines) line.forEach((part, column) => { widths[column] = Math.max(widths[column] ?? 0, part.text.length); });
    const columns = widths.reduce((sum, characters) => sum + Math.min(characters, 60) * textMeasures.character + textMeasures.cellPadding, 0);
    const caption = viewer.text.pageNames?.[number - 1] ? textMeasures.caption : 0;
    return {
        width: Math.min(2400, Math.max(612, columns + 2 * textMeasures.margin)),
        height: 2 * textMeasures.margin + caption + lines.length * textMeasures.row
    };
}

function drawPicturePage(entry) {
    if (!entry.div.querySelector('img')) {
        const image = document.createElement('img');
        image.src = viewer.pictureUrl;
        image.alt = '';
        entry.div.prepend(image);
    }
    entry.drawn = viewer.scale;
}

async function drawPage(entry) {
    if (entry.drawn === viewer.scale) return;
    try {
        if (viewer.kind === 'picture') drawPicturePage(entry);
        else if (isTextKind()) drawTextPage(entry);
        else await drawPdfPage(entry);
    } catch (error) {
        console.error(`Page ${entry.number} could not be drawn:`, error);
    }
}

// A page far from the window let go of: its drawing and text layer, and what PDF.js keeps for it (its text, small, is kept).
function releasePage(entry) {
    if (viewer.kind !== 'pdf') return;
    entry.token += 1;
    entry.renderTask?.cancel();
    entry.renderTask = null;
    entry.div.querySelector('canvas')?.remove();
    entry.div.querySelector('.textLayer')?.remove();
    entry.div.querySelector('.quoteMarks')?.replaceChildren();
    entry.textLayer = null;
    entry.drawn = 0;
    entry.page?.cleanup();
}

// Pages drawn as they come near the window, not all at once, and let go of when far from it.
const nearby = new Set();
const visibility = new IntersectionObserver((records) => {
    for (const record of records) {
        const entry = viewer.pages[Number(record.target.dataset.page) - 1];
        if (!entry) continue;
        if (record.isIntersecting) {
            nearby.add(entry);
            drawPage(entry);
        } else {
            nearby.delete(entry);
            releasePage(entry);
        }
    }
}, { root: pagesView, rootMargin: '800px 0px' });

// ---- The quote --------------------------------------------------------------------------------------------------------------------

function clearMarks() {
    for (const marks of pagesView.querySelectorAll('.quoteMarks')) marks.replaceChildren();
}

// The quote's marks over its words on `entry`, when it is the quote's page and its text is laid out.
function markQuote(entry) {
    const found = viewer.found;
    const marksLayer = entry.div.querySelector('.quoteMarks');
    if (!marksLayer) return;
    marksLayer.replaceChildren();
    if (!found || found.page !== entry.number || !entry.textLayer) return;
    const pageBox = entry.div.getBoundingClientRect();
    const range = document.createRange();
    for (const mark of found.marks) {
        const node = entry.textLayer.textDivs[mark.item]?.firstChild;
        if (!node || node.nodeType !== Node.TEXT_NODE) continue;
        range.setStart(node, Math.min(mark.start, node.length));
        range.setEnd(node, Math.min(mark.end, node.length));
        for (const rect of range.getClientRects()) {
            if (rect.width < 0.5 || rect.height < 0.5) continue;
            const box = document.createElement('div');
            box.className = 'quoteMark';
            box.style.left = `${rect.left - pageBox.left - 1}px`;
            box.style.top = `${rect.top - pageBox.top - 1}px`;
            box.style.width = `${rect.width + 2}px`;
            box.style.height = `${rect.height + 2}px`;
            marksLayer.append(box);
        }
    }
    if (viewer.scrollToMark && marksLayer.firstChild) {
        viewer.scrollToMark = false;
        showMark(marksLayer);
    }
}

function showMark(marksLayer) {
    const first = marksLayer.querySelector('.quoteMark');
    if (!first) return;
    const viewBox = pagesView.getBoundingClientRect();
    const markBox = first.getBoundingClientRect();
    pagesView.scrollTop += markBox.top - viewBox.top - pagesView.clientHeight / 3;
    marksLayer.classList.remove('flash');
    void marksLayer.offsetWidth;
    marksLayer.classList.add('flash');
}

function sayQuote(text, kind) {
    if (!text) {
        banner.hidden = true;
        banner.replaceChildren();
        return;
    }
    const said = document.createElement('span');
    said.textContent = text;
    const quote = document.createElement('q');
    quote.textContent = viewer.place.quote;
    banner.className = `quoteBanner${kind ? ` ${kind}` : ''}`;
    banner.replaceChildren(said, ' ', quote);
    banner.hidden = false;
}

// Where the quote is: found on its page, read from a picture of it, or not on it as the document is now; said in the banner.
async function findQuote(generation) {
    const { quote, onPicture } = viewer.place;
    const page = Math.min(Math.max(1, viewer.place.page), viewer.pages.length);
    viewer.found = null;
    $('#showQuote').hidden = true;
    if (!quote) { sayQuote('', ''); return; }
    if (onPicture || viewer.kind === 'picture') { sayQuote(t('documents.viewer.quoteOnPicture', { page }), 'picture'); return; }
    const entry = viewer.pages[page - 1];
    const marks = page === viewer.place.page && entry ? quoteMarks(await pageText(entry), quote) : null;
    if (generation !== viewer.showing) return;
    if (!marks) { sayQuote(t('documents.viewer.quoteNotHere', { page: viewer.place.page }), 'notHere'); return; }
    viewer.found = { page, marks };
    sayQuote(t('documents.viewer.quoteMarked', { page }), '');
    $('#showQuote').hidden = false;
}

// ---- Moving about -----------------------------------------------------------------------------------------------------------------

function goToPage(number) {
    const entry = viewer.pages[Math.min(Math.max(1, number), viewer.pages.length) - 1];
    if (!entry) return;
    pagesView.scrollTop = entry.div.offsetTop - pagesView.offsetTop - pageGap;
    showPageNumber();
}

// The page at a third of the window's height.
function pageInView() {
    const line = pagesView.scrollTop + pagesView.clientHeight / 3 + pagesView.offsetTop;
    let shown = viewer.pages[0];
    for (const entry of viewer.pages) {
        if (entry.div.offsetTop <= line) shown = entry;
        else break;
    }
    return shown?.number ?? 1;
}

function showPageNumber() {
    const number = pageInView();
    const input = $('#pageNumber');
    if (document.activeElement !== input) input.value = String(number);
    $('#previousPage').disabled = number <= 1;
    $('#nextPage').disabled = number >= viewer.pages.length;
}

function showZoom() {
    $('#zoomLevel').textContent = `${Math.round((viewer.scale / cssPerPoint) * 100)}%`;
    $('#zoomOut').disabled = viewer.scale / cssPerPoint <= zoomSteps[0] + 1e-6;
    $('#zoomIn').disabled = viewer.scale / cssPerPoint >= zoomSteps.at(-1) - 1e-6;
}

// The zoom changed: every page sized again, the page in view kept in view, those near the window drawn again.
function rescale(zoom) {
    if (!viewer.pages.length) return;
    const shown = viewer.pages[pageInView() - 1];
    const within = shown ? (pagesView.scrollTop + pagesView.offsetTop - shown.div.offsetTop) / Math.max(1, shown.div.offsetHeight) : 0;
    viewer.zoom = zoom;
    const scale = currentScale();
    if (Math.abs(scale - viewer.scale) < 1e-4) { showZoom(); return; }
    viewer.scale = scale;
    setPageScale();
    for (const entry of viewer.pages) {
        sizePage(entry);
        entry.token += 1;
        entry.renderTask?.cancel();
        entry.drawn = 0;
        // The old drawing, stretched, until the new one is ready; its marks dropped, since they no longer fit.
        entry.div.querySelector('.quoteMarks')?.replaceChildren();
        entry.div.querySelector('.textLayer')?.remove();
        entry.textLayer = null;
    }
    if (shown) pagesView.scrollTop = shown.div.offsetTop - pagesView.offsetTop + within * shown.div.offsetHeight;
    showZoom();
    for (const entry of nearby) drawPage(entry);
    if (viewer.found) viewer.scrollToMark = false;
}

function zoomBy(direction) {
    const now = viewer.scale / cssPerPoint;
    const next = direction > 0 ? zoomSteps.find((step) => step > now + 1e-6) : [...zoomSteps].reverse().find((step) => step < now - 1e-6);
    if (next) rescale(next);
}

// The window asked to show a place: the quote found, the page scrolled to, its mark shown when it is drawn.
async function show(place) {
    const generation = ++viewer.showing;
    viewer.place = { page: Math.max(1, Math.floor(Number(place?.page) || 1)), quote: typeof place?.quote === 'string' ? place.quote : '', onPicture: Boolean(place?.onPicture) };
    clearMarks();
    await findQuote(generation);
    if (generation !== viewer.showing) return;
    goToPage(viewer.place.page);
    const entry = viewer.found ? viewer.pages[viewer.found.page - 1] : null;
    if (entry) {
        viewer.scrollToMark = true;
        if (entry.textLayer) markQuote(entry);
    }
}

// ---- Opening ----------------------------------------------------------------------------------------------------------------------

let pdfjs = null;

async function open() {
    message(t('documents.viewer.loading'));
    let content;
    try {
        content = await window.documentViewer.content();
    } catch (error) {
        content = { error: error?.message ?? String(error) };
    }
    if (content?.name) {
        $('#viewerTitle').textContent = content.name;
        document.title = content.name;
    }
    if (!content || content.error) {
        viewer.failed = true;
        message(t('documents.viewer.failed', { error: content?.error ?? '' }));
        return;
    }
    viewer.kind = content.kind;
    viewer.sha256 = content.sha256 ?? null;
    try {
        if (textKinds.has(content.kind)) {
            if (!Array.isArray(content.text?.pages)) throw new Error(t('documents.viewer.missing'));
            viewer.text = { pages: content.text.pages, pageNames: content.text.pageNames ?? null };
            makePages(viewer.text.pages.map((text, index) => textPageSize(text, index + 1)));
        } else if (content.kind === 'picture') {
            const blob = new Blob([content.bytes]);
            const bitmap = await createImageBitmap(blob);
            const size = { width: bitmap.width / cssPerPoint, height: bitmap.height / cssPerPoint };
            bitmap.close();
            viewer.pictureUrl = URL.createObjectURL(blob);
            makePages([size]);
        } else {
            pdfjs = await loadPdfjs();
            viewer.pdf = await pdfjs.getDocument(pdfDocumentOptions(content.bytes)).promise;
            // Every page sized as the first until it is drawn (most documents' pages are one size), so a long one opens at once.
            const first = await viewer.pdf.getPage(1);
            const viewport = first.getViewport({ scale: 1 });
            makePages(Array.from({ length: viewer.pdf.numPages }, (_, index) => ({ width: viewport.width, height: viewport.height, page: index === 0 ? first : null })));
        }
    } catch (error) {
        console.error('The document could not be opened:', error);
        viewer.failed = true;
        message(t('documents.viewer.failed', { error: error?.message ?? String(error) }));
        return;
    }
    $('#pageNumber').max = String(viewer.pages.length);
    showZoom();
    // A place asked for while the document was opening is the one shown.
    await show(pendingPlace ?? content);
    pendingPlace = null;
    pagesView.focus({ preventScroll: true });
}

// ---- Controls ---------------------------------------------------------------------------------------------------------------------

$('#minimize').addEventListener('click', () => window.windowControls.minimize());
$('#maximize').addEventListener('click', () => window.windowControls.toggleMaximize());
$('#close').addEventListener('click', () => window.windowControls.close());
window.windowControls.onMaximizedChange((expanded) => { $('#maximize').textContent = expanded ? '❐' : '□'; });

$('#previousPage').addEventListener('click', () => goToPage(pageInView() - 1));
$('#nextPage').addEventListener('click', () => goToPage(pageInView() + 1));
$('#pageNumber').addEventListener('change', (event) => goToPage(Number.parseInt(event.target.value, 10) || 1));
$('#pageNumber').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { goToPage(Number.parseInt(event.target.value, 10) || 1); event.target.select(); }
});
$('#pageNumber').addEventListener('blur', showPageNumber);
$('#zoomOut').addEventListener('click', () => zoomBy(-1));
$('#zoomIn').addEventListener('click', () => zoomBy(1));
$('#zoomLevel').addEventListener('click', () => rescale('fit'));
$('#showQuote').addEventListener('click', () => {
    if (!viewer.found) return;
    const entry = viewer.pages[viewer.found.page - 1];
    goToPage(viewer.found.page);
    const marksLayer = entry.div.querySelector('.quoteMarks');
    if (marksLayer?.firstChild) showMark(marksLayer);
    else viewer.scrollToMark = true;
});
// In a browser there is no other app to hand the file to: it opens in a new tab instead.
if (window.documentViewer.outside === 'tab') {
    $('#openOutside').textContent = t('documents.viewer.openInTab');
    $('#openOutside').title = t('documents.viewer.openInTabTitle');
}
$('#openOutside').addEventListener('click', () => window.documentViewer.openOutside());

pagesView.addEventListener('scroll', showPageNumber, { passive: true });
let resizing = null;
window.addEventListener('resize', () => {
    clearTimeout(resizing);
    resizing = setTimeout(() => { if (viewer.zoom === 'fit') rescale('fit'); }, 120);
});

document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const command = event.ctrlKey || event.metaKey;
    const typing = event.target instanceof HTMLInputElement;
    if (command && (event.key === '+' || event.key === '=')) { event.preventDefault(); zoomBy(1); return; }
    if (command && event.key === '-') { event.preventDefault(); zoomBy(-1); return; }
    if (command && event.key === '0') { event.preventDefault(); rescale('fit'); return; }
    if (event.key === 'Escape') { window.windowControls.close(); return; }
    if (typing) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); goToPage(pageInView() - 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); goToPage(pageInView() + 1); }
});
// Ctrl and the wheel zooms, as in other viewers.
pagesView.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1 : -1);
}, { passive: false });

// The same document asked for again: shown at the new place, or read again when it changed since (or could not be opened before).
let pendingPlace = null;
window.documentViewer.onShow(async (place) => {
    if (viewer.failed) { location.reload(); return; }
    if (!viewer.pages.length) { pendingPlace = place; return; }
    const now = await window.documentViewer.fingerprint().catch(() => null);
    if (!now || (viewer.sha256 && now !== viewer.sha256)) { location.reload(); return; }
    show(place);
});

open();
