/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Every tutorial Konjugate ships (docs/proposals/tutorials.md), in the order the Tutorials list shows them within an area, and how the
// list is searched and grouped. Shared by the desktop and web editions' renderer and by the main process (which checks the ids a window
// reports and the data files it asks for against this list).

import { t } from '../i18n.mjs';
import { exampleCollections } from '../exampleLink.mjs';
import { askAssistant } from './askAssistant.mjs';
import { ballThatBounces } from './ballThatBounces.mjs';
import { buildFromComponents } from './buildFromComponents.mjs';
import { chooseMethod } from './chooseMethod.mjs';
import { conditionEveryInstant } from './conditionEveryInstant.mjs';
import { controllerFromAnotherTool } from './controllerFromAnotherTool.mjs';
import { calibrateTank } from './calibrateTank.mjs';
import { discoverEquations } from './discoverEquations.mjs';
import { driveWithJoysticks } from './driveWithJoysticks.mjs';
import { equationsThatDoMore } from './equationsThatDoMore.mjs';
import { exportModel } from './exportModel.mjs';
import { extendKonjugate } from './extendKonjugate.mjs';
import { fmuRoundTrip } from './fmuRoundTrip.mjs';
import { firstModel } from './firstModel.mjs';
import { keepAndShare } from './keepAndShare.mjs';
import { layoutModel } from './layoutModel.mjs';
import { liveTwin } from './liveTwin.mjs';
import { fixInstability } from './fixInstability.mjs';
import { matchSignals } from './matchSignals.mjs';
import { followDevice } from './followDevice.mjs';
import { optimiseObjective } from './optimiseObjective.mjs';
import { organiseModel } from './organiseModel.mjs';
import { parametersAndRuns } from './parametersAndRuns.mjs';
import { programRelationship } from './programRelationship.mjs';
import { refitTwin } from './refitTwin.mjs';
import { replayLog } from './replayLog.mjs';
import { reuseComponent } from './reuseComponent.mjs';
import { runOpenmcLive } from './runOpenmcLive.mjs';
import { scheduleChanges } from './scheduleChanges.mjs';
import { steerByHand } from './steerByHand.mjs';
import { systemFromAnotherTool } from './systemFromAnotherTool.mjs';
import { tuneController } from './tuneController.mjs';
import { whatIfBranches } from './whatIfBranches.mjs';

export const tutorials = Object.freeze([firstModel, buildFromComponents, organiseModel, reuseComponent, equationsThatDoMore, programRelationship, askAssistant, parametersAndRuns, layoutModel, fixInstability, chooseMethod, ballThatBounces, conditionEveryInstant, calibrateTank, optimiseObjective, tuneController, steerByHand, driveWithJoysticks, controllerFromAnotherTool, scheduleChanges, whatIfBranches, keepAndShare, exportModel, fmuRoundTrip, systemFromAnotherTool, extendKonjugate, runOpenmcLive, discoverEquations, replayLog, liveTwin, matchSignals, followDevice, refitTwin]);

// The groups of the list, in order, with the heading each shows. A tutorial's `area` is one of these ids.
// Each heading is looked up when shown, in the language then in use.
const area = (id) => Object.freeze({ id, get title() { return t(`tutorials.area.${id}`); } });
export const tutorialAreas = Object.freeze(['start', 'modelling', 'results', 'tuning', 'control', 'data'].map(area));

export const tutorialById = (id) => tutorials.find((tutorial) => tutorial.id === id) ?? null;

// The tutorials that start from an example (by its file name, as the Examples dialog names it), for the guide's cards back to them.
export const tutorialsForExample = (exampleId) => tutorials.filter((tutorial) => tutorial.start.from === 'example' && tutorial.start.example === exampleId);

// The files beside the examples that a tutorial reads (a tutorial's measurements): the only ones a window may ask the main process for.
export const tutorialDataFiles = Object.freeze([...new Set(tutorials.flatMap((tutorial) => tutorial.data ?? []))]);
// The FMUs a tutorial puts in the library, beside the examples (examples/tutorialFmus/); the main process hands out these alone.
export const tutorialFmuFiles = Object.freeze([...new Set(tutorials.flatMap((tutorial) => tutorial.fmus ?? []))]);

// Whether a tutorial's starting file is an example of a collection the Examples dialog lists (papers/krustyFreeRun.kjt), not a model
// beside the examples that it does not.
const inCollection = (example) => exampleCollections.includes(example.split('/')[0]) && example.split('/').length === 2;

// The models beside the examples a tutorial starts from (examples/dataSources/labVessel.kjt, say): opened as examples are, and only these.
export const tutorialModelFiles = Object.freeze([...new Set(tutorials.filter((tutorial) => tutorial.start.from === 'example' && tutorial.start.example.includes('/') && !inCollection(tutorial.start.example)).map((tutorial) => tutorial.start.example))]);

// The folders a plugin's package ships that a tutorial has the person put beside their project ({ addonId, path }), the only ones the main
// process shows or copies, and the Python modules a tutorial checks the providers' Python for.
export const tutorialPluginSamples = Object.freeze(tutorials.flatMap((tutorial) => tutorial.pluginSamples ?? []));
export const tutorialPythonModules = Object.freeze([...new Set(tutorials.flatMap((tutorial) => tutorial.pythonModules ?? []))]);

// An example's name as people see it ("tankCalibration.kjt" is "Tank Calibration"), as src/exampleCatalog.mjs's exampleLabel names it;
// that module reads files, so it cannot be loaded in a page, and a test keeps the two the same.
export const exampleTitle = (fileName) => {
    const stem = String(fileName).split('/').at(-1).replace(/\.kjt$/, '');
    return `${stem.charAt(0).toUpperCase()}${stem.slice(1)}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
};

// How a tutorial says where it starts, in the list: an example by the name the Examples dialog gives it; a model beside the examples
// (dataSources/labVessel.kjt), which that dialog does not list, as a model.
export const tutorialStartLabel = (tutorial, exampleLabel = exampleTitle) => {
    if (tutorial.start.from !== 'example') return t('tutorials.start.emptyCanvas');
    return tutorial.start.example.includes('/') && !inCollection(tutorial.start.example) ? t('tutorials.start.model', { model: exampleTitle(tutorial.start.example) }) : t('tutorials.start.example', { example: exampleLabel(tutorial.start.example) });
};

const normalize = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

// The tutorials whose title, sentence, tags or starting example match every word of `query`, best first: a match in the title counts most,
// then a tag, then the rest. An empty query returns the whole list in its own order. `exampleLabel` turns an example's file name into the
// name people see ("Tank Calibration"), so it can be searched by that name too.
export function searchTutorials(query, { list = tutorials, exampleLabel = exampleTitle } = {}) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [...list];
    const scored = [];
    list.forEach((tutorial, index) => {
        const title = normalize(tutorial.title);
        const tags = normalize(tutorial.tags.join(' '));
        const rest = normalize(`${tutorial.summary} ${tutorial.start.from === 'example' ? `${exampleLabel(tutorial.start.example)} ${tutorial.start.example}` : 'empty canvas scratch'}`);
        let score = 0;
        for (const word of words) {
            const best = title.includes(word) ? 3 : tags.includes(word) ? 2 : rest.includes(word) ? 1 : 0;
            if (!best) return;
            score += best;
        }
        scored.push({ tutorial, score, index });
    });
    return scored.sort((a, b) => b.score - a.score || a.index - b.index).map((entry) => entry.tutorial);
}

// The list as the dialog shows it with nothing typed: one group per area that has a tutorial, in the areas' order.
export function groupTutorials(list = tutorials) {
    return tutorialAreas.map((area) => ({ ...area, tutorials: list.filter((tutorial) => tutorial.area === area.id) }))
        .filter((group) => group.tutorials.length);
}
