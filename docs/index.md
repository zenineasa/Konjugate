---
title: Konjugate Documentation
okf_version: "0.2"
---

# Specifications & Formats

* [Project Document Schema](projectSchema.md) - Version 1 project schema for .kjt models, nodes, edges, equations, and subsystems
* [KJT Container Format](kjtFormat.md) - Binary container format specification for Konjugate project files
* [Embedded Result Storage](resultFileFormat.md) - Binary simulation result segment format embedded within .kjt files
* [Code & FMU Export](codeExport.md) - Specification for standalone C++ and FMI 2.0/3.0 FMU simulation code generation
* [Connecting a Data Source](connectingADataSource.md) - The Konjugate data log a logger or script appends to during an experiment, the rules for writing and reading one, a simulated rig to copy, and a checker

# Core Architecture

* [Protobuf Architecture](protobufArchitecture.md) - IPC protocol and streaming transport between the desktop application and native simulation engine
* [Engine Job Protocol](jobProtocol.md) - Live control and event streaming contract for engine runs
* [AI Provider Architecture](aiProviderArchitecture.md) - Architecture for local (Ollama) and hosted (OpenAI, Gemini, NIM, HuggingFace) model providers
* [Assistant Model Findings](assistantModelFindings.md) - What the harness showed about small untuned local models, above all how they keep asking for more information on clear requests, with the runs, numbers, examples and caveats
* [Assistant Evaluation](assistantEvaluation.md) - Harness that scores a model on the assistant's job: cases, assertions, reference answers, the error-direction report, request pools and commands
* [Parallel Execution](parallelExecution.md) - Native execution backends: serial loop, shared thread pool, and communication-aware partitions
* [Writing a Program](programs.md) - Writing a term or a node as a C++ or Python program: ports and units, evaluate(), memory and clocks, errors, testing and converting older programs
* [Provider Execution Transports](providerExecution.md) - Runtime execution and IPC options for user-defined C++ and Python providers
* [Subsystems](subsystems.md) - Subsystems and components: boundary terminals, the lifecycle, reusable instances with ports and exposed parameters, component files, My library and linked components
* [Relationship Groups](edgeGroups.md) - Shared relationship definitions expanding into a mesh of relationships across member nodes
* [Relationship Arrays](relationshipArrays.md) - One relationship written once for many pairs of nodes, saved as one entry, and refused by name by released versions
* [The Standing Checks](standingChecks.md) - Four checks every change is built against: arrays equal to their expanded models, byte-identical round trips, released versions refusing by name, differential fuzzing
* [Relationship Direction](edgeDirectionality.md) - Directed relationship pairs and conservative physical exchange semantics

# Developer & Contributor Guides

* [Coding Style](codingStyle.md) - The style the JavaScript, C++ and documentation follow, and the checks that hold it on every push
* [Roadmap](roadmap.md) - What Konjugate means to do, and not do, over the next year
* [Assurance Case](assuranceCase.md) - What to expect from Konjugate's security, its threat model and trust boundaries, and why its design meets them
* [Design Principles](designPrinciples.md) - One source of truth: how to build on a shared definition instead of copying it, and the checklist for adding a field to the schema
* [Development Setup](developmentSetup.md) - Prerequisites, toolchain setup, and build instructions for Konjugate core and native engine
* [Driving the App from a Script](drivingTheApp.md) - Exploring or testing the desktop app from a script: the entry point, answering its native dialogs, screenshots, one driven run at a time, and the lock-screen check
* [Add-on Development](addonDevelopment.md) - Building launcher and visualizer add-ons (.kja) with the visualizer bridge and window state
* [Plugin Development](pluginDevelopment.md) - Authoring .kjp packages with numerical behavior and declarative component templates
* [Package Development](packageDevelopment.md) - Building and distributing portable .kja and .kjp packages
* [Package Registry](registry.md) - Publisher key registration, namespace prefixes, and post-quantum archive signing (ECDSA P-521 with ML-DSA-87)
* [Post-quantum Cryptography](postQuantum.md) - Where Konjugate uses cryptography, what stands against a future quantum computer, and what others' formats fix
* [Package Manager Distribution](packageManagerDistribution.md) - Packaging and automated distribution for Homebrew, Flathub, and Windows stores
* [Publishing on the Mac App Store](macAppStore.md) - Not built yet: the certificates, provisioning profile, sandbox and review the Mac App Store asks for, what the sandbox means for Konjugate, and the steps
* [Translating Konjugate](translating.md) - For a language's reviewer: the catalogs in src/locales/, how a message is written, the glossary questionnaire, the check, skimming and signing a language off so it is no longer marked unreviewed, and keeping it in step with the English
* [Phone Test Checklist](phoneTestChecklist.md) - What only a real phone can confirm about the web edition's phone layout, offline copy and install
* [Release Packaging](releasePackaging.md) - Platform packaging and release pipeline for desktop DMGs, EXEs, and AppImages
* [How Konjugate Gets Updated](updates.md) - Who updates each install channel, what the in-app update notice does, and the Store and AppImage decisions

# Modeling & User Guides

* [Model Assistant Guide](aiAssistantGuide.md) - Using the natural-language assistant to propose structured graph operations
* [Graph Selection & Editing](graphEditing.md) - Canvas navigation, multi-node movement, and clipboard interactions
* [Choosing a Method](choosingAMethod.md) - When to use each integration method, from the signs a run shows, each with the benchmark behind it; the guide the Run dialog's "?" shows
* [Result Exploration](resultExploration.md) - Paced playback, parameter interventions, and scenario branching
* [Causal Inference](causalInference.md) - Structure discovery and parameter tuning from measured time-series data
* [Extensions Explorer](extensionsExplorer.md) - Discovering, installing, and managing extensions from the registry
* [Hello World Add-on](helloWorldAddon.md) - Walkthrough of the minimal visualizer add-on
* [Settings](settings.md) - The Settings sheet: its pages, what each keeps on this computer, how it opens, and how changes are kept
* [Welcome](welcome.md) - Getting started overview and community links
* [Causal Inference Help](causalInferenceInteractionHelp.md) - Interactive help documentation for structure discovery

# References & Strategy

* [Engine CLI Contract](engineCli.md) - CLI commands, arguments, exit codes, and headless execution contract
* [Konjugate's MCP server on Glama](glama.md) - Glama's Admin settings, the build script and a container check for the plain-Node MCP server
* [Interaction Providers](interactionProviders.md) - Detailed contract for numerical step execution and algebraic terms
* [Product Strategy](productStrategy.md) - Long-term product roadmap and engineering foundations

# Technical Proposals

* [Proposals Index](proposals/index.md) - Technical RFCs and architectural proposals for Konjugate
