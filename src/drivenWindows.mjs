/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Whether Konjugate's windows open off the screen. Only a driven run asks for it (the interaction tests, scripts/exploreApp.mjs; see
// docs/drivingTheApp.md, "Off the screen"): every window then opens hidden, and the driver (tests/drivers/offScreenWindows.mjs) shows,
// focuses and maximizes it in its own way, nowhere on the screen, so a run does not take the computer from the person using it.
// KONJUGATE_INTERACTION_DISPLAY=visible (the default on CI) keeps the windows on the screen; for a person's run this is never on.
let offScreen = process.argv.includes('--interaction-test')
    && (process.env.KONJUGATE_INTERACTION_DISPLAY || (process.env.CI ? 'visible' : 'hidden')) === 'hidden';

// Spread into a new window's options: { show: false } while windows open off the screen, else nothing.
export const windowShowOption = () => (offScreen ? { show: false } : {});
export const windowsOffScreen = () => offScreen;
// For the driver, which brings the windows onto the screen for a scenario that needs it, and takes them off again.
export function setWindowsOffScreen(value) {
    offScreen = Boolean(value);
}
