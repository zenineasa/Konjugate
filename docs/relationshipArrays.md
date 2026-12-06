---
type: Architecture
title: Relationship arrays
description: One relationship written once for many pairs of nodes, saved as one entry instead of one relationship per pair; how the document holds it, how a released Konjugate refuses it by name, and how the app and the engine read it.
tags: [graph, edge-groups, relationships, project-file, compatibility, larger-projects]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Relationship arrays

A relationship array is one relationship written once, with the pairs of nodes it joins, saved as one entry of the project's `relationshipArrays` instead of one relationship per pair. A network of a thousand pulse-coupled neurons, every pair coupled, is 499,500 relationships and about 2.5 GB of indented JSON as ordinary relationships; as one array it is the thousand nodes and one definition. It is stage 1 of [Larger projects](proposals/largerProjects.md) (option (c), recommendations 3, 4, 5 and 7): the document, the requires check at open and the engine. The canvas and the editor (stage 2) still show an array's members as ordinary relationships, one per pair.

## What a file holds

An entry is `{ id, name, members, memberIds, definition, perMember?, detached? }`:

- `members` says which pairs are members, in their order: `{ "pattern": "orderedPairs", "nodes": { "list": [...] } }`, every ordered pair of the list, both ways, as a [relationship group](edgeGroups.md) makes them; `{ "pattern": "unorderedPairs", "nodes": { "list": [...] } }`, every pair i < j once, as a pulse coupling needs; or `{ "pattern": "pairs", "pairs": [[source, target], ...] }`, a list. A node the model no longer has is `null` in the list, so no other member's id moves; the pairs it was in are not members.
- `memberIds` gives each member its id: `{ "first", "step" }`, member k being first + step × k, or `{ "list": [...] }`, one id each. Results, plots and messages name a member by that id, as they name any relationship.
- `definition` is the relationship as a member is saved, without its id, its ends written as roles: a `nodeId` is `"source"` or `"target"`; a `stateId` is `"source.x"` or `"target.x"`, the state of that end whose symbol is x; an id of the member's own (a parameter's, a reset's, and the references to them) is `"member+k"`, the member's id plus k. Ids of things outside the relationship (`sharedParameterId`, `groupId`) are written as they are. Without a `name`, member k is named for the array and the places of its two nodes in the list, "Pulses 3–17".
- `perMember` holds what differs between members, a value for each member in order (`null` for one that is not a member): `names`, and `parameters` keyed by symbol, a parameter given so having no `value` in the definition.
- `detached` lists the ids of members that are not the array's: an ordinary relationship of the file with that id (a member changed alone), or none (a member removed). The array skips them.

```json
"requires": ["resets", "resetCrossings", "relationshipArrays"],
"edges": [{ "id": 90001, "name": "Needs a newer Konjugate (2.4 or later): relationship arrays", "sentinel": "relationshipArrays", "source": { "nodeId": 0 }, "target": { "nodeId": 0 } }],
"relationshipArrays": [{
    "id": 90000, "name": "Pulses",
    "members": { "pattern": "unorderedPairs", "nodes": { "list": [100, 110, 120, 130, 140, 150, 160, 170, 180, 190] } },
    "memberIds": { "first": 10000, "step": 10 },
    "definition": { "source": { "nodeId": "source", "stateId": "source.x" }, "target": { "nodeId": "target", "stateId": "target.x" }, "parameters": [{ "id": "member+1", "symbol": "epsilon", "...": "" }], "resets": ["..."], "...": "" }
}]
```

That is the bundled [Firefly Synchrony](../examples/papers/fireflySynchrony.md) example's 45 pulses as one array: 52 KB of indented JSON for the whole model instead of 270 KB, almost all of it the ten nodes.

## How a released Konjugate refuses it

A file with an array lists `relationshipArrays` in its top-level `requires`, and its first relationship is a **sentinel**: a relationship named for what the file needs, "Needs a newer Konjugate (2.4 or later): relationship arrays", whose source node, 0, does not exist, and whose id is one past every id the file uses, so that it is the same at every save. Every released app, 1.x and 2.x, refuses a relationship with a missing node when it opens a project, naming it, and loads nothing: "The relationship “Needs a newer Konjugate (2.4 or later): relationship arrays” references a missing node." (2.x), "Edge “…” references a missing node." (1.4.15). Released engines and the headless `--cli` refuse such a file as invalid (the relationship's source node does not exist), never run it, and cannot name the feature. The name is English in every language, since it is data. Tests run the released open paths themselves (`tests/fixtures/olderVersions/v1.4.15/readers/projectDocument.mjs` and `v2.3.5/readers/projectDocument.mjs`, copied from those releases).

This version reads the sentinel by its `sentinel` field, never shows it and writes it again at every save. Whatever a file's `requires` names that this version does not know, it refuses when it opens the file, naming it: "This project needs “chunkedModel”, which this version of Konjugate does not know. Open it in a newer version of Konjugate." The headless `--cli` says the same and stops (`src/projectRequirements.mjs`).

## Compatibility

A model without an array is written byte for byte as before, and nothing about it changes: no `requires` entry, no sentinel, no `relationshipArrays`. Existing relationship groups stay as they are until a person chooses to store one as an array, and an array can always be stored back as separate relationships, which gives a file every release opens: the model it was made from, byte for byte, when nothing was changed in between.

## How the app holds it

The app works on the model with every array unpacked (`unpackRelationshipArrays`, `src/relationshipArrays.mjs`): each member an ordinary relationship carrying `arrayId`, after the model's own relationships, and the entries kept beside them. Saving packs them again (`packRelationshipArrays`): an array whose members are all as it gives them is written exactly as it was read; a member whose own pulse strength was changed puts that parameter in a column; a member changed in any other way is detached and written as an ordinary relationship; a member deleted is listed as detached; a node deleted leaves a hole. A relationship group stored as an array keeps the group, so its editor still changes every member, and the array's definition follows them.

Right-clicking a relationship offers **Store as one array**: it and every relationship like it (the same relationship between other pairs of nodes; a relationship group's members, for a member of a group) stored as one array, one undoable step. Right-clicking a member offers **Store as separate relationships**: every member an ordinary relationship again, one undoable step, the file the one the model had before, byte for byte, when nothing else changed. Until stage 2 a member is drawn, opened and edited as an ordinary relationship, and one edited alone is detached from its array when the model is saved.

Storing relationships as one array (`storeAsRelationshipArray`, and `storeGroupAsRelationshipArray` for a group's members) takes relationships that are the same relationship between different pairs of nodes, finds their pattern (every pair of their nodes, both ways or once, or a list), their ids (arithmetic, or a list) and what differs between them (names, parameter values), and stores them as one array; one that differs otherwise is left out, detached. Storing an array as separate relationships (`storeAsSeparateRelationships`) gives every member back as an ordinary relationship.

## How the engine runs it

Until the engine reads arrays itself, the app gives it every array expanded into its members, as ordinary relationships (`contentForEngine`, `src/components.mjs`, for validation, runs, fits and live sessions, desktop and web; `stripEdgeGroups` for the canvas's runs and for export), so a model runs exactly as it would with its arrays stored as separate relationships. `tests/engine/relationshipArrays.mjs` proves it bit for bit on six models (pulses at crossings that add up as kicks, a sparse list of pairs, a pulse strength per member, detached members, pulses on a level, a relationship group of equations), under Dormand–Prince and under Euler, and on the Firefly Synchrony example stored as one array.
