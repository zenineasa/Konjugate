/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A launcher's fetch from the internet in the web edition (docs/proposals/webEditionPackages.md, stage 5): launcherHost.mjs's fetchAllowed
// for a page. The same rules (https, no credentials, only a host the manifest lists, a size limit and a time limit), with the differences a
// browser makes. The page itself may talk only to its own server, so the request is made by `transport`, which the page backs with a sandboxed
// frame (renderer/fetchFrame.html) that has no origin and no cookies. A page can read an answer only from a server that allows pages from other
// sites (CORS), which many data services do not; a browser reports that as a failed request with no reason, so the message names both things
// it may be. A browser cannot stop at a redirect and look where it leads, so the frame follows it and refuses an answer that came from a host
// that is not listed before it reads it. The request carries no cookies and no referrer, so what a server learns is the address asked for.
// No Node, no DOM.

import { LocalizedError } from './i18n.mjs';
import { checkAddress, fetchTimeoutMilliseconds, maximumFetchBytes } from './launcherImport.mjs';

// checkAddress's refusals for a download, which the stored files' messages word as downloading and not fetching.
export function addressFailure(address, allowed, doing = 'fetch') {
    const area = doing === 'download' ? 'download' : 'fetch';
    if (address.protocol !== 'https:') throw new LocalizedError(`launcher.${area}.httpsOnly`);
    if (address.username || address.password) throw new LocalizedError(`launcher.${area}.credentials`);
    if (!allowed.has(address.hostname.toLowerCase())) throw new LocalizedError(`launcher.${area}.hostNotAllowed`, { host: address.hostname, hosts: [...allowed].join(', ') });
}

// The error a transport's failed answer stands for ({ error: 'address' | 'host' | 'timeout' | 'network' | 'size' | 'stopped' | 'cancelled', host? }), or null.
export function transportFailure(answer, { host, allowed, timeoutMilliseconds }) {
    switch (answer?.error) {
        case undefined: return null;
        case 'address': return new LocalizedError('launcher.fetch.notAddress');
        case 'host': return answer.host ? new LocalizedError('launcher.fetch.answerFromHost', { host: answer.host, hosts: [...allowed].join(', ') }) : new LocalizedError('launcher.fetch.answerFromUnreadable', { hosts: [...allowed].join(', ') });
        case 'timeout': return new LocalizedError('launcher.download.noAnswer', { host, seconds: timeoutMilliseconds / 1000 });
        case 'size': return new LocalizedError('launcher.fetch.tooLarge');
        case 'stopped': return new LocalizedError('launcher.fetch.stopped', { host });
        case 'cancelled': return new LocalizedError('launcher.download.cancelled');
        default: return new LocalizedError('launcher.fetch.unreadableFromPage', { host });
    }
}

// `transport({ url, hosts, maximumBytes, timeoutMilliseconds })` answers { status, bytes } (bytes only for a status that is ok), or
// { error: 'address' | 'host' | 'timeout' | 'network' | 'size' | 'stopped', host? }. Resolves to the bytes, or throws a message a user can act on.
export async function fetchAllowedFromPage({ url, hosts, transport, maximumBytes = maximumFetchBytes, timeoutMilliseconds = fetchTimeoutMilliseconds }) {
    const allowed = new Set(hosts.map((host) => host.toLowerCase()));
    let address;
    try { address = new URL(url); } catch { throw new LocalizedError('launcher.fetch.notAddress'); }
    checkAddress(address, allowed);
    const answer = await transport({ url: address.href, hosts: [...allowed], maximumBytes, timeoutMilliseconds });
    const host = address.hostname;
    const failure = transportFailure(answer, { host, allowed, timeoutMilliseconds });
    if (failure) throw failure;
    if (!(answer.status >= 200 && answer.status < 300)) throw new LocalizedError('launcher.fetch.answered', { host, status: answer.status });
    const bytes = new Uint8Array(answer.bytes);
    if (bytes.length > maximumBytes) throw new LocalizedError('launcher.fetch.tooLarge');
    return bytes;
}
