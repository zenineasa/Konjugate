/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A model's exact id as a person reads it: Claude's ids ("claude-fable-5-2", "claude-opus-4-1-20250805", the older
// "claude-3-5-sonnet-20241022") become "Claude Fable 5.2", "Claude Opus 4.1", "Claude 3.5 Sonnet"; any other id is shown as
// it is, since it is already what its provider calls it.
export function modelDisplayName(id) {
    const text = String(id ?? '').trim();
    const current = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(text);
    if (current) return `Claude ${current[1][0].toUpperCase()}${current[1].slice(1)} ${current[2]}${current[3] ? `.${current[3]}` : ''}`; // i18n-ignore: a model's name
    const older = /^claude-(\d+)(?:-(\d))?-([a-z]+)(?:-\d{8})?$/.exec(text);
    if (older) return `Claude ${older[1]}${older[2] ? `.${older[2]}` : ''} ${older[3][0].toUpperCase()}${older[3].slice(1)}`; // i18n-ignore: a model's name
    return text;
}
