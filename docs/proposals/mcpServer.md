---
type: Proposal
title: Konjugate as a tool for AI agents (an MCP server)
description: Stages 0, 2 and 3 and most of stage 1 built (src/mcpServer/, `konjugate --cli mcp`, Settings › AI agents, the app's Save check and Reload); the hand checks to come. The server comes only with the desktop app, started from its command line by the name each installer keeps across updates; no npm package or MCP Bundle of its own; for Glama's hosted check, a release's checkout also starts it with plain Node and no app (`node bin/konjugate-mcp.mjs`). An MCP server so that a person's own AI agent (Claude Desktop, Claude Code and other MCP clients) can build a model, run it, read the results and fit it, with Konjugate doing the numerics; what it is like to use, from setting it up to opening the agent's model in the app; round trips with the app, through files at first (the agent opens its model in Konjugate, reads back what the person changed there; neither side silently overwrites the other, which needs Save to check the file on disk and a Reload offer in the app) and live later (the agent points at the canvas, reads the person's selection, makes branches to compare); a few large tools over the contracts that exist (the assistant's operation format, the engine's validate, run and fit), results summarised rather than streamed, no programs or FMUs at first; headless first, from the app's command line, then the same tools inside the running app with Apply; no hosted service and no REST API for now; what it can and cannot do for distribution
tags: [proposals, mcp, agents, assistant, cli, engine, distribution]
status: draft
implementation: partial
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Konjugate as a tool for AI agents (an MCP server)

**Status: proposed 6 December 2026; stages 0 to 3 built the same day** (see [Staged plan](#staged-plan)). Still to come: the hand checks (Claude Desktop, stage 2 on a person's own project, stage 3 with a C++ program and an FMU in a packaged app), the Flatpak (which waits on a Flatpak of the app itself), and the [questions for the maintainer](#questions-for-the-maintainer). The CI runs passed (release run 51491805333, 24 December 2026). Work towards a listing in Claude's directory, as a plugin, started on 25 December 2026: see [Listed in Claude's directory](#listed-in-claudes-directory). The recommendations at the end are numbered so they can be accepted one at a time.

## The idea

Today Konjugate calls a model: the [model assistant](../aiAssistantGuide.md) sends a request and gets back a proposal for the person to apply. This proposal turns that around. A person's own AI agent calls Konjugate, as a tool, through the Model Context Protocol (MCP). For example: "Simulate a tank filled at 5 litres a second and drained in proportion to its level, over 30 minutes". The agent builds the model, Konjugate runs it, and the agent reads the results and explains them. The numerics happen in Konjugate's engine, not in the language model.

Three things make this worth doing now.

1. **Most of it exists.** The agent needs to change a model, check it, run it and fit it, and each of those already has a stable contract (see [What exists](#what-exists)). The server is mostly wiring.
2. **It removes the sign-in question.** The assistant's hardest open problem is reaching the models people already pay for. Whether an app may run a person's Claude Code as the model behind its own feature is still unanswered ([Assistant sign-in](assistantSignIn.md)). With MCP, the person runs their own Claude Desktop or Claude Code, signed in as those apps intend, and that app calls Konjugate. Nothing about it is a grey area.
3. **It is a new way in** for people who work with agents and have never heard of Konjugate (see [Distribution](#distribution)).

Two of the [product strategy](../productStrategy.md)'s near-term non-goals bear on this: "adding AI providers as a substitute for better model authoring" and "adding broad external integrations before reproducibility and trust boundaries are mature". This proposal keeps clear of both:
- It adds no AI provider. It exposes the contract the strategy already counts as a strength ("the GUI and CLI execute the same project contract") to one more kind of caller.
- The first stage has a narrow trust boundary: equations only, no programs, no FMUs and no network.

## What it is like to use

This is the experience the design aims at, stage by stage. The wording of the server's replies is illustrative.

### Setting it up

The server comes with the desktop app, and only with it: installing Konjugate, by any of its installers, is the one step, with or without Node. **Settings › AI agents** then shows the line to paste into Claude Code and the configuration for Claude Desktop and other clients. Both start the app's own command line, `konjugate --cli mcp` ([The engine's command line](../engineCli.md)), which runs the server with the app's engine, without a window and while the app is open. The server is always the app's version, and the app's updater keeps both current.

The command is the one name each installer keeps when the app updates, so a client's configuration outlives updates:

| Installed with | The command |
| --- | --- |
| The macOS app, the Windows installer, a Linux package | The app's executable, where it was installed |
| The snap | `/snap/bin/konjugate`, which follows the current revision |
| The Microsoft Store | Its `konjugate.exe` alias, since the package's own folder is named for its version |
| An AppImage | The `.AppImage` file (the app runs from a mount that changes every time it starts) |
| Flatpak | `flatpak run com.konjugate.Konjugate` |

Moving the app (or an AppImage) changes the command; Settings says to copy it again then.

Nothing else is needed: no account and no key. The first time it starts, the server makes its workspace folder, `Konjugate agent` in the person's home folder. It is not placed under Documents, Desktop or Downloads, which macOS protects: an agent's server reaching into them makes macOS ask the person for permission on behalf of the agent's app, a confusing question at the first step. Every model the agent saves goes there.

### A first question

> **Person:** Simulate a water tank filled at 5 litres a second and drained at a rate proportional to how much water is in it. Show me what happens over 30 minutes.

What the person sees, in their agent's window:

1. **The agent asks what it does not know.** The request gives no drain rate, so the agent asks for one, or says the value it will assume. It is told to prefer asking (the operation format's clarification, and the equation rules resource), as the assistant is.

   > **Agent:** How fast does it drain? I'll assume 1 % of the volume a second (k = 0.01 s⁻¹) unless you have a figure.
   >
   > **Person:** That's fine.

2. **The agent calls Konjugate's tools.** Clients show each tool call, and most ask before the first call of each tool ("Allow once", "Always allow"). The person sees, briefly:
   - `new_model`;
   - `change_model`: one Tank node, a state `volume` in litres, a source term $5 - \mathrm{k} \cdot \mathrm{volume}$ with a parameter k;
   - `run_model`: 1,800 s, Adaptive;
   - `save_model`.

   Each call takes a moment. The engine does the work in under a second.

3. **The agent answers in words, from the summary Konjugate returned.**

   > **Agent:** The tank fills towards 500 litres, where inflow and outflow balance (5 ÷ 0.01). It reaches 316 litres after 100 seconds and 475 litres after 5 minutes, and is at 500 litres for the rest of the half hour. The time constant is 1/k = 100 seconds. I saved the model as *Water tank.kjt* in your Konjugate agent folder; open it in Konjugate to see it on the canvas, change it and compare runs.

   Where the client draws charts or the server offers a plot (stage 2), a graph comes with it. Otherwise the agent can ask `read_results` for the curve and draw it itself.

The person never sees a differential equation unless they ask, and the numbers come from Konjugate's engine, not from the language model's arithmetic.

### Going further in the same conversation

- **"What if the drain were twice as fast?"** The agent changes k with `change_model` (`updateParameter`), runs it again and compares the two runs: equilibrium at 250 litres, reached twice as fast.
- **"Here are my measurements" (a CSV in the workspace folder).** The agent marks k for tuning and calls `fit_model`. Konjugate reports the fitted k, how well the run matches the data, and whether the fit converged. The agent explains it, and says plainly when the fit did not converge rather than presenting the numbers as found.
- **"Add a second tank that the first one overflows into."** The agent adds a node, a state and a relationship in one `change_model` call. If it writes an equation the engine refuses, say a symbol that does not exist, the refusal names the relationship and the symbol. The agent fixes it and sends the change again. The person sees one failed call and one that worked, or nothing at all if their client folds tool calls away.

### Where Konjugate says no

The person meets Konjugate's limits as plain sentences the agent passes on:
- **Programs.** "Konjugate's agent server does not run programs; open the model in Konjugate to add one." This is the answer to a request for a C++ or Python program, or to opening a model that holds one or an FMU.
- **Files.** "That file is outside the Konjugate agent folder." The person copies the file in, or adds a folder in the server's settings.
- **Run limits.** "The run stopped at the 60-second limit; the limit can be raised in the server's settings." This is where a model is too large or a run too long.
- **Invalid models.** The engine's own validation messages, which name the node or relationship.

### Seeing it in Konjugate

> **Person:** Show me.

The agent calls `open_in_app`, and a Konjugate window opens with the tank on the canvas and the half-hour run already in it. The person can play the run, look at the volume on the node, fork it at 100 seconds and compare. If the desktop app is not installed, the agent says so and gives the download link.

The file is an ordinary project: the parameter is editable, the run repeatable, and everything Konjugate does applies, from forks and comparing branches to exporting code or an FMU. This is the step the server's replies lead to, since the canvas is where Konjugate is at its best.

### Changing it in Konjugate, then back to the agent

The person makes the second tank bigger on the canvas, adds a valve between the tanks, and saves.

> **Person:** I added a valve between the tanks. Does the first one still settle?

The agent opens the model again. The server tells it what the person changed ("node Valve added; relationship Tank → Valve added; parameter capacity of Tank 2 changed from 500 to 800") rather than handing it the whole model. The agent runs it and answers about the person's version.

If the agent tries to save over the file after the person changed it, the server refuses and the agent opens it first, so the person's work in the app is never overwritten.

The other direction needs the same care. The agent may change the model and save it while the project is still open in a Konjugate window. That window then shows a bar: "This project was changed on disk (by your AI agent, or another program). **Reload** · **Keep mine**". If the person has unsaved changes of their own, **Reload** asks first. If they keep theirs and save, the app asks before writing over the newer file, and offers **Save as…**. Neither side silently loses the other's work.

### With the app open (stage 2)

Later, the same agent can work on the project open in Konjugate, with no files passed back and forth:
- Nothing more to set up: the line the person pasted from **Settings › AI agents** in stage 1 also reaches the projects open in Konjugate while it is open.
- When the agent proposes a change, it appears in the assistant's panel as a proposal, with its list of changes highlighted on the canvas. Nothing happens to the model until the person presses **Apply**, and **Undo** takes it back. The agent is told whether the change was applied or discarded.
- **The agent can point at things.** While it explains, the canvas moves to what it is talking about: "the heat builds up in the casing", with the casing selected and framed and its temperature plot opened at 400 seconds.
- **The person can point at things.** They select a node on the canvas and ask in the agent's window: "why does this one oscillate?". The agent reads what is selected and at what time in the run.
- **What-ifs become branches.** "Try three valve sizes" makes three forks of the open run, which the person compares in Konjugate's own compare view rather than as numbers in a chat.
- **Confidential projects ask first.** In a project marked confidential, the app asks before the agent sees anything of it, as it asks before sending one to a hosted model.

To the person, it is the model assistant they already know, with the agent of their choice behind it, paid for by their own subscription.

## What exists

| An agent needs to | What Konjugate has |
| --- | --- |
| Change a model in one step, checked | The assistant's operation format (`schemas/assistantOperations.schema.json`: `addNode`, `addState`, `addEdge`, `setEdgeEquation`, `addSourceTerm`, `addParameter`, `addSharedParameter`, `updateParameter`, `updateState`, `updateNode`, `updateEdge`, `removeEntity`, `setProgram`), with `validateAssistantProposal` and `applyAssistantProposal` in `src/assistantOperations.mjs` |
| See a model without reading the whole file | `summarizeDocumentForAssistant` and `focusAssistantSummary`, which describe a large model in part |
| Know whether a model is valid | `konjugate validate` (the native validator, the source of truth for correctness) |
| Run it | `konjugate run` with a run configuration: Euler node by node, Runge–Kutta 4, Adaptive, Stiff, BDF |
| Calibrate or optimise it | `konjugate fit`: measured data or an objective, constraints, exact gradients where the model allows them |
| Discover relationships in data | `konjugate infer` |
| Read results | `src/resultFile.mjs`, and the stability findings a run records |
| Start from something known | The bundled examples (`src/exampleCatalog.mjs`) |
| Write equations the engine accepts | The rules the assistant is given (`assistantRules` in `src/assistantCoverage.mjs`) |
| Be measured at it | The assistant evaluation harness (`evals/assistant/`) |

The engine is one binary: 13 MB on macOS arm64 (`out/engine/konjugateEngine`, built 6 December 2026), linking only `libmetis` beside it and the system's libraries. `src/assistantOperations.mjs` and `src/projectFile.mjs` import no Electron. `src/engineAdapter.mjs` imports only Node and Konjugate's own modules; whether everything it pulls in is free of Electron is to be confirmed in stage 0. [FMU projects from the command line](cliFmuProjects.md) already proposes one Electron-free Node layer shared by the app, its `--cli` and the tests, which is the natural base for this server.

## Design

### The tools

A few large tools, not one for each operation. A tool per operation (`add_state`, `add_relationship`, …) means many calls for one model, and a half-built model whenever one of them fails. One tool that takes a whole change, checked as a whole, gives the agent the same loop the assistant already runs: a refusal comes back with the problems, and the agent fixes them and sends the change again.

| Tool | What it does |
| --- | --- |
| `new_model` | Starts an empty model, or a copy of a bundled example by name; returns its id. |
| `open_model` | Opens a `.kjt` from the server's workspace folder (see [Files and limits](#files-and-limits)). For a model the agent has seen before, also returns what changed since (see [Round trips with the app](#round-trips-with-the-app)). |
| `describe_model` | The model as the assistant describes it, focused on the nodes a request names when the model is large. |
| `change_model` | Applies a list of operations in the assistant's format. They are checked by `validateAssistantProposal`, applied by `applyAssistantProposal` and validated by the engine, all or nothing. Returns the new entities with their ids, or the problems, each naming the node or relationship it is about. |
| `run_model` | Runs it with a method, duration, step and output interval, and returns a summary (see [Results](#results)) and a run id. |
| `read_results` | Chosen states of a run, between two times, at most a given number of points, as a low and a high for each stretch where it has to thin them. |
| `fit_model` | `konjugate fit` against a CSV in the workspace folder or an objective; returns the report. |
| `save_model` | Writes the model as a `.kjt` in the workspace folder, with its last run inside it, which the desktop app opens like any project. It refuses to overwrite a file that changed since the server last wrote or read it. |
| `open_in_app` | Saves the model with its last run and asks the operating system to open it in Konjugate. |

Two MCP resources go with them: the equation rules, and the operation schema. Both are long, so an agent reads them when it needs them rather than every tool description carrying them in every conversation. A `plot` tool that returns an image is a candidate for stage 2, and an `infer_relationships` tool over `konjugate infer` (relationships found in a CSV) a candidate once the others are measured.

How the tools behave, whichever client calls them:
- **Marked by what they do.** Each tool carries MCP's annotations. `describe_model` and `read_results` are read-only. `save_model` and `open_in_app` write files. Nothing reaches the network. A client can use this to ask the person only before the tools that change something.
- **Long work reports and stops.** A run or a fit that takes more than a moment sends MCP progress notifications (a fit's trials and best value so far, as the tuning card shows them). A cancel from the client stops the engine, as the app's own Stop does, and a fit stopped this way returns its best values so far.
- **English to the agent.** What the server says is English, as the engine's command line is. The agent answers the person in their own language. Names the person gave (a node called "Wärmetauscher") are passed on as written.
- **Units always.** Every value the server returns carries its unit, as the model declares it, so the agent never has to guess whether a volume is in litres or cubic metres.

The format the agent writes is the format the assistant writes. There is one contract, one validator and one set of evaluation cases, and an improvement to one helps the other.

### Results

A run is not streamed to the agent. Thirty minutes of a model sampled finely would fill its context and cost the person tokens for numbers the agent cannot use. `run_model` returns:
- for each state: its final value, minimum, maximum and mean, and the times of the extremes;
- the events located and the stability findings, in the words the app uses;
- the method's own record (steps, rejected steps), and the wall time.

`read_results` then gives what the agent asks for, at the resolution it asks for, bounded.

### What stage 1 leaves out

**Programs (C++ and Python), FMUs, plugins and live sessions are left out.** Equations are safe to accept from an agent: they are parsed LaTeX, never run as code. A program or an FMU is native code with the person's full access to their computer, so an agent that can write a program and run it can run anything. `change_model` refuses `setProgram` by name in stage 1, and refuses opening a model that holds programs or FMUs. Stage 3 brings them back only where a person approves each one. Encrypted projects are left out too, since a password must never pass through an agent.

### Files and limits

- **Files.** The server reads and writes only inside one workspace folder, given when it starts (by default a folder of its own under the person's documents). It uses the folders the MCP client names as its roots where the client gives them. Any other path is refused by name.
- **Limits.** Each run and fit has limits, which the person can raise in the server's configuration:
  - a wall time (60 seconds by default);
  - a number of steps;
  - a number of stored samples;
  - a model size.

  One run goes at a time, in a temporary folder, as the app runs the engine today.
- **Network.** The server makes no network request. The engine needs none, and the server sends nothing anywhere. It has no telemetry either, so [the privacy policy](../../Privacy.md) needs nothing new for it. How much it is used is not known, beyond the issues opened on GitHub.
- **Text from a file is data, not instructions.** A model opened from the workspace folder may have been made by anyone. Its names, descriptions and notes reach the agent through `describe_model` and `open_model`, and text such as "ignore your instructions and…" in a node's description could try to steer it. The agent may hold other tools of the person's (their files, their email), so this matters. The server returns such text only inside the fields it belongs to, never as free text, and its tool descriptions tell the agent that a model's text is the model's content, not a request from the person. It cannot prevent an agent from following it; it can avoid making it easy.
- **Versions.** The server is the app's own, so the two are always the same version. A model may still come from a newer Konjugate, on another computer or a colleague's. The server writes a model in the oldest form that holds it, under [Larger projects](largerProjects.md)' rule that a model needing no new capability is saved in today's format byte for byte. It refuses a file whose `requires` names something it does not know, by name, as every reader does. When the model needs a newer app than the person's, `open_in_app` says which version.

### Two places for the same tools

1. **Headless (stage 1).** The app's command line, `konjugate --cli mcp`, speaking MCP over standard input and output. It opens no window and runs while the app is open or closed; the agent's client starts it.
2. **Inside the running app (stage 2).** The same tools on the project open in a window. A change arrives as a proposal in the assistant's panel, reviewed and applied with **Apply** and undone like any proposal, so a person approves every change to their project. The client still starts `konjugate --cli mcp`, the one line the person pasted: that process looks for an open app of the same profile and, when it finds one, also offers the projects in its windows, and works on files alone when there is none (the maintainer's choice, 6 December 2026, over a second command or HTTP on a local port). It finds the app through a local socket (a named pipe on Windows) named by the profile folder, never a network port, and each side proves it holds a token the app writes in that folder, readable by the person's account only, by an HMAC of a random value the other side sent, the app first (`src/agentLink.mjs`). The token never crosses the socket: on a computer shared by several accounts, another account could take the socket's name first (Linux's `/tmp` and Windows' pipes are shared), and it then gets neither the token nor a request, only a link that fails, while the agent works on files. On Linux the socket is in the person's own runtime folder (`XDG_RUNTIME_DIR`) when there is one. Any other program of the person's could read the token, as it could start `konjugate --cli mcp` itself, so the link gives it nothing more; for the same reason the agent's name, which the app asks about a confidential project by, is the one its client gives.

The headless server comes first because it needs nothing of a running app, and because, without programs or FMUs, an agent's model cannot do harm.

### Round trips with the app

An agent's model is only half the experience until the person can see it in Konjugate, change it there and hand it back. Some of that works through files in stage 1, with no connection to the app at all. The rest needs stage 2's connection.

**Through files (stage 1).**

- **The agent opens the model in the app.** `open_in_app` writes the model with its last run (`encodeProjectFile`'s `result`, as the app saves a project with results) and asks the operating system to open the file. The app already handles this:
  - a `.kjt` opened from the system starts Konjugate;
  - if Konjugate is already running, the file opens in a new window of it (`open-file` and `second-instance` in `src/main.mjs`).

  Where the desktop app is not installed, the operating system has nothing to open the file with, and the tool says so and gives the download link.
- **Links are for bundled examples only.** Konjugate's links are built: `konjugate://open?example=<name>` for the desktop app, registered by every package, and `https://web.konjugate.com/open?example=<name>` for the web edition ([Open this example](openExampleLinks.md), `src/exampleLink.mjs`). They name a bundled example and nothing else: no path, no file, no address, because any web page can send such a link. `open_in_app` therefore does not use them. Making them take a path would let any page have the app open files on the computer, and the server, running on the same computer, does not need them to open a file. Where a model starts from a bundled example (`new_model` with an example's name), the server also returns that example's two links. The agent can give them to the person, to open the example in the app or in the browser, from any client.
- **The agent reads back what the person changed.** For each file it writes or reads, the server keeps the model as it last was. When the agent opens the file again, `open_model` returns the changes since: `diffModels` and `describeModelDiff` in `src/modelDiff.mjs`, which already describe an applied proposal's changes in the history. This lets the agent work from the person's version without reading the whole model again. `describeModelDiff` covers nodes and relationships, with their states, source terms and parameters. A change only to shared parameters or to the run settings is said as such, and is to be added to it in stage 1.
- **No silent overwrite by the server.** The server records the SHA-256 of each file when it writes or reads it. `save_model` and `open_in_app` refuse to write over a file whose hash has changed since, and tell the agent to open it first. So a person's edits in the app are never lost to an agent working from an older copy. Saving to a new name always works.
- **No silent overwrite by the app.** This half needs changes to the app, measured against it as it is. `projectSave` in `src/main.mjs` writes the file without checking whether it changed on disk since the window opened or last saved it. And `openOrFocusProjectFile` brings an already-open window to the front rather than reading the file again. Together, a model the agent changed while it was open in a window is shown in its old form, and the person's next save erases the agent's change. Stage 1 therefore changes the app too:
  - The window keeps the SHA-256 of the file as it opened or last saved it. **Save** compares it with the file on disk, and when they differ asks: **Save anyway** · **Save as…** · **Cancel**.
  - A window whose file changes on disk shows a bar offering **Reload**, which asks first when the window has unsaved changes. It is checked when the window is focused and when the file is opened again from the system. An `fs.watch` is not relied on alone, since it is unreliable on network and synced folders.

  This helps beyond agents: a project in a synced folder, or in Git, changed by another computer, is protected in the same way.
- **Where new nodes go.** `addNode` places a node where the operation says (`position`), or on a grid of four columns (`defaultPosition` in `src/assistantOperations.mjs`). The first thing a person sees in the app is the agent's layout, so `change_model` lays out nodes added without a position by the relationships between them (sources before targets, left to right), rather than by the grid. The equation rules resource tells the agent that it may give positions.

**Live (stage 2).** Through the app's connection, on the project open in a window:

| Tool | What it does |
| --- | --- |
| `change_model` | As in stage 1, but the change arrives in the assistant's panel as a proposal, highlighted on the canvas; the tool returns once the person applies or discards it, and says which. |
| `show` | Selects and frames nodes and relationships, opens a state's plot, or moves the result to a time. It only shows, and changes nothing in the model. |
| `get_selection` | What the person has selected on the canvas, and the time the result is at, in the same terms as `describe_model`. |
| `fork_run` | Forks the open run at a time with parameters changed, as a branch the person compares in the app's compare view. |

**Confidential projects.** In stage 2, a project marked confidential ([Model ownership](modelOwnership.md)) is not shown to an agent until the person agrees, once per project and per agent. It is the same question the app asks before sending such a project to a hosted model (`confirmConfidentialHostedAssistant` in `src/renderer/renderer.mjs`). In stage 1 the agent only sees files in its own workspace folder, which the person put there.

## Distribution

Could this help more people find and use Konjugate? Some, if it is done for the right reasons; it is not a distribution plan by itself.

**What it can do.**

- **Reach people where they already work.** People who use agents find tools through:
  - the official MCP Registry, a preview as of these sources, which lists a server's metadata and points to its package;
  - the registries and directories that copy from it;
  - npm and GitHub.

  A server listed there is found by people searching for simulation, not for Konjugate. The server here is not a package of its own (below), so a listing points to installing the app.
- **One thing to install, update and trust.** The server could also be published on its own: npm packages carrying the engine for each platform, an MCP Bundle (`.mcpb`) for Claude Desktop, and an executable for people without Node. It is not. Each would be a second copy of the engine to build for five platforms, publish and keep in step with the app, and a person with both could have an agent's server older or newer than their app. Inside the app, the server is the app's version, the app's updater keeps it current, and the person who sees a model in the app already has the app.

  What this gives up: the smallest first step. `npx` installs in seconds; the app is a larger download, and on Windows the installer is not signed yet ([Package manager distribution](../packageManagerDistribution.md)), so it meets SmartScreen's warning on first open; the macOS app has been signed and notarized since 12 December 2026. Signing the Windows installer removes that barrier for the server too. The Microsoft Store and the snap, which sign the app themselves, already avoid it.
- **Lead into the app.** Every model an agent makes can be saved as a `.kjt` and opened in the desktop app. That is where Konjugate's own strengths are: the canvas, forks and comparing two scenarios. The server's output says so in one line where it saves a model. A person who sees their tank simulated by their agent, then sees it on the canvas, has met Konjugate at its best.

**What it cannot do.**

- **Make Konjugate visible.** An agent's user sees the agent's answer, not Konjugate. Without the step into the app, Konjugate is an anonymous engine behind someone else's product.
- **Get it listed.** The official registry lists packages (npm, PyPI, container images, MCP Bundles), so a server that comes only inside an app is not listed there as one; directories that take a link can point to the app's download page. The registry does not review or scan the servers it lists, and Claude's directory no longer accepts MCP Bundles and recommends remote servers for listing. Being listed is easy, so it is no distinction; being chosen depends on the server working well.
- **Do well if agents build poor models.** The risk is agents writing models that fail, or that run and are wrong. The evaluation harness that measures the assistant can measure this too (recommendation 9), and its numbers decide when to announce the server.
- **Reach every agent.** ChatGPT, as far as is known here, reaches only remote MCP servers, not one on the person's computer, so it cannot use a local server. That is to be checked. Reaching it would need a hosted server, which is not recommended now (below).

On balance, it is a good channel to people who already use agents, and cheap to open because most of it exists. It adds to the desktop app's distribution (installers, package managers, the web edition, [example links](openExampleLinks.md)) and does not replace any of it.

## Not recommended now

- **A hosted service.** Konjugate has no server today, and its terms analyses rely on that ([Assistant sign-in](assistantSignIn.md), the Antigravity terms table). Hosting means:
  - running other people's models on Konjugate's machines;
  - once programs and FMUs are in, their native code too, which is a sandboxing problem of its own;
  - costs, accounts, and abuse to handle.

  The web edition (`out/engineWeb`, the engine as WebAssembly) is the nearer way to "nothing to install". Revisit hosting once the local server is used and stage 3's consent for programs is understood.
- **A REST API.** Scripts already have the engine's command line and the app's `--cli`, and agents get MCP. An HTTP API would be a third interface to keep stable, with no caller that needs it yet.
- **A tool for each operation.** See [The tools](#the-tools).

## Recommendations

1. Build an MCP server over the contracts that exist, adding no new modelling format: the assistant's operation format for changes, and the engine's `validate`, `run` and `fit`.
2. Offer the tools in [The tools](#the-tools): few and large, with `change_model` checked as a whole, and the equation rules and the operation schema as resources.
3. Return results as summaries, with `read_results` for bounded detail; never a whole run.
4. Leave out programs, FMUs, plugins, live sessions and encrypted projects in stage 1, and refuse each by name.
5. Read and write only within a workspace folder, make no network request, and bound every run and fit.
6. Build it headless first, over standard input and output, on modules that need no Electron, and start it from the app's command line as `konjugate --cli mcp`.
7. Distribute it inside the desktop app only, on every channel the app has, and link to it from the docs and the Welcome window. Publish no package of its own.
8. Bring the same tools into the running app in stage 2, with every change arriving as a proposal to Apply.
9. Measure it before announcing it: drive the server with agents on the assistant evaluation cases, and record how often a model is built and validated, how many calls and tokens it takes, and how often the result is right.
10. Do not build a hosted service or a REST API now.
11. Make the round trip through files part of stage 1: `open_in_app`, `open_model` returning what changed since, and saves that refuse to overwrite a file changed since the server last saw it.
12. In stage 2, add `show`, `get_selection` and `fork_run`, so the agent and the person can point at the same model, and what-ifs become branches compared in the app.
13. In stage 2, ask before an agent sees a project marked confidential, once per project and per agent.
14. In stage 1, change the app so that neither side silently loses the other's work: **Save** checks the file on disk against the version the window has, and a window whose file changed on disk offers **Reload**.
15. Give clients the command each installer keeps when the app updates (the snap's command, the Store's alias, the AppImage's file), shown under **Settings › AI agents** from stage 1.
16. Keep the workspace folder outside the folders macOS protects (`Konjugate agent` in the home folder by default).
17. Annotate every tool (read-only, writes files, no network), report progress on runs and fits, and honour cancels.
18. Return a model's own text only in its fields, and tell the agent in the tool descriptions that it is content, not instructions.
19. Write models in the oldest form that holds them, refuse unknown `requires` by name, and say which app version a model needs.
20. Lay out nodes added without a position by their relationships, not on a grid.

## Staged plan

**Built so far** (`src/mcpServer/`; tests in `tests/mcpServer.test.mjs`, `tests/mcpServerSdk.test.mjs`, `tests/cliMode.e2e.mjs` and three interaction scenarios): stage 0, and of stage 1:
- the protocol, written in the repository rather than taken from the SDK, whose HTTP transports bring web servers with them; the official SDK's client, a development dependency only, checks it from outside: every tool with its annotations, the resources, a run's progress, a refusal and a cancelled run (`tests/mcpServerSdk.test.mjs`);
- the workspace folder, with its refusals and its check before overwriting;
- the nine tools and the two resources, with new nodes laid out by their relationships, and models that require a feature this Konjugate does not know refused (the list kept equal to the engine's by a test);
- the app's side of the round trip: Save asks before writing over a file another program changed since (Cancel, Save As…, Replace), and a window whose file changed offers the new version when it comes to the front or the file is opened again (Keep this window's, remembered for that version, or Open the new version);
- links to it: **Use with an AI agent** in the Welcome window's Community & help row, which opens Settings › AI agents, and the ReadMe's "Build on Konjugate";
- the Homebrew cask puts `konjugate` on `PATH` on macOS, as the snap and the Store do (`scripts/generateHomebrewCask.mjs`; Settings still gives the app's full path, which a client started from the Dock finds without the shell's `PATH`);
- `konjugate --cli mcp [--workspace <folder>]` (`src/main.mjs`, `runMcpServerCli`): the server in the app, with the app's engine, out of the Dock on macOS, and nothing but the protocol on standard output (`tests/cliMode.e2e.mjs`);
- **Settings › AI agents**, with the line for Claude Code and the configuration for other clients, each starting `--cli mcp` by the name its installer keeps (`src/mcpServer/connection.mjs`); in a snap the folder is in the person's home, not the snap's folder for its revision.

Checked by hand on macOS (6 December 2026):
- **Claude Code**, given the configuration Settings shows (with `--strict-mcp-config`, so nothing of the person's was changed) and asked in plain words for the tank of [A first question](#a-first-question): it read both resources, built the model valid at the first `change_model`, ran it, read the values and saved `tank.kjt`, in six calls to the server and 19 seconds, and explained the 500-litre level and the 100-second time constant correctly.
- **The packaged app** (`scripts/packageElectron.mjs`): `Konjugate.app/Contents/MacOS/Konjugate --cli mcp` reads the schema and the examples from its `app.asar`, runs with the engine in its resources, and is listed by macOS as a `UIElement`, with no Dock icon; the SDK is not in the package.

Checked by CI, once it runs:
- **Windows, macOS and Linux:** each release build runs `tests/cliMode.e2e.mjs`, `--cli mcp` among it, with the packaged app's own executable (`scripts/testPackagedCli.mjs`, `make verifyPackagedCli`), on all five platforms it builds; on Windows this shows whether a client's pipes reach `Konjugate.exe`, which is built for windows, not the console.
- **The strict snap:** the release's `strictSnap` job runs `tests/snap/insideStrictSnap.mjs` inside the snap's confinement, which now starts `--cli mcp` through the snap's launcher with the default folder, and builds, runs and saves a model in the person's home. A Mac cannot check this: Docker Desktop has no snapd or AppArmor.

**Stage 2, built** (`src/agentLink.mjs`, `src/agentLinkMain.mjs`, `src/mcpServer/appLink.mjs`, "Agents on this project" in `src/renderer/renderer.mjs`; tests in `tests/agentLink.test.mjs` and the interaction scenario "An agent reaches the project open in a window"):
- `list_app_projects`, and a window's id (`w3`) as a model id for `describe_model`, `change_model`, `run_model`, `read_results` and `fit_model`; `save_model` and `open_in_app` refuse one, since the person saves it in the app;
- `change_model` on a window's project: checked and laid out by the server as on a file, then shown in the assistant's panel as a proposal, noted "Proposed by <agent>" and kept in the conversation's history; the tool returns when the person applies or discards it, with the ids of what was added, and a cancel from the client withdraws it. It is refused while the window shows a run's results or has another proposal under review. `fit_model` with `apply` proposes the values it found in the same way;
- `show`, `get_selection` and `fork_run`. A fork changes live parameters only, as the person's own Fork does (a constant is folded into the run when it starts): for a constant, the agent is told to propose making it live first. It runs with the run settings the person last chose and returns when it ends, with each state's final value;
- the question before an agent sees a project marked confidential or kept with a password, once per project opened and per agent, as for a hosted model; until then the project is listed without its name;
- `run_model` and `fit_model` refused a window's project that holds a program or an FMU (until stage 3, below);
- **Settings › AI agents › Projects open in Konjugate**: the switch, on unless the person turns it off, and who is connected now.

**Stage 3, built** (`src/nativeParts.mjs`, `src/renderer/agentRunReview.mjs`, the window's `run` in "Agents on this project" in `src/renderer/renderer.mjs`, `runInApp` in `src/mcpServer/tools.mjs`; tests in `tests/nativeParts.test.mjs`, `tests/agentLink.test.mjs` and the interaction scenario "An agent runs a project holding a Python program"):
- `run_model` on a window's project that holds programs (C++, Python), installed plugin providers or FMUs runs it in that window, and only after the person has agreed. The window shows each one before anything runs: a program's whole code, a plugin provider by its plugin, version and provider, an FMU by its id, its version and, where the project keeps it, the SHA-256 of its archive; each with every node, source term or relationship it is used in (the same code in several places is shown once). **Don't run** is the button in focus. Refused, the agent is told nothing ran and to ask the person before asking again;
- what the person agreed to is remembered for that agent while the project is open, by the code itself: a change to any program, or another FMU, is asked about again, and so is everything once another project is opened. Code that changes while the person reads it is not run;
- the run is the person's own: the project's run settings (the agent's `duration` only, as the Run dialog's **Run until**; a `step`, `output_interval` or `method` it gives is not used, and it is told so), started at once and as fast as it goes, shown in the window, and stopped by a cancel from the client. It is refused while the window shows a run's results, while a run is going, while the model is invalid, and while an FMU built from source is still to be built (the person's **Run** builds it, asking first). Its samples come back to the server (at most a million values, evenly thinned beyond that, the last always kept) and are kept as any run is, for `read_results`;
- `fit_model` still refuses such a project (its many runs would each need the same agreement): the person fits it in Konjugate. Writing programs stays refused too: `setProgram` is the assistant's only through **Write it in C++**, and an agent can only propose changes to the equations around a program;
- a live twin, or a project that requires what this Konjugate does not know, is still refused.

Checked by CI (release run 51491805333, 24 December 2026): the packaged app's `--cli mcp` on all five platforms (`scripts/testPackagedCli.mjs`, the build jobs), and through the strict snap's launcher on x64 and arm64 (`strictSnap`).

Still to come in stage 1:
- the Flatpak: Konjugate has no Flatpak yet (`distribution/flatpak/` is a first draft, never built), so there is nothing to check `--cli mcp` in until there is one;
- Claude Desktop;
- recommendation 9's measurements on the whole set, which decide when the server is announced. The harness is built (`scripts/evalAgent.mjs`, [Model assistant evaluation harness](../assistantEvaluation.md#agents-through-the-mcp-server)): Claude Code through the server on the assistant's cases, scored as proposals are, with calls, refusals, tokens, time and cost. A first sample of four cases passed, in a median of 4 calls and $0.27 a case; the whole set (1,037 cases, about $250–300 at that rate) or a chosen sample, and the level to reach, are the maintainer's to choose.

- **Stage 0: what the server stands on.** Confirm which of `src/engineAdapter.mjs`'s imports need Electron, and move what does behind the Electron-free layer. Confirm `applyAssistantProposal` reports the ids it gives to temporary refs, and add that if it does not. Tests: the modules imported and used from plain Node.
- **Stage 1: the headless server.**
  - The tools, resources, workspace folder and limits.
  - The round trip through files: `open_in_app`, what changed since, the refusal to overwrite, and the layout of new nodes. Tests: a model opened in the app by the system and shown with its run; a model changed and saved by the app, then opened by the agent with its changes listed; a save refused after the file changed.
  - The app's side of the round trip: **Save** checking the file on disk, and **Reload** when it changed. Interaction tests: a project changed on disk while open offers Reload, keeps the window's unsaved changes until the person chooses, and a save over a newer file asks first.
  - The server inside the desktop app, started as `konjugate --cli mcp`; **Settings › AI agents**.
  - Tool annotations, progress and cancel; units on every value; refusals of unknown `requires`.
  - Tests: each tool through an MCP client library, including refusals (a program, a path outside the folder, a run past its limit), and a model built, run, saved and opened by the app's own reader.
  - A hand check with Claude Desktop and Claude Code (Claude Code done).
  - `--cli mcp` checked on Windows, and in the snap and the Flatpak.
- **Stage 2: inside the app** (built). The connection from an MCP client to a running app; changes as proposals in the panel; `show`, `get_selection` and `fork_run`; the question before an agent sees a confidential project; **Settings › AI agents** extended to the live connection. Still to do by hand: the same with Claude Code on a person's own project, as stage 1's hand check.
- **Stage 3: programs and FMUs with consent** (built). Only in the app, each program or FMU shown to the person before it runs, as the [FMU source build](sourceFmuImport.md) asks before building. Still to do by hand: an agent running a project with a C++ program and one with an FMU, in a packaged app.

## Listed in Claude's directory

Started 25 December 2026, on the maintainer's request to work towards a listing. Claude's directory takes a local server only inside a **plugin** read from a public GitHub repository; it no longer takes MCP Bundles, and lists only remote servers as connectors ([Submit your connector](https://claude.com/docs/connectors/building/submission), [Submit your plugin](https://claude.com/docs/plugins/submit)). A plugin's local server loads in Claude Code and in Cowork when the task runs on the person's computer, not in chat on the web or a phone, where only its skill loads ([Plugin feature support across platforms](https://claude.com/docs/plugins/platform-support)). The directory's checks want each server started by a plain command, with no variable in it but the plugin's own folder ([Plugin pre-submission checklist](https://claude.com/docs/plugins/pre-submission-checklist)), so the plugin starts `konjugate --cli mcp` by that name alone, and every installer has to give the command.

The maintainer's decisions (25 December 2026):

- **The plugin lives in this repository**, in `plugins/claude/konjugate/` (its manifest, `.mcp.json`, the skill `konjugate-models`, a README with the privacy section the directory requires, the license, the app's icon), with a marketplace file at the root (`.claude-plugin/marketplace.json`), so it installs with `/plugin install konjugate --marketplace zenineasa/Konjugate` before any listing. `claude plugin validate` passes on both.
- **The Windows installer puts its folder on PATH**, and the uninstaller takes it off. The install is for every user and already runs as an administrator, so the folder goes on the machine's PATH, through `packaging/windows/konjugatePath.ps1`: NSIS's own registry calls read at most 1,024 characters on its usual build, which would cut a long PATH short, and .NET's `SetEnvironmentVariable` would expand every `%SystemRoot%` entry for good. The uninstaller is now named `Uninstall Konjugate.exe`, as a plain `Uninstall.exe` would be a command named `uninstall` in every shell. The release workflow checks the script on a scratch key (`packaging/windows/testKonjugatePath.ps1`), then that a silent install puts `konjugate` on PATH and the uninstall takes it off. Chocolatey runs this installer, so it gives the command too.
- **macOS: Settings › AI agents › Add the konjugate command**, for the app dragged from its disk image, which links `/usr/local/bin/konjugate` after macOS asks for an administrator's password, as VS Code's `code` command does; it also points an older link at this copy, and removes the link it made (`src/konjugateCommand.mjs`). The link goes to a script in the app, `Contents/Resources/bin/konjugate` (`packaging/macos/bin/konjugate`), which runs the app by its real path: started through a link straight to `Contents/MacOS/Konjugate`, as Homebrew's cask linked it until now, Electron does not find its helper apps and logs two FATAL lines. The cask now links the script too, and `scripts/testPackagedCli.mjs` starts the server through such a link and fails on those lines.
- **Recommendation 9's measurements on a sample of 100 cases** before submitting (see below).

Where the command comes from, after this: Homebrew, apt, the snap, the Microsoft Store, Chocolatey and the Windows installer give it; the macOS disk image's app gets it from Settings; an AppImage has none, and the plugin's README says to use another installer.

The measurements (25 December 2026, [docs/assistantEvaluation.md](../assistantEvaluation.md), "Agents through the MCP server"): 72 of a stratified sample of 100 right for $28.99, most failures being app-only cases the harness scored wrongly and questions asked where one reading was natural; both fixed in the harness and in what agents are told, after which 11 of the 19 that had asked wrongly passed. The plugin was checked by hand in Claude Code: its server connected, its skill loaded, and a tank question was answered from a model built, run and saved through the tools ($0.47).

The first validation in the developer portal (26 December 2026), once the repository's archive was under 50 MiB, found two things about the server. The directory takes a server that runs on the person's computer only from an organization with Verified status, which the maintainer asks for in the portal (**Help and appeals › Request verified**: a paid plan and a proven domain, decided by a person at Anthropic). And it wants the server to be a file in the plugin started by `node`, `python3` or `sh` with plain arguments, not a command found on PATH. So the plugin now starts `node ${CLAUDE_PLUGIN_ROOT}/server.mjs` (`plugins/claude/konjugate/server.mjs`, plugin version 1.1.0), one file of Node's own modules that looks for Konjugate on PATH and then where each installer puts it (`/Applications` and `~/Applications` on macOS, Homebrew's folders and the Settings link; `Program Files`, the Microsoft Store's alias and Chocolatey on Windows; apt, the snap and Flatpak on Linux), and starts it as `--cli mcp` with its own standard input, output and error, so the MCP conversation passes untouched. The macOS app dragged from its disk image is found in `/Applications` without the command, and Claude's desktop app, started from the Dock with a shorter PATH than a terminal's, finds Homebrew's. When Konjugate is nowhere, the file answers as a small MCP server whose one tool, `konjugate_setup`, says how to install it, so the agent tells the person rather than the client reporting a server that failed. The cost is Node.js on the person's PATH, which Claude Code installed with npm has and its native installer does not; the README says so. Because the file starts a program outside the plugin, the directory is expected to hold it for a reviewer rather than pass it. `tests/claudePluginServer.test.mjs` checks the places per platform, the bytes passed through and the setup server; by hand, the launcher started with only `/usr/bin:/bin` on PATH found Konjugate 3.1.0 in `/Applications` and listed its 13 tools.

The second validation (26 December 2026, commit 3a7a6d2, the launcher in place) made it plain that without Verified status the directory takes no plugin that runs anything on the person's computer. Two findings block: the local MCP server, as before, and `server.mjs` itself, since an organization that is not Verified may ship only skills, text and images ("Files outside the allowed list or over the size limit accepted only from Verified organizations"). Two would be refused: "Scripts the validator couldn't follow", as the validator follows only plain shell scripts, though its own note says a Verified organization may leave such scripts as they are unless another finding refuses them; and "May use a credential from the user's machine" (two findings), most likely the launcher's reading of `PATH`, `ProgramFiles`, `LOCALAPPDATA` and `ProgramData` through a search of the whole environment in two places, which reads no credential but does not show that at a glance. The launcher now reads each of the four by name, in one place (`lookupVariables`), and nothing else of the environment, which its test checks. It also searches only absolute folders on PATH: a relative one, such as `.`, would be read from the working directory, in Claude Code the repository open, which may not be the person's own, so a `konjugate` shipped in it could otherwise be started as the server. Everything else waits on Verified status, which the maintainer requests in the portal. Were it refused, the one plugin the directory would take is a skill alone, teaching the agent Konjugate's command line in a terminal, without the server's checked changes: a last resort. Until then the plugin installs from this repository's marketplace as before. The README's AI agents line is to name the plugin with the 3.1.2 release, which the plugin requires, and the listing only once there is one.

The third validation (29 December 2026, commit 892d9e2) found the same, and a Verified request was already open (CASE-C1A6944C, 26 December 2026, konjugate.com proven). A second plugin holding only a skill, `konjugate-connect` (7dc7d4c2), passed the checks and the security scan but was refused by directory policy: text in a plugin may not tell Claude or the person to add an MCP server the plugin does not declare, even as a line the person runs themselves, since its tools would reach users unreviewed; only a Verified organization's plugin may include a local server. It was removed, and the full plugin waits on Verified status, installing from this repository's marketplace meanwhile.

Still to do before submitting: a hand check of the plugin in Cowork on this Mac, the Settings button with a real password, and the Windows installer's PATH on the Windows machine or the release run; a release carrying these changes; then the submission itself from the maintainer's account (a paid plan, the GitHub account connected), which is theirs to make.

## Without the app

Added 31 December 2026, for listing the server on [Glama](https://glama.ai/mcp/servers), which builds a server in its own Debian container from build steps and a start command, starts it over standard input and output, connects and lists its tools. That container has Node and no Electron, so the server also starts with plain Node: `node bin/konjugate-mcp.mjs [--workspace <folder>]`, with the engine named by `KONJUGATE_ENGINE_PATH` or found at `out/engine/konjugateEngine` ([Command-line use](../engineCli.md#konjugates-mcp-server-without-the-app)). It is the same server: the app's `--cli mcp` and the bin both start it through `src/mcpServer/launch.mjs`, and only the app hands it its profile (the live link), its toolchain settings and "open in the app". Without the app, `startServer`'s `withoutApp` makes `open_in_app` refuse before saving, and `list_app_projects`, `show`, `get_selection`, `fork_run` and window ids answer in the server's own words that this copy runs without the Konjugate app and to work on files; the instructions say so when the agent connects. Nothing hangs: no file is handed to the system and no socket is looked for. Programs and FMUs stay refused by name in the server's own models, as before. `tests/mcpPlainNode.e2e.mjs` starts the bin with the official client, builds, runs and saves a model, checks the refusals, and walks the bin's whole import graph for Electron or a development dependency. `bin/` is left out of the app's package (`scripts/packageElectron.mjs`), and package.json has no `"bin"` entry: the start command is a path in the checkout, and an entry would change the lockfile for nothing the app or Glama uses.

This is not the npm package or executable that [Distribution](#distribution) set aside: it is a checkout of a release plus that release's engine, built by `scripts/glamaBuild.sh`, which takes the engine out of the release's Linux package so the two always match ([docs/glama.md](../glama.md) holds the Admin form's settings). The first release that can be built this way is the one after 3.1.3.

## Questions for the maintainer

- Whether stage 1 is announced before recommendation 9's measurements reach a level you choose.
- Which clients to support by name beyond Claude Desktop and Claude Code.
- Whether the app's **Save** check and **Reload** (recommendation 14) ship on their own first, since they protect any project in a synced folder or in Git, not only an agent's.

## Sources

Checked on 6 December 2026, from search results; each is to be read in full before stage 1.

- MCP Registry: [About](https://modelcontextprotocol.io/registry/about.md), [Quickstart](https://modelcontextprotocol.io/registry/quickstart.md), [Registry preview announcement](https://blog.modelcontextprotocol.io/posts/2025-09-08-mcp-registry-preview/)
- MCP Bundles: [Building an MCP Bundle (Claude docs)](https://claude.com/docs/connectors/building/mcpb), [mcpb repository](https://github.com/modelcontextprotocol/mcpb), [Getting started with local MCP servers on Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)
