/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createHumanInput, gamepadName } from '../src/renderer/humanInput.mjs';

const ds4 = 'DUALSHOCK 4 Wireless Controller (STANDARD GAMEPAD)';
const pad = (index, id = ds4) => ({ index, id, mapping: 'standard', connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ value: 0, pressed: false })) });

// A page with the gamepads given, read once per poll; frames run by hand.
function fakeHost(gamepads) {
    return {
        navigator: { getGamepads: () => gamepads },
        document: { visibilityState: 'visible', hasFocus: () => true },
        requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
        addEventListener: () => {}, removeEventListener: () => {}
    };
}

test('two controllers of the same model are two devices: the first keeps its id, the second is told apart', () => {
    const gamepads = [pad(0), null, pad(2)];
    const input = createHumanInput({ host: fakeHost(gamepads) });
    input.start();
    assert.deepEqual(input.readings().map((reading) => [reading.id, reading.name]), [
        [ds4, 'DUALSHOCK 4 Wireless Controller'],
        [`${ds4} #2`, 'DUALSHOCK 4 Wireless Controller 2']
    ]);
    // Each one's stick read as its own.
    const moved = [];
    input.onReading((reading) => moved.push([reading.device.id, reading.control.index, reading.value]));
    gamepads[2].axes[1] = 1;
    input.simulated.poll();
    assert.deepEqual(moved, [[`${ds4} #2`, 1, 1]]);
    // The second unplugged: the first stays as it was.
    gamepads[2] = null;
    input.simulated.poll();
    assert.deepEqual(input.readings().map((reading) => reading.id), [ds4]);
    input.stop();
});

test('a controller keeps its number while it stays connected: the second of two stays #2 when the first is unplugged', () => {
    const gamepads = [pad(0), pad(1)];
    const input = createHumanInput({ host: fakeHost(gamepads) });
    input.start();
    const ids = () => input.readings().map((reading) => reading.id);
    assert.deepEqual(ids(), [ds4, `${ds4} #2`]);
    const moved = [];
    input.onReading((reading) => moved.push(reading.device.id));
    // The first unplugged mid-run: the second's stick still drives what #2 is bound to, not what the first was.
    gamepads[0] = null;
    input.simulated.poll();
    assert.deepEqual(ids(), [`${ds4} #2`]);
    assert.equal(input.isConnected({ kind: 'gamepad', id: ds4 }), false, 'The first\'s bindings say it is not plugged in.');
    gamepads[1].axes[0] = 1;
    input.simulated.poll();
    assert.deepEqual(moved, [`${ds4} #2`]);
    // Plugged back in (the browser may give it another index), it takes the number that was freed, and its bindings drive again.
    gamepads[2] = pad(2);
    input.simulated.poll();
    assert.deepEqual(ids().sort(), [ds4, `${ds4} #2`].sort());
    gamepads[2].axes[1] = -1;
    input.simulated.poll();
    assert.deepEqual(moved, [`${ds4} #2`, ds4]);
    // A third of the kind takes the lowest number free; another kind is numbered apart.
    gamepads[3] = pad(3);
    gamepads[4] = pad(4, 'Logitech Extreme 3D (Vendor: 046d Product: c215)');
    input.simulated.poll();
    assert.deepEqual(ids().sort(), [ds4, `${ds4} #2`, `${ds4} #3`, 'Logitech Extreme 3D (Vendor: 046d Product: c215)'].sort());
    input.stop();
});

test('a gamepad\'s name drops what the browser adds in brackets, and numbers a second of a kind', () => {
    assert.equal(gamepadName(ds4), 'DUALSHOCK 4 Wireless Controller');
    assert.equal(gamepadName(`${ds4} #3`), 'DUALSHOCK 4 Wireless Controller 3');
    assert.equal(gamepadName('Left joystick (simulated)'), 'Left joystick');
});

test('a window without focus reads its gamepads only while it is handed them, and polls on a timer while hidden', () => {
    const gamepads = [pad(0)];
    const host = fakeHost(gamepads);
    host.document.hasFocus = () => false;
    host.document.visibilityState = 'hidden';
    let timers = 0;
    host.setTimeout = () => { timers += 1; return timers; };
    host.clearTimeout = () => {};
    let follows = false;
    const input = createHumanInput({ host, followsFocus: () => follows });
    input.start();
    assert.ok(timers >= 1, 'A hidden window is polled on a timer.');
    const moved = [];
    input.onReading((reading) => moved.push(reading.value));
    gamepads[0].axes[0] = 0.8;
    input.simulated.poll();
    assert.deepEqual(moved, [], 'Not handed the controllers, a window without focus does not read them.');
    follows = true;
    gamepads[0].axes[0] = -0.6;
    input.simulated.poll();
    assert.equal(moved.length, 1, 'Handed the controllers, it reads them.');
    assert.ok(moved[0] < -0.5, 'The stick as it was moved (less its dead zone).');
    input.stop();
});
