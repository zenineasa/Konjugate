<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Konjugate Connect for Claude

Ask Claude to simulate something that changes over time, and it builds the model in [Konjugate](https://github.com/zenineasa/Konjugate), runs it with Konjugate's engine and answers from the engine's numbers: a tank filling, a room heating, a battery draining, a robot arm, a circuit, a population. Claude can also fit a model's parameters to your measurements. Every model is saved as a Konjugate project that you open in the app, see on its canvas, change and run again; when you save it there, Claude reads your changes back.

Konjugate is a free, open-source simulation app (MPL-2.0) for macOS, Windows and Linux. This plugin teaches Claude how to work with it, and connects Claude to the copy installed on your computer the first time you ask for a simulation: Claude tells you what it will change and does it only when you agree. Nothing runs on anyone else's server.

This plugin holds only instructions for Claude. The [Konjugate plugin](https://github.com/zenineasa/Konjugate/tree/master/plugins/claude/konjugate) does the same with no setup step, since it starts Konjugate itself; install it from Konjugate's own marketplace with `/plugin install konjugate --marketplace zenineasa/Konjugate`. Install one of the two, not both.

## What you need

1. **Konjugate installed**, version 3.1.2 or later: [download it](https://github.com/zenineasa/Konjugate/releases/latest), or install it with Homebrew (`brew install --cask zenineasa/konjugate/konjugate`), apt, the snap, Flatpak, the Microsoft Store or Chocolatey.
2. **Claude Code, or Claude's desktop app.** These start Konjugate on your computer. A chat in the browser or on a phone cannot, so there Claude only explains what it needs.

## Install the plugin

In Claude Code, run this once:

```
/plugin install konjugate-connect --marketplace zenineasa/Konjugate
```

In Claude's desktop app, add the plugin from **Customize › Plugins**.

## Connecting, once

The first time you ask for a simulation, Claude checks whether Konjugate's tools are there. If they are not, it asks you to open Konjugate's **Settings › AI agents**, which shows the exact command for your copy of the app, and then:

- **in Claude Code**, offers to run `claude mcp add --scope user --transport stdio konjugate -- konjugate --cli mcp` (with your copy's command), after which you start a new session;
- **in Claude's desktop app**, shows the entry to add to Claude's configuration (**Settings › Developer › Edit Config**), after which you quit and reopen the app.

You can also do this yourself from Settings › AI agents before asking Claude anything.

## Try it

> Simulate a water tank filled at 5 litres a second and drained at a rate proportional to how much water is in it. Show me what happens over 30 minutes.

Claude asks for anything it cannot know (how fast the tank drains), builds the model, runs it, tells you where the level settles and how quickly, saves `Water tank.kjt` in the **Konjugate agent** folder in your home folder, and offers to open it in Konjugate.

## What Claude can and cannot do here

Claude works with equations: it adds and changes parts of a model, runs it, reads its results and fits its parameters. While Konjugate is open, it can also read the project in a window, point at its parts and run a fork of it; every change it suggests to an open project appears in Konjugate's assistant pane for you to apply or discard. Projects with C++ or Python programs or FMUs run only after you have seen them in Konjugate and agreed, and a confidential or password-protected project is shown to Claude only once you agree. Claude reads and writes files only in its own folder.

## Privacy Policy

This plugin contains only instructions for Claude; it runs nothing itself. Once you connect Konjugate, Claude starts it on your computer and passes its requests to it there. Konjugate sends nothing to its developer: it has no accounts, analytics or telemetry. The models and data Claude saves stay in the Konjugate agent folder on your computer. What you and Claude say in the conversation, including what Konjugate's tools return, is handled by Anthropic under its own terms. Konjugate's full privacy policy is at <https://github.com/zenineasa/Konjugate/blob/master/Privacy.md>.

## Help

Report a problem or ask a question on [GitHub Issues](https://github.com/zenineasa/Konjugate/issues). How the server works, and the tools it offers, is described in [Konjugate as a tool for AI agents](https://github.com/zenineasa/Konjugate/blob/master/docs/proposals/mcpServer.md).

## License

Mozilla Public License 2.0, as Konjugate itself: see [LICENSE](LICENSE).
