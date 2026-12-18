/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A simulated BACnet router for the tests: the IP side of a router with field controllers behind it on another network (in a building,
// MS/TP), each simulated by a device from tests/fixtures/bacnetDevice.mjs. As a real router does on the wire, it takes a request whose
// NPDU names a destination network and address, strips them and passes the request on to that device (unless its hop count has run out), then stamps the device's network
// and address onto the answer as its source and sends it back. A client that reaches the device through it has used BACnet's routing.
//
//   const router = await startBacnetRouter({ network: 5, devices: { 3: device } })   device at address 3 on network 5
//   router.address                     '127.0.0.1:<port>'; router.forwarded counts the requests passed on, router.discarded those
//                                      whose hop count had run out

import dgram from 'node:dgram';

export async function startBacnetRouter({ network, devices }) {
    const socket = dgram.createSocket('udp4');
    const behind = new Map(Object.entries(devices).map(([mac, device]) => {
        const [host, port] = device.address.split(':');
        return [Number(mac), { host, port: Number(port) }];
    }));
    const byEndpoint = new Map([...behind].map(([mac, endpoint]) => [`${endpoint.host}:${endpoint.port}`, mac]));
    // Who asked each device last, to send its answers back to.
    const askedBy = new Map();
    let forwarded = 0;
    let discarded = 0;
    const bvlc = (npduAndApdu, functionCode) => {
        const header = Buffer.from([0x81, functionCode, 0, 0]);
        header.writeUInt16BE(4 + npduAndApdu.length, 2);
        return Buffer.concat([header, npduAndApdu]);
    };
    socket.on('message', (message, sender) => {
        if (message[0] !== 0x81 || message.length < 6) return;
        const functionCode = message[1];
        const npdu = message.subarray(4);
        const control = npdu[1];
        const fromDevice = byEndpoint.get(`${sender.address}:${sender.port}`);
        if (fromDevice !== undefined) {
            // An answer from behind the router: stamped with the device's network and address, and sent to whoever asked.
            const client = askedBy.get(fromDevice);
            if (!client || control & 0x20) return;
            const rest = npdu.subarray(2);
            const stamped = Buffer.concat([Buffer.from([npdu[0], control | 0x08, network >> 8, network & 0xff, 1, fromDevice]), rest]);
            socket.send(bvlc(stamped, functionCode), client.port, client.address);
            return;
        }
        // A request for a device behind the router: its destination taken off, and passed on.
        if (!(control & 0x20)) return;
        const destinationNetwork = npdu.readUInt16BE(2);
        const length = npdu[4];
        const mac = length ? npdu[5] : null;
        let offset = 5 + length;
        if (control & 0x08) offset += 3 + npdu[offset + 2];
        // The hop count: a router discards a message whose count has run out, as the BACnet Stack's router does (and as @bacnet-js/client
        // 3.3's SubscribeCOV, sent with 0, was discarded by it).
        const hopCount = npdu[offset];
        offset += 1;
        if (hopCount === 0) {
            discarded += 1;
            return;
        }
        // A global broadcast (network 65535, as a Who-Is to every network is) goes to every device behind; else to the one named.
        const targets = destinationNetwork === 0xffff ? [...behind.keys()] : destinationNetwork === network && behind.has(mac) ? [mac] : [];
        const stripped = Buffer.concat([Buffer.from([npdu[0], control & ~0x20 & ~0x08]), npdu.subarray(offset)]);
        for (const target of targets) {
            const endpoint = behind.get(target);
            askedBy.set(target, { address: sender.address, port: sender.port });
            forwarded += 1;
            socket.send(bvlc(stripped, 0x0a), endpoint.port, endpoint.host);
        }
    });
    await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
    return {
        address: `127.0.0.1:${socket.address().port}`,
        get forwarded() { return forwarded; },
        get discarded() { return discarded; },
        close: () => new Promise((resolve) => socket.close(resolve))
    };
}
