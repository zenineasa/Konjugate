/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the Welcome window is made of, and in what order, as plain data (docs/proposals/welcomeWindow.md).
// Imports nothing Node needs, because the Welcome window is a web page.
import { t } from './i18n.mjs';

// How many videos the Watch section shows before a "Show all", and how many tutorials Learn by doing suggests.
export const watchVisibleLimit = 6;
export const suggestedTutorialCount = 3;

export const welcomeLinks = Object.freeze({
    whatsapp: 'https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ',
    documentation: 'https://github.com/zenineasa/Konjugate/tree/master/docs',
    reportProblem: 'https://github.com/zenineasa/Konjugate/issues/new',
    allReleases: 'https://github.com/zenineasa/Konjugate/releases',
    youtubeChannel: 'https://www.youtube.com/@Konjugate'
});

export const releaseNotesUrl = (version) => `https://github.com/zenineasa/Konjugate/releases/tag/v${version}`;

// The sections of the page, top to bottom. The heading, the status line, Learn by doing, Community & help and the
// footer are always there; the rest appear only when they have something to show. The videos and the blog come
// first, under a pinned highlight: they are what is new each time and what draws people in. Learn by doing follows,
// then Try an example, the ready-made models, which change least.
export function welcomeSectionOrder({ hasRecommended = false, hasHighlight = false, hasExamples = false, hasVideos = false, hasPosts = false } = {}) {
    return [
        'heading',
        'status',
        hasRecommended && 'recommended',
        hasHighlight && 'highlight',
        hasPosts && 'blog',
        hasVideos && 'watch',
        'learn',
        hasExamples && 'examples',
        'community',
        'footer'
    ].filter(Boolean);
}

// Learn by doing: the next tutorials not yet completed, in the order the Tutorials list gives them (Start here
// first, then each area in turn), so a new person is offered the first-model tour and someone further along
// the next thing they have not done. `groups` is groupTutorials()'s shape.
export function suggestedTutorials(groups, completed = [], count = suggestedTutorialCount) {
    const done = new Set(completed);
    const all = groups.flatMap((group) => group.tutorials.map((tutorial) => ({ ...tutorial, areaTitle: group.title })));
    return { suggested: all.filter((tutorial) => !done.has(tutorial.id)).slice(0, count), total: all.length, completed: all.filter((tutorial) => done.has(tutorial.id)).length };
}

// The Watch section: the videos, newest first, without the one the highlight above is showing nor the On-Ramp
// episodes, which are one card for their playlist at the end. `limit` cards are shown, the rest behind a "Show all"; the On-Ramp
// card is always one of them, the last, however many videos the channel has, so a new person always sees where to start.
export function watchLibrary({ videos: feedVideos = [], onRamp = null, highlightedVideoId = null }, { expanded = false, limit = watchVisibleLimit } = {}) {
    const episodes = new Set((onRamp?.episodes ?? []).map((episode) => episode.videoId));
    const videos = feedVideos.filter((video) => video.videoId !== highlightedVideoId && !episodes.has(video.videoId))
        .map((video) => ({ title: video.title, videoId: video.videoId, url: `https://www.youtube.com/watch?v=${video.videoId}`, thumbnailUrl: `https://img.youtube.com/vi/${video.videoId}/hqdefault.jpg` }));
    const first = onRamp?.episodes?.[0];
    const card = onRamp?.playlistUrl && first
        ? [{ title: t('welcome.onRamp', { count: onRamp.episodes.length }), url: onRamp.playlistUrl, thumbnailUrl: first.thumbnailUrl ?? `https://img.youtube.com/vi/${first.videoId}/hqdefault.jpg`, playlist: true }]
        : [];
    const room = Math.max(0, limit - card.length);
    if (expanded || videos.length <= room) return { shown: [...videos, ...card], hidden: 0 };
    return { shown: [...videos.slice(0, room), ...card], hidden: videos.length - room };
}

// The small label on the highlight, a pinned item of the feed. Anything paid must say so.
export function highlightLabel(kind, { playlist = false } = {}) {
    if (kind === 'sponsored') return t('welcome.highlight.sponsored');
    if (kind === 'video') return playlist ? t('welcome.highlight.newPlaylist') : t('welcome.highlight.newVideo');
    return t('welcome.highlight.announcement');
}
