---
type: Proposal
title: "Pointing the assistant at an engineer's documents: datasheets, drawings and papers, cited and not copied"
description: A person points the model assistant at the documents a model comes from (a datasheet, a manual, a test report, a paper, a drawing) where they already are on the computer, never copied into the project; the assistant takes values from them with the page and the words they came from, Konjugate checks every citation against the document before it is shown, and each value keeps its source, so a reviewer can follow every number back.
tags: [proposals, assistant, documents, pdf, provenance, privacy]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pointing the assistant at an engineer's documents: datasheets, drawings and papers, cited and not copied

## Why

An engineer does not start a model from nothing. The pump's curve is in its datasheet, the heat exchanger's area in the vendor's drawing, the thermal mass in last year's test report, the model itself in a paper. Today the assistant takes typed words only, so the person reads the numbers off the page and types them, or asks the assistant and gets numbers that sound right and come from nowhere. A value with no source is the risk in an engineering model: it cannot be reviewed, and when the vendor revises the datasheet no one knows which numbers to look at again.

## Decisions to make

1. **Point, do not copy.** On the desktop a document is linked where it is, as a linked component is ([Subsystems](../subsystems.md), "Linked components"): by its path relative to the project's folder, then its absolute path, with its `sha256` and size to know it again. The project never holds the file, its text or its pages. The one copy made is the person's own choice, when they share a project with its documents (below). A folder can be pointed to as well (a project's `docs` folder, a vendor's package), and its documents are listed from it as they are when asked.
2. **What the project keeps is the list and the citations**: each document's name, link, fingerprint and page count, and, on each value taken from one, its source: the document, the page, and the words on that page it came from (a short quote, at most a sentence or a table row). The quote is the evidence a reviewer reads when the document is not at hand; it is not a copy of the document.
3. **Konjugate checks every citation before it is shown.** The quote must be on the page it names, in the document as it is now, and must hold the value and its unit as proposed (or the value the proposal's conversion gives from them). A citation that fails is not shown as a source: the value is marked "not found in the document" and is not applied with the others unless the person chooses it.
4. **Nothing is sent until a request needs it, and a document says where it may go.** Pointing at a document reads nothing into any model. When a request uses it, only the pages it needs are sent. A document is local only until the person allows hosted models for it, once, from the first request that would send it; a project marked confidential allows only a local model, or the person's own vendor account, for all its documents.
5. **Konjugate reads the document, for every provider.** It opens the file itself, finds the pages a request needs and sends them, so every provider, hosted, local or a vendor tool, gets the same pages and every answer is checked the same way. The Claude Code path keeps running with no tools in an empty folder, as it does now (`src/aiVendorTools.mjs`): it is not given access to the person's files.

## What a person sees

**In the assistant panel, a Documents strip** above the request box: **Point to a document…** (a file chooser that links what is chosen), and any file dropped on the panel is linked the same way. The status line says what happened: "pump-datasheet.pdf is linked, not copied: 12 pages". Each document is a row with its name, pages, a mark for where it may be sent (local only, or hosted allowed), and its state: found, changed since values were taken from it, or not found. An FMU pointed to or dropped there is not a document: it goes into the FMU library, as Add › FMU… puts it there, and the assistant may then make a node of it (`addFmuNode`, [The assistant keeps up](assistantDriftCheck.md), stage 5), the status line saying so.

**A request names a document, or the assistant finds it.** "Take the pump's parameters from its datasheet" uses the datasheet; "what is the exchanger's area?" with three documents linked searches all three. The proposal card shows each value with its source beside it, "4.2 m², exchanger-drawing.pdf, page 2: 'Heat transfer area 4.2 m²'", and pressing the source opens the document at that page (Electron's own PDF viewer takes `#page=`; marking the quote on the page comes with Konjugate's own viewer, stage 4).

**After it is applied, the value keeps its source.** The parameter's card says "From pump-datasheet.pdf, page 4", the quote on hover, and the same opens the page. A value changed by hand afterwards loses its source, and the card says so ("changed by hand since it was taken from pump-datasheet.pdf").

**A document that changes or goes missing.** When the project opens, and when its window comes back to the front, linked documents are looked at as linked components are. One whose fingerprint differs gets a bar: "pump-datasheet.pdf has changed since 3 values were taken from it", with **Check again**, which looks for each quote in the new version and lists what moved, changed or vanished, each with the new text to take or not. One that cannot be found keeps its citations and quotes, and the bar offers **Locate…**.

**A shared project** carries the list and the citations, not the documents, so a colleague sees every source and its quote, with "not on this computer" and **Locate…** for each document they also have. **Share with documents…**, beside Save as, writes a folder instead: the project and a copy of each document it links, side by side, the links written relative to it, so the folder opens and every source opens with it on another computer. It is the one place a document is copied, and only when the person asks for it to be sent.

## What the model is told and sent

- The list of documents (names, page counts, and for each a few lines Konjugate takes from its first page: the title, the maker, the part number), always, as part of the model context.
- For a request that uses documents, the pages that match it, as text with their page numbers, at most a page budget a request (hosted and local budgets differ, as the context's do); the model may answer that it needs other pages, by number or by what it is looking for, and Konjugate sends them in a second round, within the budget.
- A page with no text (a scan, a drawing) is sent as an image to a model that reads images, and is skipped, with the reason given, for one that does not.
- A rule: every value taken from a document carries its source (document, page, quote), word for word as it is on the page; a value the documents do not give is asked for or stated as an assumption, never given a source.

Operations gain an optional `source` on the values they set (`addParameter`, `updateParameter`, `addState`'s initial value, `updateState`): `{ document, page, quote }`, which the drift check's list labels as made ([The assistant keeps up](assistantDriftCheck.md)).

## In the project document

- A top-level `documents` array, written only when there is one: `{ id, name, link: { path, relativePath }, sha256, size, pages, sendTo: "local" | "hosted" }`.
- `source: { documentId, page, quote }` on a parameter and on a state's initial value; removed when the value is changed by other means than accepting a new version of its source.
- An encrypted project keeps both encrypted with the rest; the documents themselves are the person's files and are not touched.

## Reading documents

- **PDF first.** Text with its page numbers through PDF.js (Mozilla, Apache-2.0, a new dependency, used in the main process). Tables are read as rows of text; a value inside a table is quoted as its row.
- **The text is kept to save reading again**, in a folder of Konjugate's own in the system's temporary folder, a file for each document named by its fingerprint, so a 300-page manual is read once and a changed one afresh. It is a cache: the system may clear it, and **Settings › Assistant › Text kept from documents** says how much there is ("38 MB from 12 documents") with **Clear**. Nothing is kept there for a document of a confidential or encrypted project: its text stays in memory while the project is open.
- **Finding the pages**: a search of the text, in memory, by the request's words, the names and units of the model's quantities and the part numbers the document gives; no embeddings and no index on disk at first.
- **Images** (a photo of a nameplate, a scan of a drawing): as a page of one image (built in stage 2).
- Later, by need: spreadsheets and CSV (which also lead to fitting, the test bench's data), plain text and Markdown, Word.

## The web edition

A browser cannot follow a path. In Chrome and Edge a file chosen with the file system access API gives a handle the browser keeps for the site, which is still pointing, not copying; Konjugate keeps the handles in the browser's own storage, the project keeping the same list and citations, and the browser asks the person again for permission when it decides to. In the other browsers a document chosen is read for that session only and nothing of it is kept but the citations; the strip says so. Verified in real Chrome, not in Electron's window.

## Tests

- Citations checked against documents made for the tests (an invented pump's datasheet and an invented exchanger's drawing, written by us, so there is nothing to license), with a citation that holds, one on the wrong page, one whose quote is not in the document, one whose unit converts and one whose number does not match.
- Linking: relative path first, then absolute; a moved project with its folder; a changed and a missing document, with Check again's list.
- A proposal with sources applied, saved, opened and compared (the round-trip rule), and a value changed by hand losing its source.
- Nothing of a document's content in the saved project: a test reads the file for any page text.
- Evaluation cases with recorded answers: take the pump's parameters from its datasheet; a request whose value is in no document (the answer asks or assumes); a request that needs a page the first round did not send.
- Sending: a local-only document never in a hosted request; a confidential project's requests only to local or vendor providers.

## Stages

1. Linking and the Documents strip on the desktop; PDF text with page numbers, kept in the cache with Clear in Settings; the search; citations proposed, checked and kept on values; sources on the parameter card; changed and missing documents, Check again and Locate; where each document may be sent; Share with documents (built: `documents` and a value's `source` in the project ([Project schema](../projectSchema.md)); `src/documentLinks.mjs`, links relative to the project then absolute, status by fingerprint, Locate… and the copies of Share with documents; `src/documentText.mjs`, PDF.js text by page with a table's row as one line, the cache and its Clear; `src/documentSearch.mjs`, the pages a request sends and those asked for; `src/documentCitations.mjs`, the check of a quote and Check again's search; the `pages` answer and `source` on the operations that set a value, checked by the applier; the Documents strip, the notice, Check again, the source on the proposal card, a parameter's row, a state's fields and the Parameters table, and Settings' Text kept from documents; the documents rule for the panel's model and the MCP server's agents, which get each document's path; three evaluation cases with two invented PDFs, `tests/assistantDocuments.test.mjs`, and an interaction step that points to a datasheet, sees the checked source and applies it. The packaged app loads PDF.js only when a document is first read, keeping its two minified builds, character maps and standard fonts, and leaving out its optional native canvas.)
2. Pages without text as images, for models that read them; photos and scans as documents (built: a page with fewer than 16 characters of text, spaces aside, is a page without text (`isPicturePage` in `src/documentSearch.mjs`); a JPEG, PNG, WebP, GIF or BMP is pointed to as a document of one such page, checked by its first bytes, and a HEIC or TIFF refused with the reason (`src/documentText.mjs`, `src/documentLinks.mjs`). The window draws such a page as a JPEG of at most 1,568 pixels a side (`src/renderer/documentPictures.mjs`, PDF.js in the window for a PDF's page, with its image decoders kept in the packaged app). The pages chosen include them as pictures: those of a document the request names, those asked for by number, and, when nothing is named and no page matches, a document that is all pictures; at most 6 for a hosted model and 2 for a local one. The context marks them `{ document, page, picture: n }` and lists each document's `pagesWithoutText`; the pictures go beside the context, captioned "Picture n: page p of document d", in each provider's own shape (`withPictures` in `src/aiRemoteProviders.mjs`, Ollama's `images`, Claude Code's stream-JSON input), checked on their way through the main process (`src/assistantImageInput.mjs`). Whether a model reads pictures is asked of the provider (`readsImages`): Ollama's capabilities, OpenRouter's input modalities, yes for Claude, Gemini, ChatGPT and Claude Code, no for Copilot and Antigravity, and by the model's name for the rest. For a model that does not, the pages are marked `skipped`, and the person is told which were not read and why. A quote on a page without text is `onPicture` when it holds the value: the proposal card says it was read from the picture, opens the page, and holds the value until the person ticks **I checked it on the page**, after which it is kept with `onPicture: true`; Check again leaves such a source to the person while its page still has no text. One evaluation case reads a tank's pressure from a nameplate photo drawn for it (`evals/assistant/documents/makeNameplate.py`), `tests/assistantDocumentPictures.test.mjs`, and an interaction step that points to a photo and a drawing, sees both sent as pictures, checks the value on the page and applies it.)
3. Folders as sources; the assistant searching every document linked when a request names none.
4. Konjugate's own document viewer (PDF.js), opening at the page with the quote marked.
5. The web edition: handles in Chrome and Edge, a session's reading elsewhere.
6. Spreadsheets and CSV, plain text, Word.

## Questions

- Reading a drawing as structure (nodes and relationships proposed from a piping and instrumentation diagram, a single-line diagram or a block diagram) is a second use of the same linking: a proposal of its own, after this one.
