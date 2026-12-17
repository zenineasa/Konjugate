/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simulated BBMD (BACnet broadcast management device) for the tests: what a site with a BACnet network of its own behind an IP router
// has, for a computer outside it to find its devices. A client registers with it as a foreign device (Register-Foreign-Device, answered
// with a BVLC result), then asks it to distribute a broadcast (Distribute-Broadcast-To-Network): the BBMD passes it to each device on its
// network as a Forwarded-NPDU naming the client, and passes each broadcast a device sends to it (an I-Am) on to every registered foreign
// device as a Forwarded-NPDU naming the device.
//
//   const bbmd = await startBacnetBbmd({ devices: [device, …] })   bbmd.address; bbmd.registrations: [{ address, ttl }]

import dgram from 'node:dgram';

export async function startBacnetBbmd({ devices }) {
    const socket = dgram.createSocket('udp4');
    const registrations = [];
    const endpoints = devices.map((device) => { const [host, port] = device.address.split(':'); return { host, port: Number(port) }; });
    const isDevice = (sender) => endpoints.some((endpoint) => endpoint.host === sender.address && endpoint.port === sender.port);
    const forwarded = (npdu, from) => {
        const header = Buffer.alloc(10);
        header.writeUInt8(0x81, 0);
        header.writeUInt8(0x04, 1);
        header.writeUInt16BE(10 + npdu.length, 2);
        from.address.split('.').forEach((octet, index) => header.writeUInt8(Number(octet), 4 + index));
        header.writeUInt16BE(from.port, 8);
        return Buffer.concat([header, npdu]);
    };
    socket.on('message', (message, sender) => {
        if (message[0] !== 0x81) return;
        const functionCode = message[1];
        if (functionCode === 0x05) {
            const ttl = message.readUInt16BE(4);
            const address = `${sender.address}:${sender.port}`;
            const existing = registrations.find((entry) => entry.address === address);
            if (existing) existing.ttl = ttl;
            else registrations.push({ address, ttl, at: Date.now() });
            socket.send(Buffer.from([0x81, 0x00, 0x00, 0x06, 0x00, 0x00]), sender.port, sender.address);
            return;
        }
        if (functionCode === 0x09 && registrations.some((entry) => entry.address === `${sender.address}:${sender.port}`)) {
            for (const endpoint of endpoints) socket.send(forwarded(message.subarray(4), sender), endpoint.port, endpoint.host);
            return;
        }
        if (isDevice(sender) && (functionCode === 0x0a || functionCode === 0x0b)) {
            for (const entry of registrations) {
                const [host, port] = entry.address.split(':');
                socket.send(forwarded(message.subarray(4), sender), Number(port), host);
            }
        }
    });
    await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
    return {
        address: `127.0.0.1:${socket.address().port}`,
        get registrations() { return registrations.map((entry) => ({ ...entry })); },
        close: () => new Promise((resolve) => socket.close(resolve))
    };
}
