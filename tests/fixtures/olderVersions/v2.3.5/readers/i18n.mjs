/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Stand-in for v2.3.5's LocalizedError with that release's own projectFile.* English messages from src/locales/en/app.json,
// so tests/fixtures/olderVersions/v2.3.5/readers/projectFile.mjs stays verbatim from the v2.3.5 tag.

const releasedEnglish = {
    'projectFile.attachmentDamaged': 'The projects attachment {attachment} is damaged.',
    'projectFile.headerDamaged': 'The project header is damaged.',
    'projectFile.notProjectFile': 'This is not a Konjugate project file.',
    'projectFile.passwordRequired': 'A password is required.',
    'projectFile.payloadDamaged': 'The project payload is damaged.',
    'projectFile.saltInvalid': 'The project salt is invalid.',
    'projectFile.sectionsDamaged': 'The project payload sections are damaged.',
    'projectFile.unsafeKdf': 'The project contains unsafe key derivation settings.',
    'projectFile.unsupportedCompression': 'The project uses an unsupported compression method.',
    'projectFile.unsupportedKdf': 'The project uses an unsupported key derivation method.',
    'projectFile.unsupportedVersion': 'Konjugate project version {version} is not supported.',
    'projectFile.wrongPassword': 'The password is incorrect or the project has been modified.'
};

export class LocalizedError extends Error {
    constructor(key, values = {}) {
        const template = releasedEnglish[key] ?? key;
        super(template.replace(/\{(\w+)\}/g, (unused, name) => String(values[name] ?? `{${name}}`)));
        this.name = 'LocalizedError';
        this.key = key;
        this.values = values;
    }
}
