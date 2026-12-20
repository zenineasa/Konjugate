---
type: Reference
title: Roadmap
description: What Konjugate means to do, and not do, over the next year.
tags: [roadmap, direction]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Roadmap

What Konjugate means to do, and not do, from December 2026 to the end of 2027. It is a direction rather than a promise of dates: the maintainer reviews it at least every six months, and each larger item has a proposal in [proposals/](proposals/) that records what is decided and how far it is built. [Product strategy](productStrategy.md) gives the reasons behind it.

## What it will do

**Larger models.** Projects with many thousands of nodes open, edit, validate and run without the app slowing down, as [Larger projects](proposals/largerProjects.md) plans in stages. The first stage is under way.

**One editor for every part of a model.** Nodes and relationships are edited in the same way, with one equation for each state ([One editor for nodes and relationships](proposals/unifiedEntityEditors.md)), which is being built in stages.

**Live digital twins.** The work on following a real system goes on: results written as they grow ([Results written as they grow](proposals/growingResults.md)), the twin's control room and the state estimator, and the industrial protocols it reads (OPC UA, Modbus and BACnet).

**The web edition.** The browser edition keeps step with the desktop app, including add-ons and plugins ([Add-ons and plugins in the web edition](proposals/webEditionPackages.md)). C++ programs in the browser come only if compiling them there proves reliable.

**Toolboxes.** Domain toolboxes (robotics, logistics) are built on the mechanisms the app offers them ([Toolbox mechanisms](proposals/toolboxMechanismsAndDesignOptimisation.md)), each in its own repository.

**Trust in results.** Every change keeps passing [the standing checks](standingChecks.md), the accuracy benchmarks are published, and the test coverage is published at [web.konjugate.com/coverage](https://web.konjugate.com/coverage/).

**Releases.** A release every few weeks, on every platform at once, with automatic updates in the app ([Automatic app updates](proposals/autoUpdates.md)). A project file saved by an older version keeps opening in newer ones.

## What it will not do

- Add many new physics domains before the core workflow is polished.
- Open a marketplace before the formats of components, programs and packages are stable.
- Make an AI model necessary for anything: the assistant helps, and every task it can do can also be done without it.
- Hide numerical limits behind pictures: a result says how far it can be trusted.
- Run a model's programs in a security sandbox: a program in a project runs with your permissions, as [Assurance case](assuranceCase.md) explains, so open projects from people you trust.
- Drop compatibility with project files saved by earlier versions.
