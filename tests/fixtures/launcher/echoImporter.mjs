/* Copyright © 2026 Zenin Easa Panthakkalakath */

export default async function importData({ files, helpers, options }) {
    // A binary file comes as bytes: what was read of it goes back as text files of the other roles.
    const binary = files.find((file) => file.data);
    if (binary) {
        const total = binary.data.reduce((sum, byte) => sum + byte, 0);
        const derived = options?.derive ?? [{ role: 'data', name: 'from-extract.csv', text: `bytes,sum\n${binary.data.length},${total}\n`, source: binary.name }];
        return { ok: true, data: { bytes: binary.data.length, isBytes: binary.data instanceof Uint8Array, text: binary.text ?? null }, derived, report: { errors: [], warnings: [], summary: {} } };
    }
    // A folder role's files: what the importer is given of them (docs/addonDevelopment.md, folderInputs).
    if (files.some((file) => file.folder)) {
        return { ok: true, data: { files: files.map(({ role, name, text, folder }) => ({ role, name, text, folder })) }, report: { errors: [], warnings: [], summary: {} } };
    }
    const text = files.find((file) => file.role === 'data')?.text ?? '';
    if (text.startsWith('boom')) throw new Error('boom');
    if (text.startsWith('progress')) {
        for (let done = 0; done <= 4; done += 1) { helpers.progress({ done, total: 4, message: `part ${done}` }); await new Promise((resolve) => setTimeout(resolve, 250)); }
        helpers.progress({ done: 'nonsense', total: 4 });
        return { ok: true, data: { reported: true }, report: { errors: [], warnings: [], summary: {} } };
    }
    if (text.startsWith('hang')) await new Promise(() => {});
    if (text.startsWith('bad')) return { nope: true };
    if (text.startsWith('data-only')) return { ok: true, data: { received: options?.stage ?? null, files: files.length }, report: { errors: [], warnings: [], summary: {} } };
    if (text.startsWith('operations')) {
        const { document, references } = helpers.applyOperations([
            { kind: 'addNode', ref: 'a', name: 'Alpha' }, { kind: 'addState', nodeRef: 'a', ref: 'x', name: 'X', symbol: 'x', initialValue: 1 },
            { kind: 'addSourceTerm', nodeRef: 'a', outputStateRef: 'x', latex: '-x' }
        ]);
        return { ok: true, document, data: { references }, parameterIndex: [], report: { errors: [], warnings: [], summary: {} } };
    }
    // A model whose node runs the program the options give (docs/proposals/solverPlugins.md, recommendation 8).
    if (text.startsWith('program')) {
        const document = { format: 'konjugate', version: 1, nodes: [{ id: 1, name: 'Solver', states: [], sourceTerms: [], implementation: options.implementation }], edges: [], ...(options.component ? { component: options.component } : {}) };
        return { ok: true, document, parameterIndex: [], report: { errors: [], warnings: [], summary: {} } };
    }
    const extra = await helpers.readPackageJson('data/extra.json');
    return {
        ok: true,
        document: { format: 'konjugate', version: 1, nodes: [], edges: [] },
        parameterIndex: [], report: { errors: [], warnings: [], summary: { text: text.trim(), extra: extra.value } }
    };
}
