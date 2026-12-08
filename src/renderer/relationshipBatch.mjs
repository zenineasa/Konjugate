/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A large model's relationships drawn as one: every relationship's curve a run of points in one indexed line geometry (one draw call), its
// colour and opacity per point, and the direction markers one instanced mesh. Each relationship drawn separately is a three.js line with a
// material of its own, which at 100,000 relationships is 100,000 draw calls a frame (about 10 s) and 1.9 GB of objects and the uniforms
// copied for each material (docs/proposals/largerProjects.md, stage 4).
//
// The renderer keeps an entry for each relationship either way ({ line, marker, definition }); here its line and marker are stand-ins
// with what the renderer reads and sets of them (visible, material.color.setHex, material.opacity, userData, scale.setScalar, position,
// quaternion), each write going into the shared drawing, so the code that colours, hides and selects relationships is the same for both.
// The stand-ins are picked by one object in the scene (`picker`), whose hits are what three.js gives for a line: the stand-in as `object`,
// the point, and the index of the sample along a curve of 42 (as the renderer's own lines are made), for a waypoint put where it is clicked.

export const batchedCurvePoints = 17;
const separateLineSamples = 42;

export function createRelationshipBatch(THREE, scene, { markerGeometry, initialCapacity = 1024 } = {}) {
    const points = batchedCurvePoints;
    let capacity = 0;
    let used = 0;
    // Each slot's curve as sampled (what is drawn while it is visible), and its bounding sphere (centre and radius) for picking.
    let samples = new Float32Array(0);
    let spheres = new Float32Array(0);
    let positions = new Float32Array(0);
    let colors = new Uint8Array(0);
    const lines = [];
    const geometry = new THREE.BufferGeometry();
    const material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    const drawing = new THREE.LineSegments(geometry, material);
    drawing.frustumCulled = false;
    drawing.userData.kind = 'relationshipBatch';
    scene.add(drawing);
    let dirtyFrom = Infinity;
    let dirtyTo = -1;
    let indexStale = false;

    const grow = (needed) => {
        if (needed <= capacity) return;
        const next = Math.max(needed, capacity * 2, initialCapacity);
        const copy = (from, Kind, size) => { const to = new Kind(next * size); to.set(from); return to; };
        samples = copy(samples, Float32Array, points * 3);
        positions = copy(positions, Float32Array, points * 3);
        colors = copy(colors, Uint8Array, points * 4);
        spheres = copy(spheres, Float32Array, 4);
        capacity = next;
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const colorAttribute = new THREE.BufferAttribute(colors, 4, true);
        geometry.setAttribute('color', colorAttribute);
        indexStale = true;
        dirtyFrom = 0;
        dirtyTo = used;
    };
    const touch = (slot) => {
        dirtyFrom = Math.min(dirtyFrom, slot);
        dirtyTo = Math.max(dirtyTo, slot + 1);
    };
    // A slot's positions: its curve while it is shown, else every point at its start (a line of no length, which draws nothing).
    const writePositions = (slot) => {
        const base = slot * points * 3;
        if (lines[slot].shown) positions.set(samples.subarray(base, base + points * 3), base);
        else for (let at = 0; at < points; ++at) positions.set(samples.subarray(base, base + 3), base + at * 3);
        touch(slot);
    };
    const writeColors = (slot) => {
        const line = lines[slot];
        const base = slot * points * 4;
        const alpha = line.shown ? Math.round(Math.max(0, Math.min(1, line.alpha)) * 255) : 0;
        for (let at = 0; at < points; ++at) {
            colors[base + at * 4] = line.rgb[0];
            colors[base + at * 4 + 1] = line.rgb[1];
            colors[base + at * 4 + 2] = line.rgb[2];
            colors[base + at * 4 + 3] = alpha;
        }
        touch(slot);
    };
    const writeCurve = (slot, curve) => {
        const base = slot * points * 3;
        const sampled = curve.getPoints(points - 1);
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        sampled.forEach((point, at) => {
            samples[base + at * 3] = point.x;
            samples[base + at * 3 + 1] = point.y;
            samples[base + at * 3 + 2] = point.z;
            minX = Math.min(minX, point.x); minY = Math.min(minY, point.y); minZ = Math.min(minZ, point.z);
            maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y); maxZ = Math.max(maxZ, point.z);
        });
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2;
        let radius = 0;
        for (let at = 0; at < points; ++at) {
            radius = Math.max(radius, Math.hypot(samples[base + at * 3] - cx, samples[base + at * 3 + 1] - cy, samples[base + at * 3 + 2] - cz));
        }
        spheres.set([cx, cy, cz, radius], slot * 4);
        writePositions(slot);
    };

    // The stand-in for a relationship's line.
    class BatchedLine {
        constructor(slot) {
            this.slot = slot;
            this.isBatchedLine = true;
            this.shown = true;
            this.rgb = [255, 255, 255];
            this.alpha = 1;
            this.userData = {};
            this.renderOrder = 0;
            const line = this;
            this.material = {
                color: { setHex(hex) { line.setColor(hex); }, getHex: () => (line.rgb[0] << 16) | (line.rgb[1] << 8) | line.rgb[2] },
                get opacity() { return line.alpha; },
                set opacity(value) { if (value !== line.alpha) { line.alpha = value; writeColors(line.slot); } },
                transparent: true,
                needsUpdate: false,
                dispose() {}
            };
            this.geometry = { dispose() {} };
        }
        get visible() { return this.shown; }
        set visible(value) {
            const shown = Boolean(value);
            if (shown === this.shown) return;
            this.shown = shown;
            writePositions(this.slot);
            writeColors(this.slot);
        }
        setColor(hex) {
            const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
            if (rgb.every((value, at) => value === this.rgb[at])) return;
            this.rgb = rgb;
            writeColors(this.slot);
        }
    }

    // ---- Direction markers: one instanced cone, an instance for each directed relationship ------------------------------------------
    let markerCapacity = 0;
    let markers = null;
    const freeMarkers = [];
    let markerCount = 0;
    const markerDirty = new Set();
    const markerMatrix = new THREE.Matrix4();
    const markerColor = new THREE.Color();
    const hiddenScale = new THREE.Vector3(0, 0, 0);
    const growMarkers = (needed) => {
        if (needed <= markerCapacity) return;
        const next = Math.max(needed, markerCapacity * 2, 256);
        const made = new THREE.InstancedMesh(markerGeometry ?? new THREE.ConeGeometry(0.14, 0.42, 14), new THREE.MeshBasicMaterial({ depthTest: false }), next);
        made.frustumCulled = false;
        made.renderOrder = 8;
        made.userData.kind = 'relationshipMarkerBatch';
        made.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        made.setColorAt(0, markerColor.set(0xffffff));
        if (markers) {
            made.instanceMatrix.array.set(markers.instanceMatrix.array);
            made.instanceColor.array.set(markers.instanceColor.array);
            scene.remove(markers);
            markers.dispose();
        }
        made.count = markerCount;
        scene.add(made);
        markers = made;
        markerCapacity = next;
    };
    class BatchedMarker {
        constructor(instance) {
            this.instance = instance;
            this.isBatchedMarker = true;
            this.shown = true;
            this.factor = 1;
            this.position = new THREE.Vector3();
            this.quaternion = new THREE.Quaternion();
            this.userData = {};
            this.renderOrder = 8;
            const marker = this;
            this.scale = { setScalar(value) { if (value !== marker.factor) { marker.factor = value; marker.moved(); } } };
            this.material = {
                color: { setHex(hex) { markers.setColorAt(marker.instance, markerColor.setHex(hex)); markers.instanceColor.needsUpdate = true; } },
                opacity: 1,
                transparent: false,
                needsUpdate: false,
                dispose() {}
            };
            this.geometry = { dispose() {} };
        }
        get visible() { return this.shown; }
        set visible(value) { if (Boolean(value) !== this.shown) { this.shown = Boolean(value); this.moved(); } }
        // Its place, turn or size changed (positionDirectionMarker says so after setting position and quaternion).
        moved() { markerDirty.add(this); }
        remove() {
            this.shown = false;
            this.write();
            freeMarkers.push(this.instance);
            markerDirty.delete(this);
        }
        write() {
            if (this.shown) markerMatrix.compose(this.position, this.quaternion, new THREE.Vector3(this.factor, this.factor, this.factor));
            else markerMatrix.compose(this.position, this.quaternion, hiddenScale);
            markers.setMatrixAt(this.instance, markerMatrix);
            markers.instanceMatrix.needsUpdate = true;
        }
    }

    // ---- Picking: the relationship nearest the ray, as three.js picks a line ----------------------------------------------------------
    const picker = new THREE.Object3D();
    picker.userData.kind = 'relationshipBatchPicker';
    const start = new THREE.Vector3();
    const end = new THREE.Vector3();
    const centre = new THREE.Vector3();
    const onRay = new THREE.Vector3();
    const onSegment = new THREE.Vector3();
    picker.raycast = (raycaster, intersects) => {
        const ray = raycaster.ray;
        const threshold = raycaster.params.Line?.threshold ?? 1;
        const thresholdSq = threshold * threshold;
        for (let slot = 0; slot < used; ++slot) {
            const line = lines[slot];
            if (!line.shown) continue;
            centre.set(spheres[slot * 4], spheres[slot * 4 + 1], spheres[slot * 4 + 2]);
            const reach = spheres[slot * 4 + 3] + threshold;
            if (ray.distanceSqToPoint(centre) > reach * reach) continue;
            let best = null;
            const base = slot * points * 3;
            for (let at = 0; at < points - 1; ++at) {
                start.fromArray(samples, base + at * 3);
                end.fromArray(samples, base + at * 3 + 3);
                const apart = ray.distanceSqToSegment(start, end, onRay, onSegment);
                if (apart > thresholdSq) continue;
                const distance = ray.origin.distanceTo(onRay);
                if (distance < raycaster.near || distance > raycaster.far) continue;
                // The segment the ray passes closest to (several are within reach of a short curve): where the click was along it.
                if (!best || apart < best.apart) {
                    // The sample of a 42-sample curve this segment starts at, as a separately drawn line's hit would give it.
                    best = { apart, distance, point: onSegment.clone(), index: Math.round(at * separateLineSamples / (points - 1)), object: line, face: null };
                }
            }
            if (best) {
                delete best.apart;
                intersects.push(best);
            }
        }
    };

    return {
        picker,
        // A relationship drawn: its curve, colour and opacity; gives its line's stand-in.
        addLine(curve, { color, opacity }) {
            grow(used + 1);
            const slot = used;
            used += 1;
            const line = new BatchedLine(slot);
            lines[slot] = line;
            line.rgb = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
            line.alpha = opacity;
            writeCurve(slot, curve);
            writeColors(slot);
            return line;
        },
        // Its curve moved (an end, a bend).
        setCurve(line, curve) {
            writeCurve(line.slot, curve);
        },
        addMarker({ color, opacity = 1 }) {
            const instance = freeMarkers.pop() ?? markerCount;
            if (instance === markerCount) {
                growMarkers(markerCount + 1);
                markerCount += 1;
                markers.count = markerCount;
            }
            const marker = new BatchedMarker(instance);
            marker.material.color.setHex(color);
            marker.material.opacity = opacity;
            marker.moved();
            return marker;
        },
        // What changed since the last frame, sent to the graphics card: called before each frame is drawn.
        flush() {
            if (indexStale) {
                indexStale = false;
                const index = new Uint32Array(capacity * (points - 1) * 2);
                for (let slot = 0; slot < capacity; ++slot) {
                    for (let at = 0; at < points - 1; ++at) {
                        index[(slot * (points - 1) + at) * 2] = slot * points + at;
                        index[(slot * (points - 1) + at) * 2 + 1] = slot * points + at + 1;
                    }
                }
                geometry.setIndex(new THREE.BufferAttribute(index, 1));
            }
            geometry.setDrawRange(0, used * (points - 1) * 2);
            if (dirtyTo > dirtyFrom) {
                for (const [name, size] of [['position', 3], ['color', 4]]) {
                    const attribute = geometry.getAttribute(name);
                    attribute.clearUpdateRanges();
                    attribute.addUpdateRange(dirtyFrom * points * size, (dirtyTo - dirtyFrom) * points * size);
                    attribute.needsUpdate = true;
                }
                dirtyFrom = Infinity;
                dirtyTo = -1;
            }
            markerDirty.forEach((marker) => marker.write());
            markerDirty.clear();
        },
        get size() { return used; },
        dispose() {
            scene.remove(drawing);
            geometry.dispose();
            material.dispose();
            if (markers) {
                scene.remove(markers);
                markers.geometry.dispose();
                markers.material.dispose();
                markers.dispose();
            }
        }
    };
}
