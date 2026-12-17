---
type: Proposal
title: "BACnet and Modbus: reading a building's and a plant's instruments"
description: Design for two more live-twin sources, BACnet/IP and Modbus (TCP and serial), read-only, so that a twin can follow the building management systems, meters, power distribution units and cooling plant that speak them, with what each protocol gives and does not give, how readings are timed, how they are tested, and the order of work.
tags: [proposals, digital-twin, connectors, data-acquisition, bacnet, modbus, security]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# BACnet and Modbus: reading a building's and a plant's instruments

**Status: proposed, design only. Nothing here is built.** A live twin can follow a data log, an MQTT broker, an OPC UA server or readings a script pushes ([Digital twin connections](digitalTwinConnections.md), [The push service](pushService.md)). That list leaves out the two protocols that most building management systems, cooling plant, meters and power distribution units speak. [Digital twin connections](digitalTwinConnections.md) names Modbus in one table row and says nothing about BACnet. This document says what the two adapters would do, what each protocol does not give us, and how to build them to the standard the OPC UA adapter was built to.

## Why these two

A datacenter, a hospital, a factory hall or a campus is run by a building management system (BMS) and a set of meters, and the devices on them speak one of a few protocols. Two of them cover most of what a thermal or energy twin needs to read:

- **BACnet/IP** is the building automation protocol: air handlers and CRAH units, chillers, pumps, valves, thermostats and the BMS's own controllers. Its devices describe themselves: a device lists its objects, and each object has a name, a description, engineering units and a present value.
- **Modbus** (over TCP, or over a serial line as RTU) is the older and simpler one: power meters, uninterruptible power supplies, rack power distribution units, variable-speed drives, flow meters and many chillers. A device offers numbered registers and nothing else. It has no names, no units and no clock.

The first use that asks for them is cooling a datacenter: a twin of the room and its plant needs the supply and return temperatures, valve positions, fan speeds and the power each rack and the chiller draw. Those come from exactly these two protocols, often through a gateway that an OPC UA server sits behind. Where the site already has that OPC UA server, nothing here is needed. The adapters are for the site that does not.

## What is true today

- The live twin takes its readings from sources that each follow the same shape: a `follow` function that is handed the signals to read, calls `onHeader` once and `onObservations` with each batch of `{ time, signal, value, quality, revision }`, and `onError`; and a `describe` that offers what the source has (`browseOpcUa`, `listenToBroker`). `src/opcuaSource.mjs` and `src/mqttSource.mjs` are the two to copy.
- `src/liveTwinHost.mjs` picks one by `source.kind` and records what arrives to a data log beside the project, since these sources keep no history.
- The mapping screen, the suggestions from names, units and instrument tags, the unit conversion, the drift judgement, the refit and the sandbox all work on any source, so a new adapter needs none of them.
- Today a site on these protocols writes a short script that reads the device and pushes to the push service, an MQTT broker or a log file ([Connecting a data source](../connectingADataSource.md)). That works for a pilot. It is what these adapters replace.

## What each protocol gives, and does not

This decides most of the design, so it comes first.

| | BACnet/IP | Modbus (TCP and RTU) |
| --- | --- | --- |
| Finding devices | Yes: a Who-Is broadcast, answered by I-Am | No: the person gives an address (and a unit identifier, or a serial port and speed) |
| Listing what a device has | Yes: its object list | No: a register table comes from the maker's manual |
| Names | Yes: an object name, and a description | No |
| Engineering units | Yes: a unit on analog objects | No |
| Range | Sometimes (a minimum and maximum present value) | No |
| Quality | Yes: status flags (in alarm, fault, overridden, out of service) and a reliability | Only a failed read (an exception or a timeout) |
| Timestamp of the measurement | No: a reading is timed when it arrives. A trend log object keeps timed history, but not every device has one | No: timed when it is read |
| Changes pushed to us | Yes: change-of-value subscriptions, where the device supports them | No: polled |
| Authentication | None in BACnet/IP | None |

Two consequences:

1. **Readings are timed by when we asked, not when the device measured.** Network delay and the device's own scan time are folded in. For a room's temperature, which moves over minutes, that does not matter. For a fast loop it would. A polled reading is stamped at the middle of the request and its answer, which halves the delay's bias, and the live twin says in its events, as it does for the push service, that the readings are timed on arrival. A device that does keep a timed history (a BACnet trend log) is a later addition.
2. **Modbus needs a register map written down.** The first thing a person has is a table in a manual, so the adapter reads a map from a file, and the card offers it for editing, instead of asking for fields to be typed one at a time.

## The BACnet adapter

**Connecting.** The person gives the address of one device (`192.168.1.20`, optionally with a port, 47808 by default) or presses **Find devices**, which sends a Who-Is and lists each device that answers with its instance number, name, vendor and address. A site with a network of its own for BACnet behind a router needs the router's BBMD (a BACnet broadcast management device) or Konjugate registered as a foreign device with it, so the card takes a BBMD address as an option. A broadcast reaches the whole subnet, so Find devices is only ever sent when the person presses it, never in the background.

**Browsing.** A device's object list is read and shown as a tree by type: analog inputs, analog values, binary inputs, multi-state inputs and so on. Each object is offered with its name, description, unit and present value. Analog output and value objects are listed too, because they hold what the controller commands (a valve position, a fan speed), which the twin takes as an input. Nothing is ever written back.

**Following.** Two ways, chosen for each device by what it supports:

- **Change of value** subscription. The device sends a value when it moves by more than its own COV increment. Subscriptions lapse, so they are renewed before they do, and they are lost when a device restarts, so a lapse is noticed and the subscription made again.
- **Polling.** A ReadPropertyMultiple for all of a device's chosen objects in one request, at an interval the person sets (ten seconds by default, the lowest allowed one second), falling back to one ReadProperty at a time for a device that does not support it.

A change-of-value feed only reports changes, so the twin could never tell a sensor that holds still from one that has stopped. The adapter therefore also reads each subscribed object on a slow poll (once a minute by default), and a reading is passed on whether or not the value moved, as the OPC UA adapter does for a repeated value.

**Quality.** A reading is good when the status flags are clear. In alarm is uncertain. Fault, overridden and out of service are bad, and so is a reliability other than no-fault-detected. A device that does not answer within its timeout is bad, and the adapter backs off before asking again.

**Units.** BACnet gives a unit as an enumeration number. The adapter turns it into a symbol (°C, K, %, kW, kWh, L/s, m³/h, Pa, rpm and the rest of the common ones) so that the existing unit suggestions work; one it does not know is shown as its number and left for the person to set.

## The Modbus adapter

**Connecting.** Over TCP: the device's address and port (502 by default) and its unit identifier (1 by default; a gateway in front of several serial devices uses it to choose one). Over a serial line (RTU): the port, speed, data bits, parity and stop bits. A serial line carries one conversation at a time, so a serial source polls its devices in turn.

**The register map.** A signal is a row:

| Field | Meaning |
| --- | --- |
| `name` | what the signal is called in Konjugate |
| `kind` | holding register, input register, coil or discrete input |
| `address` | the register's address, counted from zero as the protocol counts it (a manual's `40001` is holding register 0; the card says which convention it expects, since this is the commonest mistake) |
| `type` | 16 bit unsigned or signed, 32 bit unsigned or signed, 32 or 64 bit floating point, or a single bit |
| `order` | byte and word order of a value that spans registers (the four orders devices use) |
| `scale`, `offset` | a register that holds tenths of a degree is read with scale 0.1 |
| `unit` | written by the person, since the device does not say |

The map is a CSV so it can be written from a manual's table, kept beside the project and shared, and the card shows it as an editable table with a **Read once** button on each row that shows the number the device returns now, so a wrong address or word order is seen at once and not after an hour of nonsense.

**Polling.** Registers of one kind that lie next to each other (within a small gap) are read in one request, up to the protocol's limit, and the poll interval is the person's, one second by default and never faster than the device answers. A device that times out is asked again after a growing wait, not hammered. Reads of one device are never issued in parallel, since many Modbus devices cannot take two requests at once.

**Quality.** A good reply is good. An exception reply (illegal address, device busy) and a timeout are bad for that signal. A value outside the plausible range for its type (a 16 bit register holding 65535, which many devices send for "no sensor") can be declared invalid in the map, and is then passed on as bad.

## Read-only, by construction

[Digital twin connections](digitalTwinConnections.md) says nothing in the twin writes to a device. Here that is enforced in the adapter and not left to care:

- **Modbus** uses only function codes 1 to 4 (read coils, discrete inputs, holding registers, input registers). The adapter does not contain a request builder for the write codes, so they cannot be sent by a bug or a project file.
- **BACnet** uses Who-Is, ReadProperty, ReadPropertyMultiple, and SubscribeCOV. It has no WriteProperty, and no services that reinitialise a device or change its time.
- Advising and commanding stay under "Later" in [Digital twin connections](digitalTwinConnections.md), and would come as a new authority with its own limits, never as a setting here.

## Security

Neither protocol has authentication, and the people who run these networks know it. They are kept on their own networks, often behind a firewall, and a device on one trusts anything that can reach it. That sets what Konjugate must be careful about.

- **Konjugate asks only for what it is told to.** It does not scan address ranges. Find devices is one broadcast, on a button, and the list is the answer. A Modbus device is read only at the address the person typed.
- **Polling is traffic on a control network.** Old controllers can be slowed or stopped by too many requests. The poll intervals are conservative by default, the card shows the traffic it will cause (requests a minute for each device), and an adapter that is refused or timed out backs off, never retries in a tight loop.
- **Read from the safest place there is.** The card's help says so: where the site has a BMS gateway, a historian or an OPC UA server in front of these devices, read from it, and where it has none, read from a computer on the building's network, not from a laptop across the internet. Nothing here asks for a port to be opened to the outside, and Konjugate opens no port for these sources: both are outward connections, like OPC UA's. (BACnet/IP replies come back to a UDP port, which the operating system opens for the conversation and Konjugate closes when the twin stops.)
- **Addresses and register maps are not secrets, but a gateway's password could be.** Anything that is a credential goes into the operating system's keychain, as the other sources' do, and never into the project file. Neither plain protocol has one, so for now this applies only to a BBMD or gateway that asks.
- **Mac App Store and the other stores.** The network client entitlement is already held for MQTT and OPC UA ([Mac App Store](../macAppStore.md)). A UDP broadcast and a UDP port to listen on need the network server entitlement as well on the Mac, and a serial port needs its own permission on every platform. Both are decided before any code, since they decide whether the stores' builds can have these sources at all.

## How it fits

No new concepts. Each adapter is an `Endpoint` in the shape of the OPC UA one:

```
src/bacnetSource.mjs     findBacnetDevices(options)            Who-Is, then each device's name, vendor, address
                         browseBacnet(address, options)        the device's objects with name, description, unit, present value
                         followBacnet(address, { signals, ... })  the same follow contract as followOpcUa
src/modbusSource.mjs     readModbusOnce(connection, row)       the "Read once" of a map row
                         parseRegisterMap(csv)                 rows, with the problems found, line by line
                         followModbus(connection, { signals, ... })  the same follow contract
src/liveTwinHost.mjs     kind: 'bacnet' and kind: 'modbus' beside 'mqtt' and 'opcua', recorded to a data log as they are
src/main.mjs             the browse and find handlers beside liveTwinBrowseOpcUa
```

The twin's window offers two more choices beside **An OPC UA server**: **A BACnet device** and **A Modbus device**. The signals from them go through the same mapping step, with the same suggestions, and what arrives is recorded as a data log beside the project and can be replayed, as for the other sources.

The source's note to the twin ("The server samples these tags every 50 ms or faster" for OPC UA) becomes "These readings are timed when they were asked for, not when the device measured them", with the poll interval.

Both are desktop only. A browser cannot open a UDP socket or a raw TCP connection to a device, so the web edition says so, as it does for the other live sources.

### Libraries

Neither protocol should be written from scratch. The candidates to compare before choosing are `node-bacnet` for BACnet and `modbus-serial` for Modbus (TCP and RTU), and the comparison is a decision, not a given:

- **Licence**, compatible with Konjugate's, and with shipping inside the Mac and Windows packages.
- **Maintenance**: when the last release was, how many people use it, and whether the issues that matter (a device's odd reply, a reconnect) are open.
- **Packaging**: serial ports need a native module (`serialport`), which must be built for each platform and for Electron's version, and must be signed with the app. That is the biggest risk, and the reason serial (RTU) comes after TCP.
- **A simulated device**, since the tests below need one and the libraries should provide a server as well as a client.

If a library is not good enough, the fallback for Modbus is small: its frames are a few dozen lines to build and to read, and the TCP form needs nothing but a socket. BACnet is not small, and the fallback there is a narrower adapter (ReadProperty over polling only, no COV, no discovery) over the library's lowest layer.

## How it will be tested

The standard is the OPC UA adapter's ([tests/engine/liveTwinOpcUa.mjs](../../tests/engine/liveTwinOpcUa.mjs), [tests/engine/opcuaSource.mjs](../../tests/engine/opcuaSource.mjs)): a simulated device against the real adapter, with the result held to the bit.

1. **The rig through the protocol.** The simulated tank rig's six hours are served from a simulated Modbus TCP device and a simulated BACnet device, and the live twin's moves are checked to be identical, to the bit, to those from the rig's own log, as they are for MQTT and OPC UA. The clock is injected, so readings are stamped on the rig's own grid and the comparison is exact.
2. **Each thing found to go wrong with a real device**, each its own test:
   - a device that restarts, and a subscription that is lost with it (BACnet), and a connection that is dropped (Modbus)
   - a request that is never answered, and a device that answers an exception
   - a register that holds 65535 for "no sensor"
   - a 32 bit float whose words are swapped, in each of the four orders
   - an address counted from one when the map says zero (the card must show the wrong value on **Read once** so the person sees it)
   - a status that goes to fault and back
   - a change-of-value feed that stops sending because nothing changes, and the slow poll that still reads
   - forty devices at once, and one that is much slower than the rest, which must not hold up the others
3. **Read-only**, as a test of its own: the adapter's source holds none of the write function codes or services, and a test that lists what each adapter can send fails when one is added.
4. **Traffic**: the number of requests a minute an adapter makes for a given map and interval is computed, shown on the card and checked against what the simulated device counted.
5. **A real device**, at least once for each protocol, before the status says built. The simulated devices and the real ones disagree somewhere, always. OPC UA's testing found three such things, and these will find their own.

## What it would show

The reason to build this is that a lab or a plant that has a BMS can point Konjugate at it and see the twin. Two demonstrations that need no hardware, as the other sources have:

- **A cooling loop on a simulated BACnet device**: a room, its cooling unit, a valve and a thermostat, with the temperatures and the valve position served as BACnet objects and the room drifting when a unit's valve sticks. It is the house demonstration's idea, on this protocol.
- **A power meter and a rack's distribution unit on a simulated Modbus device**, with a register map that is a short CSV, which is also the example that teaches the map's format, including the word order trap.

## Order of work

Each step proved on a simulated device first, and on a real one before it is called built.

1. **Modbus TCP**, the register map, **Read once**, polling in blocks, quality, the read-only test and the test through the rig. It is the smallest, the most widely met, and it forces the timing and recording decisions that BACnet then reuses.
2. **BACnet/IP** with the device's address given: browse the object list, poll with ReadPropertyMultiple, units, quality from status flags, the same tests.
3. **BACnet discovery** (Who-Is), the BBMD option, and change-of-value with its renewals and the slow poll beside it.
4. **Modbus over a serial line**, after the packaging of the serial module has been shown to work in every build.
5. **The two demonstrations**, the documentation ([Connecting a data source](../connectingADataSource.md) gains a section for each, as OPC UA has), the line for each in [Post-quantum](../postQuantum.md) next to OPC UA's (neither has any security to speak of, which is itself worth saying), and an in-app tutorial.

## Open decisions

1. **Which first, after all.** Modbus TCP is first because it is the smallest, but the first site that asks decides. If its cooling plant is BACnet, step 2 moves up. The first thing to ask a site is the one question the connections proposal already asks: what do your devices speak?
2. **The libraries**, by the comparison above.
3. **Whether the stores' builds can have these sources** at all, given the entitlements for UDP and for serial ports. If they cannot, they ship in the direct downloads only, and the card says so.
4. **Whether to read a trend log** (BACnet) for timed history, so that a reading is timed by the device. It would remove the one real weakness of the protocol for a twin, at the cost of one more object type to support, and only some devices have it.
5. **Whether a device's own alarms and schedules are inputs.** A BACnet device holds a setpoint schedule, which is what the twin's "from a plan" forecast would like to read. Not in the first version.
6. **BACnet/SC** (the secure, WebSocket-based version of the protocol, with certificates) is where new sites are moving. The adapter's shape would hold it, since its services are the same over a different transport. It is left until a site uses it.

## Later

- **A BACnet trend log or a Modbus device with its own data logger,** read for history, so a twin can be started with the past hour already in hand.
- **Modbus over a gateway that serves many devices,** read as one source with a unit identifier for each.
- **Writing,** only ever under the "advising and commanding" authority in [Digital twin connections](digitalTwinConnections.md), with its limits and a kill switch, and never added to these read adapters.
