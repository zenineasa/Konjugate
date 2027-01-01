/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The project's own copyright notice (docs/codingStyle.md): the years a file was worked on, its first and, once later, the year of its
// last change ("Copyright © 2026-2027 Zenin Easa Panthakkalakath"). Used by what writes a file with the notice in it (a recorded
// fixture) and by the check that a changed file's notice names the year it changed (tests/codingStyle.test.mjs).

export const copyrightOwner = 'Zenin Easa Panthakkalakath';

// The notice for a file first written in `first` and changed now.
export function copyrightNotice(first = 2026, now = new Date().getFullYear()) {
    return `Copyright © ${now > first ? `${first}-${now}` : first} ${copyrightOwner}`;
}

// The years a text's own notice names, { first, last }, or null when it has none: only the project's, not another author's.
export function noticeYears(text) {
    const found = /Copyright © (\d{4})(?:-(\d{4}))? Zenin Easa Panthakkalakath/.exec(text);
    return found ? { first: Number(found[1]), last: Number(found[2] ?? found[1]) } : null;
}
