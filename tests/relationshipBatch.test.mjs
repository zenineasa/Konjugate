/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { batchedCurvePoints, createRelationshipBatch } from '../src/renderer/relationshipBatch.mjs';

const curveBetween = (from, to) => new THREE.CatmullRomCurve3([new THREE.Vector3(...from), new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2 - 0.55, 0), new THREE.Vector3(...to)]);
const rayAt = (x, y) => {
    const raycaster = new THREE.Raycaster(new THREE.Vector3(x, y, 10), new THREE.Vector3(0, 0, -1));
    raycaster.params.Line.threshold = 0.32;
    return raycaster;
};

test('picks the relationship under the ray as three.js picks a line: the stand-in, the point, and the sample of 42', () => {
    const scene = new THREE.Scene();
    const batch = createRelationshipBatch(THREE, scene);
    const first = batch.addLine(curveBetween([0, 0, 0], [4, 0, 0]), { color: 0xff0000, opacity: 0.92 });
    first.userData = { definition: { title: 'first' } };
    const second = batch.addLine(curveBetween([0, 5, 0], [4, 5, 0]), { color: 0x00ff00, opacity: 0.92 });
    second.userData = { definition: { title: 'second' } };
    const curve = curveBetween([0, 5, 0], [4, 5, 0]);
    const onSecond = curve.getPoint(0.75);
    const hits = rayAt(onSecond.x, onSecond.y).intersectObjects([batch.picker], true);
    assert.equal(hits[0].object, second);
    assert.ok(hits[0].point.distanceTo(new THREE.Vector3(onSecond.x, onSecond.y, 0)) < 0.32);
    assert.ok(Math.abs(hits[0].index - 0.75 * 42) <= 42 / (batchedCurvePoints - 1) + 1, `index ${hits[0].index}`);
    assert.equal(rayAt(2, 2.5).intersectObjects([batch.picker], true).length, 0, 'nothing between them');
});

test('a hidden relationship is not drawn and not picked, and shown again where it was', () => {
    const scene = new THREE.Scene();
    const batch = createRelationshipBatch(THREE, scene);
    const curve = curveBetween([0, 0, 0], [4, 0, 0]);
    const line = batch.addLine(curve, { color: 0x336699, opacity: 0.92 });
    const middle = curve.getPoint(0.5);
    line.visible = false;
    batch.flush();
    assert.equal(rayAt(middle.x, middle.y).intersectObjects([batch.picker], true).length, 0);
    const drawing = scene.children.find((child) => child.userData.kind === 'relationshipBatch');
    const colors = drawing.geometry.getAttribute('color').array;
    assert.ok(Array.from({ length: batchedCurvePoints }, (_, at) => colors[at * 4 + 3]).every((alpha) => alpha === 0), 'hidden: transparent');
    line.visible = true;
    batch.flush();
    assert.equal(rayAt(middle.x, middle.y).intersectObjects([batch.picker], true)[0].object, line);
    assert.equal(colors[3], Math.round(0.92 * 255));
    line.material.color.setHex(0x62e1d5);
    line.material.opacity = 1;
    assert.deepEqual(Array.from(colors.subarray(0, 4)), [0x62, 0xe1, 0xd5, 255]);
});

test('a curve moved is drawn and picked where it now is; many relationships grow the drawing; markers are instances', () => {
    const scene = new THREE.Scene();
    const batch = createRelationshipBatch(THREE, scene, { initialCapacity: 2 });
    const lines = Array.from({ length: 50 }, (_, at) => batch.addLine(curveBetween([0, at * 2, 0], [4, at * 2, 0]), { color: 0xffffff, opacity: 1 }));
    batch.flush();
    batch.setCurve(lines[7], curveBetween([10, 10, 0], [14, 10, 0]));
    const moved = curveBetween([10, 10, 0], [14, 10, 0]).getPoint(0.25);
    assert.equal(rayAt(moved.x, moved.y).intersectObjects([batch.picker], true)[0].object, lines[7]);
    const marker = batch.addMarker({ color: 0xff0000 });
    marker.position.set(1, 2, 0);
    marker.moved();
    batch.flush();
    const markers = scene.children.find((child) => child.userData.kind === 'relationshipMarkerBatch');
    const matrix = new THREE.Matrix4();
    markers.getMatrixAt(marker.instance, matrix);
    assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(matrix).toArray(), [1, 2, 0]);
    marker.remove();
    markers.getMatrixAt(marker.instance, matrix);
    assert.equal(new THREE.Vector3().setFromMatrixScale(matrix).length(), 0, 'removed: drawn at no size');
    assert.equal(batch.addMarker({ color: 0 }).instance, marker.instance, 'its instance used again');
    batch.dispose();
    assert.equal(scene.children.length, 0);
});
