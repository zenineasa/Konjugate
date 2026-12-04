---
type: Proposal
title: "Open this example: links from the blog and the docs"
description: "A plain https link (web.konjugate.com/open?example=papers/braessPowerGrid) that opens a bundled example at once in the web edition, through a new ?example= parameter validated against the examples manifest; a slim bar offering the desktop app through konjugate://open?example=… and the download; konjugate:// registered by the app and by every package Konjugate builds (macOS Info.plist, the NSIS installer, MSIX, the .deb and AppImage desktop entry, Snap, Flatpak); safety (bundled examples by name only, nothing runs by itself, the person's own project kept safe on the web and on the desktop); examples that need the desktop told apart from the model itself; the link's format and versioning; the nine languages; tests; three stages; and the open questions with a recommendation each."
tags: [proposals, web-edition, examples, desktop, packaging, links, blog]
status: draft
implementation: none
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Open this example: links from the blog and the docs

**Status: proposal, nothing built.** The user agreed the shape on 3 December 2026: a normal https link that works for everyone, opening the example at once in the browser demo, with a slim bar that offers the desktop app (if installed) and the download; the desktop registering `konjugate://`; bundled examples by name only, never run by themselves; remote models left for later. This document says what that takes, from what is in the code and the website today, and in what order to build it. Two findings change the agreed details slightly and are open questions below: the link should live on `web.konjugate.com`, not on the Blogger site ([question 1](#decisions-to-make)), and the web edition's autosave would overwrite a person's kept project the moment an example opens by link ([question 2](#decisions-to-make)).

## In short

- **The link.** `https://web.konjugate.com/open?example=papers/braessPowerGrid`: an example's id as the Examples dialog knows it, without `.kjt`. `/open` is a tiny static page published with the web edition; it forwards to the web edition with the same query.
- **The web edition.** A new `?example=<id>` parameter, read where `?new` is read today, opens that bundled example as an unsaved copy with its guide, as the Examples dialog's Open does. Nothing runs until the person presses Run. On a phone the guide, which would cover the whole screen, is not opened by a link: the model shows first and the guide is in the menu.
- **The bar.** One slim line above the canvas: "Trying *Braess power grid* in your browser. **Open in the Konjugate app** (if you have it) · **Get Konjugate** · ×". The first goes to `konjugate://open?example=…`; the second to the website's download section. "Always open links in the app" is offered after the person has used the app button once.
- **The desktop.** `konjugate://open?example=<id>` handled in `src/main.mjs` beside `.kjt` opening (macOS `open-url`, Windows/Linux argv on first launch and in `second-instance`, the existing single-instance lock), opening the example in a new project window unless the focused one is empty. Every package registers the scheme: Info.plist through the packager's `protocols`, the NSIS installer's registry keys, an MSIX `windows.protocol` extension, `x-scheme-handler/konjugate` and `%u` in the Linux desktop entry (which the .deb, Snap and Flatpak share), and an explicit Settings button for the portable Windows zip and the AppImage, which have no installer.
- **Safety.** One shared validator (`src/exampleLink.mjs`): the id must match a strict grammar and be in the bundled examples list; no paths, no `..`, no URLs, no tutorial models, no add-on examples. Only `open` and `example` mean anything; the rest is ignored. Remote models are out of scope.
- **Examples that need the desktop.** Read from the model itself (an FMU node, a C++ program, a live twin connection), computed at build time into the web manifest and again on the loaded model; a manifest field for what the model cannot show (the assistant). The web shows the model, a plain sentence why it will not all run here, and the download.
- **Stages.** 1: the web link, the bar's download half and the validator; 2: `konjugate://` on the desktop and in every package, then the bar's app half; 3: examples that need the desktop. Each ships.

## Today

**The web edition** is a static site on GitHub Pages at `web.konjugate.com`, built by `scripts/buildWebShell.mjs` and published by `.github/workflows/release.yml` only on a version tag, once that release is published. Its root page (`webEditionRootPage` in `scripts/webEditionMetadata.mjs`) sends the browser to `renderer/index.html` and carries the query and fragment along, which is how `?lang=de` works from the root. The page reads two query parameters today: `?lang=` (the reviewers' way in, `docs/translating.md`; read in `i18n.atStart` in `src/renderer/webShims/misc.mjs:86` and dropped from the address on Restart) and `?new` (a tab opened as a new window, which must not bring back the project this browser kept; read in `restoreBrowserAutosave` in `src/renderer/renderer.mjs:20671` and dropped from the address at once).

**Examples** are `examples/*.kjt` plus each collection folder's (`exampleCollections = ['papers']` in `src/exampleCatalog.mjs`), listed by `listExampleFiles` with ids like `heatedWaterTank.kjt` and `papers/quadrupleTank.kjt`. `examples/manifest.json` holds each one's `id` (without `.kjt`), `domains` and `topics`, nothing else; there are 19 today and `braessPowerGrid` is not one of them yet. The web build writes `examples/webManifest.json` from the same catalog code (`scripts/buildWebShell.mjs:258`). Opening one goes through `loadExample(id)` in `src/renderer/renderer.mjs:20851`: it refuses while a run is going, asks `confirmDiscard()` when the open project has unsaved changes, loads the copy unsaved, retires the first-steps card and opens the guide. On the desktop, `projectLoadExample` in `src/main.mjs:1906` refuses an id that is not a bundled example, an add-on example or a tutorial model. On the web, `loadExample` in `src/renderer/webShims/projectFiles.mjs` fetches `examples/${id}` for any id that is not an add-on example, without checking it against the manifest; harmless from the Examples dialog, but a link must not reach it unchecked.

**The web edition keeps one project per browser** (IndexedDB, `konjugate.autosave`, key `current`): a change is kept 600 ms after it is made, by whichever tab made it. `flushAutosave` writes any non-empty project, so a tab that never restored anything still overwrites the kept project as soon as it holds one. A tab opened with an example would therefore replace a person's kept, possibly unsaved project within a second, before they had touched anything.

**The desktop** already has everything `konjugate://` needs to ride on: the single-instance lock, `open-file` queued until ready (`src/main.mjs:141`), `second-instance` routing argv (`src/main.mjs:155`), `parseKjtPathFromArgv` in `src/fileAssociation.mjs`, the first window opening straight into a file passed at launch (`src/main.mjs:4790`), and several project windows at once. Nothing registers a URL scheme today; the assistant's sign-in uses a loopback address, not a scheme.

**Packaging** is `@electron/packager` (`scripts/packageElectron.mjs`, whose `extendInfo` already writes `CFBundleDocumentTypes` for `.kjt`), then per target: DMG (and the Homebrew cask from it), the NSIS installer `packaging/windows/installer.nsi` (and Chocolatey, which runs it silently; winget is paused), a portable Windows zip, an MSIX spike (`scripts/createMsixPackage.mjs`, with a `windows.fileTypeAssociation`), the AppImage and the .deb from the same desktop file `packaging/linux/com.konjugate.Konjugate.desktop` (`MimeType=application/x-konjugate;`, `Exec=Konjugate %f`; the .deb's `desktopEntry()` in `scripts/debPackage.mjs` rewrites it to `Exec=konjugate %f`), the Snap (`distribution/snap/snapcraft.yaml`, classic confinement awaiting Canonical's approval, same desktop file) and a Flatpak manifest not yet build-tested.

**The website** (`Konjugate-Documents/Website`) is a Blogger template: `template.skeleton.xml` plus `content.html`, `script.js` and `styles.css`, built into `template.xml`, with its own nine-language tables in `i18n/<code>.json` served as `/?hl=<code>`. Blogger serves the home page, posts (`/YYYY/MM/<slug>.html`), static pages (`/p/<slug>.html`) and search; any other path is the template's error view (`data:view.isError`, "Graph Node Not Found") with an HTTP 404. Its Download button (`#download-btn`) picks the right file per platform.

## The link

`https://web.konjugate.com/open?example=<id>`, with `<id>` an example's id as `examples/manifest.json` writes it: `heatedWaterTank`, `papers/braessPowerGrid`. Optional `&lang=<code>` with the app's codes (below). Nothing else.

**Why `web.konjugate.com` and not `www.konjugate.com/open`.** On Blogger `/open` can only be the 404 error view: a script there could still forward a person, but every link checker, chat preview and search engine would see a broken link, and a blog post linking to its own site's 404 is what Blogger's own tools flag. The workable Blogger forms are a static page, `www.konjugate.com/p/open.html?example=…`, or a custom redirect from `/open` (Blogger's Settings › Errors and redirects), whose handling of the query string would have to be verified. Either way it is a second hop on a host that knows nothing about the examples. A page at `web.konjugate.com/open` is published by this repository with the very manifest it opens from, answers 200, can be tested by the web interaction tests, and costs one hop less. If a `konjugate.com` address is still wanted for its look, a Blogger redirect can point at it later without changing any published link's meaning (question 1).

**The `/open` page** is a few lines written by `scripts/buildWebShell.mjs` next to the root page, the same shape as `webEditionRootPage`: it forwards to `renderer/index.html` with the query (`location.replace`), with a `<noscript>` link to the web edition and the download. GitHub Pages serves `open.html` at `/open`; that this keeps the query is checked on the deployed site in stage 1 before any post uses it (if not, the page is `open/index.html` and the links end in `/open/?example=…`). The page has one more job, in stage 2: when this browser chose "Always open links in the app", it tries `konjugate://open?example=…` first and shows "Opening in the Konjugate app… Open it here instead · Get Konjugate", so the choice never leaves anyone stuck.

**A link opens the web edition, not a choice.** The agreed design is that the example opens at once; the app is offered beside it, never in front of it. Nobody has to answer a question before they see the model.

## In the web edition: `?example=`

`restoreBrowserAutosave` runs when the page opens and decides what the canvas shows; `?example=` is read there, beside `?new`, and wins over both the kept project and the first-steps card:

1. Validate the id (below) against the bundled examples in `webManifest.json` (`bundledExamples()` in `webShims/projectFiles.mjs`); not add-on examples, which a link cannot vouch for.
2. Do not restore the kept project, do not offer the first steps, do not start the tour.
3. `loadExample(id)` as the Examples dialog's Open does: the unsaved copy, the guide panel in the page's language, `activeExampleId` set. No run, no tuning, no tutorial: `loadExample` starts none of them today, and a test keeps it so.
4. Show the bar.

**The address.** While the example is untouched, `?example=` stays in the address, so a reload opens it again and the address can be copied and shared. On the first change it is dropped (`history.replaceState`), at the moment the copy becomes the person's own work and is kept (next section); a reload then brings back their changed copy like any kept project.

**An unknown or refused id** opens nothing: the canvas shows the first-steps card as usual and the bar says "This link names an example this version of Konjugate does not have." with **See all examples**, which opens the Examples dialog. The id is never echoed back in the page's markup, only as text.

## The person's own project

**On the web**, the danger is the one kept project, not unsaved changes in the tab (a link opens a fresh page). The rule: **an example opened from a link is not kept while it is untouched.** It can always be opened again from its link; keeping it would only destroy what was kept before. `flushAutosave` skips a snapshot equal to `exampleAsLoaded` when the page was opened by a link. On the first change, if the browser keeps another project with unsaved changes (`details.unsaved`), the page asks once, before keeping anything: "This browser keeps one project, *Pump test* (not saved to a file). Keep your changes to this example instead?" **Download *Pump test* first** (downloads it, then keeps this one) · **Keep this one** · **Don't keep this one** (this tab keeps nothing; closing it asks, as when storage is blocked). A kept project that was saved to a file is replaced without asking, as today. The bar also offers **Back to *Pump test*** while the example is untouched, which reloads the page without `?example=`. A second autosave slot would remove the question altogether and is the longer-term fix (question 2).

**On the desktop**, a link opens the example in a **new project window**, the way a double-clicked `.kjt` does when no window has that file. The one exception is a focused window that is untitled, unchanged and empty, which takes the example itself; that is the common cold launch. So the current project is never asked about and never touched. A run going on in another window carries on.

## The bar

One line, above the canvas where the restored notice (`#restoredNotice`) sits, dismissed with × for this tab:

- **Normal:** "Trying *Braess power grid* in your browser." **Open in the Konjugate app** (if you have it) · **Get Konjugate** · ×
- **After pressing Open in the Konjugate app:** the line becomes "Opened in the app? You can close this tab. Nothing happened? **Get Konjugate**" with a checkbox **Always open links in the app**. A browser cannot tell a page whether a scheme has a handler (Chrome does nothing, Firefox shows an error page, Safari an "invalid address" alert), so the bar never guesses; it says what to do either way. No focus or blur timing tricks.
- **An example that needs the desktop:** see below.

**Open in the Konjugate app** is a plain link to `konjugate://open?example=<id>` (the browser asks "Open Konjugate?" itself). **Get Konjugate** goes to the website's download section in the page's language (`https://www.konjugate.com/?hl=<code>#download`; the section needs a `download` anchor the website lacks today), the same platform picker as its Download button, not straight to GitHub releases. Until a desktop release that handles `konjugate://` is out (stage 2), the bar shows only **Get Konjugate**, controlled by one constant in the web shim.

**"Always open links in the app"** is stored in this browser's local storage on `web.konjugate.com` (`konjugate.openLinksIn = 'app'`), read by the `/open` page as described above, and undone from the fallback page's **Open it here instead** (which also offers "and from now on"). It is offered only after the person has pressed the app button once, so nobody chooses it before knowing the app answers.

## On the desktop: `konjugate://`

**One scheme, one action.** `konjugate://open?example=<id>`. Parsed with `new URL()`: protocol `konjugate:`, host `open` (case-insensitive), path empty or `/` (Windows and some browsers add the slash), the one parameter `example`. Any other host or a URL that fails to parse brings Konjugate to the front and does nothing else; unknown parameters are ignored. A new `parseOpenLinkFromArgv(argv)` sits beside `parseKjtPathFromArgv` in `src/fileAssociation.mjs` and is checked first.

**Where links arrive** (all in `src/main.mjs`, next to the `.kjt` handling):

- **macOS:** `app.on('open-url')`, registered before ready next to `open-file` and queued the same way when the app is not ready yet (a cold launch from a link fires it before `whenReady`).
- **Windows and Linux, first launch:** the URL is in `process.argv`; the first window opens straight into the example, as `initialPath` does for a file.
- **Windows and Linux, already running:** the second instance quits under the existing lock and the URL arrives in `second-instance`'s argv.
- **The Welcome window** does not open at a launch that came from a link: the person asked for something specific.
- **Repeats:** the same link within two seconds focuses the window it opened instead of opening another, so a page cannot pile up windows.

**Opening:** `openExampleFromLink(id)` validates the id against `exampleFiles()` (bundled only), then reuses the empty focused window or creates a project window with a pending "open this example" (the shape `projectPendingOpen` already has for files); the renderer calls `loadExample(id)`, which opens the guide. An id this version does not have shows a plain notice in that window: "This example comes with a newer Konjugate." **Check for updates** · **Open it in the browser** (the https link).

**Registering the scheme, per package:**

| Package | Where | What to add |
| --- | --- | --- |
| macOS app: DMG, Homebrew cask | `createPackageOptions` in `scripts/packageElectron.mjs` | the packager's `protocols: [{ name: 'Konjugate link', schemes: ['konjugate'] }]`, which writes `CFBundleURLTypes`; Launch Services registers it when the app is first seen. No run-time call. |
| Windows installer: setup.exe, Chocolatey (winget when resumed) | `packaging/windows/installer.nsi` | `HKCR\konjugate` with `(Default) "URL:Konjugate"`, `URL Protocol ""`, `DefaultIcon`, `shell\open\command "…\Konjugate.exe" "%1"`; the uninstaller removes it only if the command still points at `$INSTDIR`, as it already does for `.kjt`. |
| Windows portable zip | the app, on request | **Settings › General › Open konjugate:// links with this copy**: `app.setAsDefaultProtocolClient('konjugate')` (per-user, `HKCU`). Not automatic: a zip copy moved or deleted would leave a dead handler, and it would take links from an installed copy. |
| MSIX (Store spike) | `scripts/createMsixPackage.mjs` | `<uap:Extension Category="windows.protocol"><uap:Protocol Name="konjugate">` beside the file association; the URL arrives in argv. |
| Linux .deb | `packaging/linux/com.konjugate.Konjugate.desktop`, `desktopEntry()` in `scripts/debPackage.mjs` | `MimeType=application/x-konjugate;x-scheme-handler/konjugate;` and `Exec=… %u` (a URL field code; `%f` passes no URLs). dpkg's desktop-file-utils trigger updates the MIME cache. With `%u` a file manager may pass a `.kjt` as a `file://` URL, so `parseKjtPathFromArgv` learns to accept one (`fileURLToPath`). |
| AppImage | the same desktop file inside it, plus the app on request | Nothing installs an AppImage's desktop file unless the person uses an integrator (AppImageLauncher, Gear Lever), which then picks up the MIME type. Otherwise the same Settings button writes `~/.local/share/applications/com.konjugate.Konjugate.AppImage.desktop` with `Exec="$APPIMAGE" %u` and runs `xdg-mime default … x-scheme-handler/konjugate`; it says what it wrote and offers to undo it. |
| Snap | `distribution/snap/snapcraft.yaml` (same desktop file) | Nothing beyond the desktop file: snapd installs it with its `MimeType` and keeps the field code; `launch.sh` passes `"$@"`. Verified with a local `snap install --dangerous --classic` until classic confinement is approved and the store build can be tried. |
| Flatpak | `distribution/flatpak/com.konjugate.Konjugate.yml` (same desktop file) | Nothing beyond the desktop file, which Flatpak exports with its `x-scheme-handler`. Checked when the Flatpak first builds. |
| `npm start`, interaction tests, `--cli` | `src/main.mjs` | Never registered by default (it would take links from the installed app); `KONJUGATE_REGISTER_LINKS=1` registers `process.execPath` with the script path for development. A driven run and the CLI skip the scheme entirely, as they skip the lock. |

The Settings button appears only where it is needed (`installSource()` already tells a portable zip and an AppImage apart from installed copies) and shows whether this copy is the one that opens links (`app.isDefaultProtocolClient`, and `xdg-mime query default` on Linux).

## Safety

- **Bundled examples by name, and nothing else.** `src/exampleLink.mjs` (no DOM, no Node; used by the `/open` page, the web shim, `src/main.mjs` and the helper script) accepts an id only if it matches `^(?:papers/)?[a-z][A-Za-z0-9]{0,63}$` (the collection part generated from `exampleCollections`), after decoding the query exactly once, and only if `<id>.kjt` is in the bundled list (`exampleFiles()` on the desktop, `webManifest.json` on the web). That rules out paths, `..` in any encoding, backslashes, drive letters, absolute paths, URLs of any scheme, a trailing `.kjt`, tutorial models beside the examples (`dataSources/…`), add-on examples and over-long input. Two `example` parameters are refused, not resolved.
- **Checked where the file is read, too.** The web shim's `loadExample` gains the same manifest check the desktop's `projectLoadExample` already has, so no future caller can fetch an arbitrary path through it.
- **Nothing runs by itself.** A link opens a model and its guide; Run, tuning, a tutorial and the twin all wait for the person. A Python program in the example (`pumpSuctionHydraulics` has one) runs only when Run is pressed, as when opened from the dialog.
- **The desktop treats every link as hostile.** Any web page can send `konjugate://` (the browser asks first, but a person may have ticked "always allow"); the worst it can do is open a bundled example in a new window, once per two seconds.
- **Nothing is sent anywhere.** The `/open` page and the bar make no request beyond the web edition's own files; the choice to open links in the app stays in the browser. Privacy.md needs no new entry.
- **Remote models are out of scope.** A link to someone else's model (`?model=https://…`) is a later stage of its own: a model can hold Python and C++ programs, FMUs with native code and add-on references. It would need a confirmation naming the address, size and SHA-256, a list of what the model contains that runs code, programs and FMUs held back until the person trusts the file, and the same handling of the person's project as above. Nothing in this proposal parses a `model` parameter; an unknown parameter is ignored, never guessed at.

## Examples that need the desktop

**Read from the model, not written by hand.** A new `exampleNeeds(projectDocument)` in `src/exampleLink.mjs` returns what in a model the web edition cannot do, from the fields `docs/projectSchema.md` already defines:

- `fmu`: any `implementation` or edge provider with `kind: "fmi"`, including inside subsystem definitions (the web edition has no FMI runtime; `showFmuNotice` already says so with a download link);
- `cppProgram`: any program with `kind: "cpp"` (C++ programs need the desktop's compiler; `docs/programs.md`). Python is not on the list: the web edition runs it through Pyodide;
- `liveTwin`: a top-level `twin` whose `source.kind` is `mqtt`, `opcua` or `push`; a `file` source too, since the web edition has no twin window (`liveTwin: { available: false }` in `webShims/engine.mjs`), though the model itself runs.

Gamepads are not on the list (the browser's Gamepad API works and `inputBindings` is in the web shim); MIDI is checked in stage 3 and added if the web edition cannot read it. What the model cannot show, such as an example whose guide is about the assistant, goes into an optional `"needs": ["assistant"]` in `examples/manifest.json`.

**When it is worked out.** At build time, `scripts/buildWebShell.mjs` decodes each example (as `projectFile.mjs` does) and writes `needs` into `webManifest.json` beside the manual field, so the bar knows before the model has loaded; on the loaded model the same function runs again, which is the answer that counts. Run against today's 19 examples, it finds nothing that needs an FMU or C++, and one twin: `papers/lorenz96Ring` carries a twin with a `file` source.

**What the person sees:** the model opens as usual and the bar reads, in one sentence per need, "This example uses an FMU, which runs in the Konjugate desktop app. You can explore the model here." **Open in the Konjugate app** · **Get Konjugate**. Run still answers as it does today for such a model (the FMU notice with its download link). The Examples dialog can show the same as a small "Desktop app" label on the card, from the same field.

## Link format and versioning

- **The contract** is the path `/open`, the parameter `example` and the optional `lang`, on `web.konjugate.com` and on `konjugate://open`. It only ever grows by new, optional parameters, which older versions ignore. No version parameter: a change that cannot be additive gets a new path, never a new meaning for the old one.
- **Ids are the contract's values.** An example linked from anywhere is not renamed without a `"formerIds": ["…"]` entry in `examples/manifest.json`, which both editions resolve; a unit test checks that no id is in two entries. A removed example's links get the "this version does not have it" message.
- **The web edition is always the latest release** (it deploys on version tags), so a post may link only to an example in a published release. The helper script below checks the live `web.konjugate.com/examples/webManifest.json` and refuses an id that is not there yet.
- **An older desktop app** either has no handler (the click does nothing, and the bar's "Nothing happened?" covers it) or does not have the example (the "comes with a newer Konjugate" message).

## Writing the button

- **Blog posts** (Blogger HTML): `<a class="btn-primary" href="https://web.konjugate.com/open?example=papers/braessPowerGrid" target="_blank" rel="noopener">Open this example</a>`, styled by the website's existing `btn-primary`; a new tab, so the post stays open behind it. The blog pipeline's post template can take it as a placeholder; that is a change for the pipeline, not this repository.
- **Docs** (GitHub-rendered markdown): a plain link, "[Open this example in your browser ›](https://web.konjugate.com/open?example=heatedWaterTank)". A button image is possible later.
- **`node scripts/exampleLink.mjs <id>`** prints the link and both snippets, after checking the id against the bundled list and the live manifest.

## Languages

- **The bar, the `/open` page and the desktop's messages** go in the app's catalogs: `src/locales/<locale>/web.json` for the bar and the page (with notes in `web.context.json`), `examples.json` for the desktop notice and the Settings row, `settings.json` for the button. They are translated with each stage by the agent workflow of [i18n.md](i18n.md) and shown unreviewed like the rest; `checkTranslations` reports a missing key, and the hard-coded-text ratchet catches English left in code.
- **Which language** the web edition's existing order decides: `?lang=` on the link, else the language picked in this browser, else the browser's. Links in posts and docs carry no `lang`: English posts are read by people of every language, and their own browser is the better guess. A button on a translated website page passes the page's language, mapped from the website's codes to the app's (the website writes `zh-CN`, the app `zh-Hans`).
- **The guide** opens in that language where it has a translation, as it does today. `konjugate://` carries no language; the app uses its own. The website itself needs no new text unless a Blogger alias is added.

## Tests

**Unit** (`node --test`, fast):

- `tests/exampleLink.test.mjs`: a table of accepted and refused ids (each refused form above, percent-encoded `..`, `%2F`, backslash, `C:`, `https:`, `file:`, `.kjt` suffix, `dataSources/labVessel`, an add-on id, 65 characters, empty, two `example` parameters); `konjugate://open`, `konjugate://open/`, `konjugate://OPEN`, an unknown host, unparsable input; `exampleNeeds` on small fixtures (an `fmi` node, an `fmi` node inside a subsystem definition, a `cpp` edge, an `mqtt` twin, a Python program that needs nothing); `formerIds` resolution and uniqueness; that the built manifest's `needs` matches `exampleNeeds` on every bundled example.
- `tests/fileAssociation.test.mjs`: `parseOpenLinkFromArgv` among Chromium's flags and a Windows argv; a `.kjt` passed as a `file://` URL.
- `tests/debPackage.test.mjs`: the desktop entry has `%u` and both MIME types; a check in the same style for the NSIS script's `URL Protocol` keys and uninstall guard, the MSIX manifest's `windows.protocol`, and `createPackageOptions` giving `protocols` on darwin only.
- `tests/webEditionMetadata.test.mjs`: the `/open` page forwards the query and carries its `<noscript>` links.

**Interaction, web** (`npm run test:interaction:web`, in Chrome): `?example=heatedWaterTank` opens the model and its guide, shows the bar, has no result and started nothing; an unknown id shows the message and fetches nothing outside the manifest; a kept unsaved project survives an untouched example and a reload, and the first change asks; the address keeps `?example=` until the first change; `papers/lorenz96Ring` shows the twin sentence; the app link's `href` is right; the remembered choice sends `/open` to the fallback page; `&lang=de` shows the bar in German.

**Interaction, desktop**: the driver emits the handler's input directly (`second-instance` with a URL in argv, and `open-url`), since a test cannot click a browser prompt: a link with a changed project open makes a new window and leaves the old one as it was; a link at a cold start uses the first window and skips the Welcome window; an unknown id shows the notice; a repeated link focuses instead of opening again; nothing runs.

**By hand, per system**, in a checklist like [phoneTestChecklist.md](../phoneTestChecklist.md), from a real post in Safari, Chrome, Firefox and Edge, cold and with the app running: macOS DMG and the Homebrew cask; Windows setup.exe (then uninstall: the key is gone), Chocolatey, the portable zip with the Settings button, the MSIX sideloaded with `signForTesting.ps1`; Ubuntu GNOME and a KDE desktop with the .deb (and a double-clicked `.kjt` still opening after the `%u` change), the AppImage with and without an integrator, the Snap with `--dangerous --classic`; what each browser shows when no app is installed.

## Order of work

1. **The web link.** `src/exampleLink.mjs` (grammar, validation, `formerIds`); the manifest check in the web shim's `loadExample`; `?example=` in `restoreBrowserAutosave`; the untouched-example autosave rule and the one question; the bar with **Get Konjugate** and **Back to …**; the `/open` page; `scripts/exampleLink.mjs`; the new strings in nine languages; unit and web interaction tests; the query checked on the deployed `/open`. Ships alone: posts and docs can link from here on.
2. **The desktop scheme.** `parseOpenLinkFromArgv`, `open-url`, the argv paths and `openExampleFromLink` in `src/main.mjs`; registration in every package of the table and the Settings button; `%u` and the `file://` path; desktop interaction tests and the manual checklist. After a release with it is out, the bar's **Open in the Konjugate app**, the fallback text and "Always open links in the app" switch on in the web edition.
3. **Examples that need the desktop.** `exampleNeeds`, the manifest's `needs`, the build-time field, the bar's sentences and the dialog's label; MIDI checked in the browser.

## Decisions to make

1. **Where the link lives.** Recommended: `https://web.konjugate.com/open?example=…`, published with the web edition, as above. Alternatives: `www.konjugate.com/p/open.html?example=…` (a Blogger static page that forwards), or `www.konjugate.com/open` through a Blogger custom redirect, if it keeps the query, to either; both add a hop and leave the check to a host that has no manifest. A Blogger alias can be added later without breaking anything.
2. **The browser's one kept project.** Recommended: an example from a link is not kept until it is changed, and the first change asks if an unsaved project is kept (above). Alternative: a second autosave slot keyed by example, so nothing is ever asked; cleaner but a change to the autosave's whole restore-and-notice flow, better done on its own.
3. **The desktop with an unsaved project.** Recommended: always a new window, except an empty untitled one, which is reused. Alternative: ask "Open in a new window or replace this project?"; one more question for no gain, since windows are cheap.
4. **Registering the portable zip and the AppImage.** Recommended: an explicit Settings button. Alternative: register automatically at launch when no other app holds the scheme; convenient, but a moved or deleted copy leaves a handler that opens nothing.
5. **"Remember my choice".** Recommended: offered only after the app button has been used once, stored per browser, always with the fallback page. Alternative: leave it out of stage 2 and add it if people ask.
6. **A version parameter.** Recommended: none; additive parameters, a new path for anything else.
7. **The docs' button.** Recommended: a plain link now. Alternative: a button image published with the web edition.
8. **Add-on examples by link.** Recommended: no, bundled only; an add-on example would also need the add-on installed, which a link cannot do safely.
9. **The Welcome window at a launch from a link.** Recommended: skip it that once.
10. **Language in links.** Recommended: none in posts and docs; the browser's language decides.

## Not in this proposal

Remote model URLs (a later stage with confirmation, see Safety); add-on examples by link; opening a tutorial by link (`?tutorial=` would follow the same pattern); links into a model's state (a parameter value, a time); per-example link previews (`/open/<id>` pages with the example's title and picture for chat and social previews), a possible addition once the plain link is in use; any counting of clicks.
