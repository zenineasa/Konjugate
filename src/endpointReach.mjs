/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Where an AI provider's endpoint is: on this computer, on the person's own network (a private or link-local address, or a .local
// name), or on the internet. Read from the address alone, never by looking the name up, so a name that is not one of those counts
// as the internet. Plain HTTP is allowed to any of them; Settings flags an address on the internet that is unencrypted or is an
// Ollama, and a project marked confidential asks before it goes to an Ollama on the internet as before any hosted provider.

const thisComputerNames = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function privateIpv4(host) {
    const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
    if (!parts || parts.some((part) => part > 255)) return null;
    const [a, b] = parts;
    if (a === 127) return 'thisComputer';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'network';
    // Carrier-grade NAT, which Tailscale and similar private networks use.
    if (a === 100 && b >= 64 && b <= 127) return 'network';
    return 'internet';
}

function privateIpv6(host) {
    const address = host.replace(/^\[|\]$/g, '').toLowerCase();
    if (!address.includes(':')) return null;
    if (address === '::1') return 'thisComputer';
    // Unique local (fc00::/7) and link-local (fe80::/10).
    if (/^f[cd][0-9a-f]{2}:/.test(address) || /^fe[89ab][0-9a-f]:/.test(address)) return 'network';
    return 'internet';
}

// 'thisComputer', 'network' or 'internet' for `endpoint`, or null when it is not an address that can be read.
export function endpointReach(endpoint) {
    let url;
    try { url = new URL(endpoint); } catch { return null; }
    const host = url.hostname.toLowerCase();
    if (!host) return null;
    if (thisComputerNames.has(host) || host.endsWith('.localhost')) return 'thisComputer';
    const ip = privateIpv4(host) ?? privateIpv6(host);
    if (ip) return ip;
    if (host.endsWith('.local') || host.endsWith('.lan') || host.endsWith('.home.arpa') || !host.includes('.')) return 'network';
    return 'internet';
}

// What Settings flags about `endpoint` for a provider whose `locality` is 'local' (Ollama) or 'online': 'unencrypted' for plain HTTP
// to the internet, 'internet' for a local provider's model reached on the internet over HTTPS, or null.
export function endpointFlag(endpoint, locality) {
    if (endpointReach(endpoint) !== 'internet') return null;
    let protocol = '';
    try { protocol = new URL(endpoint).protocol; } catch { return null; }
    if (protocol === 'http:') return 'unencrypted';
    return locality === 'local' ? 'internet' : null;
}

// Whether a provider whose `locality` is `locality`, at `endpoint`, keeps what is sent off the internet: a local provider on this
// computer or the person's network. A local provider with no endpoint is on this computer.
export function staysOffInternet(locality, endpoint) {
    if (locality !== 'local') return false;
    return !endpoint || endpointReach(endpoint) !== 'internet';
}
