/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { highlightLabel, releaseNotesUrl, suggestedTutorialCount, suggestedTutorials, watchLibrary, watchVisibleLimit, welcomeLinks, welcomeSectionOrder } from '../src/welcomeModel.mjs';

test('the page always has its core sections, in order, and nothing conditional until it has content', () => {
    assert.deepEqual(welcomeSectionOrder(), ['heading', 'status', 'learn', 'community', 'footer']);
});

test('conditional sections slot into their place, with the posts, then the videos, above Learn by doing and the examples below it', () => {
    assert.deepEqual(welcomeSectionOrder({ hasRecommended: true, hasHighlight: true, hasVideos: true, hasPosts: true, hasExamples: true }),
        ['heading', 'status', 'recommended', 'highlight', 'blog', 'watch', 'learn', 'examples', 'community', 'footer']);
    assert.deepEqual(welcomeSectionOrder({ hasHighlight: true }), ['heading', 'status', 'highlight', 'learn', 'community', 'footer']);
    assert.deepEqual(welcomeSectionOrder({ hasPosts: true }), ['heading', 'status', 'blog', 'learn', 'community', 'footer']);
    assert.deepEqual(welcomeSectionOrder({ hasExamples: true, hasVideos: true }), ['heading', 'status', 'watch', 'learn', 'examples', 'community', 'footer']);
    assert.ok(!welcomeSectionOrder({ hasWhatsNew: true }).includes('whatsNew'), 'there is no What\'s new section any more');
});

test('whatever else appears, Learn by doing is always there, below the videos and posts and above the examples', () => {
    for (let bits = 0; bits < 32; bits += 1) {
        const order = welcomeSectionOrder({
            hasRecommended: Boolean(bits & 1), hasExamples: Boolean(bits & 2), hasHighlight: Boolean(bits & 4), hasVideos: Boolean(bits & 8), hasPosts: Boolean(bits & 16)
        });
        assert.ok(order.includes('learn'), `bits ${bits}`);
        for (const above of ['highlight', 'watch', 'blog']) if (order.includes(above)) assert.ok(order.indexOf(above) < order.indexOf('learn'), `${above}, bits ${bits}`);
        if (order.includes('examples')) assert.ok(order.indexOf('examples') > order.indexOf('learn'));
        if (order.includes('blog') && order.includes('watch')) assert.ok(order.indexOf('blog') < order.indexOf('watch'), 'the posts come before the videos');
        assert.equal(order[0], 'heading');
        assert.equal(order.at(-1), 'footer');
        assert.equal(order.at(-2), 'community');
    }
});

const groups = [
    { id: 'start', title: 'Start here', tutorials: [{ id: 'firstModel', title: 'First' }] },
    { id: 'modelling', title: 'Modelling', tutorials: [{ id: 'm1', title: 'M1' }, { id: 'm2', title: 'M2' }] },
    { id: 'data', title: 'Data and twins', tutorials: [{ id: 'd1', title: 'D1' }] }
];

test('Learn by doing suggests the next tutorials not done, in the list\'s order, first-model tour first', () => {
    const fresh = suggestedTutorials(groups);
    assert.equal(suggestedTutorialCount, 3);
    assert.deepEqual(fresh.suggested.map((tutorial) => tutorial.id), ['firstModel', 'm1', 'm2']);
    assert.equal(fresh.suggested[1].areaTitle, 'Modelling');
    assert.deepEqual([fresh.total, fresh.completed], [4, 0]);
    const along = suggestedTutorials(groups, ['firstModel', 'm2', 'not a tutorial']);
    assert.deepEqual(along.suggested.map((tutorial) => tutorial.id), ['m1', 'd1'], 'done ones drop out, and fewer than three is fine');
    assert.equal(along.completed, 2, 'an id no longer in the list is not counted');
    assert.deepEqual(suggestedTutorials(groups, ['firstModel', 'm1', 'm2', 'd1']).suggested, [], 'all done');
});

const onRamp = { playlistUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa&list=PLx', episodes: [{ videoId: 'aaaaaaaaaaa' }, { videoId: 'bbbbbbbbbbb' }] };
const videos = (count) => Array.from({ length: count }, (_, index) => ({ videoId: `video${String(index).padStart(6, '0')}`, title: `Video ${index}` }));

test('Watch lists the videos in the feed\'s order without the highlighted one, then the On-Ramp as one playlist card', () => {
    const { shown, hidden } = watchLibrary({ videos: videos(3), onRamp, highlightedVideoId: 'video000000' });
    assert.deepEqual(shown.map((card) => card.title), ['Video 1', 'Video 2', 'Konjugate On-Ramp: the 2-episode video series']);
    assert.equal(hidden, 0);
    assert.equal(shown[0].url, 'https://www.youtube.com/watch?v=video000001');
    assert.equal(shown.at(-1).playlist, true);
    assert.equal(shown.at(-1).url, onRamp.playlistUrl);
    assert.deepEqual(watchLibrary({ videos: [], onRamp: null }).shown, [], 'nothing to watch');
});

test('an On-Ramp episode the channel feed lists is not shown twice: it is in the playlist card', () => {
    const { shown } = watchLibrary({ videos: [{ videoId: 'bbbbbbbbbbb', title: 'Episode 2' }, ...videos(2)], onRamp });
    assert.deepEqual(shown.map((card) => card.title), ['Video 0', 'Video 1', 'Konjugate On-Ramp: the 2-episode video series']);
});

test('Watch shows six cards, the newest videos and the On-Ramp card last however many videos there are, with the rest behind Show all', () => {
    assert.equal(watchVisibleLimit, 6);
    const collapsed = watchLibrary({ videos: videos(11), onRamp });
    assert.deepEqual(collapsed.shown.map((card) => card.title), ['Video 0', 'Video 1', 'Video 2', 'Video 3', 'Video 4', 'Konjugate On-Ramp: the 2-episode video series']);
    assert.equal(collapsed.hidden, 6);
    const expanded = watchLibrary({ videos: videos(11), onRamp }, { expanded: true }).shown;
    assert.equal(expanded.length, 12);
    assert.equal(expanded.at(-1).playlist, true, 'Show all keeps the On-Ramp card last');
    assert.equal(watchLibrary({ videos: videos(5), onRamp }).hidden, 0, 'exactly the limit needs no Show all');
    assert.equal(watchLibrary({ videos: videos(6), onRamp }).hidden, 1, 'a sixth video goes behind Show all, not the On-Ramp card');
    assert.deepEqual(watchLibrary({ videos: videos(11), onRamp: null }).shown.map((card) => card.title), ['Video 0', 'Video 1', 'Video 2', 'Video 3', 'Video 4', 'Video 5'], 'with no On-Ramp, six videos');
});

test('paid items are labelled as such, and the other kinds get plain labels', () => {
    assert.equal(highlightLabel('sponsored'), 'Sponsored');
    assert.equal(highlightLabel('video'), 'New on the channel');
    assert.equal(highlightLabel('video', { playlist: true }), 'New playlist on the channel');
    assert.equal(highlightLabel('announcement', { playlist: true }), 'Announcement');
    assert.equal(highlightLabel('announcement'), 'Announcement');
    assert.equal(highlightLabel('anything else'), 'Announcement');
});

test('the fixed links point at Konjugate\'s own places', () => {
    for (const url of [welcomeLinks.documentation, welcomeLinks.reportProblem, welcomeLinks.allReleases, releaseNotesUrl('1.2.0')]) {
        assert.ok(url.startsWith('https://github.com/zenineasa/Konjugate/'), url);
    }
    assert.ok(welcomeLinks.whatsapp.startsWith('https://chat.whatsapp.com/'));
    assert.equal(welcomeLinks.youtubeChannel, 'https://www.youtube.com/@Konjugate');
});

test('the page model imports nothing but the catalogs', async () => {
    const source = await readFile(new URL('../src/welcomeModel.mjs', import.meta.url), 'utf8');
    const imports = [...source.matchAll(/^import .* from '(.+)';$/gm)].map((match) => match[1]);
    assert.deepEqual(imports, ['./i18n.mjs']);
    const catalogs = await readFile(new URL('../src/i18n.mjs', import.meta.url), 'utf8');
    assert.ok(!/from\s+'node:/.test(catalogs), 'i18n.mjs must import nothing from Node');
});
