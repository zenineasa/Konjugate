/* Copyright © 2026 Zenin Easa Panthakkalakath */

// How well a connection the person sets up is protected, decided in one place (docs/proposals/connectionSecurity.md), so Settings ›
// Assistant, the twin window's source cards, the control room and Settings › Push service cannot disagree:
//
//   red      what is sent leaves this computer unencrypted, on the person's own network or across the internet, and an encrypted
//            choice exists (http://, mqtt://, ws://, OPC UA None)
//   yellow   protected more weakly than it could be: signed but not encrypted (OPC UA Sign), TLS 1.2, or TLS 1.3 without the
//            post-quantum key exchange where that can be known
//   note     the protocol has no encryption at all (Modbus TCP, BACnet/IP): a plain note, always shown, since no choice would make it go
//            (but not for a device on this computer, which nothing else reaches)
//   null     on this computer, or protected as well as it can be
//
// Where the other end is comes from the address alone (endpointReach, never by looking a name up). Each answer names the locale key of
// its sentence, which says what is exposed and what to do; src/connectionMark.mjs shows it with its icon, never colour alone.

import { endpointReach } from './endpointReach.mjs';

// The key exchange groups that are post-quantum hybrids, as OpenSSL and BoringSSL name them.
const postQuantumGroup = (group) => /mlkem|kyber/i.test(String(group ?? ''));

// The reach of an address that may lack a scheme (a Modbus or BACnet device is a host, with or without a port): 'thisComputer',
// 'network', 'internet' or null.
export function addressReach(address) {
    const text = String(address ?? '').trim();
    if (!text) return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return endpointReach(text);
    // A bare IPv6 address has its colons read as a port unless it is in brackets.
    const host = (text.match(/:/g) ?? []).length > 1 && !text.startsWith('[') ? `[${text}]` : text;
    return endpointReach(`tcp://${host}`);
}

const schemeOf = (address) => /^([a-z][a-z0-9+.-]*):\/\//i.exec(String(address ?? '').trim())?.[1].toLowerCase() ?? null;

// How weakly an agreed TLS session is protected: 'tls12', 'classical' (TLS 1.3 with a key exchange known not to be post-quantum), or
// null (TLS 1.3 with the post-quantum key exchange, or with a group that cannot be known, or nothing known).
export function weakerTls(tls) {
    if (!tls?.protocol) return null;
    if (/^TLSv1(\.[0-2])?$/.test(tls.protocol)) return 'tls12';
    if (tls.protocol === 'TLSv1.3' && tls.group && !postQuantumGroup(tls.group)) return 'classical';
    return null;
}

const none = Object.freeze({ level: null, key: null, values: {} });
const unencrypted = (reach, internetKey) => ({ level: 'red', key: reach === 'internet' ? internetKey : 'common.connectionSecurity.unencryptedNetwork', values: {} });

// { kind, address, security, tls } → { level: 'red' | 'yellow' | 'note' | null, key, values }.
//   kind      'http' | 'mqtt' | 'opcua' | 'modbus' | 'bacnet' | 'pushClient'
//   address   the URL or host as typed
//   security  OPC UA's 'none' | 'sign' | 'signAndEncrypt'
//   tls       { protocol: 'TLSv1.2' | 'TLSv1.3', group } when known (a socket Konjugate holds), else undefined
//   transport Modbus's 'tcp' | 'rtu': a serial line is on no network, so it has no note
export function connectionSecurity({ kind, address = '', security = 'none', tls, transport = 'tcp' } = {}) {
    const reach = kind === 'pushClient' ? addressReach(address) ?? 'internet' : addressReach(address);
    // Modbus and BACnet have no encryption to choose: the note is shown whatever the address (one not typed yet included), except for a
    // device on this computer (a demonstration's), which nothing reaches, and a Modbus serial line, which is on no network.
    if (kind === 'modbus' || kind === 'bacnet') {
        if (reach === 'thisComputer' || (kind === 'modbus' && transport === 'rtu')) return none;
        return { level: 'note', key: 'common.connectionSecurity.noEncryption', values: { protocol: kind === 'modbus' ? 'Modbus' : 'BACnet' } };
    }
    // Nothing on this computer is marked; an address that cannot be read is not marked either (the field says what is wrong with it).
    if (reach === null || reach === 'thisComputer') return none;
    const older = (tlsInfo) => {
        const weaker = weakerTls(tlsInfo);
        return weaker ? { level: 'yellow', key: 'common.connectionSecurity.olderTls', values: { how: weaker } } : none;
    };
    if (kind === 'http') {
        const scheme = schemeOf(address);
        if (scheme === 'http') return unencrypted(reach, 'settings.assistant.endpointUnencrypted');
        return scheme === 'https' ? older(tls) : none;
    }
    if (kind === 'mqtt') {
        const scheme = schemeOf(address) ?? 'mqtt';
        if (['mqtt', 'tcp', 'ws'].includes(scheme)) return unencrypted(reach, 'common.connectionSecurity.unencryptedInternet');
        return ['mqtts', 'ssl', 'tls', 'wss'].includes(scheme) ? older(tls) : none;
    }
    if (kind === 'opcua') {
        if (security === 'signAndEncrypt') return none;
        if (security === 'sign') return { level: 'yellow', key: 'common.connectionSecurity.signOnly', values: {} };
        return unencrypted(reach, 'common.connectionSecurity.unencryptedInternet');
    }
    if (kind === 'pushClient') return older(tls);
    return none;
}

// The push service's clients that agreed older encryption, as one line: [{ name, address, protocol }] → the yellow answer naming them,
// or no mark. A client on this computer is never listed (the service keeps its loopback plain).
export function pushClientsSecurity(clients = []) {
    const older = clients.filter((client) => connectionSecurity({ kind: 'pushClient', address: client.address, tls: { protocol: client.protocol, group: client.group } }).level === 'yellow');
    if (!older.length) return none;
    const addresses = [...new Set(older.map((client) => client.name ? `${client.name} (${client.address})` : client.address))];
    return { level: 'yellow', key: 'common.connectionSecurity.pushOlderTls', values: { count: older.length, addresses } };
}
