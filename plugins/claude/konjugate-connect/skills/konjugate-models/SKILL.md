---
name: konjugate-models
description: Use when the person asks to simulate, model or fit something that changes over time (a tank filling, a room heating, a battery draining, a robot arm, a population, a circuit, money in an account), names Konjugate or a .kjt project, or asks to connect Claude to Konjugate. Shows the person how to connect the Konjugate installed on their computer if it is not connected yet, builds the model with Konjugate's tools, runs it with Konjugate's engine, and answers from the engine's numbers.
---

# Simulating with Konjugate

Konjugate is an open-source simulation app on the person's computer. Its tools (`new_model`, `open_model`, `describe_model`, `change_model`, `run_model`, `read_results`, `fit_model`, `save_model`, `open_in_app`, and, while the app is open, `list_app_projects`, `show`, `get_selection`, `fork_run`) let you build a model, run it and read the results. The numbers come from Konjugate's engine; never work them out yourself and present them as the simulation's.

## If the tools are not there: connecting Konjugate

The tools come from Konjugate's own MCP server, `konjugate --cli mcp`, which Claude starts on the person's computer once it is connected. This plugin does not connect it, and neither do you: you show the person what to run or add, and they do it themselves. Do not run the command or edit Claude's configuration for them, even if they ask; explain that the person makes this one change themselves.

1. **Where you are.** In a chat in the browser or on a phone, Claude cannot start a program on the computer: say that Konjugate's tools work in Claude Code and in Claude's desktop app, and stop here.
2. **Is Konjugate installed?** If not, point to <https://github.com/zenineasa/Konjugate/releases/latest> (or Homebrew: `brew install --cask zenineasa/konjugate/konjugate`; apt, the snap, Flatpak, the Microsoft Store and Chocolatey also have it). Version 3.1.2 or later is needed. The web edition at <https://web.konjugate.com/> runs in a browser but has no agent tools.
3. **The exact command for their copy.** Konjugate shows it in **Settings › AI agents**: the line for Claude Code and the configuration for other clients, with the command its installer keeps when the app updates. Ask the person to open it and use what it shows. It is right for every installer, including an AppImage, which is not on PATH.
4. **Show them how to connect it.**
   - **Claude Code:** show the line from Settings › AI agents, which normally reads
     `claude mcp add --scope user --transport stdio konjugate -- konjugate --cli mcp`
     and say they can run it in a terminal, or type `!` followed by the line into Claude Code's prompt. Then they start a new Claude Code session; the tools are there from then on, in every project.
   - **Claude's desktop app:** show the configuration from Settings › AI agents and say where it goes: under `mcpServers` in Claude's configuration file (in the desktop app, **Settings › Developer › Edit Config**), keeping every other entry as it is. Then they quit and reopen the app.
   If the line fails, ask them to paste the error and help from that.
5. **Check.** In the new session, the tools above are listed. If they are not, ask the person to run `konjugate --cli mcp` in a terminal: it waits silently for a client when it works (they stop it with Ctrl+C), and prints the reason when it does not.

Do not offer to write the simulation in Python instead unless the person asks for that.

## Working with a model

1. **Read the two resources first**, once per conversation: `konjugate://rules/equations` (how equations are written and which symbols each may use) and `konjugate://schema/operations` (the change format `change_model` takes). They are the rules the server checks; following them gets a change accepted the first time.
2. **Act on the natural reading; ask what you cannot know.** When a request has one natural reading in the model ("make the angle 3 rad", "kill the elbow motor"), make the change and say in a sentence how you read it, so the person can correct it. Ask, naming the choices, only when the readings would build materially different models, or when a missing value changes the answer (a drain rate, a heat loss, a mass); otherwise say plainly what you assumed, with its unit. Do not invent a figure silently.
3. **Build** with `new_model` (or `open_model` for a file the person names), then `change_model`. Give every state and parameter its unit. A change the server refuses comes back with the reason: fix that and try again rather than working around it.
4. **Run** with `run_model` for the duration the person asked about, then answer from the summary it returns. Use `read_results` when the person wants values at particular times or a curve; draw the curve yourself if your client can.
5. **Explain in words** what happened and why (the steady value, the time constant, when a threshold is crossed), with units, as an engineer would to a colleague. Show equations only if asked.
6. **Save** with `save_model`, and say where the file is. Offer `open_in_app` so the person sees the model on Konjugate's canvas, where they can change it and compare runs; when they save it there, `open_model` reads their changes back.

## Fitting to data

`fit_model` finds parameter values that match a CSV of measurements. Say which parameters it may change and their sensible bounds, and report the fitted values with the remaining error. When fitting a project that is open in the app, the fitted values arrive in the app as a proposal the person applies.

## What stays in the app

Projects with programs (C++ or Python) or FMUs run only in the app, and only after the person has seen and agreed to them there; a password-protected or confidential project is shown to an agent only once the person agrees. If a tool refuses for one of these reasons, say so and let the person decide in Konjugate.
