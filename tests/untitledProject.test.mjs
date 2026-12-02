/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The name of a project not yet saved (src/untitledProject.mjs): untitled.kjt inside, shown and offered in the person's language, and
// known as untitled in English or that language, so the first-model tour and a kept project's notice still recognise it.

import assert from 'node:assert/strict';
import test from 'node:test';
import { mayTakeOfferedTour } from '../src/firstLaunchTour.mjs';
import { useLanguage } from '../src/i18n.mjs';
import { isUntitledFilename, shownFilename, UNTITLED_FILENAME, untitledFilename } from '../src/untitledProject.mjs';

const fresh = { fileRequested: false, projectPath: null, exampleId: null, hasContent: false, dirty: false, hasResult: false, addonProjectExpected: false, tutorialActive: false, tutorialResuming: false };

test('in English, a project not yet saved is untitled.kjt, shown and offered as always', () => {
    assert.equal(UNTITLED_FILENAME, 'untitled.kjt');
    assert.equal(untitledFilename(), 'untitled.kjt');
    assert.equal(shownFilename(UNTITLED_FILENAME), 'untitled.kjt');
    assert.equal(shownFilename('network.kjt'), 'network.kjt');
    assert.equal(isUntitledFilename('untitled.kjt'), true);
    assert.equal(isUntitledFilename('untitled'), true);
    assert.equal(isUntitledFilename('network.kjt'), false);
    assert.equal(isUntitledFilename(''), false);
});

test('in German, it is shown and offered as Unbenannt, and either name is still a project not yet saved', async (context) => {
    context.after(() => useLanguage('en'));
    await useLanguage('de', { unreviewed: true });
    assert.equal(untitledFilename(), 'Unbenannt.kjt');
    assert.equal(shownFilename(UNTITLED_FILENAME), 'Unbenannt.kjt');
    assert.equal(shownFilename('Netzwerk.kjt'), 'Netzwerk.kjt');
    for (const name of ['untitled.kjt', 'Unbenannt.kjt', 'unbenannt.kjt', 'Unbenannt']) assert.equal(isUntitledFilename(name), true, name);
    assert.equal(isUntitledFilename('Netzwerk.kjt'), false);
    // The tour takes up a new, empty project by either name, and never a project opened from a file.
    assert.equal(mayTakeOfferedTour({ ...fresh, fileName: 'untitled.kjt' }), true);
    assert.equal(mayTakeOfferedTour({ ...fresh, fileName: 'Unbenannt.kjt' }), true);
    assert.equal(mayTakeOfferedTour({ ...fresh, fileName: 'Netzwerk.kjt' }), false);
});
