/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's windows off the screen, for a driven run that does not take the computer from the person using it (docs/drivingTheApp.md,
// "Off the screen"). Every window opens hidden (src/drivenWindows.mjs) and is never put on the screen: what would show, focus, maximize,
// minimize or restore it is done here instead, as the window would have it, nowhere on the screen. A window that was never shown is still
// drawn by Chromium as a visible one (document.hidden false, requestAnimationFrame at full rate, capturePage works), and the driver sends
// its input to the window, not to the screen, so the scenarios run on it as on a window in front. What stays different:
//   - focus is the driver's: the window shown or focused last is the focused one (BrowserWindow.getFocusedWindow, isFocused, the
//     'focus'/'blur' events, and the page's document.hasFocus() through webContents.focus()), and no other application loses its own;
//   - a window minimized, maximized or full screen is only said to be (isMinimized, the 'minimize' event): its page still draws, so document.hidden stays false;
//   - nothing native is shown: no menu bar, no Dock icon (on macOS the app is an accessory one while off the screen, so it is not in
//     the application switcher either), and the system's own dialogs are already answered (nativeDialogAnswers.mjs).
// A scenario that needs the real screen (marked needsScreen in tests/interactionRunner.mjs) has the windows brought onto it, as they
// were, and taken off again after it: setOffScreen(false), then setOffScreen(true).

import { app, BrowserWindow, screen } from 'electron';
import { setWindowsOffScreen, windowsOffScreen } from '../../src/drivenWindows.mjs';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let installed = null;

export function installWindowDisplay() {
    if (installed) return installed;
    const prototype = BrowserWindow.prototype;
    const original = {};
    for (const name of ['show', 'showInactive', 'hide', 'focus', 'blur', 'moveTop', 'minimize', 'restore', 'maximize', 'unmaximize',
        'setFullScreen', 'isVisible', 'isFocused', 'isMinimized', 'isMaximized', 'isFullScreen']) {
        original[name] = prototype[name];
        if (typeof original[name] !== 'function') throw new Error(`Windows cannot be kept off the screen: BrowserWindow has no ${name}().`);
    }
    const originalGetFocusedWindow = BrowserWindow.getFocusedWindow;
    const originalAppFocus = app.focus;

    // Each window as it would be on the screen: shown, minimized, maximized (with the bounds it had before), and the one focused.
    const states = new WeakMap();
    const stateOf = (win) => {
        let state = states.get(win);
        if (!state) states.set(win, state = { shown: false, minimized: false, maximized: false, fullScreen: false, normalBounds: null });
        return state;
    };
    let focused = null;
    // The windows, the one focused last at the end: when the focused window closes, hides, minimizes or is blurred, the system hands
    // the focus to the window used before it that is still shown, and so does this.
    let order = [];
    const alive = (win) => win && !win.isDestroyed();
    const onScreenNow = (win) => alive(win) && stateOf(win).shown && !stateOf(win).minimized;

    const blurWindow = (win, { passOn = true } = {}) => {
        if (focused !== win) return;
        focused = null;
        if (alive(win)) {
            try { win.blurWebView(); } catch { /* its page is gone */ }
            win.emit('blur');
        }
        if (!passOn) return;
        order = order.filter(alive);
        const next = order.findLast((candidate) => candidate !== win && onScreenNow(candidate));
        if (next) focusWindow(next);
    };
    function focusWindow(win) {
        if (!alive(win)) return;
        const state = stateOf(win);
        state.shown = true;
        if (state.minimized) {
            state.minimized = false;
            win.emit('restore');
        }
        order = [...order.filter((other) => other !== win && alive(other)), win];
        if (focused === win) {
            focusPage(win);
            return;
        }
        if (alive(focused)) blurWindow(focused, { passOn: false });
        focused = win;
        focusPage(win);
        win.emit('focus');
    }
    // The page takes the keyboard back as well as the window: blurWebView (above) takes it from the page, and webContents.focus() alone
    // does not give it back to a window off the screen on macOS, so a window focused again after another kept document.hasFocus() false
    // for the rest of the run, and a math field left with Tab said nothing changed.
    function focusPage(win) {
        win.webContents.focus();
        try { win.focusOnWebView(); } catch { /* its page is gone */ }
    }

    const offScreen = () => windowsOffScreen();
    const replace = (name, offScreenVersion) => {
        prototype[name] = function (...args) {
            return offScreen() ? offScreenVersion.call(this, ...args) : original[name].apply(this, args);
        };
    };
    replace('show', function () { focusWindow(this); });
    replace('showInactive', function () { stateOf(this).shown = true; });
    replace('hide', function () {
        stateOf(this).shown = false;
        blurWindow(this);
    });
    replace('focus', function () { focusWindow(this); });
    replace('blur', function () { blurWindow(this); });
    replace('moveTop', function () {});
    replace('minimize', function () {
        const state = stateOf(this);
        if (state.minimized) return;
        state.minimized = true;
        blurWindow(this);
        this.emit('minimize');
    });
    replace('restore', function () {
        const state = stateOf(this);
        state.shown = true;
        if (state.minimized) {
            state.minimized = false;
            this.emit('restore');
        }
    });
    // Maximized as the system would: to the work area of its display, its bounds before kept for unmaximize. Maximizing shows a window.
    replace('maximize', function () {
        const state = stateOf(this);
        state.shown = true;
        if (state.maximized) return;
        state.normalBounds = this.getBounds();
        this.setBounds(screen.getDisplayMatching(state.normalBounds).workArea);
        state.maximized = true;
        this.emit('maximize');
    });
    replace('unmaximize', function () {
        const state = stateOf(this);
        if (!state.maximized) return;
        state.maximized = false;
        if (state.normalBounds) this.setBounds(state.normalBounds);
        this.emit('unmaximize');
    });
    // Full screen (the title bar's maximize button on macOS) is said, not done: a full-screen window takes a space of the screen of its own.
    replace('setFullScreen', function (flag) {
        const state = stateOf(this);
        if (Boolean(flag) === state.fullScreen) return;
        state.fullScreen = Boolean(flag);
        if (flag) state.shown = true;
        this.emit(flag ? 'enter-full-screen' : 'leave-full-screen');
    });
    replace('isFullScreen', function () { return stateOf(this).fullScreen; });
    replace('isVisible', function () { const state = stateOf(this); return state.shown && !state.minimized; });
    replace('isFocused', function () { return focused === this; });
    replace('isMinimized', function () { return stateOf(this).minimized; });
    replace('isMaximized', function () { return stateOf(this).maximized; });
    BrowserWindow.getFocusedWindow = function () {
        if (!offScreen()) return originalGetFocusedWindow.call(BrowserWindow);
        return alive(focused) && stateOf(focused).shown && !stateOf(focused).minimized ? focused : null;
    };
    // Making the app active would take the front from whichever application the person is using.
    app.focus = function (...args) {
        if (!offScreen()) return originalAppFocus.apply(app, args);
        return undefined;
    };

    // A window opens shown and focused, as it would on the screen (Konjugate's own windows open shown; the one that opens hidden,
    // an add-on's launcher, shows itself when ready, which only moves the focus to it sooner). The project window opened before this.
    const opened = (win) => {
        // Closed while focused: the focus goes to the window before it (a window going on its own, as a person's close does).
        win.once('closed', () => {
            if (offScreen() && focused === win) blurWindow(win);
            order = order.filter((other) => other !== win);
        });
        // A page loaded into the focused window has the focus, as one loaded into the window in front does.
        win.webContents.on('did-finish-load', () => {
            if (offScreen() && focused === win && alive(win)) focusPage(win);
        });
        if (offScreen()) focusWindow(win);
    };
    // On macOS the app leaves the Dock and the application switcher (⌘-Tab) while its windows are off the screen: nothing to click or
    // switch to by mistake, and nothing a person could bring in front.
    const keepOutOfTheDock = (out) => {
        if (process.platform === 'darwin') app.setActivationPolicy(out ? 'accessory' : 'regular');
    };
    if (offScreen()) keepOutOfTheDock(true);
    app.on('browser-window-created', (_event, win) => opened(win));
    for (const win of BrowserWindow.getAllWindows()) opened(win);

    installed = {
        offScreen,
        // Takes the windows off the screen (true) or brings them onto it as they were (false), and waits for the system to have done it.
        async setOffScreen(value) {
            if (Boolean(value) === offScreen()) return;
            const windows = BrowserWindow.getAllWindows().filter(alive);
            if (value) {
                const wasFocused = originalGetFocusedWindow.call(BrowserWindow);
                for (const win of windows) {
                    const state = stateOf(win);
                    state.minimized = original.isMinimized.call(win);
                    state.shown = original.isVisible.call(win) || state.minimized;
                    state.maximized = original.isMaximized.call(win);
                    // A window hidden after it was shown stops drawing unless it is told not to throttle (one never shown draws anyway).
                    win.webContents.setBackgroundThrottling(false);
                }
                setWindowsOffScreen(true);
                for (const win of windows) original.hide.call(win);
                focused = null;
                order = windows.filter((win) => win !== wasFocused);
                const front = alive(wasFocused) ? wasFocused : windows.find((win) => stateOf(win).shown && !stateOf(win).minimized);
                if (front) focusWindow(front);
                // An active app with no window on the screen would keep the keyboard from the application behind it.
                if (process.platform === 'darwin') app.hide();
                keepOutOfTheDock(true);
            } else {
                const wasFocused = alive(focused) ? focused : null;
                setWindowsOffScreen(false);
                keepOutOfTheDock(false);
                if (process.platform === 'darwin') app.show();
                for (const win of windows) {
                    const state = stateOf(win);
                    if (!state.shown) continue;
                    original.showInactive.call(win);
                    if (state.minimized) original.minimize.call(win);
                }
                if (wasFocused && !stateOf(wasFocused).minimized) {
                    original.show.call(wasFocused);
                    original.focus.call(wasFocused);
                }
                originalAppFocus.call(app, { steal: true });
            }
            await sleep(500);
        }
    };
    return installed;
}
