/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The categories the Examples explorer and the Welcome window browse the examples by. Two kinds, each a list on every
// example in examples/manifest.json (and on an add-on's example, in its plugin.json):
//
// - domains: the physics it models, the same words the component library's templates use (mechanical, thermal, ...);
// - topics: what it shows (a first model to open, a model fitted to data, one driven live, ...).
//
// An example is in every category it names. The order here is the order the tiles show; a value only an add-on uses comes
// after these, alphabetically. Names and one-line descriptions are in the language catalogs: a domain's name is the
// component library's (library.domain.<id>), its description examples.domain.<id>.description; a topic's name is
// examples.topic.<id>, its description examples.topic.<id>.description. No DOM and no Node: every window, the web
// edition and the tests load it.

export const exampleDomains = Object.freeze(['mechanical', 'thermal', 'electrical', 'robotics', 'control', 'fluid', 'transport', 'climate']);
export const exampleTopics = Object.freeze(['firstSteps', 'builtFromComponents', 'driveItLive', 'dataCalibration', 'digitalTwin', 'programs', 'fmi', 'papers']);

export const exampleFacets = Object.freeze(['domains', 'topics']);
const known = { domains: exampleDomains, topics: exampleTopics };

const capitalised = (id) => `${id.charAt(0).toUpperCase()}${id.slice(1)}`;

// A category's name in the language `t` gives (src/i18n.mjs): a domain's as the component library names it, a topic's its own;
// a value only an add-on uses, its own word capitalised. 'all' is every example.
export function exampleCategoryName(t, facet, id) {
    if (facet === 'all') return t('examples.all');
    if (facet === 'domains') return exampleDomains.includes(id) ? t(`library.domain.${id}`) : capitalised(id);
    return exampleTopics.includes(id) ? t(`examples.topic.${id}`) : capitalised(id);
}

// Its one-line description, or '' for a value only an add-on uses.
export function exampleCategoryDescription(t, facet, id) {
    if (facet === 'all') return t('examples.all.description');
    if (facet === 'domains') return exampleDomains.includes(id) ? t(`examples.domain.${id}.description`) : '';
    return exampleTopics.includes(id) ? t(`examples.topic.${id}.description`) : '';
}

const valuesOf = (example, facet) => (Array.isArray(example?.[facet]) ? example[facet] : []);

// The categories of one facet that have an example, in their order, each with its examples (in the list's own order).
export function categoriesOf(examples, facet) {
    const order = known[facet];
    const used = [...new Set(examples.flatMap((example) => valuesOf(example, facet)))];
    const ids = [...order.filter((id) => used.includes(id)), ...used.filter((id) => !order.includes(id)).sort()];
    return ids.map((id) => ({ facet, id, examples: examples.filter((example) => valuesOf(example, facet).includes(id)) }));
}

// The examples in a category ({ facet, id }); every example for null or { facet: 'all' }.
export function examplesInCategory(examples, category) {
    if (!category || category.facet === 'all') return [...examples];
    return examples.filter((example) => valuesOf(example, category.facet).includes(category.id));
}

const normalize = (text) => String(text ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

// The examples matching what is typed and the chips chosen, across every category. `chosen` is { domains: Set, topics: Set }:
// an example matches a facet's chips if it has any of them, and must match every facet that has a chip chosen. Every word
// typed must be in the example's name, description, or the names of its categories (`labelOf(facet, id)` gives a name).
export function searchExamples(examples, { query = '', chosen = {}, labelOf = (_facet, id) => id } = {}) {
    const words = normalize(query).split(/\s+/).filter(Boolean);
    return examples.filter((example) => {
        for (const facet of exampleFacets) {
            const picked = chosen[facet];
            if (picked?.size && !valuesOf(example, facet).some((id) => picked.has(id))) return false;
        }
        if (!words.length) return true;
        const haystack = normalize([
            example.label, example.description,
            ...exampleFacets.flatMap((facet) => valuesOf(example, facet).flatMap((id) => [id, labelOf(facet, id)]))
        ].join(' '));
        return words.every((word) => haystack.includes(word));
    });
}
