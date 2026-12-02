/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Lay out and dress a model" (docs/proposals/tutorials.md), starting from the Heated Water Tank example: a node moved with the Move tool,
// another given a shape from the shape library and made taller, the camera locked to a flat plane, and the labels' detail changed. None
// of it changes how the model runs; it is how a model is read.

import { t } from '../i18n.mjs';

export const layoutModelValues = Object.freeze({
    heater: 'Electric heater',
    tank: 'Water tank',
    // The shape's domain is the shape library's button, in the person's language; its name is the shape's own, as the library has it.
    shape: Object.freeze({ id: 'fluid/tank', name: 'Tank', get domain() { return t('library.domain.fluid'); } }),
    scaleY: 1.5
});
const values = layoutModelValues;

const nodeNamed = (document, name) => (document?.nodes ?? []).find((node) => node.name === name);
const moved = (document, start) => JSON.stringify(nodeNamed(document, values.heater)?.position) !== JSON.stringify(nodeNamed(start, values.heater)?.position);
const shaped = (document, start) => JSON.stringify(nodeNamed(document, values.tank)?.appearance) !== JSON.stringify(nodeNamed(start, values.tank)?.appearance);
const taller = (document) => Number(nodeNamed(document, values.tank)?.scale?.[1]) === values.scaleY;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.layoutModel.welcome.title'); },
        get text() { return t('tutorials.layoutModel.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.layoutModel.welcome.next'); }, done: () => true
    },
    {
        id: 'move',
        get title() { return t('tutorials.layoutModel.move.title'); },
        get text() { return t('tutorials.layoutModel.move.text', { heater: values.heater }); },
        target: (ui) => (ui.tool === 'move' ? ui.labelOf(values.heater) : '[data-tool="move"]'), skip: 'moveNode', node: values.heater, offset: [2.5, 0, 0],
        done: ({ document, start }) => moved(document, start)
    },
    {
        id: 'shape',
        get title() { return t('tutorials.layoutModel.shape.title'); },
        get text() { return t('tutorials.layoutModel.shape.text', { tank: values.tank, shapeDomain: values.shape.domain, shapeName: values.shape.name }); },
        target: (ui) => (ui.shapeLibraryOpen ? '#shapeLibraryApply' : ui.nodeEditorFor === values.tank ? (ui.appearanceTabShown ? '#editBrowseShapeLibrary' : '#nodeEditor [data-editor-tab="appearance"]') : ui.labelOf(values.tank)),
        skip: 'applyShape', node: values.tank, shapeId: values.shape.id,
        done: ({ document, start }) => shaped(document, start)
    },
    {
        id: 'scale',
        get title() { return t('tutorials.layoutModel.scale.title'); },
        get text() { return t('tutorials.layoutModel.scale.text', { scaleY: values.scaleY }); },
        target: (ui) => (ui.nodeEditorFor === values.tank && ui.appearanceTabShown ? '#editNodeScaleY' : ui.labelOf(values.tank)),
        skip: 'setNodeScale', node: values.tank, axis: 'Y', value: values.scaleY,
        done: ({ document }) => taller(document)
    },
    {
        id: 'flatten',
        get title() { return t('tutorials.layoutModel.flatten.title'); },
        get text() { return t('tutorials.layoutModel.flatten.text'); },
        target: '#lock2DButton', skip: 'lock2D',
        done: ({ ui }) => ui.lockedTo2D
    },
    {
        id: 'labels',
        get title() { return t('tutorials.layoutModel.labels.title'); },
        get text() { return t('tutorials.layoutModel.labels.text'); },
        target: '#nodeLabelsButton', skip: 'cycleNodeLabels',
        done: ({ ui }) => ui.labelDetailChanged
    },
    {
        id: 'finish',
        get title() { return t('tutorials.layoutModel.finish.title'); },
        get text() { return t('tutorials.layoutModel.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.layoutModel.finish.next'); }, done: () => false
    }
]);

export const layoutModel = Object.freeze({
    id: 'layoutModel',
    get title() { return t('tutorials.layoutModel.title'); },
    get summary() { return t('tutorials.layoutModel.summary'); },
    minutes: 3,
    area: 'modelling',
    tags: ['layout', 'move', 'rotate', 'scale', 'transform', 'appearance', 'shape library', 'shape', '3D model', '2D', 'lock', 'labels', 'detail', 'view', 'camera'],
    start: { from: 'example', example: 'heatedWaterTank.kjt' },
    editions: ['desktop', 'web'],
    steps
});
