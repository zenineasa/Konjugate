<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Konjugate Privacy Policy

Effective date: 10 December 2026

Konjugate is an open-source desktop application for building engineering simulations and digital twins, developed by Zenin Easa Panthakkalakath. This policy describes what the application does with your data. In short: Konjugate has no accounts, no analytics and no telemetry, and the developer does not receive any of your data.

## What the developer collects

Nothing. Konjugate does not ask you to sign in, does not send usage statistics, crash reports or analytics to the developer or to anyone else, and does not contain advertising.

## What stays on your computer

Your projects (`.kjt` files), simulation results, installed add-ons and plugins, application settings, your AI assistant configuration, and the models and data an AI agent saves in its folder (see below) are stored on your own computer, either where you choose to save them or in Konjugate's per-user application data folder. If you configure a hosted AI provider (see below), its API key, or the credential you get by signing in to it, is stored encrypted using your operating system's credential protection and is only ever sent to that provider. Nothing in this section is transmitted anywhere by Konjugate itself.

Project properties. A project can record who made it and on what terms: an owner, a copyright notice, a license, a contact and a short title and description, which you type in the Project properties window, and, if you set them, defaults for new projects in the same place. These details are stored inside the `.kjt` file (and your defaults in Konjugate's per-user application data folder, or in the browser's own storage in the web edition), and nowhere else. They travel with the file whenever you share, attach, upload or export it, so enter only what you are happy for its recipients to read. Konjugate never fills them in from your operating system account, your computer's name or any service you are signed in to, and has no accounts. The only values Konjugate writes into a project by itself are the time of its first save, the time of its last save (both read from your computer's clock) and the Konjugate version, which reveal when the file was worked on and are stored in the file like the rest. If you save a project encrypted you can also choose a short notice to show without the password, for example who to ask for it: that text, and only that text, is stored unencrypted in the file's header. These details are a notice for the people who receive the file; they do not stop anyone from copying or changing it, and encrypting the file is what keeps it private. Konjugate's own license does not apply to, and gives the developer no rights in, the models you create: they belong to you.

Simulations run locally. If you write an inline C++ or Python provider, your code is compiled or run on your own machine, with the compiler and Python that come with Konjugate or ones you have installed; it is not sent anywhere. If you add a Python package by name, Konjugate asks PyPI (`pypi.org`) about it and downloads it, and the packages it needs, from PyPI (`pypi.org` and `files.pythonhosted.org`); a package you add from a file on your computer is not downloaded. If Konjugate's compiler or Python is missing or damaged, it downloads it again from Konjugate's release on GitHub.

## Network requests Konjugate makes

Konjugate makes a small number of network requests to third-party services. None of them includes your projects or any personal information, but, as with any internet request, the service receiving it can see your IP address.

- **Update check.** When Konjugate starts, it asks GitHub's public releases API (`api.github.com`) whether a newer version exists. GitHub's privacy statement applies.
- **Add-on registry.** To show recommended add-ons, to browse the Discover tab of the Extensions window, to check installed add-ons for updates, and to download an add-on or plugin you choose to install, Konjugate fetches public files from GitHub (`api.github.com`, `raw.githubusercontent.com`, and the add-on's own GitHub repository). This includes the screenshots shown for an add-on, which are downloaded when you open its details. An add-on can also list video links; these are only links, and nothing is requested from the video site until you click one, when it opens in your web browser.
- **Finding a model to run on this computer.** If you open **Settings › Model assistant › Run a model on this computer** and search there, Konjugate asks Hugging Face's public API (`huggingface.co`) for models that Ollama can download. Downloading one is done by your Ollama, from the source the model comes from.
- **Welcome window.** It shows recent posts from the Konjugate blog (`www.konjugate.com`, which is hosted by Google Blogger, including the post thumbnails it serves from `blogger.googleusercontent.com`) and the Konjugate YouTube channel's latest videos, read from the channel's public feed (`www.youtube.com/feeds/videos.xml`), with their thumbnails loaded from YouTube's image servers (`img.youtube.com`). It also fetches a small public "Featured" file from the Konjugate repository (`raw.githubusercontent.com`) that can announce a new video, a release or a labelled sponsored item, along with that item's picture, which is hosted in the same repository. The file is plain data, with no advertising network and no tracking of clicks or views. Opening a link from the Welcome window opens your web browser, where the destination site's own policy applies. The Welcome window remembers on this computer, and sends nowhere, which Featured items you dismissed, which tutorial videos you opened, the last version it opened in, and the channel's video list from its last fetch, so the list shows when you are offline.

## The web edition

The desktop application above has no analytics. The web edition at `web.konjugate.com` counts page views with GoatCounter (`goatcounter.com`), an open-source counter that sets no cookies and stores nothing in your browser. Each visit sends GoatCounter the page address, the referring site, your browser and screen size, and a country derived from your IP address; your IP address is not stored, and nothing is used to follow you across visits or across other sites. Your projects never leave your browser, and neither do the Project properties defaults you set, which the web edition keeps in your browser's own storage; the visit counter does not see them. If your browser sends Do Not Track, or you block `gc.zgo.at`, no count is made.

## The AI assistant (optional, off until you configure it)

The model assistant only runs if you set up a model configuration yourself; a new installation has none. It can use:

- **A model run by Ollama.** Requests go to the address of your Ollama: by default `http://127.0.0.1:11434`, on your own computer, where they do not leave it. You can also give the address of an Ollama on another computer, on your own network or on the internet; requests then go to that computer, and Settings warns you when the address is on the internet.
- **A hosted provider that you choose and supply your own API key for, or sign in to:** currently Anthropic (Claude), OpenAI, ChatGPT (signing in with your ChatGPT account), Google Gemini, OpenRouter, NVIDIA or Hugging Face. Signing in happens in your own web browser, on the provider's own page; Konjugate listens on your computer only (a loopback address) for the provider's answer, and only until the sign-in ends.
- **A vendor's own tool that you have installed and signed in to:** Claude Code (for a Claude subscription), the GitHub Copilot CLI, or Google's Antigravity CLI (for Gemini). Konjugate runs the tool as it is, and the tool sends the request to its vendor; the tool keeps its own sign-in, which Konjugate never reads. If you ask Konjugate to install one of these tools for you, it runs the vendor's own published installer, which downloads the tool from the vendor (`claude.ai` for Claude Code, GitHub for the Copilot CLI).

When you submit a request to a hosted provider or through a vendor's tool, Konjugate sends that provider the text of your request, your recent conversation history with the assistant (the last five exchanges), and a structured description of the model you are editing, which can include node and edge names, parameters, and equations. That provider receives and processes this data under its own terms and privacy policy, not this one; the same goes for an Ollama on someone else's computer. The details recorded in Project properties (owner, copyright, license, contact and save times) are not part of that description and are never sent. If you mark a project confidential, Konjugate asks before sending it to a hosted provider, a vendor's tool, or an Ollama on the internet, once for each project you open and each provider it would go to, and sends nothing if you decline; an Ollama on your own computer or your own network is not asked about. Do not use a hosted provider with a model that contains information you are not permitted to share with it. The source of a program (C++ or Python) in the model is never part of that description, with one exception you start yourself: **Ask the assistant to write the body**, in the code editor while writing the C++ version of a Python program (Write it in C++), puts a note above the assistant's prompt, and while that note shows, each request you send also carries that one program's Python source and the C++ draft open in the editor, and nothing of any other program. Removing the note (its ×) stops it; it ends when the assistant's C++ program reaches the editor, or when another project is opened. The confidential-project question above applies to these requests too.

If you never configure the assistant, none of this happens.

## AI agents (only when you connect one)

An AI agent on your computer, such as Claude Code or Claude Desktop, can use Konjugate to build, run and fit models, if you add Konjugate to that agent's settings (**Settings › AI agents** shows how). The agent then starts Konjugate itself. Konjugate sends nothing to the agent's AI provider by itself, but what the agent reads through Konjugate (the models in its folder, their results, and the projects you let it see) becomes part of the agent's conversation, which the agent sends to its own AI provider under that provider's terms, not this policy.

- **Its folder.** The agent reads and writes Konjugate projects and CSV files in one folder only, `Konjugate agent` in your home folder unless you choose another, and nothing outside it.
- **Projects open in Konjugate.** While Konjugate is open, it listens for an agent on your computer, so that the agent can read the projects open in its windows and propose changes, which you apply yourself. This is on by default. It uses a local connection (a Unix socket, or a named pipe on Windows) and a key kept in Konjugate's application data folder, readable by your user account only; nothing listens on the network. A project marked confidential, or saved with a password, is shown to an agent only once you agree. You can turn this off with **Let agents work on open projects** in **Settings › AI agents**; Konjugate then does not listen at all.
- **What an agent cannot reach.** Projects that contain a program or an FMU, and password-protected files, are not opened from the agent's folder; they stay in the app, where you see them before they run.

If you never connect an agent, no agent can use Konjugate, and nothing is sent anywhere.

## Live data (only when you connect a twin to it)

A live twin can follow readings from equipment. Konjugate connects to the sources you choose and to nothing else:

- **An MQTT broker or an OPC UA server.** Konjugate connects out to the address you give and subscribes to the signals you choose. For OPC UA, Konjugate keeps its own certificate in its application data folder, and trusts a server's certificate only once you have said so.
- **The push service.** It is off until you start it in **Settings › Push service**. It then listens on your own computer only (`127.0.0.1`) unless you choose to listen on your network, which is offered only encrypted, and it takes readings only from scripts holding a key you created; Konjugate stores only a hash of each key.

The readings stay on your computer, kept in a file only if you choose to record them.

## Exports

When you export simulation code or an FMU, the owner, copyright notice, license and contact from Project properties are written into the file you create (as comments at the top of the generated code, and as the author, copyright and license of the FMU), so that the people you give it to can see them. Nothing else about the project's details is added, and a project that names none produces no such lines. Exporting writes the file where you choose and sends it nowhere.

## Children

Konjugate is a general-purpose engineering tool and is not directed at children. It does not knowingly collect any personal information from anyone.

## Your choices

You can use Konjugate entirely offline apart from the update check, registry and Welcome-window requests above, which fail quietly if there is no connection. The AI assistant, an AI agent, live data and Python packages connect only once you set them up or add one, and only to what you chose. You can remove all locally stored data by uninstalling Konjugate and deleting its application data folder.

## Changes to this policy

If Konjugate's behavior changes in a way that affects this policy, this file will be updated and the effective date above changed. The full history is visible in the project's public repository.

## Contact

Questions or concerns can be raised by opening an issue at https://github.com/zenineasa/Konjugate/issues, or by email to info@konjugate.com. Konjugate's Help & feedback dialog shows that address and a message with your Konjugate version and system details already written in, for you to copy into an email yourself: Konjugate sends nothing, and does not open your email program.
