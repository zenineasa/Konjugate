/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Where the assistant evaluation finds its cases and the models they start from (see assistantEval.mjs).

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { blankEvalDocument } from './assistantEval.mjs';
import { decodeProjectFile } from '../../src/projectFile.mjs';
import { documentKind, firstLines, pictureMediaType, readPdfText } from '../../src/documentText.mjs';
import { documentEntry } from '../../src/assistantDocumentList.mjs';
import { createHash } from 'node:crypto';

const root = join(import.meta.dirname, '..', '..');
export const evalCasesPath = join(root, 'evals', 'assistant', 'cases');

// A path is one file or a directory of files, each `{ "cases": [...] }`; cases keep the order of their files.
export async function loadEvalCases(path = evalCasesPath) {
    const files = (await stat(path)).isDirectory()
        ? (await readdir(path)).filter((name) => name.endsWith('.json')).sort().map((name) => join(path, name))
        : [path];
    const cases = [];
    for (const file of files) cases.push(...JSON.parse(await readFile(file, 'utf8')).cases);
    return cases;
}

// `blank`, a model kept with the evaluation (evals/assistant/models/<id>.json), or a bundled example.
export async function loadEvalBase(modelId) {
    if (modelId === 'blank') return blankEvalDocument();
    try {
        return JSON.parse(await readFile(join(root, 'evals', 'assistant', 'models', `${modelId}.json`), 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    return JSON.parse(await decodeProjectFile(await readFile(join(root, 'examples', `${modelId}.kjt`))));
}

// What a case offers to place (its `components`, each `{ id, model, link? }`): the component documents kept with the evaluation's
// models, as the panel offers My library's components.
export async function loadEvalComponents(evalCase) {
    const offered = new Map();
    for (const { id, model, link = null } of evalCase.components ?? []) {
        const document = await loadEvalBase(model);
        offered.set(id, { name: document.component?.name ?? id, document, link });
    }
    return offered;
}

// The FMUs a case offers, as the host offers its library's: each { id, guid, version, ports }, ports as describeInstalledFmuPorts gives them.
export function loadEvalFmus(evalCase) {
    return new Map((evalCase.fmus ?? []).map(({ id, guid, version, ports }) => [id, { guid, version, ports }]));
}

// The documents a case points to (its `documents`, each `{ id, file }`, a PDF in evals/assistant/documents/), as a project keeps them and
// with each one's text, for runEvalCase: `{ list, texts }`, or null for a case that points to none.
export const evalDocumentsPath = join(root, 'evals', 'assistant', 'documents');
export async function loadEvalDocuments(evalCase) {
    if (!evalCase.documents?.length) return null;
    const list = [];
    const texts = new Map();
    // A picture document (a photo of a nameplate) is one page with no text, sent as it is to a model that reads pictures (stage 2).
    const pictures = new Map();
    for (const { id, file } of evalCase.documents) {
        const bytes = await readFile(join(evalDocumentsPath, file));
        const picture = documentKind(file) === 'picture';
        if (picture) pictures.set(id, { mediaType: pictureMediaType(file), data: bytes.toString('base64') });
        const { pages } = picture ? { pages: [''] } : await readPdfText(new Uint8Array(bytes));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        list.push({ ...documentEntry(id, { name: file, link: { path: join(evalDocumentsPath, file), relativePath: file }, sha256, size: bytes.length, pages: pages.length }), sendTo: 'hosted' });
        texts.set(id, { pages, sha256, firstLines: firstLines(pages, 3) });
    }
    return { list, texts, pictures };
}

export const evalReferencePath = join(root, 'evals', 'assistant', 'reference.json');

// A provider that answers each case with its recorded known-good answer, so the cases that have one can be run through
// the whole pipeline without a model. It is how the harness itself, and those cases, are shown to be passable.
export async function loadReferenceProvider(cases) {
    const { responses } = JSON.parse(await readFile(evalReferencePath, 'utf8'));
    const byRequest = new Map(cases.filter((evalCase) => responses[evalCase.id]).map((evalCase) => [evalCase.request, responses[evalCase.id]]));
    // An answer recorded as a list is one answer for each round of the same request, as a pages answer and then the proposal given them.
    const rounds = new Map();
    return {
        provider: {
            id: 'reference', name: 'Reference answers',
            // Answers recorded from models that read pictures: the picture cases are replayed as they were answered.
            readsImages: async () => true,
            async generateProposal({ request }) {
                if (!byRequest.has(request)) throw new Error('No reference answer for this request.');
                const recorded = byRequest.get(request);
                if (!Array.isArray(recorded)) return structuredClone(recorded);
                // The round after a pages answer is the next; any other answer ends the request, so a repeated run starts again.
                const round = Math.min(rounds.get(request) ?? 0, recorded.length - 1);
                const answer = recorded[round];
                rounds.set(request, answer.responseKind === 'pages' ? round + 1 : 0);
                return structuredClone(answer);
            }
        },
        caseIds: new Set(cases.filter((evalCase) => responses[evalCase.id]).map((evalCase) => evalCase.id))
    };
}
