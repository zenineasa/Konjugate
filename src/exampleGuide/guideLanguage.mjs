/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An example's guide in the person's language (docs/proposals/i18n.md, stage 4): each guide is one markdown file per language
// beside its example, examples/<name>.<code>.md (heatedWaterTank.de.md), and the English examples/<name>.md for a language that
// has none. No file system here, so the desktop's main process, the web edition's page and the build share it.

import { currentLanguage, languages, sourceLanguage } from '../i18n.mjs';

// The guide files to try for `stem` ("heatedWaterTank", "papers/phantomTrafficJam") in `code`, the one wanted first: the
// language's own, then the English. A pseudo-language or English has only the English.
export function guideFileNames(stem, code = currentLanguage()) {
    const translated = code !== sourceLanguage && languages.some((language) => language.code === code);
    return translated ? [`${stem}.${code}.md`, `${stem}.md`] : [`${stem}.md`];
}

// Whether a markdown file's name is a guide's translation (heatedWaterTank.de.md), not an English guide.
export const isTranslatedGuide = (fileName) => languages.some((language) => language.code !== sourceLanguage && fileName.endsWith(`.${language.code}.md`));
