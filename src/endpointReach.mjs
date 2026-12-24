/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Where an AI provider's endpoint is: on this computer, on the person's own network (a private or link-local address, or a .local
// name), or on the internet. Read from the address alone, never by looking the name up, so a name that is not one of those counts
// as the internet. Plain HTTP is allowed to any of them; Settings flags an address on the internet that is unencrypted or is an
// Ollama, and a project marked confidential asks before it goes to an Ollama on the internet as before any hosted provider.

const thisComputerNames = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

// An IPv4 address as the system's resolver may read it: the 32-bit numbers it can be, or null when it is none. The resolver takes more
// than four decimal parts: one to four parts, each decimal or hexadecimal (0x), the last filling the bytes left, so "2130706433",
// "127.1" and "0x7f.0.0.1" are all 127.0.0.1. A part with a leading 0 is octal to glibc but decimal to macOS in a dotted address
// ("0177.0.0.1" is 127.0.0.1 on Linux and 177.0.0.1 on macOS), so both readings are kept. A URL with a scheme like http: is put in the
// four-part form by URL itself; one like mqtt: or opc.tcp: keeps the host as typed, so it is read here as the connection will read it.
function ipv4Numbers(host) {
    const parts = host.split('.');
    if (parts.length > 4 || parts.some((part) => part === '')) return null;
    const readings = parts.map((part) => {
        if (/^0x[0-9a-f]*$/i.test(part)) return [part.length === 2 ? 0 : parseInt(part.slice(2), 16)];
        if (/^0[0-9]+$/.test(part)) return [...(/^[0-7]+$/.test(part) ? [parseInt(part, 8)] : []), Number(part)];
        if (/^(0|[1-9][0-9]*)$/.test(part)) return [Number(part)];
        return null;
    });
    if (readings.includes(null)) return null;
    const numbers = new Set();
    const combine = (index, values) => {
        if (index === readings.length) {
            const last = values.at(-1);
            const leading = values.slice(0, -1);
            if (leading.every((value) => value <= 255) && last < 2 ** (8 * (4 - leading.length))) {
                numbers.add(leading.reduce((sum, value, at) => sum + value * 2 ** (8 * (3 - at)), 0) + last);
            }
            return;
        }
        for (const value of readings[index]) combine(index + 1, [...values, value]);
    };
    combine(0, []);
    return numbers.size ? [...numbers] : null;
}

function ipv4Reach(number) {
    const [a, b] = [Math.floor(number / 2 ** 24), Math.floor(number / 2 ** 16) % 256];
    // 0.0.0.0, the unspecified address, is this computer when connected to, as the loopback is.
    if (a === 127 || number === 0) return 'thisComputer';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'network';
    // Carrier-grade NAT, which Tailscale and similar private networks use.
    if (a === 100 && b >= 64 && b <= 127) return 'network';
    return 'internet';
}

// Where readings that may differ by system reach: the farthest of them, so an address is never left unmarked on one system because
// it is on this computer on another.
const reachOrder = ['thisComputer', 'network', 'internet'];
function privateIpv4(host) {
    const numbers = ipv4Numbers(host);
    if (!numbers) return null;
    return numbers.map(ipv4Reach).reduce((far, reach) => (reachOrder.indexOf(reach) > reachOrder.indexOf(far) ? reach : far));
}

function privateIpv6(host) {
    const address = host.replace(/^\[|\]$/g, '').toLowerCase();
    if (!address.includes(':')) return null;
    // The loopback, and the unspecified address, which is this computer when connected to.
    if (address === '::1' || address === '::') return 'thisComputer';
    // An IPv4 address mapped into IPv6 (::ffff:127.0.0.1, which URL writes ::ffff:7f00:1) is where its IPv4 address is.
    const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)?.[1];
    if (dotted) return privateIpv4(dotted) ?? 'internet';
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
    if (hex) return ipv4Reach(parseInt(hex[1], 16) * 65536 + parseInt(hex[2], 16));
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
