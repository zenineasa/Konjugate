/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A large model's nodes drawn as a few instanced meshes: one for each shape and opacity, each node an instance with its place, turn, size
// and colour. Each node drawn as a mesh of its own is a draw call a frame and a material compiled with uniforms of its own, which at 25,000
// nodes is seconds a frame and hundreds of megabytes (docs/proposals/largerProjects.md, stage 4).
//
// Each node keeps its mesh: it is what is picked, dragged, turned, scaled and labelled, and what the rest of the renderer changes. Only its
// material is told not to draw (three.js then skips it when drawing and never compiles it, and still picks it), and `sync` copies every
// node's mesh into the instances before a frame: its place, turn and size, and its material's colour, with its emissive glow added
// (the glow a relationship's ends are picked by) and its opacity choosing its instanced mesh. Copied whole each frame rather than kept in
// step, so nothing that changes a node (a drag, a material replaced, a colour) has to say so. A node whose shape is none of the batched
// ones (an imported shape) is drawn by its own mesh as before.

export function createNodeBatch(THREE, scene, { geometries, initialCapacity = 256 }) {
    const groups = new Map();
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    const glow = new THREE.Color();

    const groupFor = (shape, opacity) => {
        const key = `${shape}|${opacity}`;
        let group = groups.get(key);
        if (!group) {
            group = { shape, opacity, mesh: null, capacity: 0, count: 0 };
            groups.set(key, group);
        }
        return group;
    };
    const grow = (group, needed) => {
        if (needed <= group.capacity) return;
        const capacity = Math.max(needed, group.capacity * 2, initialCapacity);
        const transparent = group.opacity < 1;
        const material = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.2, roughness: 0.42, transparent, opacity: group.opacity });
        const mesh = new THREE.InstancedMesh(geometries[group.shape], material, capacity);
        mesh.frustumCulled = false;
        mesh.userData.kind = 'nodeBatch';
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.setColorAt(0, color.set(0xffffff));
        if (group.mesh) {
            scene.remove(group.mesh);
            group.mesh.material.dispose();
            group.mesh.dispose();
        }
        scene.add(mesh);
        group.mesh = mesh;
        group.capacity = capacity;
    };

    return {
        // Every node's mesh copied into the instances: `shapeOf(mesh)` is its batched shape, or null for one drawn by its own mesh.
        sync(meshes, shapeOf) {
            groups.forEach((group) => { group.count = 0; });
            for (const mesh of meshes) {
                const shape = shapeOf(mesh);
                if (!shape || !geometries[shape]) {
                    if (mesh.material && mesh.material.visible === false && mesh.userData.drawnInBatch) {
                        mesh.material.visible = true;
                        mesh.userData.drawnInBatch = false;
                    }
                    continue;
                }
                const material = mesh.material;
                if (material.visible !== false) material.visible = false;
                mesh.userData.drawnInBatch = true;
                if (!mesh.visible) continue;
                const group = groupFor(shape, material.transparent ? material.opacity : 1);
                grow(group, group.count + 1);
                mesh.updateMatrix();
                matrix.copy(mesh.matrix);
                group.mesh.setMatrixAt(group.count, matrix);
                color.copy(material.color);
                if (material.emissive && material.emissiveIntensity) color.add(glow.copy(material.emissive).multiplyScalar(material.emissiveIntensity));
                group.mesh.setColorAt(group.count, color);
                group.count += 1;
            }
            groups.forEach((group) => {
                if (!group.mesh) return;
                group.mesh.count = group.count;
                group.mesh.instanceMatrix.needsUpdate = true;
                if (group.mesh.instanceColor) group.mesh.instanceColor.needsUpdate = true;
            });
        },
        // How many nodes each instanced mesh draws, by shape and opacity.
        counts() {
            return Object.fromEntries([...groups.values()].map((group) => [`${group.shape}|${group.opacity}`, group.count]));
        },
        dispose() {
            groups.forEach((group) => {
                if (!group.mesh) return;
                scene.remove(group.mesh);
                group.mesh.material.dispose();
                group.mesh.dispose();
            });
            groups.clear();
            Object.values(geometries).forEach((geometry) => geometry.dispose());
        }
    };
}
