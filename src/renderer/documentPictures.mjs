/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Pages without text, drawn as pictures for a model that reads them (docs/proposals/assistantDocuments.md, stage 2): a page of a PDF
// drawn with PDF.js, or a picture document (a photo of a nameplate, a scan of a drawing) as it is, each scaled so its longer side is at
// most `maxSide` pixels (what the hosted models read without scaling it down again) and sent as a JPEG.

const pdfjsRoot = new URL('../../node_modules/pdfjs-dist/', import.meta.url);
const pictureMaxSide = 1568;
const jpegQuality = 0.85;

let pdfjsLoading = null;
// PDF.js, loaded the first time a page is drawn. It runs its worker in this window (as the main process does), which keeps it to the
// files the packaged app carries and needs no worker script of its own. Imported by URL, not by a literal path: the desktop's
// packaging keeps the package by the root above (scripts/bundlePackagedApp.mjs, onDemandPackages), and the web edition, which has no
// documents, does not follow it into its copy (scripts/buildWebShell.mjs).
export const pdfjsBuilds = Object.freeze({ library: 'legacy/build/pdf.min.mjs', worker: 'legacy/build/pdf.worker.min.mjs' });
export function loadPdfjs() {
    pdfjsLoading ??= (async () => {
        globalThis.pdfjsWorker ??= await import(new URL(pdfjsBuilds.worker, pdfjsRoot).href);
        return import(new URL(pdfjsBuilds.library, pdfjsRoot).href);
    })();
    return pdfjsLoading;
}

// What PDF.js is given to open `bytes`: no scripts or eval, its own character maps, standard fonts and decoders.
export function pdfDocumentOptions(bytes) {
    return {
        data: new Uint8Array(bytes), isEvalSupported: false, enableScripting: false,
        cMapUrl: new URL('cmaps/', pdfjsRoot).href, cMapPacked: true,
        standardFontDataUrl: new URL('standard_fonts/', pdfjsRoot).href, wasmUrl: new URL('wasm/', pdfjsRoot).href
    };
}

// The longer side scaled to at most `maxSide`, never up.
export function pictureScale(width, height, maxSide = pictureMaxSide) {
    const longer = Math.max(width, height);
    return longer > maxSide ? maxSide / longer : 1;
}

function blobAsBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

async function canvasAsPicture(canvas) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', jpegQuality));
    if (!blob) throw new Error('The page could not be drawn.');
    return { mediaType: 'image/jpeg', data: await blobAsBase64(blob), width: canvas.width, height: canvas.height };
}

function whiteCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return { canvas, context };
}

// One page as a picture ({ mediaType, data (base64), width, height }): `kind` 'pdf' draws page `page` (from 1) of the PDF in `bytes`;
// 'picture' scales the picture in `bytes` (its one page).
export async function pagePicture({ bytes, kind, page = 1, maxSide = pictureMaxSide }) {
    if (kind === 'picture') {
        const bitmap = await createImageBitmap(new Blob([bytes]));
        try {
            const scale = pictureScale(bitmap.width, bitmap.height, maxSide);
            const { canvas, context } = whiteCanvas(bitmap.width * scale, bitmap.height * scale);
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            return await canvasAsPicture(canvas);
        } finally {
            bitmap.close();
        }
    }
    const { getDocument } = await loadPdfjs();
    const loading = getDocument(pdfDocumentOptions(bytes));
    const pdf = await loading.promise;
    try {
        const pdfPage = await pdf.getPage(page);
        const unscaled = pdfPage.getViewport({ scale: 1 });
        // Drawn so its longer side is `maxSide`, at most twice its size in points: small print on a scan stays readable.
        const fitted = pdfPage.getViewport({ scale: Math.min(2, maxSide / Math.max(unscaled.width, unscaled.height, 1)) });
        const { canvas, context } = whiteCanvas(fitted.width, fitted.height);
        await pdfPage.render({ canvas, canvasContext: context, viewport: fitted, background: '#ffffff' }).promise;
        return await canvasAsPicture(canvas);
    } finally {
        await loading.destroy();
    }
}
