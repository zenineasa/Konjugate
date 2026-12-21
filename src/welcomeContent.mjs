/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Best-effort fetch of recent posts from Konjugate's own blog, for the Welcome window's "Recent
// from the blog" section. Mirrors src/updateCheck.mjs's fetchLatestRelease() shape (injectable
// fetchImpl for testing, timeout-bounded), but never rejects -- any failure (network, timeout, bad
// status, malformed feed) yields an empty list, so the section is silently absent rather than
// showing an error, the same posture the update checker already uses for its own network call.
//
// The feed is parsed with a small hand-rolled regex extractor rather than adding an XML/RSS
// dependency -- consistent with this codebase's existing hand-rolled-parser precedents (the
// exampleGuide markdown converter, the streaming binary protocol parser in engineProtocol.mjs).
// Confirmed directly against the live feed (not assumed): no <item> in the real feed uses CDATA
// today, but the unescape helper below still strips it defensively in case that ever changes; the
// <media:thumbnail> tag's `url` attribute is not first in its attribute list, so the extraction
// regex must not assume attribute order.

const feedUrl = 'https://www.konjugate.com/feeds/posts/default?alt=rss';

const itemPattern = /<item>([\s\S]*?)<\/item>/g;
const titlePattern = /<title>([\s\S]*?)<\/title>/;
const linkPattern = /<link>([\s\S]*?)<\/link>/;
const thumbnailPattern = /<media:thumbnail\b[^>]*\burl="([^"]+)"/;

function decodeEntities(value) {
    return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/, '$1')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
        .trim();
}

// The feed gives each post a 72x72 square crop, which a card would stretch into a blur. Blogger
// sizes an image by a path segment (`.../s72-c/image.jpeg`, what the feed gives today) or a suffix
// (`...=s72-c`): either becomes s800, the picture's own shape with its longer side 800 pixels (a
// blog picture is 1200x630), sharp on a card twice its size on a high-density screen; the card's
// 16:9 frame crops it, as a square crop could not without cutting its sides.
const thumbnailSize = 's800';

function upsizeThumbnail(url) {
    if (!url) return null;
    return url.replace(/\/s\d+(-c)?\/([^/]+)$/, `/${thumbnailSize}/$2`).replace(/=s\d+(-c)?$/, `=${thumbnailSize}`);
}

function parseFeed(xml, limit) {
    const posts = [];
    for (const match of xml.matchAll(itemPattern)) {
        if (posts.length >= limit) break;
        const item = match[1];
        const title = titlePattern.exec(item)?.[1];
        const link = linkPattern.exec(item)?.[1];
        if (!title || !link) continue;
        posts.push({
            title: decodeEntities(title),
            link: decodeEntities(link),
            thumbnailUrl: upsizeThumbnail(thumbnailPattern.exec(item)?.[1] ?? null)
        });
    }
    return posts;
}

// Recent from the blog: the six newest posts, as the feed lists them (newest first).
export const recentBlogPostCount = 6;

export async function fetchRecentBlogPosts({ fetchImpl = fetch, limit = recentBlogPostCount } = {}) {
    try {
        const response = await fetchImpl(feedUrl, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) return [];
        return parseFeed(await response.text(), limit);
    } catch {
        return [];
    }
}
