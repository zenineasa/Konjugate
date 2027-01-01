---
type: Guide
title: Settings
description: The Settings sheet, its pages and what each keeps on this computer, how it opens and searches, how changes are kept, and how a page is added.
tags: [settings, preferences, user-interface]
status: stable
---

<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->

# Settings

Settings holds what belongs to the person using Konjugate, kept on this computer: never what belongs to a project. Add-ons and plugins are not in it either: the [Extensions Explorer](extensionsExplorer.md) is a place to browse and install, with a button of its own in the titlebar beside Settings (and in the tool rail). A project's own owner, copyright and license are in **Project properties**, its run settings in the **Run** dialog, and its data connections in **Connections**; they travel with the project, while Settings stays with the person from one project to the next.

## Opening it

**⚙** in the titlebar, or **⌘,** on macOS and **Ctrl+,** elsewhere, opens Settings where it was last (General the first time). Other places open it on the page they are about: the model assistant's ⚙ opens **Model assistant**, the push service's chip and the twin window's link open **Push service**, and **Defaults for new projects…** in Project properties opens **New projects** and returns to Project properties when Settings is closed.

The pages are down the left and the open page on the right, as an operating system's settings are laid out. The search box above the pages finds a page by its title, by the words it is about (searching *midi* finds Controllers, *python* finds Providers) or by what the page says; **Enter** opens the first page found, and the arrow keys move along the list. **Escape** or **×** closes it. On a phone, Settings opens on the list of pages; a page has **‹ Settings** to go back to the list, and Escape goes back too.

## The pages

| Page | What it keeps | Where |
| --- | --- | --- |
| General | The version shown; the interface size, as A− and A+ in the titlebar set it; **Digits shown**, how many significant digits a number that is only shown has (3 to 15, 6 by default); the Welcome window and the guided tour, opened again. | The interface size is the window's own. Digits shown is kept in the app's own storage, for every window and every project, and in the web edition for the browser. |
| Model assistant | Running a model on this computer through Ollama: the suggested models, downloaded and used in a click, and any model from Hugging Face ([Run a model on this computer](aiAssistantGuide.md#run-a-model-on-this-computer)). The model configurations the assistant uses: provider, endpoint, model, API key, timeout, reasoning ([Model assistant guide](aiAssistantGuide.md#model-configurations)). | `ai/` in the user's data folder, the keys encrypted by the operating system. |
| Providers | The C++ compiler and the Python that build and run programs (Automatic, Konjugate's Python, this computer's or another), Konjugate's Python's packages, and the C++ provider execution mode ([Provider execution](providerExecution.md), [Programs](programs.md#which-python-runs-a-program-and-its-packages)). | `providers/toolchains.json`; Konjugate's Python environment in `python/environment/` |
| Controllers | Gamepad, MIDI and keyboard bindings to live parameters, and how big a change of a moving control must be to be recorded ([Steering by hand](resultExploration.md#steering-by-hand)). | `inputBindings.json` |
| Push service | The service a lab's own script sends readings to for a live twin: its port, whether it listens on the network (encrypted, with its certificate), the keys each script uses, and examples to copy ([Connecting a data source](connectingADataSource.md)). Start and Stop are here too; while it listens, a chip in the toolbar says so and opens this page. Desktop only: a web page cannot listen on a port. | `push/` in the user's data folder |
| New projects | The owner, copyright notice, license and contact a new project starts with, and whether it starts confidential ([Model ownership](proposals/modelOwnership.md)). | `ownershipDefaults.json` |
| AI agents | How to connect an AI agent (Claude Code, Claude Desktop, another MCP client) to Konjugate: the line for Claude Code and the configuration for other clients, which start Konjugate's MCP server as this copy of the app's command line (`konjugate --cli mcp`, by the name its installer keeps when it updates), and the folder the agent keeps to, with **Open folder** ([Konjugate as a tool for AI agents](proposals/mcpServer.md)). Nothing is kept: moving the app changes the command. Desktop only. | `Konjugate agent` in the home folder (the agent's, not a setting) |

The web edition keeps the same things in the browser's own storage, for that browser only.

## How changes are kept

A change is kept as it is made, with no Save button, as an operating system's settings are. A compiler or interpreter path is checked before it is kept, and says beside it when it could not be; blank goes back to the one found on the machine. The defaults for new projects are kept a moment after the last key, and at once when Settings closes. The one exception is a model configuration: its API key is stored only when **Save** is pressed, so a configuration's page keeps its Save and Test buttons, and leaving it with changes not saved asks first. Filling in the list of models a provider offers is not a change.

On **General**, **Digits shown** writes every number that is only shown (labels, cards, tables, results, plot tooltips, messages) with that many significant digits, in scientific notation outside 0.001 to 1,000,000 and with the language's decimal separator; pointing at such a number shows every digit, and a click, a tap or Enter opens it with **Copy**, which copies every digit with a dot. Fields, equations, code, files and exports always keep every digit. A change shows at once in every open window ([Numbers on screen](proposals/numberDisplay.md)). On **General**, **Open the model assistant at start** (on unless turned off) opens the assistant when Konjugate starts with no project and when the first-model tour ends; it is kept with the Welcome window's state, not in projects. On **Model assistant**, tabs separate managing from adding. **Your models** shows every model set up, as cards, the one in use first: how each was set up, which model it asks, **Use**, and for a subscription its accounts by email with their limits, **Remove** and which account confidential projects use; a card's name opens its settings on a page of its own, with **‹ Model assistant** to go back. **Sign in**, **API keys** and **Local** (Ollama on this computer, or **Ollama on another computer** on the network) each list briefly what is set up that way, with **Manage ›** to its card, and the ways to add more (**Add another account…**, **Add API key…**, **Another provider or endpoint…**, a model to download). **History** holds the conversations kept. The page opens on **Your models** once there is a model and on **Sign in** before; a search opens the tab it matched. The account and model a request asks with are chosen in the assistant's panel ([Model assistant guide](aiAssistantGuide.md#choosing-the-account)).

## How a page is laid out

Every page is built the same way, as macOS's and GNOME's settings are, so they read alike and work alike on a phone:

* an optional line under the title saying what the page is for (`.settingsLead`);
* titled sections (`.settingsSection`, `.settingsSectionTitle`), each a card of rows (`.settingsCard`, `.settingsItem`): a row's name and a one-line hint on the left (`.settingsItemText`, `.settingsItemLabel`, `.settingsItemHint`), its control on the right (`.settingsItemControl`); a row whose control needs the width puts it across, under the name (`.settingsItemWide`); on a phone every control goes under its name;
* a note under a card where more needs saying (`.settingsNote`, `.warning` for a caution), rather than a paragraph above it;
* one kind of button (`.settingsButton`), at most one prominent one on a page (`.primary`), `.danger` for what removes something; a switch (`input.settingsSwitch`) for anything on or off;
* what is long and only sometimes needed folded away (`.settingsDisclosure`), such as the push service's example scripts.

The styles are under "Settings pages" in `src/renderer/styles.css`, and the sidebar's icons are line drawings, an SVG path for each page in `settingsPages.mjs`.

## Adding a page

The pages are listed once, in `src/renderer/settingsPages.mjs` (id, title, icon (an SVG path), the words a search finds it by, and what a window must have to offer it, such as the push service); the sidebar, its search and the phone's list are made from that list. A page's content is a `<section data-settings-page="id">` in `src/renderer/index.html`, laid out as above, and the window says what it does when it is shown in the `opened` hooks given to `createSettingsSheet` (`src/renderer/settingsSheet.mjs`). `openSettings('id')` opens Settings on it from anywhere. A setting that belongs to a project does not go here.
