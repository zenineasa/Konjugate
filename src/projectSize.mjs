/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How long a project's model can be as one piece of text, and how to tell the errors that say it is longer, so a model too large for
// this version is said to be too large, with its size, and never damaged (docs/proposals/largerProjects.md, recommendation 1). Free of
// Node and browser APIs: the desktop's project file layer, the web edition's and the windows share it.

// The longest string V8 makes, in Node, Electron and Chrome alike on 64-bit: 2^29 − 24 characters.
export const maximumTextLength = 2 ** 29 - 24;

// A length in bytes or characters as the whole megabytes (10^6) a message gives, rounded up so a size just past a limit never reads as it.
export const megabytes = (length) => Math.ceil(length / 1e6);

// Whether an error says a text, or the buffer it would be made from, is longer than can be made: Node's own codes for a string or a
// buffer past its limit (zlib's maxOutputLength among them), and the RangeError JSON.stringify and string building throw in a window.
export function isTooLongForText(error) {
    if (error?.code === 'ERR_STRING_TOO_LONG' || error?.code === 'ERR_BUFFER_TOO_LARGE') return true;
    return error instanceof RangeError && /invalid string length/i.test(String(error.message));
}
