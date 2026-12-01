/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A live twin's events go to its window as text (docs/proposals/twinFollowedStates.md, "What was measured"): a move's update for a room of
// two hundred signals is some 3 MB, which the bridge into the window's page copied value by value, for most of the time an hour took to
// play; text crosses it as one string and is read in the page. JSON has no NaN or infinity, which a model that runs away gives, so a
// number that is not finite is written as { "$number": "NaN" } and read back as the number; text with none is read as it is.

const tag = '$number';

export function eventText(update) {
    return JSON.stringify(update, (_key, value) => (typeof value === 'number' && !Number.isFinite(value) ? { [tag]: String(value) } : value));
}

export function eventFromText(text) {
    if (!text.includes(`"${tag}"`)) return JSON.parse(text);
    return JSON.parse(text, (_key, value) => (value !== null && typeof value === 'object' && typeof value[tag] === 'string' && Object.keys(value).length === 1 ? Number(value[tag]) : value));
}
