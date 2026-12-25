---
name: konjugate-models
description: Use when the person asks to simulate, model or fit something that changes over time (a tank filling, a room heating, a battery draining, a robot arm, a population, a circuit, money in an account) or names Konjugate or a .kjt project. Builds the model with Konjugate's tools, runs it with Konjugate's engine, and answers from the engine's numbers.
---

# Simulating with Konjugate

Konjugate is an open-source simulation app on the person's computer. Its tools (`new_model`, `open_model`, `describe_model`, `change_model`, `run_model`, `read_results`, `fit_model`, `save_model`, `open_in_app`, and, while the app is open, `list_app_projects`, `show`, `get_selection`, `fork_run`) let you build a model, run it and read the results. The numbers come from Konjugate's engine; never work them out yourself and present them as the simulation's.

## If the tools are not there

The tools come from Konjugate itself, started as `konjugate --cli mcp` on the person's computer. They are not there when:

- this is a chat in the browser or on a phone, where Claude cannot start a program on the computer: say that Konjugate's tools work in Claude Code, and in Cowork when the task runs on their computer;
- Konjugate is not installed: point to <https://github.com/zenineasa/Konjugate/releases/latest>, or the web edition at <https://web.konjugate.com/> to try it in a browser (the web edition has no agent tools);
- the `konjugate` command is not set up: Homebrew, apt, the snap, the Microsoft Store and the Windows installer set it up; for the macOS app dragged from its disk image, Konjugate's **Settings › AI agents › Add the konjugate command** does. After that, restart Claude.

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
