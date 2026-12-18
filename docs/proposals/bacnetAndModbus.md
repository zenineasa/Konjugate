---
type: Proposal
title: "BACnet and Modbus: reading a building's and a plant's instruments"
description: Design for two more live-twin sources, BACnet/IP and Modbus (TCP and serial), read-only, so that a twin can follow the building management systems, meters, power distribution units and cooling plant that speak them, with what each protocol gives and does not give, how readings are timed, how they are tested, and the order of work.
tags: [proposals, digital-twin, connectors, data-acquisition, bacnet, modbus, security]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# BACnet and Modbus: reading a building's and a plant's instruments

**Status: built, all five stages (17 and 18 December 2026): each passed against two widely used implementations Konjugate did not write, over a real network ([Implementations tried](#implementations-tried); the bar is item 7 of [How it will be tested](#how-it-will-be-tested), decided 18 December 2026), and the serial module of stage 4 loads in the packaged app on every platform the release builds (a release dry run on 18 December 2026: Linux x64 and arm64, Windows, macOS arm64 and Intel). Real devices and sites are a list that grows as they are tried ([Devices tried](#devices-tried)), and hold nothing up.** Revised on 17 December 2026 after a review against the code and against how the two protocols behave on real networks ([Review](#review-17-december-2026), at the end). A live twin can follow a data log, an MQTT broker, an OPC UA server or readings a script pushes ([Digital twin connections](digitalTwinConnections.md), [The push service](pushService.md)). That list leaves out the two protocols that most building management systems, cooling plant, meters and power distribution units speak. [Digital twin connections](digitalTwinConnections.md) names Modbus in one table row and says nothing about BACnet. This document says what the two adapters would do, what each protocol does not give us, and how to build them to the standard the OPC UA adapter was built to.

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
| Finding devices | Yes: a Who-Is broadcast, answered by I-Am, which also says how to reach the device | No: the person gives an address (and a unit identifier, or a serial port and speed) |
| Reaching a device | By its instance number. Many field controllers are not on IP at all: they sit on a slow serial network (MS/TP, 9,600 to 76,800 baud) behind a BACnet router, reached through the router by a network number and an address on it | At one address; many devices accept only one to four TCP connections at once, often already held by the site's own system |
| Listing what a device has | Yes: its object list | No: a register table comes from the maker's manual |
| Names | Yes: an object name, and a description | No |
| Engineering units | Yes: a unit on analog objects | No |
| Range | Sometimes (a minimum and maximum present value) | No |
| Quality | Yes: status flags (in alarm, fault, overridden, out of service) and a reliability | Only a failed read (an exception or a timeout) |
| Timestamp of the measurement | No: a reading is timed when it arrives. A trend log object keeps timed history, but not every device has one | No: timed when it is read |
| Changes pushed to us | Yes: change-of-value subscriptions, where the device supports them, each taking a place in a small table the device shares with the site's own BMS | No: polled |
| Authentication | None in BACnet/IP | None |

Two consequences:

1. **Readings are timed by when we asked, not when the device measured.** Network delay and the device's own scan time are folded in. For a room's temperature, which moves over minutes, that does not matter. For a fast loop it would. A polled reading is stamped at the middle of the request and its answer, which halves the delay's bias, and the live twin says in its events, as it does for the push service, that the readings are timed on arrival. A device that does keep a timed history (a BACnet trend log) is a later addition.
2. **Modbus needs a register map written down.** The first thing a person has is a table in a manual, so the adapter reads a map from a file, and the card offers it for editing, instead of asking for fields to be typed one at a time.

## The BACnet adapter

**Connecting.** A device is named by its instance number, as BACnet names it, not by an IP address, since most field controllers have none: they are on an MS/TP network behind a BACnet router. **Find devices** sends a Who-Is (to the whole network, or to a range of instance numbers, which a large site needs, since every device in range answers) and lists each device that answers with its instance number, name, vendor and the route to it: an IP address and port for a device on IP, or the router's network number and the device's address on it for a routed one. A device can also be given by its IP address, and a Who-Is sent to that address alone learns its instance number. A site with a network of its own for BACnet behind an IP router needs the router's BBMD (a BACnet broadcast management device), or Konjugate registered with it as a foreign device, so the card takes a BBMD address as an option; the registration lapses, and is renewed before it does. A broadcast reaches the whole network, so Find devices is only ever sent when the person presses it, never in the background.

**The port.** BACnet/IP is not a connection. Devices usually broadcast their I-Am answers to UDP port 47808, so Find devices needs Konjugate to listen on 47808 while it runs (three seconds). That port may already be held by other BACnet software on the same computer (a BMS workstation, a commissioning tool), the operating system's firewall must let the answers in (Windows asks), and on the Mac it is the network server entitlement. Nothing else needs it: polling gets its answers on a port the system lends for the conversation, and change of value does too, since a device sends its notifications to the address the subscription came from, port and all (found when stage 3 was built: the proposal had said subscriptions need 47808). A device's instance is used when it is known (found, or typed in its own field); else it is asked for through the wildcard instance (4194303), which a device of a recent revision answers for itself, and else by a Who-Is sent to its address alone, as an older device does not answer for the wildcard. So the adapter listens on 47808 only while finding devices, says so on the card, and when the port is taken says which program to quit or to type the device's address instead.

**Browsing.** A device's object list is read, element by element when it is long or the device cannot split a long answer into segments (its I-Am says how long an answer it can send and whether it can segment), and shown as a tree by type: analog inputs, analog values, binary inputs, multi-state inputs and so on. Each object is offered with its name, description, unit and present value. Analog output and value objects are listed too, because they hold what the controller commands (a valve position, a fan speed), which the twin takes as an input. Nothing is ever written back.

**Following.** By polling, unless the person turns on change of value for a device:

- **Polling**, the default. A ReadPropertyMultiple for a device's chosen objects, split into as many requests as the device's largest answer allows, at an interval the person sets (ten seconds by default for a device on IP, thirty for a routed MS/TP device, whose link is slow and shared; the lowest allowed one second), falling back to one ReadProperty at a time for a device that does not support it.
- **Change of value**, chosen for a device on its card. The device sends a value when it moves by more than its own COV increment. Each subscription takes a place in a table the device shares with the site's own BMS, often a few dozen places for all its clients together, so taking many can push the BMS out: the adapter subscribes to at most a set number of objects a device (eight by default), says so on the card, and cancels its subscriptions when the twin stops, rather than leaving them to lapse. Subscriptions lapse, so they are renewed before they do, and they are lost when a device restarts, so a lapse is noticed and the subscription made again.

A change-of-value feed only reports changes, so the twin could never tell a sensor that holds still from one that has stopped. The adapter therefore also reads each subscribed object on a slow poll (once a minute by default), and a reading is passed on whether or not the value moved, as the OPC UA adapter does for a repeated value.

**Quality.** The twin leaves out a bad reading, so bad is kept for a value that is not the plant's: fault, out of service, and a reliability other than no-fault-detected. In alarm is a good reading outside its limits, often the one that matters most, and it is passed on as good, with an event in the twin's log. Overridden means a person has forced the object (a valve put in hand, a sensor's value replaced): on an output or a value object it is what the plant is really doing, so it is good, with an event; on an input it no longer follows the sensor, so it is uncertain, with an event. A device that does not answer within its timeout is bad, and the adapter backs off before asking again.

**Units.** BACnet gives a unit as an enumeration number. The adapter turns it into a symbol (°C, K, %, kW, kWh, L/s, m³/h, Pa, rpm and the rest of the common ones) so that the existing unit suggestions work; one it does not know is shown as its number and left for the person to set.

## The Modbus adapter

**Connecting.** Over TCP: the device's address and port (502 by default) and its unit identifier (1 by default; a gateway in front of several serial devices uses it to choose one). Many devices accept only one to four TCP connections at once, often already held by the site's BMS or SCADA, and some answer a new one by dropping the oldest, which would cut the site's own system off. The adapter therefore keeps one connection to a device for as long as the twin runs, never opens a second, closes it when the twin stops, and the card says, before it connects, that the device may allow few connections and that the site's operator should know. Over a serial line (RTU): the port, speed, data bits, parity and stop bits. A serial line carries one conversation at a time, so a serial source polls its devices in turn.

**The register map.** A signal is a row:

| Field | Meaning |
| --- | --- |
| `name` | what the signal is called in Konjugate |
| `kind` | holding register, input register, coil or discrete input |
| `address` | the register's address, counted from zero as the protocol counts it (a manual's `40001` is holding register 0; the card says which convention it expects, since this is the commonest mistake) |
| `type` | 16, 32 or 64 bit, unsigned or signed; 32 or 64 bit floating point; or one bit (a coil or a discrete input, or a bit of a register, with `bit`) |
| `bit` | for a bit of a register, which bit (0 to 15): status words pack many flags into one register |
| `order` | byte and word order of a value that spans registers (the four orders devices use) |
| `scale`, `offset` | a register that holds tenths of a degree is read with scale 0.1 |
| `invalid` | the values that mean "no reading", passed on as bad: 65535 or 32768 for a missing sensor on many devices, NaN for a float |
| `counter` | yes for a running total (an energy meter's kWh) that wraps to zero at its type's largest value, so a wrap is read as the total carrying on and not as a fall |
| `unit` | written by the person, since the device does not say |

The map is a CSV, so it can be written from a manual's table, kept beside the project and shared. In the twin's window it takes the place of MQTT's **Listen for 3 seconds** and OPC UA's **Browse the tags**: the person chooses the map and presses **Read the registers**, which reads every row once and lists each signal with the number the device returns now ("Read 12 registers"), as MQTT lists the topics it heard. A wrong address or word order is seen then, before anything is mapped, and not after an hour of nonsense. A map that is wrong is opened as a table, each row with its own **Read once**, fixed and saved. `examples/` gains a starter map for a power meter, which also teaches the format, including the word order trap.

**Polling.** Registers of one kind that the map names and that lie next to each other are read in one request, up to the protocol's limit or the device's own, which can be lower (a setting on the card). A block never spans registers the map does not name, since on many devices one unimplemented register makes the whole request fail (exception 2, illegal data address); a block that fails that way is split, the split remembered, and only the register at fault reported bad. The poll interval is the person's, one second by default and never faster than the device answers. A device that times out is asked again after a growing wait, not hammered. Reads of one device are never issued in parallel, since many Modbus devices cannot take two requests at once.

**Quality.** A good reply is good. An exception reply (illegal address, device busy) and a timeout are bad for that signal. A value the map's `invalid` field names (a 16 bit register holding 65535, which many devices send for "no sensor") is passed on as bad.

## Read-only, by construction

[Digital twin connections](digitalTwinConnections.md) says nothing in the twin writes to a device. Here that is enforced in the adapter and not left to care:

- **Modbus** uses only function codes 1 to 4 (read coils, discrete inputs, holding registers, input registers). Konjugate's own client builds those four requests and no other, so no write can be sent by a bug or a project file.
- **BACnet** uses Who-Is, ReadProperty, ReadPropertyMultiple and SubscribeCOV, and its cancellation, through the same kind of wrapper. It has no WriteProperty, and no services that reinitialise a device or change its time. A subscription is not quite reading: it adds an entry to the device's subscription table, which is why it is chosen per device, capped and cancelled (above).
- **Proved by the devices, not by reading the code.** The simulated devices record every Modbus function code and BACnet service they receive, across the whole test suite, and a test fails if any is outside those lists, whatever the adapter or the library would have sent.
- Advising and commanding stay under "Later" in [Digital twin connections](digitalTwinConnections.md), and would come as a new authority with its own limits, never as a setting here.

## Security

Neither protocol has authentication, and the people who run these networks know it. They are kept on their own networks, often behind a firewall, and a device on one trusts anything that can reach it. That sets what Konjugate must be careful about.

- **Konjugate asks only for what it is told to.** It does not scan address ranges. Find devices is one broadcast, on a button, and the list is the answer. A Modbus device is read only at the address the person typed.
- **Polling is traffic on a control network.** Old controllers can be slowed or stopped by too many requests. The poll intervals are conservative by default, the card shows the traffic it will cause (requests a minute for each device), and an adapter that is refused or timed out backs off, never retries in a tight loop.
- **Konjugate does not crowd out the site's own system.** A Modbus device gets one connection from Konjugate, never a second, and BACnet subscriptions are opt-in, capped and cancelled (above), because both take from small tables the site's BMS relies on.
- **Read from the safest place there is.** The card's help says so: where the site has a BMS gateway, a historian or an OPC UA server in front of these devices, read from it, and where it has none, read from a computer on the building's network, not from a laptop across the internet. Nothing here asks for a port to be opened to the outside. Modbus is an outward connection, like OPC UA's. BACnet/IP polling and change of value get their answers on a port the system lends for the conversation; finding devices listens on UDP 47808 on the building's network for the three seconds it runs ([The port](#the-bacnet-adapter)), and the card says so.
- **Addresses and register maps are not secrets, but a gateway's password could be.** Anything that is a credential goes into the operating system's keychain, as the other sources' do, and never into the project file. Neither plain protocol has one, so for now this applies only to a BBMD or gateway that asks.
- **Mac App Store and the other stores.** The network client entitlement is already held for MQTT and OPC UA ([Mac App Store](../macAppStore.md)). Listening on UDP 47808, for finding BACnet devices, needs the network server entitlement as well on the Mac (polling does not; whether change of value, whose notifications arrive unasked at the port the subscription came from, needs it in the sandbox is to be checked there), and a serial port needs its own permission on every platform. Both are decided before any code, since they decide whether the stores' builds can have these sources at all.

## How it fits

No new concepts. Each adapter is an `Endpoint` in the shape of the OPC UA one:

```
src/bacnetSource.mjs     findBacnetDevices(options)            Who-Is (optionally an instance range), then each device's name, vendor and route
                         browseBacnet(device, options)         the device's objects with name, description, unit, present value
                         followBacnet(device, { signals, ... })  the same follow contract as followOpcUa
src/modbusSource.mjs     parseRegisterMap(csv)                 rows, with the problems found, line by line
                         readModbusRegisters(connection, map)  "Read the registers": every row once, as browseOpcUa lists tags
                         followModbus(connection, { signals, ... })  the same follow contract
src/liveTwinHost.mjs     kind: 'bacnet' and kind: 'modbus' beside 'mqtt' and 'opcua', recorded to a data log as they are
src/main.mjs             the browse and find handlers beside liveTwinBrowseOpcUa
```

The twin's window offers two more choices beside **An MQTT broker** and **An OPC UA server**: **A BACnet device** and **A Modbus device**, and the steps after the choice are MQTT's and OPC UA's:

| Step | An MQTT broker | An OPC UA server | A BACnet device | A Modbus device |
| --- | --- | --- | --- | --- |
| Say where | the broker's address | the server's address | **Find devices**, or a device's address | the address, port and unit identifier |
| Find the signals | **Listen for 3 seconds**: "Heard 12 topics" | **Browse the tags**: "Found 40 tags" | **Browse the objects**: "Found 40 objects" | a register map, then **Read the registers**: "Read 12 registers" |
| Map them | the mapping step, with its suggestions | the same | the same | the same |
| Run | recorded as a data log beside the project, replayable | the same | the same | the same |
| Next time | "Set up before: find the signals again, and the mapping comes back" | the same | the same | the same |

The register map is Modbus's one step of its own, since a Modbus device cannot say what it has. Failing to connect is said in the words the other sources use (no computer at that address, nothing answering, no answer in time), with each protocol's own advice.

The source's note to the twin ("The server samples these tags every 50 ms or faster" for OPC UA) becomes "These readings are timed when they were asked for, not when the device measured them", with the poll interval.

Both are desktop only. A browser cannot open a UDP socket or a raw TCP connection to a device, so the web edition says so, as it does for the other live sources.

### Libraries

Neither protocol should be written from scratch. Compared on 17 December 2026:

| Library | Licence | Last release | Verdict |
| --- | --- | --- | --- |
| `modbus-serial` 8.0.25 | ISC | March 2026 | **The simulated device in the tests, not the client.** About 49,000 downloads a week; its TCP server, written independently of Konjugate's client, is what the tests read. As a development dependency it is left out of every package |
| `jsmodbus` 5.0.0 | MIT | September 2026 | As widely used, but carries a command-line library the adapter would not use |
| `@bacnet-js/client` 3.3.2 | MIT | May 2026 | **Chosen for BACnet.** The maintained successor of `bacstack`; reaches routed devices (a network number and address), segments long answers, can share a port (`reuseAddr`), and answers ReadProperty, ReadPropertyMultiple, I-Am and change of value, so it is the simulated device too |
| `@bacnet-js/device` 0.8.0 | MIT | June 2026 | **A second simulated device in the tests,** written apart from Konjugate and from its own fixture: it models a device's objects, Who-Is, reads and change-of-value subscriptions itself. Added at the user's suggestion; a development dependency, left out of every package. It shares `@bacnet-js/client`'s encoding, so it cannot catch a fault in that, which only a real device can |
| `node-bacnet` 0.2.4 | MIT | June 2020 | Not maintained for six years |
| `bacstack` 0.0.1-beta.14 | MIT | June 2021 | Still a beta, not maintained |

What still decides them, when each step starts:

- **Licence**, compatible with Konjugate's MPL 2.0 and with shipping inside the Mac and Windows packages: all of the above are.
- **Packaging**: serial ports need a native module (`serialport`), built for each platform and for Electron's version, and signed with the app. That is the biggest risk, and the reason serial (RTU) comes after TCP.
- **The independent implementations and the devices tried** (below): a library that fails against one is replaced, or the failure fixed, before the step is called built.

**Modbus TCP is Konjugate's own client** (decided when stage 1 was built, 17 December 2026): a socket and the four read requests, about a hundred lines in `src/modbusSource.mjs`. It ships no dependency and no native module, and it is read-only by construction, since it builds no other request; a library would carry every write the protocol has. If a library is not good enough, the fallback for Modbus is small: its frames are a few dozen lines to build and to read, and the TCP form needs nothing but a socket. BACnet is not small, and the fallback there is a narrower adapter (ReadProperty over polling only, no COV, no discovery) over the library's lowest layer.

## How it will be tested

The standard is the OPC UA adapter's ([tests/engine/liveTwinOpcUa.mjs](../../tests/engine/liveTwinOpcUa.mjs), [tests/engine/opcuaSource.mjs](../../tests/engine/opcuaSource.mjs)): a simulated device against the real adapter, with the result held to the bit.

1. **The rig through the protocol.** The simulated tank rig's six hours are served from a simulated Modbus TCP device and a simulated BACnet device, and the live twin's moves are checked to be identical, to the bit, to those from the rig's own log, as they are for MQTT and OPC UA. The clock is injected, so readings are stamped on the rig's own grid and the comparison is exact.
2. **A device written apart from Konjugate.** The same path, found, browsed, polled and followed by change of value, against `@bacnet-js/device`, so that a mistake made alike in the source and in its own simulated device does not pass unseen. It found two at once (17 December 2026): it does not answer for the wildcard instance (older devices do not either), and it refuses a whole ReadPropertyMultiple for one property an object lacks, rather than answering that property with an error inline as the standard has it (some real devices do the same). The source now asks a device for its instance by a Who-Is to its address when the wildcard is refused, and reads a refused request one property at a time, remembering what an object does not have.
3. **Each thing found to go wrong with a real device**, each its own test:
   - a device that restarts, and a subscription that is lost with it (BACnet), and a connection that is dropped (Modbus)
   - a request that is never answered, and a device that answers an exception
   - a register that holds 65535 for "no sensor"
   - a 32 bit float whose words are swapped, in each of the four orders
   - an address counted from one when the map says zero (the card must show the wrong value on **Read once** so the person sees it)
   - a status that goes to fault and back
   - a change-of-value feed that stops sending because nothing changes, and the slow poll that still reads
   - forty devices at once, and one that is much slower than the rest, which must not hold up the others
   - a routed BACnet device on a simulated MS/TP network behind a router, and a device whose answers are short and cannot be segmented, so a long object list and a long ReadPropertyMultiple are split
   - change of value capped at its limit, and every subscription cancelled when the twin stops
   - a Modbus device that accepts one connection: the adapter never opens a second, and closes its own on stop
   - a block with an unimplemented register in it: split, remembered, and only that register bad
   - a bit of a status register, a value the map declares invalid, a 64 bit counter, and a counter that wraps
   - each status flag and reliability mapped to the quality above, with its event
4. **Read-only**, as a test of its own: the simulated devices record every function code and service they receive across the whole suite, and the test fails on anything outside the read lists (above).
5. **The same steps as MQTT**: a test drives the twin's window through choosing each new source, finding its signals, mapping and running, as the MQTT and OPC UA tests do, and checks the words and the steps are theirs.
6. **Traffic**: the number of requests a minute an adapter makes for a given map and interval is computed, shown on the card and checked against what the simulated device counted.
7. **Implementations Konjugate did not write, over a real network**, before the status says built (decided 18 December 2026, since no device is at hand). For BACnet: the BACnet Stack (Steve Karg's C stack, on which many commercial controllers are built), with its BACnet/IP to MS/TP router for a routed device, and BACpypes3 (the Python stack by a member of the BACnet committee); YABE's Room Control Simulator as a third, on Windows. For Modbus: diagslave (proconX) and pymodbus's server, over TCP and over RTU through an operating system's serial driver (a pair of virtual serial ports, `socat` on Linux and macOS, com0com on Windows), which the tests' in-memory port never reaches. Each run on another computer than Konjugate where it can be. What each finds becomes a test of its own (item 3). The simulated devices and real ones still disagree somewhere, always (OPC UA's testing found three such things): a device's own habits (an odd word order, two connections at most, slow MS/TP answers, a gateway that drops requests) are seen only on hardware or a site.
8. **Devices and sites tried**: each real device or site Konjugate has followed, with its make and model and anything it needed, kept in [Devices tried](#devices-tried). It grows as people report back; a failure there is fixed as any other.

## What it would show

The reason to build this is that a lab or a plant that has a BMS can point Konjugate at it and see the twin. Two demonstrations that need no hardware, as the other sources have, each a simulated device the app starts on this computer (`src/twinDemoDevices.mjs`) and the twin follows with the real steps:

- **A house, on BACnet**: the house demonstration's controller as a BACnet device (`@bacnet-js/device`, a device model Konjugate did not write), its objects named and with units as the recording has them, the rooms' temperatures and the weather as analog inputs and the heaters as analog outputs. The card gets its address, browses its objects, matches them to the house's model and follows them, the bedroom drifting when its window is left open.
- **A motor drive, on Modbus**: the motor demonstration read from a drive over Modbus TCP, its voltage a holding register and its speed an input register, each a 32 bit float, with the register map that describes them (`examples/dataSources/motorDriveRegisters.csv`), which is also an example of the map's format.

These replace the cooling loop and the power meter first planned here (decided 18 December 2026): the house and the motor already have models, recordings and tests, so the demonstrations show the protocols rather than new models. A device keeps no time for a reading, and a day of the house in real time would take a day, so a demonstration has a clock of its own: the device plays its recording at the demonstration's pace, and the twin times its readings by the same clock, which it says among its events. Only demonstrations have such a clock; the wait between polls is always the computer's.

## Order of work

Each step proved on a simulated device first, and against the independent implementations (item 7 of [How it will be tested](#how-it-will-be-tested)) before it is called built.

1. **Modbus TCP**, the register map, **Read the registers**, polling in blocks, one connection, quality, the read-only test, the test through the rig and the same steps as MQTT. Built 17 December 2026, on simulated devices: `src/modbusSource.mjs` (the client and the follower), `src/registerMap.mjs` (the map's rules, shared with the twin's window and its map editor), `tests/modbusSource.test.mjs`, `tests/engine/modbusSource.mjs` (each fault, and the read-only check across them all), `tests/engine/liveTwinModbus.mjs` (the rig's six hours through a device's registers, 31 moves, the same to the bit as from its own log) and an interaction scenario through the twin's window. Waits on a real device before it is called built. It is the smallest, the most widely met, and it forces the timing and recording decisions that BACnet then reuses.
2. **BACnet/IP** with the device given: devices on IP and routed devices, browse the object list, poll with ReadPropertyMultiple split to the device's answer size, units, quality from status flags, the same tests. Built 17 December 2026, on simulated devices: `src/bacnetSource.mjs`, a device reached through the wildcard instance (4194303) so that nothing listens on 47808; `tests/engine/bacnetSource.mjs` (a routed device through a simulated router that strips and stamps the route on the wire, a device that cannot segment and takes 206-byte answers, a device with no ReadPropertyMultiple, every status flag and a reliability, a device gone silent, and the read-only check across them all); `tests/engine/liveTwinBacnet.mjs` (the rig's six hours through a controller's objects, 31 moves, the same to the bit as from its log at the 32 bits BACnet's REAL carries) and an interaction scenario through the twin's window. Waits on a real device before it is called built.
3. **BACnet discovery** (Who-Is, with an instance range) and listening on 47808, the BBMD option, and change of value, opt-in and capped, with its renewals, its cancellation and the slow poll beside it. Built 17 December 2026, on simulated devices: the Who-Is goes to every network (65535), since a router passes on only that; devices are found on IP, behind a simulated router with their network and address, within an instance range, and through a simulated BBMD (registered as a foreign device, renewed every thirty seconds while listening); the port held by another program is said in words; change of value is capped at eight objects a device, renewed at half its lifetime, made again after a device restarts, cancelled on stop, and a device without it is polled and said. The interaction scenario finds the device, follows it by change of value and checks the subscriptions are gone when the twin stops. Waits on a real device before it is called built.
4. **Modbus over a serial line**, after the packaging of the serial module has been shown to work in every build. Built 18 December 2026: RTU framing in Konjugate's own client (the unit address, the CRC, three and a half characters of silence between frames), `serialport` 13 as a dependency, loaded only when a serial line is used, and the card's Connection choice (a port listed from the computer, a speed, a format such as 8N1). Tested against `modbus-serial`'s own RTU server on `serialport`'s mock ports, joined as two ends of a line: reads and polls, a garbled answer, a silent device, a port that is not there, the silence between frames, and the read-only check. Packaging it found one fault before it shipped: the packager kept only a prebuild folder named exactly for the build's platform and processor, and `serialport`'s macOS binary is one universal file in `darwin-x64+arm64`, so it would have been left out of every Mac build; a folder naming several processors is now kept for each. `scripts/testPackagedCli.mjs` now loads the serial module inside the packaged app and lists the computer's ports, so a release dry run proves it on every platform. The Snap and the Flatpak do not offer a serial line, and say why: on a desktop, snapd has no serial-port slot to connect (those come from gadget snaps, on Ubuntu Core), and the Flatpak is granted no devices; the .deb and the AppImage do. A Mac App Store build would not either, until its entitlement is settled. Waits on the dry run across every platform, and on a real line, before it is called built.
5. **The two demonstrations**, the documentation ([Connecting a data source](../connectingADataSource.md) gains a section for each, as OPC UA has), the line for each in [Post-quantum](../postQuantum.md) next to OPC UA's (neither has any security to speak of, which is itself worth saying), and an in-app tutorial. Built 18 December 2026: the documentation and the post-quantum line first; then the two demonstrations ([What it would show](#what-it-would-show)), under the twin window's demonstrations as "A house, on BACnet" and "A motor drive, on Modbus", the device stopped when another starts, when the twin's window closes and when the app quits; `tests/engine/twinDemoDevices.mjs` (each device read as the twin reads it, its readings the recording's, its polls paced by the computer's clock), an interaction test through both into the control room; and the tutorial "Follow a building's controller" (`src/tutorials/followDevice.mjs`), on the house.

## Implementations tried

18 December 2026, with `tests/interop/` (`hostInterop.sh` starts the implementations on another computer, `interopCheck.mjs` checks Konjugate against them from its own). Konjugate on a Mac (macOS 26), the implementations on an Ubuntu 26.04 virtual machine (aarch64, Linux 7.0) on its own subnet, reached over the network. Every check passed:

| Implementation | Over | What was checked |
| --- | --- | --- |
| BACnet Stack 1.8.0, its device server | BACnet/IP | Found through it as a BBMD (Konjugate registered as a foreign device) and by a broadcast to its subnet; browsed (9 objects, answers of 1476 bytes, no segmentation); polled; change of value, each value an operator wrote arriving in 8 to 37 ms |
| BACnet Stack 1.8.0, its BACnet/IP to MS/TP router, with its device server behind it on MS/TP (38400 baud, a virtual serial line) | BACnet/IP, routed | Found by a broadcast, with its network (2) and MS/TP address (5); browsed through the router (3 to 4 s, as slow as MS/TP is); polled; change of value through the router, each change arriving in 81 to 152 ms |
| BACpypes3 0.2.0 | BACnet/IP | Found by a Who-Is sent to it; browsed with its names and units; a sensor at fault and a point out of service read bad, the rest good; change of value from a value changing on its own, and every subscription cancelled on stop (the device's own count went back to 0) |
| diagslave 3.5 (proconX) | Modbus TCP; Modbus RTU | Every type (16, 32 and 64 bit integers, 32 and 64 bit floats, a bit of a register, a scaled value, a coil) in every word order, as an operator wrote them with Python's `struct`; a value the map declares invalid read as bad; followed. Over RTU (19200 8N1) through the Mac's own serial driver, a pseudo-terminal bridged to the VM's serial line; a unit not on the line said in words that fit a serial line |
| pymodbus 3.16.3 | Modbus TCP; Modbus RTU | The same values, and input registers and discrete inputs; a row at an address it does not have refused alone and the rest followed; a unit it does not serve answered as a gateway does (exception 11) and said in words |

What they found, each now a test of its own:

1. **Change of value never reached a device behind a router.** `@bacnet-js/client` 3.3 sends SubscribeCOV (and most of its confirmed services other than the reads and WriteProperty) with a network hop count of 0, which a router rightly discards; the reads carry 255. Konjugate now sends SubscribeCOV itself, with the library's own encoders and a hop count of 255 (`src/bacnetSource.mjs`). The simulated router in the tests did not look at the hop count; it now discards a message whose count has run out, and `tests/engine/bacnetSource.mjs` follows a routed device by change of value, which fails without the fix (so does `interopCheck.mjs routed`). Already reported and fixed upstream ([bacnet-js/client#86](https://github.com/bacnet-js/client/issues/86), fixed by #87 on 1 October 2026), but in no release since 3.3.2 (May 2026); once a release has it, Konjugate's own SubscribeCOV goes.
2. **A gateway's exceptions read as a row's failure.** A Modbus gateway answers exception 10 or 11 when it cannot reach the unit behind it (a wrong unit, a device switched off), and pymodbus does too for a unit it does not serve. Konjugate said "exception 11" against each row; it now treats the device as unreachable, says so once in words (the unit, and what to check), and asks again as for any outage.
3. **Not Konjugate's:** Linux 7.0's pseudo-terminals refuse parity, so the RTU checks run at 8N1. Even parity (8E1, Modbus's default) is not yet checked anywhere a serial driver sets it: the tests' serial port is in memory and ignores it. A USB adapter, or two real serial ports wired together, would check it.

YABE's Room Control Simulator, a third BACnet device, needs a Windows desktop session to run, and is not needed by the bar above; it is left until it is.

## Devices tried

None yet. Each entry: the protocol, the make and model (or the site's kind, a site never named without its leave), how it was reached (on IP, behind a router, through a gateway, on a serial line), what was followed, and what it needed.

## Open decisions

1. **Which first, after all.** Modbus TCP is first because it is the smallest, but the first site that asks decides. If its cooling plant is BACnet, step 2 moves up. The first thing to ask a site is the one question the connections proposal already asks: what do your devices speak?
2. **The libraries**: `modbus-serial` and `@bacnet-js/client`, chosen above on 17 December 2026, each confirmed against the independent implementations before its step is called built, and against real devices as they are tried.
3. **Whether the stores' builds can have these sources** at all, given the entitlements for listening on UDP and for serial ports. Modbus TCP and BACnet polling need only the network client entitlement; finding BACnet devices needs the network server entitlement, and change of value may (to be checked in the sandbox); serial needs its own. What a store's build cannot do, it does not offer, and the card says so.
4. **Whether to read a trend log** (BACnet) for timed history, so that a reading is timed by the device. It would remove the one real weakness of the protocol for a twin, at the cost of one more object type to support, and only some devices have it.
5. **Whether a device's own alarms and schedules are inputs.** A BACnet device holds a setpoint schedule, which is what the twin's "from a plan" forecast would like to read. Not in the first version.
6. **BACnet/SC** (the secure, WebSocket-based version of the protocol, with certificates) is where new sites are moving. The adapter's shape would hold it, since its services are the same over a different transport. It is left until a site uses it.

## Later

- **A BACnet trend log or a Modbus device with its own data logger,** read for history, so a twin can be started with the past hour already in hand.
- **Modbus over a gateway that serves many devices,** read as one source with a unit identifier for each.
- **Writing,** only ever under the "advising and commanding" authority in [Digital twin connections](digitalTwinConnections.md), with its limits and a kill switch, and never added to these read adapters.

## Review, 17 December 2026

Before stage 1 was started, the design was checked against the code it builds on and against how the two protocols behave on real networks. Every claim about the code held: the `follow` contract, the handlers, the tests and the documents cited. These were changed:

1. **Libraries.** `node-bacnet` has had no release since 2020; `@bacnet-js/client` and `modbus-serial` are chosen instead ([Libraries](#libraries)).
2. **Routed BACnet devices.** Most field controllers are on MS/TP behind a router and have no IP address, so a device is named by its instance number and reached by its route, and the polling defaults allow for the slow link.
3. **The port.** BACnet/IP needs Konjugate to listen on UDP 47808 to find devices; the document had said it opens no port. (Building stage 3 found that change of value needs no such port: notifications go to the address the subscription came from.)
4. **Subscriptions.** Change of value is opt-in per device, capped and cancelled on stop, since it takes places in a table the site's BMS relies on; polling is the default.
5. **Answer sizes.** Long object lists and ReadPropertyMultiple requests are split to what the device can send.
6. **Modbus connections.** One connection per device, held and closed on stop, since many devices take only a few and some drop the oldest.
7. **Blocks.** A Modbus block never spans registers the map does not name; a block that fails with an illegal address is split and remembered.
8. **The register map.** The `invalid` field the text relied on was missing; `bit`, 64 bit integers and `counter` were added.
9. **Quality.** In alarm is good and overridden is good on an output, with an event, since the twin leaves out bad readings and these are the plant's real values.
10. **Read-only.** Enforced by a wrapper around each library and proved by the simulated devices recording everything they receive, since the libraries themselves can write.
11. **The same steps as MQTT.** The two sources sit beside MQTT and OPC UA in the twin's window, with the same steps and words; Modbus's register map, read with **Read the registers**, is its one step of its own.
12. **Two things a device written apart found.** Tested against `@bacnet-js/device` as well as Konjugate's own simulated device: a device need not answer for the wildcard instance, and may refuse a whole ReadPropertyMultiple for one property it lacks. Both are now handled.

