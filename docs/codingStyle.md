---
type: Reference
title: Coding style
description: The style Konjugate's JavaScript, C++ and documentation follow, and the tools that check it.
tags: [contributing, style]
status: stable
---

<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->

# Coding style

A contribution follows this style, as [CONTRIBUTING.md](../CONTRIBUTING.md) asks. Where this page says nothing, follow the code around your change. The checks at the end run on every push and pull request.

## Every file

- Each source file starts with its copyright line: `/* Copyright © 2026 Zenin Easa Panthakkalakath */` in JavaScript and C++, `# Copyright © …` in YAML, shell and CMake, `<!-- Copyright © … -->` in Markdown and HTML.
- The notice names the years the file was worked on: changed in a later year, it is extended to that year in the same change (`Copyright © 2026-2027 Zenin Easa Panthakkalakath`), and a file new this year gives this year alone (`Copyright © 2027 Zenin Easa Panthakkalakath`). A file that writes the notice into another (a recorded fixture) takes it from [`scripts/copyrightNotice.mjs`](../scripts/copyrightNotice.mjs).
- UTF-8, Unix line endings, a final newline, four spaces to indent and no tabs (tabs only in the Makefile). [`.editorconfig`](../.editorconfig) sets this up in most editors.
- Source file names are camelCase (`engineCoverage.mjs`, `simulationRunner.cpp`).
- A comment says why the code is as it is, or what a reader could not see from the code alone. It is written in full sentences.

## JavaScript

- ES modules (`.mjs`), with `.cjs` only where Electron needs CommonJS (preloads).
- Single quotes, semicolons, `const` unless a variable is reassigned, `async`/`await` rather than chains of `then`.
- camelCase for variables and functions, PascalCase for classes.
- Text a person sees goes through `t()` from `src/i18n.mjs`, with its English in `src/locales/en/`, never written into the code ([Translating](translating.md)). A string that is deliberately not translated (a message for a developer, text written into exported code) is marked `// i18n-ignore:` with the reason.
- Windows reach the main process only through their preload, by named IPC channels.
- Interaction tests wait for the app's state, never for a fixed time.

## C++

- C++20, in the `konjugate` namespace.
- camelCase for functions and variables, PascalCase for types, and `.cpp` and `.hpp` files.
- The engine builds without warnings under `-Wall -Wextra -Wpedantic` (`/W4 /permissive-` with MSVC).
- The checks in [`engine/.clang-tidy`](../engine/.clang-tidy) (the bugprone and C++ Core Guidelines families it lists) pass, or a finding carries a `NOLINT` with its reason.
- Ownership is held by values, `std::unique_ptr` or containers, not raw `new` and `delete`.

## Documentation and interface text

- Plain English, in short sentences, with the reader's task first.
- No em dashes. No comma before the "and" or "or" that ends a list.
- A page in `docs/` starts with its front matter (`type`, `title`, `description`, `tags`, `status`).

## The checks

| Check | What it enforces | Where it runs |
| :--- | :--- | :--- |
| `tests/codingStyle.test.mjs` | The copyright line in every source file, and in every file that has one the year the file last changed | `npm test`, on every push and pull request (the year only where the whole history is checked out, as locally) |
| `tests/i18nHardcodedText.test.mjs` and the other `tests/i18n*.test.mjs` | No new English in the interface outside the locale files | `npm test`, on every push and pull request |
| `tests/interactionSleeps.test.mjs` | No new fixed-time waits in the interaction tests | `npm test`, on every push and pull request |
| Compiler warnings | The engine's warning flags above | Every engine build |
| CodeQL | Security and quality rules for JavaScript and C++ (the C++ analysed from a real build by GCC) | Every push and pull request |
| `npm run lint:engine` | clang-tidy over the engine | By hand, before a change to the engine |
| `npm run lint:deadcode` | No unused files, exports or IPC channels | By hand |
