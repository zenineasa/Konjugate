<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Konjugate for Claude

Ask Claude to simulate something that changes over time, and it builds the model in [Konjugate](https://github.com/zenineasa/Konjugate), runs it with Konjugate's engine and answers from the engine's numbers: a tank filling, a room heating, a battery draining, a robot arm, a circuit, a population. Claude can also fit a model's parameters to your measurements. Every model is saved as a Konjugate project that you open in the app, see on its canvas, change and run again; when you save it there, Claude reads your changes back.

Konjugate is a free, open-source simulation app (MPL-2.0) for macOS, Windows and Linux. This plugin connects Claude to the copy installed on your computer: nothing runs on anyone else's server.

## What you need

1. **Konjugate installed**, version 3.1.2 or later: [download it](https://github.com/zenineasa/Konjugate/releases/latest), or install it with Homebrew (`brew install --cask zenineasa/konjugate/konjugate`), apt, the snap, the Microsoft Store or Chocolatey.
2. **Node.js on PATH**, which starts the plugin's small launcher (`server.mjs`). Claude Code installed with npm has it; otherwise install it from <https://nodejs.org/>. The launcher finds Konjugate by the `konjugate` command, or where its installers put it: `/Applications` on macOS (the app dragged from its disk image included), `Program Files`, the Microsoft Store or Chocolatey on Windows, and apt, the snap or Flatpak on Linux. An AppImage cannot be found: use one of the other installers, or put `konjugate` on PATH yourself.
3. **Claude Code, or Cowork running on your computer.** These start Konjugate on your computer. A chat in the browser or on a phone cannot, so there the plugin only explains what it needs.

Restart Claude after installing Konjugate. If Konjugate is not found, the plugin's server still starts and tells Claude how to install it, so Claude can tell you.

## Install the plugin

In Claude Code, run this once:

```
/plugin install konjugate --marketplace zenineasa/Konjugate
```

In Claude's desktop app, add the plugin from **Customize › Plugins**.

## Try it

> Simulate a water tank filled at 5 litres a second and drained at a rate proportional to how much water is in it. Show me what happens over 30 minutes.

Claude asks for anything it cannot know (how fast the tank drains), builds the model, runs it, tells you where the level settles and how quickly, saves `Water tank.kjt` in the **Konjugate agent** folder in your home folder, and offers to open it in Konjugate.

## What Claude can and cannot do here

Claude works with equations: it adds and changes parts of a model, runs it, reads its results and fits its parameters. While Konjugate is open, it can also read the project in a window, point at its parts and run a fork of it; every change it suggests to an open project appears in Konjugate's assistant pane for you to apply or discard. Projects with C++ or Python programs or FMUs run only after you have seen them in Konjugate and agreed, and a confidential or password-protected project is shown to Claude only once you agree. Claude reads and writes files only in its own folder.

## Privacy Policy

The plugin starts Konjugate on your computer and passes Claude's requests to it there. Konjugate sends nothing to its developer: it has no accounts, analytics or telemetry. The models and data Claude saves stay in the Konjugate agent folder on your computer. What you and Claude say in the conversation, including what Konjugate's tools return, is handled by Anthropic under its own terms. Konjugate's full privacy policy is at <https://github.com/zenineasa/Konjugate/blob/master/Privacy.md>.

## Help

Report a problem or ask a question on [GitHub Issues](https://github.com/zenineasa/Konjugate/issues). How the server works, and the tools it offers, is described in [Konjugate as a tool for AI agents](https://github.com/zenineasa/Konjugate/blob/master/docs/proposals/mcpServer.md).

## License

Mozilla Public License 2.0, as Konjugate itself: see [LICENSE](LICENSE).
