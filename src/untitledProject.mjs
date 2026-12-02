/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The name of a project not yet saved (docs/proposals/i18n.md). Inside, it is always untitled.kjt: the file name a new window starts
// with, which the first-model tour and a kept project's restore notice go by, and which stays the model's name for bindings and exports
// until the project is saved. Shown, and offered as the file name to save under, it is in the person's language (frame.untitled:
// "untitled" in English as always, "Unbenannt" in German). A name in either form counts as a project not yet saved, so a project saved
// under the offered name, or kept from before, is still known as one.

import { t } from './i18n.mjs';

export const UNTITLED_FILENAME = 'untitled.kjt';

// The file name a project not yet saved is shown with and offered under, in the person's language.
export const untitledFilename = () => `${t('frame.untitled')}.kjt`;

// Whether `fileName` (with or without .kjt, in any case) is the name of a project not yet saved: English's or the person's language's.
export function isUntitledFilename(fileName) {
    const stem = String(fileName ?? '').trim().replace(/\.kjt$/i, '').toLowerCase();
    return stem !== '' && (stem === 'untitled' || stem === t('frame.untitled').toLowerCase());
}

// The file name to show or offer for the project's own `fileName`: untitled.kjt in the person's language, any other as it is.
export const shownFilename = (fileName) => (fileName === UNTITLED_FILENAME ? untitledFilename() : fileName);
