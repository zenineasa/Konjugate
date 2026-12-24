---
type: Proposal
title: Connection security shown where a connection is made
description: "Built (24 December 2026). A red or yellow mark, with an icon and a sentence, on each connection that sends data unencrypted or with weaker encryption than it could, where the person sets it up and while it is in use: Settings › Assistant, the live twin's source cards and control room, and Settings › Push service for the push clients on TLS 1.2; a plain note for Modbus and BACnet; nothing for connections that stay on this computer."
tags: [proposals, security, tls, connections, live-twin, assistant, push-service]
status: draft
implementation: complete
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Connection security shown where a connection is made

**Status: built (2026-12-24), in the five steps of the [order of work](#order-of-work)** (the function and the assistant 299c90cd; MQTT, OPC UA, Modbus and BACnet bf74d08a; push clients 06b818df; this documentation after them). The maintainer decided the three open questions on 2026-12-20; the decisions are at the end and are written into the design above them. What step 4 measured, and where the app differs from the design as written, is in [As built](#as-built).

## Why

[Assurance case](../assuranceCase.md) says that Konjugate's own connections are encrypted by default, and names the ones that are not: Modbus and BACnet, OPC UA in its None mode, a model server reached over plain HTTP, and push clients that agree only TLS 1.2. Today a person learns that from the documentation, or in one place in the app: Settings › Assistant flags a plain-HTTP address on the internet (`settings.assistant.endpointUnencrypted`, decided by `endpointFlag` in `src/endpointReach.mjs`). Everywhere else, a connection that anyone on the network can read looks the same as one nobody can.

This proposal gives every connection the person sets up one consistent mark: red when what is sent leaves this computer unencrypted and there is an encrypted choice, yellow when it is protected but more weakly than it could be, and a plain note where the protocol itself has no encryption.

## Rules

1. **The mark follows the risk, not the protocol.** It depends on what is protected (nothing, signed only, TLS 1.2, TLS 1.3) and on where the other end is (this computer, the person's own network, the internet), read from the address alone as `endpointReach` already does, never by looking a name up.
2. **Nothing on this computer is marked.** Plain HTTP to `localhost`, a local Ollama, or the push service on the loopback address never leaves the machine. A mark there would be wrong and would be seen every day, which teaches people to ignore marks.
3. **Colour only where the person can act.** Red and yellow appear only when a better choice exists: `https://` instead of `http://`, Sign & Encrypt instead of None, a client updated to TLS 1.3. A protocol with no encryption at all gets a plain note, always shown, not a colour that could never go away.
4. **Never colour alone.** Each mark has an icon and a sentence that says what is exposed and what to do about it, as the existing assistant warning does. About one man in twelve cannot tell red from yellow reliably.
5. **Where the connection is set up, and on its line.** The mark sits under the address or security field where the connection is chosen, and again on the connection's line in the Connections panel while it is in use. There are no pop-ups and no confirmations: the mark informs, it does not block. What is refused today (the push service listening beyond the loopback without TLS) stays refused.
6. **One decision, made in one place.** A single function decides every mark, so the assistant settings, the twin window and the Connections panel cannot disagree.

## The levels

| Level | Look | When |
| :--- | :--- | :--- |
| Not encrypted | Red, ⛔ icon | What is sent leaves this computer unencrypted, on the person's own network or across the internet, and an encrypted choice exists. |
| Weaker protection | Yellow, ⚠ icon | Encrypted with TLS 1.2, or with TLS 1.3 without the post-quantum key exchange; signed but not encrypted (OPC UA Sign). |
| No encryption in the protocol | Plain note, ⓘ icon, no colour | Modbus and BACnet, which have none. |
| Nothing | No mark | On this computer, or encrypted with TLS 1.3 (with the post-quantum key exchange where it can be known), or OPC UA Sign & Encrypt. |

By where the other end is:

| Protection | This computer | Own network | Internet |
| :--- | :--- | :--- | :--- |
| None (`http://`, `mqtt://`, `ws://`, OPC UA None) | Nothing | Red | Red |
| Signed only (OPC UA Sign) | Nothing | Yellow | Yellow |
| TLS 1.2, or TLS 1.3 without the post-quantum key exchange | Nothing | Yellow | Yellow |
| TLS 1.3 with the post-quantum key exchange, or OPC UA Sign & Encrypt | Nothing | Nothing | Nothing |

Unencrypted is red on the person's own network as well as on the internet (decision 1): the sentence there says the connection is readable by anyone on that network and is fine only on a network the person really trusts, so a lab that does trust its network knows what it is accepting.

## Where each mark appears

| Connection | Where it is set up | What is marked |
| :--- | :--- | :--- |
| Assistant provider or model server | Settings › Assistant, under the endpoint field (`#assistantEndpointFlag`, which exists) | The address's scheme and reach, as in the tables. The existing sentence for plain HTTP on the internet becomes the red mark, and plain HTTP on the person's own network gains its own red sentence; the existing "This Ollama is on the internet" note stays as it is, a privacy note rather than an encryption one. |
| MQTT broker | The twin window's source card, under the broker address | `mqtt://` or `ws://` by reach; `mqtts://` or `wss://` unmarked unless the agreed TLS version is known to be 1.2 (step 2 finds out whether mqtt.js gives the socket to read it from). |
| OPC UA server | The twin window's source card, under the security choice | None by reach; Sign yellow; Sign & Encrypt nothing. The mark changes as the choice changes, before Connect. |
| Modbus and BACnet devices | The twin window's source card | The plain note: "Modbus has no encryption: anyone on the network can read and change what is sent. Use it on a network you control." |
| Push service | Settings › Push service, the Connections panel, and the live twin's source status when the twin follows the push service (decision 3) | Listening is never marked: on the loopback it needs nothing, and beyond it the service already refuses to start without TLS. The clients are: a yellow line counts those that agreed TLS 1.2, or TLS 1.3 without the post-quantum key exchange, with their addresses, so the person knows which script or instrument to update. |
| Konjugate's own services (updates, the package registry, the Welcome feed, hosted AI providers at their own addresses) | Nowhere: fixed HTTPS addresses | Nothing. They are always HTTPS with certificate checks, and neither Chromium's nor Node's fetch reports the agreed TLS version to the app. |

## The sentences

Each says what is exposed and what to do. English drafts; each goes into the locale files with a context entry, as every interface string does.

- **Red, HTTP on the internet** (the existing `settings.assistant.endpointUnencrypted`, kept): "This address is on the internet and uses plain HTTP. Your requests, the description of your model and any API key cross the internet unencrypted, where others can read them. Use https:// if the service offers it."
- **Red, MQTT or OPC UA None on the internet:** "This connection crosses the internet unencrypted: anyone along the way can read the readings, and change them. Use mqtts:// (or Sign & Encrypt for OPC UA) if the server offers it."
- **Red, unencrypted on the person's own network:** "This connection is not encrypted. It stays on your network, but anyone on that network can read what is sent, and change it. Use it only if you really trust everyone and everything on that network; otherwise use https:// (or mqtts://, or Sign & Encrypt) if the server offers it."
- **Yellow, OPC UA Sign:** "Signed but not encrypted: what is sent cannot be changed on the way, but anyone on the network can read it. Choose Sign & Encrypt to keep it private."
- **Yellow, push clients:** "{count} clients connected with older encryption (TLS 1.2, or without the post-quantum key exchange): {addresses}. Their readings are still encrypted; updating their TLS library (OpenSSL 3.5 or later, Python on OpenSSL 3.5, Node 24) gives them today's protection."
- **Note, Modbus or BACnet:** as in the table above.

## How it is decided

One pure function in a new module, `src/connectionSecurity.mjs`:

```js
connectionSecurity({ kind, address, security, tls })
// kind: 'http' | 'mqtt' | 'opcua' | 'modbus' | 'bacnet' | 'pushClient'
// address: the URL or host as typed; security: OPC UA's 'none' | 'sign' | 'signAndEncrypt'
// tls: { protocol: 'TLSv1.2' | 'TLSv1.3', group } when known (a push client's socket), else undefined
// → { level: 'red' | 'yellow' | 'note' | null, key, values }
```

It reads the reach with `endpointReach` (so the address rules stay in one place) and returns the level and the locale key of the sentence. The assistant settings, the twin window's source cards, Settings › Push service and the Connections panel each call it and show the result with one shared element: icon, sentence, `role="status"`, coloured with the app's existing warning and error colours in both themes.

For push clients, `PushService` records each TLS connection's `tlsSocket.getProtocol()` and, where Node reports it, the agreed key exchange group, and `status()` gains the list of clients with older protection. Whether Node reports the hybrid group (`X25519MLKEM768`) for TLS 1.3, and whether gRPC's sockets can be read the same way, is measured in step 4 before anything is shown; where it cannot be known, only TLS 1.2 is marked.

## Tests

- `tests/connectionSecurity.test.mjs`: every row of the two tables, for each kind; addresses on this computer, on private and link-local ranges, `.local` names and the internet; a name that is not an address counts as the internet, as `endpointReach` has it.
- The push service's tests: a client forced to TLS 1.2 (`maxVersion: 'TLSv1.2'`) is listed with older protection, a TLS 1.3 client is not.
- The interaction suite: the mark appears and changes as the address or security choice is edited, in Settings › Assistant and on the MQTT and OPC UA cards, red for plain HTTP on a private address as on the internet; the Modbus note is always there; a push client on TLS 1.2 shows the yellow line in Settings › Push service, the Connections panel and the live twin's source status. Each checks the icon and sentence as well as the colour.

## Order of work

1. **The function and the assistant.** `src/connectionSecurity.mjs` with its tests; Settings › Assistant uses it, so today's flag gains the red mark and plain HTTP on the person's network gains its own red sentence.
2. **MQTT and OPC UA** on the twin window's source cards, and on their lines in the Connections panel.
3. **The Modbus and BACnet note.**
4. **Push clients' TLS**, after measuring what Node and gRPC report: in Settings › Push service, the Connections panel and the live twin's source status.
5. **Documentation.** [Assurance case](../assuranceCase.md) says that the app shows each connection's protection where it is made; the user guide's live twin and assistant pages show the marks.

## As built

**What step 4 measured.** A TLS server in Node 24 (OpenSSL 3.5) and in Electron's main process (BoringSSL) reports each connection's version (`getProtocol()`) and cipher suite, but not the key exchange group: `getEphemeralKeyInfo()` answers only on the client side, and null on the server's. So the push service cannot tell TLS 1.3 with the post-quantum key exchange from TLS 1.3 without it, and only clients on TLS 1.2 (or older) are marked, as the design allowed; the yellow push sentence names TLS 1.2 alone. grpc-js tells a call nothing of its TLS, but its channelz record of the server's sockets gives each socket's cipher suite, from which the version follows (TLS 1.3's suites are named `TLS_AES_*` and `TLS_CHACHA20_*`, and no earlier version's are); the call's socket is the one on its peer's port. The client side does see the group, so an MQTT broker reached over `mqtts://` is read in full: TLS 1.2, or TLS 1.3 with a classical group, is yellow, with a new sentence (`common.connectionSecurity.olderTls`) that says which. A broker over `wss://` is not marked, since mqtt.js does not show the socket under its WebSocket.

**Where the marks are.** The "Connections panel" of this design is Settings › Push service ([The push service](pushService.md)), which lists the push clients only; MQTT, OPC UA, Modbus and BACnet have no line there. Their line while in use is the live twin's control room: a mark under its toolstrip while the twin runs, gone once it stops. The push line is in Settings › Push service, on the twin window's push card (asked for every two seconds while the card is shown) and in the control room while a twin follows the push service.

**Decided while building.** An MQTT broker over TLS is unmarked until the card has listened to it, and then marked by what it agreed. A Modbus serial line (RTU) is on no network and has no note. A Modbus or BACnet device on this computer, as the twin window's demonstrations are, has no note either, by rule 2; one whose address is not typed yet has it, since the protocol has no encryption wherever the device is. An address that cannot be read is not marked: the field says what is wrong with it. Where the other end is now reads every form of an address on this computer as such: the unspecified addresses (`0.0.0.0`, `[::]`), IPv4 mapped into IPv6 (`[::ffff:127.0.0.1]`), and the shorter IPv4 forms the system's resolver takes (`2130706433`, `127.1`, `0x7f.0.0.1`), which URL leaves as typed for `mqtt:` and `opc.tcp:`; a part with a leading zero, octal to Linux and decimal to macOS, is read as the farther of the two. OPC UA's choice is named **Sign and encrypt**, as in the app.

**Tests.** `tests/connectionSecurity.test.mjs` covers every row of the tables for each kind; `tests/mqttSource.test.mjs` a real broker on TLS 1.2 and on TLS 1.3; `tests/pushService.test.mjs` clients on TLS 1.2 and 1.3 over HTTPS, the secure WebSocket and gRPC. The interaction suite checks icon, sentence, `role` and colour in Settings › Assistant, on the MQTT, OPC UA, Modbus and BACnet cards as they are edited, in the control room following a broker on this computer's network address, and for a script on TLS 1.2 in Settings › Push service and on the twin's push card.

## Not part of this

- Blocking or asking before an unencrypted connection. The mark informs; a lab that runs OPC UA None on an isolated network is making a reasonable choice.
- Checking the TLS version of Konjugate's own fixed HTTPS connections, which the platform does not report and which are all to services that offer TLS 1.3.
- A dismiss button. A mark that can be dismissed is forgotten when the connection changes; a quiet mark that stays while it is true is the better trade.

## Decisions (2026-12-20)

1. **Unencrypted on the person's own network is red**, as on the internet. Its sentence says that anyone on that network can read and change what is sent, and that the connection is fine only on a network the person really trusts. This proposal had suggested yellow, to keep red rare where labs commonly use plain HTTP; the maintainer chose red with that sentence, so the choice to trust a network is made knowingly.
2. **OPC UA Sign is yellow** (left to this proposal, which chose it). Sign stops what is sent from being changed on the way, which is what matters most for a live twin that reads values and may set them; it does not stop it being read. That is weaker protection, not none, so it is yellow, and its sentence says Sign & Encrypt keeps it private.
3. **The push-client line also shows on the live twin's source status** when the twin follows the push service, where the person watching the twin sees it, as well as in Settings › Push service and the Connections panel.
