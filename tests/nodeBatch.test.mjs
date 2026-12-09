/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import { createNodeBatch } from '../src/renderer/nodeBatch.mjs';

const node = (shape, at, { color = 0x336699, opacity = 1 } = {}) => {
    const geometry = shape === 'sphere' ? new THREE.SphereGeometry(1, 8, 6) : shape === 'imported' ? new THREE.BufferGeometry() : new THREE.BoxGeometry(2, 1, 1);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, transparent: opacity < 1, opacity }));
    mesh.position.set(...at);
    mesh.userData.shape = shape;
    return mesh;
};
const shapeOf = (mesh) => (mesh.userData.shape === 'imported' ? null : mesh.userData.shape);

test('each node is an instance of its shape and opacity, where its mesh is, its own mesh not drawn and still picked', () => {
    const scene = new THREE.Scene();
    const batch = createNodeBatch(THREE, scene, { geometries: { box: new THREE.BoxGeometry(2, 1, 1), sphere: new THREE.SphereGeometry(1, 8, 6) }, initialCapacity: 1 });
    const meshes = [node('box', [1, 2, 3]), node('box', [4, 0, 0]), node('sphere', [0, 5, 0]), node('box', [0, 0, 9], { opacity: 0.55 }), node('imported', [7, 7, 7])];
    meshes.forEach((mesh) => scene.add(mesh));
    batch.sync(meshes, shapeOf);
    assert.deepEqual(batch.counts(), { 'box|1': 2, 'sphere|1': 1, 'box|0.55': 1 });
    assert.deepEqual(meshes.map((mesh) => mesh.material.visible), [false, false, false, false, true], 'an imported shape is drawn by its own mesh');
    const instanced = scene.children.find((child) => child.userData.kind === 'nodeBatch' && child.material.opacity === 1 && child.geometry.type === 'BoxGeometry');
    const matrix = new THREE.Matrix4();
    instanced.getMatrixAt(1, matrix);
    assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(matrix).toArray(), [4, 0, 0]);
    // Picked by its own mesh, as before (its world matrix as a frame leaves it).
    scene.updateMatrixWorld();
    const raycaster = new THREE.Raycaster(new THREE.Vector3(1, 2, 10), new THREE.Vector3(0, 0, -1));
    assert.equal(raycaster.intersectObjects(meshes)[0].object, meshes[0]);
});

test('what changed on a mesh since is what the next frame draws: moved, hidden, glowing, its material replaced', () => {
    const scene = new THREE.Scene();
    const batch = createNodeBatch(THREE, scene, { geometries: { box: new THREE.BoxGeometry(2, 1, 1) } });
    const meshes = [node('box', [0, 0, 0], { color: 0x000000 }), node('box', [3, 0, 0])];
    batch.sync(meshes, shapeOf);
    meshes[0].position.set(9, 9, 9);
    meshes[0].material.emissive.setHex(0x174d49);
    meshes[0].material.emissiveIntensity = 1;
    meshes[1].visible = false;
    batch.sync(meshes, shapeOf);
    const instanced = scene.children.find((child) => child.userData.kind === 'nodeBatch');
    assert.equal(instanced.count, 1);
    const matrix = new THREE.Matrix4();
    instanced.getMatrixAt(0, matrix);
    assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(matrix).toArray(), [9, 9, 9]);
    const color = new THREE.Color();
    instanced.getColorAt(0, color);
    assert.equal(color.getHex(), new THREE.Color(0x174d49).getHex(), 'its glow in its colour');
    meshes[0].material = new THREE.MeshStandardMaterial({ color: 0xff0000 });
    batch.sync(meshes, shapeOf);
    assert.equal(meshes[0].material.visible, false, 'a material put in its place is not drawn either');
    batch.dispose();
    assert.equal(scene.children.filter((child) => child.userData.kind === 'nodeBatch').length, 0);
});
