/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a BACnet or Modbus device's settings must be before Konjugate tries to reach it, said in words: the setup card checks them as they
// are typed (nothing filled in for the person, so a port of 0 is not quietly 502 and an empty device is not quietly this computer), and
// the sources check them again, since a saved setup or a program may hand them anything.
//
//   modbusDeviceProblem(device) → a sentence, or null   { host, port, unitId } over TCP, { transport: 'rtu', path, unitId } on a serial line
//   bacnetDeviceProblem(device) → a sentence, or null   { address ('host' or 'host:port'), network, mac, instance }
//   tidyDevice(device) → the device with its address, host, serial port and route's address trimmed, as the card trims what is typed
import { t } from './i18n.mjs';

export function tidyDevice(device) {
    const tidy = { ...device };
    for (const key of ['address', 'host', 'path', 'mac']) if (typeof tidy[key] === 'string') tidy[key] = tidy[key].trim();
    return tidy;
}

const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

export function modbusDeviceProblem(device) {
    if (device.transport === 'rtu') {
        if (!String(device.path ?? '').trim()) return t('liveTwin.check.noSerialPort');
        // A unit on a serial line is 1 to 247 (0 is the broadcast, which no device answers); a TCP device behind no gateway may take any.
        if (!whole(device.unitId, 1, 247)) return t('liveTwin.check.rtuUnit', { unit: String(device.unitId ?? '') });
        return null;
    }
    if (!String(device.host ?? '').trim()) return t('liveTwin.check.noHost');
    // No address has a space in it: a name typed for the device ("the controller") is said to be one at once.
    if (/\s/.test(String(device.host).trim())) return t('liveTwin.check.modbusAddress', { address: String(device.host).trim() });
    if (!whole(device.port, 1, 65535)) return t('liveTwin.check.port', { port: String(device.port ?? '') });
    if (!whole(device.unitId, 0, 255)) return t('liveTwin.check.tcpUnit', { unit: String(device.unitId ?? '') });
    return null;
}

export function bacnetDeviceProblem(device) {
    const address = String(device.address ?? '').trim();
    if (!address) return t('twin.setup.source.noAddress');
    const parts = address.split(':');
    if (parts.length > 2 || !parts[0] || /\s/.test(address)) return t('liveTwin.check.bacnetAddress', { address });
    if (parts.length === 2 && !whole(Number(parts[1]), 1, 65535)) return t('liveTwin.check.port', { port: parts[1] });
    // 4194303 is the wildcard, which asks a device for its own instance: it is what an empty instance sends.
    if (device.instance !== undefined && device.instance !== null && !whole(device.instance, 0, 4194302)) return t('liveTwin.check.instance', { instance: String(device.instance) });
    if (device.network !== undefined && device.network !== null) {
        if (!whole(device.network, 1, 65534)) return t('liveTwin.check.network', { network: String(device.network) });
        if (!String(device.mac ?? '').trim()) return t('liveTwin.check.noMac');
    }
    return null;
}
