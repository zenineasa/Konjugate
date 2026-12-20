/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The Welcome window's highlight comes from a small JSON file kept in this repository (welcome/featured.json), reviewed
// in git like the add-on registry: nothing promotional can appear or change without a commit, and an empty file
// switches it off. The highlight is a pinned item (the file's `featured` list: an announcement, something sponsored,
// a new video or playlist) while one is in its window, and nothing otherwise. The Watch section's videos are the
// channel's own, read from YouTube's feed of its newest uploads, with the file's `moreToWatch` giving the words for
// those it lists and keeping older ones the feed no longer carries (mergeWatchVideos).
// This module validates the file strictly, reads the channel's feed, picks what to show, and builds the URLs; the main
// process does the fetching, caching and image handling. See docs/proposals/welcomeWindow.md.
//
// No imports on purpose: everything here is pure, and it is tested without Electron.

export const feedFormat = 'konjugate-welcome-feed';
export const maxPinnedItems = 10;
export const maxVideos = 24;
const maxFeedBytes = 64 * 1024;

const kinds = ['announcement', 'video', 'sponsored'];
const idPattern = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
// Images live in this repository, in welcome/images/, one file each, so they are reviewed with the item.
const imagePathPattern = /^welcome\/images\/[\w-][\w.-]*\.(png|jpe?g|webp)$/i;
const youtubeWatchPattern = /^https:\/\/(?:www\.youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})$/;
// A whole playlist. It carries no video of its own, so the item names one (thumbnailVideoId, usually the first) to
// borrow the card's picture from.
const youtubePlaylistPattern = /^https:\/\/www\.youtube\.com\/playlist\?list=[A-Za-z0-9_-]{10,64}$/;
const isoPattern = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

const text = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;

function httpsUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.hostname !== '' && url.username === '' && url.password === '';
    } catch {
        return false;
    }
}

// A date or date-time as milliseconds, or NaN. A date alone means the start of that day in UTC.
function instant(value) {
    return typeof value === 'string' && isoPattern.test(value) ? Date.parse(value) : Number.NaN;
}

// What a video item shows: the id its picture comes from (the video itself, or a playlist's named one) and whether
// it opens a playlist. Other kinds have neither.
function videoPresentation(item) {
    if (item.kind !== 'video') return { thumbnailVideoId: null, playlist: false };
    const watched = youtubeWatchPattern.exec(item.url);
    return { thumbnailVideoId: watched ? watched[1] : item.thumbnailVideoId, playlist: !watched };
}

function pinnedItemProblem(raw) {
    if (!raw || typeof raw !== 'object') return 'is not an object'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (typeof raw.id !== 'string' || !idPattern.test(raw.id)) return 'needs an id of letters, digits and dashes (at most 64 characters)'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (!kinds.includes(raw.kind)) return `needs a kind of ${kinds.join(', ')}`; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (!text(raw.title, 120)) return 'needs a title of at most 120 characters'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.text !== undefined && !text(raw.text, 400)) return 'text, if present, must be 1 to 400 characters';
    if (!httpsUrl(raw.url)) return 'needs an https url'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.kind === 'video' && !youtubeWatchPattern.test(raw.url) && !youtubePlaylistPattern.test(raw.url)) return 'a video item needs a plain YouTube watch link, or a YouTube playlist link with a thumbnailVideoId'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.kind === 'video' && youtubePlaylistPattern.test(raw.url) && !videoIdPattern.test(raw.thumbnailVideoId ?? '')) return 'a playlist item needs a thumbnailVideoId, the 11-character id of one of its videos'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.thumbnailVideoId !== undefined && (raw.kind !== 'video' || !videoIdPattern.test(raw.thumbnailVideoId))) return 'thumbnailVideoId, if present, must be an 11-character YouTube video id on a video item'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.image !== undefined && (typeof raw.image !== 'string' || !imagePathPattern.test(raw.image) || raw.image.includes('..'))) {
        return 'image, if present, must be a file in welcome/images/, e.g. "welcome/images/example.webp"'; // i18n-ignore: for the welcome feed's author; logged, never shown
    }
    for (const field of ['startsAt', 'endsAt']) {
        if (raw[field] !== undefined && Number.isNaN(instant(raw[field]))) return `${field}, if present, must be an ISO date such as 2026-11-01 or 2026-11-01T09:00:00Z`; // i18n-ignore: for the welcome feed's author; logged, never shown
    }
    if (raw.startsAt !== undefined && raw.endsAt !== undefined && instant(raw.endsAt) <= instant(raw.startsAt)) return 'endsAt must be after startsAt'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.maxLaunches !== undefined && !(Number.isInteger(raw.maxLaunches) && raw.maxLaunches > 0)) return 'maxLaunches, if present, must be a positive whole number'; // i18n-ignore: for the welcome feed's author; logged, never shown
    if (raw.priority !== undefined && !Number.isInteger(raw.priority)) return 'priority, if present, must be a whole number'; // i18n-ignore: for the welcome feed's author; logged, never shown
    return null;
}

// Validates the feed. A broken item is dropped with a reason, so one typo cannot take the rest down,
// and a feed that is not this format at all is treated as empty. Returns { pinned, videos, problems }:
// normalized items, and a message for everything that was left out. The file calls the two lists `featured` and
// `moreToWatch`, names kept because every installed copy reads this file and older ones know the lists by them;
// problems name them as the file does, since that is where they are fixed.
export function parseWelcomeFeed(raw) {
    if (!raw || typeof raw !== 'object' || raw.format !== feedFormat || raw.formatVersion !== 1) {
        return { pinned: [], videos: [], problems: [`The feed is not a ${feedFormat} version 1 file.`] }; // i18n-ignore: for whoever publishes the feed
    }
    const problems = [];
    const pinned = [];
    const ids = new Set();
    (Array.isArray(raw.featured) ? raw.featured : []).forEach((item, index) => {
        const problem = pinnedItemProblem(item);
        if (problem) return problems.push(`featured[${index}] ${problem}.`);
        if (ids.has(item.id)) return problems.push(`featured[${index}] repeats the id "${item.id}".`); // i18n-ignore: for the welcome feed's author; logged, never shown
        if (pinned.length >= maxPinnedItems) return problems.push(`featured[${index}] is past the limit of ${maxPinnedItems} items.`); // i18n-ignore: for the welcome feed's author; logged, never shown
        ids.add(item.id);
        pinned.push({
            id: item.id, kind: item.kind, title: item.title.trim(), text: item.text === undefined ? null : item.text.trim(),
            image: item.image ?? null, url: item.url, ...videoPresentation(item),
            startsAt: item.startsAt === undefined ? null : instant(item.startsAt), endsAt: item.endsAt === undefined ? null : instant(item.endsAt),
            maxLaunches: item.maxLaunches ?? null, priority: item.priority ?? 0
        });
    });
    const videos = [];
    const videoIds = new Set();
    (Array.isArray(raw.moreToWatch) ? raw.moreToWatch : []).forEach((item, index) => {
        if (!item || typeof item.videoId !== 'string' || !videoIdPattern.test(item.videoId)) return problems.push(`moreToWatch[${index}] needs an 11-character YouTube videoId.`); // i18n-ignore: for the welcome feed's author; logged, never shown
        if (!text(item.title, 120)) return problems.push(`moreToWatch[${index}] needs a title of at most 120 characters.`); // i18n-ignore: for the welcome feed's author; logged, never shown
        if (item.text !== undefined && !text(item.text, 400)) return problems.push(`moreToWatch[${index}] text, if present, must be 1 to 400 characters.`);
        if (videoIds.has(item.videoId)) return problems.push(`moreToWatch[${index}] repeats the video "${item.videoId}".`); // i18n-ignore: for the welcome feed's author; logged, never shown
        if (videos.length >= maxVideos) return problems.push(`moreToWatch[${index}] is past the limit of ${maxVideos} items.`); // i18n-ignore: for the welcome feed's author; logged, never shown
        videoIds.add(item.videoId);
        videos.push({ videoId: item.videoId, title: item.title.trim(), text: item.text === undefined ? null : item.text.trim() });
    });
    return { pinned, videos, problems };
}

// The pinned item to highlight now, or null. Eligible means: inside its start/end window, shown on fewer launches
// than its cap, and, for a video, not yet opened. Highest priority wins; among equals, the one listed first.
// Nothing is dismissed: a pinned item ages out by its end date or launch cap, or a video as soon as it is watched.
// `shown` maps an item id to how many launches it has already been shown on; `opened` lists the video ids opened.
export function selectPinned({ items, now, shown = {}, opened = [] }) {
    let best = null;
    for (const item of items) {
        if (item.startsAt !== null && now < item.startsAt) continue;
        if (item.endsAt !== null && now >= item.endsAt) continue;
        if (item.maxLaunches !== null && (shown[item.id] ?? 0) >= item.maxLaunches) continue;
        if (item.thumbnailVideoId && item.kind === 'video' && !item.playlist && opened.includes(item.thumbnailVideoId)) continue;
        if (best === null || item.priority > best.priority) best = item;
    }
    return best;
}

// The highlight for this launch: a pinned item while one is eligible, else null. The videos are in Watch below.
export function selectHighlight({ pinned = [], now, shown = {}, opened = [] }) {
    return selectPinned({ items: pinned, now, shown, opened });
}

// The pinned item with this id, for opening it; or null.
export function highlightById({ pinned = [] }, id) {
    return pinned.find((candidate) => candidate.id === id) ?? null;
}

// ---- The channel's videos, from YouTube's feed of its newest uploads (fifteen, shorts among them)

const channelId = 'UCsy7Vtgr5-PiRzGsQZXyMFg';
export const channelFeedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
const maxChannelFeedBytes = 512 * 1024;
const entryPattern = /<entry>([\s\S]*?)<\/entry>/g;

function decodeXml(value) {
    return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

// A title as the channel writes it, without what a list of the channel's own videos does not need: a trailing
// "| Konjugate" and hashtags. Nothing left, the title as written.
export function channelVideoTitle(title) {
    const cleaned = title.replace(/(?:\s+#[\p{L}\p{N}_]+)+\s*$/u, '').replace(/\s*\|\s*Konjugate\s*$/i, '').replace(/(?:\s+#[\p{L}\p{N}_]+)+\s*$/u, '').trim();
    return cleaned || title.trim();
}

// The feed's videos, newest first as it lists them: { videoId, title }. Anything malformed is left out.
export function parseChannelFeed(xml) {
    const videos = [];
    const seen = new Set();
    for (const match of String(xml ?? '').matchAll(entryPattern)) {
        const entry = match[1];
        const videoId = /<yt:videoId>([^<]+)<\/yt:videoId>/.exec(entry)?.[1]?.trim();
        const title = /<title>([\s\S]*?)<\/title>/.exec(entry)?.[1];
        if (!videoId || !videoIdPattern.test(videoId) || seen.has(videoId) || !title) continue;
        const shown = channelVideoTitle(decodeXml(title)).slice(0, 120);
        if (!shown) continue;
        seen.add(videoId);
        videos.push({ videoId, title: shown });
    }
    return videos.slice(0, maxVideos);
}

// The channel's newest videos, or [] on any failure (no network, a bad status, a feed too large): Watch then shows
// what it had.
export async function fetchChannelVideos({ fetchImpl = fetch, url = channelFeedUrl } = {}) {
    try {
        const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) return [];
        const body = await response.text();
        return body.length > maxChannelFeedBytes ? [] : parseChannelFeed(body);
    } catch {
        return [];
    }
}

// A kept list of the channel's videos as it was written, checked again as it is read: anything malformed left out.
export function channelVideosFrom(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : []).filter((video) => {
        if (!video || typeof video.videoId !== 'string' || !videoIdPattern.test(video.videoId) || !text(video.title, 120) || seen.has(video.videoId)) return false;
        seen.add(video.videoId);
        return true;
    }).map((video) => ({ videoId: video.videoId, title: video.title.trim() })).slice(0, maxVideos);
}

// Watch's videos: the channel's newest first, each with the file's title and words where the file lists it, then the
// file's other videos (older ones the feed no longer carries), in the file's order; at most maxVideos.
export function mergeWatchVideos(channelVideos = [], fileVideos = []) {
    const listed = new Map(fileVideos.map((video) => [video.videoId, video]));
    const videos = channelVideos.map((video) => listed.get(video.videoId) ?? { videoId: video.videoId, title: video.title, text: null });
    const taken = new Set(videos.map((video) => video.videoId));
    for (const video of fileVideos) if (!taken.has(video.videoId)) videos.push(video);
    return videos.slice(0, maxVideos);
}

// ---- Where the feed and its images come from

const defaultFeedUrl = 'https://raw.githubusercontent.com/zenineasa/Konjugate/master/welcome/featured.json';

// KONJUGATE_WELCOME_FEED_URL points the app at another copy of the feed (to try a promotion locally
// before committing it); images are then looked for next to it.
export function welcomeFeedUrl(env = globalThis.process?.env ?? {}) {
    return env.KONJUGATE_WELCOME_FEED_URL || defaultFeedUrl;
}

// The URL of an item's image, or null for anything that is not a file in welcome/images/. The feed
// sits in welcome/, so the repository root is one level up from it.
export function welcomeImageUrl(imagePath, feedUrl = welcomeFeedUrl()) {
    if (typeof imagePath !== 'string' || !imagePathPattern.test(imagePath) || imagePath.includes('..')) return null;
    return new URL(`../${imagePath}`, feedUrl).href;
}

// The raw feed JSON, or a thrown error (no network, a bad status, too large, not JSON).
export async function fetchWelcomeFeed({ fetchImpl = fetch, url = welcomeFeedUrl() } = {}) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`The feed returned ${response.status}`); // i18n-ignore: for the welcome feed's author; logged, never shown
    const body = await response.text();
    if (body.length > maxFeedBytes) throw new Error('The feed is larger than 64 KB'); // i18n-ignore: for the welcome feed's author; logged, never shown
    return JSON.parse(body);
}
