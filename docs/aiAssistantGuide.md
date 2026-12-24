---
type: Guide
title: Model assistant guide
description: How Konjugate's model assistant converts natural-language requests into structured, undoable model-operation proposals.
tags: [assistant, llm, proposals, ollama, gemini]
status: stable
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Model assistant guide

## Overview

Konjugate's model assistant converts a natural-language request into a structured proposal for changing the active model. A proposal can add, update or remove nodes, state variables, source terms, edges, parameters and equations, make a state a Rate (integrated over time) or an Update (set to a new value each step, such as a counter or an average), and add shared parameters that several equations follow.

The assistant does not edit the model immediately. Konjugate validates the proposal, shows its assumptions and proposed changes, then waits for the user to apply or discard it. Applying a proposal creates one undoable model transaction.

When a request is ambiguous or missing information the assistant needs, it can ask a clarifying question instead of guessing, sometimes with suggested answers shown as buttons. Selecting a suggestion fills in the prompt rather than sending it immediately, so it can still be edited before the reply is sent.

The assistant needs a model. Until one is set up, its panel says so and **Set up a model…** opens **Settings › Model assistant**: use a subscription you already have through its vendor's tool ([below](#use-a-model-you-have)), sign in to a provider ([below](#sign-in-to-a-provider)), paste an API key (**Use an API key**, [Hosted providers](#hosted-providers)), or run one on this computer for free ([Run a model on this computer](#run-a-model-on-this-computer)). The page is in tabs: **Your models**, every model you have set up, where you manage them; one tab for each way of adding a model, **Sign in** (a subscription's own tool, or signing in in your browser), **API keys** and **Local** (on this computer, or another on your network); and **History**. It opens on **Your models** once you have a model, and on **Sign in** before you do, since that is the shortest way to a good one. A search in Settings opens the tab where it found what you typed.

## Finding the assistant

When Konjugate starts with no project, the model assistant opens beside the canvas, since describing a model in words is a quick way to start. On an empty canvas it offers a few requests to start from ("Build a battery pack that warms as it discharges…"). Choosing one puts it in the prompt to send as it is or change first; nothing is sent until you send it. The first-model tour ends by pointing out the assistant, and the panel opens when the tour ends, whether you finish it or leave it. Closing a panel that opened by itself shows where it went: the ✦ in the titlebar glows twice, or is outlined if your computer is set to reduce motion, with a short note. **Settings › General › Open the model assistant at start** turns the opening off. It never opens by itself over a project you opened.

## Use a model you have

On the **Sign in** tab, **Use a model you have** is for a subscription you already pay for that comes with the vendor's own tool:

- **Claude (through Claude Code)**: your Claude subscription (Pro, Max and others), through Anthropic's Claude Code. Konjugate keeps a sign-in of its own for Claude Code, apart from the Claude Code you use in a terminal: signing in, switching account or signing out here never changes the terminal's, and the other way round. If only the terminal's is signed in, the row says so, and **Sign in** signs Konjugate in too (you can use the same account or another). Once signed in, each account Konjugate keeps has a row of its own under Claude's, named by its email ("Claude (me@work.example)", with the plan when two accounts share an email). Each row shows how much of that plan's limits is used (the five-hour session and the week, each with when it resets, as Claude Code's own `/usage` reports them) and offers **Remove**, which signs that account out of Konjugate and forgets it. An account that has been signed out offers **Sign in** again. To use another account, a work one and a personal one for example, choose **Add another account…** and sign in to it in your browser; to fix a sign-in made with the wrong account, remove it and add the right one. With two or more accounts signed in, **Confidential projects use** picks the account that projects marked confidential ask with. The app keeps this choice, never the project, so it does not travel with a project you share. Claude is one of your models whichever account asks: you choose the account on the line under the prompt in the assistant's panel (see [Choosing the account](#choosing-the-account)). Accounts are for keeping separate purposes apart; Konjugate never changes account on its own.
- **GitHub Copilot**: your Copilot subscription, through GitHub's Copilot command-line tool (`copilot`); a Copilot subscription is free for verified students and for maintainers of many popular open-source projects. Until you sign in here, Konjugate uses the Copilot of your terminal. **Sign in** (or **Add another account…**) signs a GitHub account in for Konjugate, in a sign-in of its own, and each account is then listed by its GitHub login and chosen in the panel like Claude's. Signing in with an account Konjugate already has is refused. Copilot's tool has no way to sign out, so **Remove** only forgets the account in Konjugate. GitHub keeps the sign-in on this computer until you revoke it in your GitHub settings, under Applications.
- **Gemini (through Google's Antigravity CLI)**: your Google account, free or with a Google AI Pro or Ultra plan, through Google's Antigravity command-line tool (`agy`). Google's tool signs in only in a terminal, so **Sign in** opens it in a terminal window of your own: sign in there with Google, then close the window. Konjugate uses that sign-in, the same as `agy` in your terminal, and cannot ask whether it is signed in, so the row says so until a request finds out. Requests count against your Antigravity quota (a weekly one for a free account, refilled every five hours on Google AI Pro and Ultra). Google's terms for Antigravity say Google uses what is sent through it to improve its products and that people at Google may review it, so think twice before asking about a confidential model this way; Konjugate is not made or endorsed by Google. Choose the model on its page or in the panel: **Antigravity's default**, or any model `agy models` lists for your account.

- If the tool is not installed, **Install…** asks first, in a dialog that names the vendor's installer, then runs it as the vendor publishes it, into your own folders without administrator rights: for Claude Code, Anthropic's `claude.ai/install.sh` (or `install.ps1` on Windows); for the Copilot CLI, GitHub's `gh.io/copilot-install` (WinGet's `GitHub.Copilot` on Windows); for the Antigravity CLI, Google's `antigravity.google/cli/install.sh` (or `install.ps1` on Windows). What the installer prints is shown as it runs, and **Stop** stops it.
- **Sign in** runs the tool's own sign-in, which opens the vendor's page in your browser; if it prints a link or a code to enter, the row shows it. You can also sign in from a terminal with `copilot login`; for Claude, sign in here, since a terminal's `claude auth login` signs in the terminal's Claude Code, not Konjugate's.
- **Use it** makes a configuration for it with its default model and puts it in use.

Konjugate runs the tool as it is, signed in as you by the tool's own sign-in, and never sees your password or token. Each request runs the tool once, in an empty temporary folder, with no tools of its own and without your own settings (for Claude Code: your CLAUDE.md, hooks, skills, plugins and MCP servers; for Copilot: your custom instructions and built-in extensions), so all it can do is write the proposal. The Antigravity CLI has no way to leave your own setup out: your global rules (`~/.gemini/AGENTS.md`, `GEMINI.md` and `~/.gemini/config/rules`), MCP servers and plugins still load for it, and its other settings apply. What keeps it harmless is how Konjugate runs it: every action, reading a file included, needs an approval that a run from Konjugate cannot give, so none runs; your own allow rules are set aside for these runs (your settings file is not changed); and it runs in its sandbox, in an empty folder, told that it has no tools. Requests count against your subscription's limits like any other use of the tool (each Copilot request uses one premium request). If the tool is not signed in, the assistant says so. A Claude Code configuration's model is "Default for your plan" unless you choose Claude Opus, Sonnet or Haiku on its page.

Konjugate looks for the tools on your PATH and where their installers put them (for example `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`), because an app opened from the Finder or the Start menu sees a shorter PATH than a terminal does.

## Sign in to a provider

Below it, on the same tab, **Sign in to a provider** sets the assistant up without making or pasting an API key. It offers:

- **ChatGPT**: your ChatGPT Plus or Pro plan pays for the assistant's requests, within the plan's limits, with no API key and no separate bill.
- **OpenRouter**: one account for models from Anthropic (Claude), OpenAI (GPT), Google (Gemini) and many others, paid for per use from credits on your OpenRouter account.

### ChatGPT

**Sign in with ChatGPT** opens OpenAI's sign-in page in your browser. The first time, it asks you to allow Konjugate to use your ChatGPT plan; allow it, and the browser comes back to Konjugate, which makes a **ChatGPT** configuration with the first model your plan offers and puts it in use. Konjugate is registered with your account as "Konjugate" and appears in ChatGPT's settings among the apps you have connected, where it can also be disconnected. If you sign in but do not allow plan usage, Konjugate says so and keeps nothing.

Plan usage needs a Plus or Pro plan on a personal account, and a workspace plan only where its owner allows it. An account that cannot share its plan (Free, Go, or a workspace that does not allow it) is turned down after you sign in, with a message that says so; use another way to reach a model, or sign in with an account that has Plus or Pro. Requests count against your plan's limits (on Plus, a limit shared with your other uses of ChatGPT over five hours). When the limit is reached, the assistant says so and links to [chatgpt.com/settings/usage](https://chatgpt.com/settings/usage); use another configuration until then. OpenAI offers plan usage as a preview for open-source apps that run on your own computer, and may change it.

Konjugate keeps the sign-in encrypted on this computer and renews it by itself (the access OpenAI gives lasts an hour and is renewed for up to thirty days at a time each time it is used). **Sign in again** renews an ended sign-in with the same account. Deleting the configuration also signs Konjugate out at OpenAI. The configuration has no API key field: a ChatGPT plan is reached only by signing in. Konjugate sends OpenAI only what the assistant needs for the request, and asks it not to keep the conversation (`store: false`).

### OpenRouter

**Sign in with OpenRouter** opens OpenRouter's own page in your browser, where you sign in (or make an account) and allow Konjugate; the page can also set a spending limit and an expiry for what Konjugate is given. While it waits, the section says "Waiting for your browser…" and **Cancel** stops it; it gives up by itself after five minutes. When you allow it, the browser comes back to Konjugate on this computer, Konjugate is given a key for your account, and it makes an **OpenRouter** configuration with a model chosen for you and puts it in use, so the assistant is ready. The model chosen is the newest Claude Sonnet your account can use, or else the newest GPT, or else the newest Gemini Pro: strong at the assistant's job and priced for everyday use. The largest models cost several times more per request, so they are left for you to choose on the configuration's page.

Your password goes only to OpenRouter's page; Konjugate never sees it. The key is kept encrypted like any other ([Credentials and privacy](#credentials-and-privacy)), and you can see, limit or revoke it on OpenRouter under **Settings › API Keys**, where it is named "Konjugate". Once signed in, the row shows the model and offers **Use it** (when another configuration is in use) and **Sign in again**, which replaces the key and keeps the configuration's name and model. Deleting the configuration removes the key from this computer; revoke it on OpenRouter to end it there too.

## Run a model on this computer

On the **Local** tab, **Run a model on this computer** runs a model privately and for free, through [Ollama](https://ollama.com/), a free app made by others. Konjugate does not download or install Ollama: if it is not running, the section says so, **Open the Ollama website** opens its download page in your browser, and **Check again** looks for it once it is installed and open. On Linux, Ollama's website gives a one-line command to install it.

Once Ollama is running, the section suggests models we have measured with the [evaluation harness](assistantEvaluation.md) ([findings](assistantModelFindings.md)):

| Model | Download | Notes |
|---|---|---|
| **Qwen3.5 4B** (recommended) | about 4 GB | About 20 seconds an answer on a recent laptop with 8 GB of memory. |
| **Qwen3.5 2B** (for slower computers) | about 3 GB | Faster, and asks more questions it does not need to. |

**Download** asks Ollama to fetch the model and shows its progress; **Stop** stops it, and closing Settings does not. Once it is downloaded, **Use it** makes a configuration for it, with reasoning off as it was measured, and the assistant uses it. The model is kept by Ollama, which is also where it is removed (`ollama rm`, or Ollama's own app). A card says when a model needs more memory than this computer has.

**Browse Hugging Face…** searches Hugging Face for any model published as GGUF files, the format Ollama runs. Choose one to see its files by quantization, their sizes, whether each fits this computer's memory, and its licence; **Download** fetches it through Ollama (as `hf.co/<repository>:<quantization>`), and **Use it** uses it. Only what you type in the search is sent to Hugging Face. Models that need a Hugging Face account to download are not listed. A model found this way has not been tried with Konjugate: some will not follow the assistant's format, and their proposals may be wrong more often. Every proposal is still reviewed before it changes your model.

The section asks the Ollama that the assistant's Ollama configuration uses, or Ollama's own address on this computer (`http://127.0.0.1:11434`) if there is none; it only ever asks one on this computer.

### Reasoning

Some models can reason before they answer. An Ollama configuration's **Reasoning** setting is the model's own default, **Off** (the suggested models, as measured) or **Reason before answering**. Reasoning is much slower: in a test on an 8 GB M1, Qwen3.5 4B took about 3½ to 10 minutes an answer with reasoning on, against about 20 seconds with it off, and fixed one of two requests it had got wrong. While the model reasons, the panel shows its reasoning as it is written, and a configuration that reasons is marked "Reasons before answering: slow" in the assistant's list.

## History

Every conversation with the assistant is kept for you on this computer, whichever project it was about, so something done in one project can be found and reused in another. **History** in the panel's header opens the conversations kept: the conversations, most recently used first, each with its title (its first request), the project it was last about, the model and when; the search finds a conversation by any word of its title, requests or outcomes. Opening one shows its turns again, each earlier proposal folded under its turn with its summary and assumptions, and writing continues it, about the model open now. **New** starts a new conversation. The header shows the open conversation's title (its first request). ⌘↩ (Ctrl+Enter on Windows and Linux) sends a request, as the line above the prompt says.

An applied proposal keeps the model as it was just before and just after it, in its conversation. Under that turn, **Show what changed** lists what it added, changed and removed (matched by each node's and relationship's own id, so a change is found wherever it sits) and selects on the canvas the nodes it touched that are in the model now; **Restore before** and **Restore after** put the model open now back as it was then, as one step you can undo, after asking. This works in any project, so a model from one conversation can be brought into another.

Any earlier proposal, applied or not, offers **Apply again**, which prepares it again against the model open now and shows it to review and apply as a new turn. A proposal names existing nodes and relationships by their ids, so one made for another project could change other things here; the proposal then says so at its top. **Ask about this** is usually the better way to reuse work from another project: it shows "About …" above the prompt, and your next request is sent with that proposal as a reference the model is told to adapt to the model open now ("do what this did, but with three cells"), using this model's own nodes. The turn shows what it was about.

Any turn can be forked from. **Fork from here** continues the conversation from that turn as a conversation of its own; **Edit and resend** does the same from the turn before it and puts that turn's request in the prompt to change and send. Each asks where:

- **In this window**: the model open now goes back to how it was at that point in the conversation (as the last change before it left it), after asking and as one step you can undo, and the panel shows the fork.
- **In a new window**: a new, unsaved project opens holding the model as it was at that point, with the fork in its panel.

A fork starts with copies of the turns and checkpoints up to that point and says which conversation it was forked from, with **Open it** while that conversation is kept. Nothing else ties them: deleting either leaves the other whole.

The history keeps within 500 MB: past that, the least recently used conversations' checkpoints are deleted first (their turns stay, and say a checkpoint is no longer kept), then whole conversations, never the one in use.

**⤓** on a conversation in History exports it as Markdown, to a file you choose: each request, when and in which project it was made and with which model, what came of it (applied, discarded, rejected, a question), the assumptions each proposal stated and how many operations it had, and the problems found. It is a record for a report or a design review, written from what the history kept.

**☆** beside a request you sent saves it (it turns into **★**; click it again to stop saving it). **★** beside the prompt lists your saved prompts, newest first: click one to put it in the prompt to change, or **Run** to send it straight away, about the model open now; **×** removes one. Saved prompts are yours, kept apart from any conversation: deleting a conversation leaves them, and **Clear history…** asks separately whether to delete them too.

**×** on a conversation in History deletes it with everything it kept: its turns, the replies and the model checkpoints. **Settings › Model assistant › History** says how many conversations are kept and how much space they take, and **Clear history…** deletes them all. What is deleted is removed from Konjugate's history; Konjugate does not claim it cannot be recovered from the disk or from the computer's backups. The history is not encrypted: an encrypted project protects a model you share, and the history is your own working record.

Keeping everything does not change what is sent to the model: the current request, the model summary and the last five turns of the conversation, as below.

## Conversation memory

The assistant panel keeps a scrollable transcript of the last five exchanges. That history is sent along with every new request, so a reply to a clarifying question, or a follow-up like "make it 10 K warmer instead," is understood in context rather than as an unrelated new request. History is not cleared by applying, discarding or closing the panel — only the **New conversation** button (or switching to a different model configuration, since a different model has no memory of what was said to the previous one) starts a fresh transcript.

## Your models

The selector below the assistant prompt chooses the model in use, one of **Your models** (each is a configuration: a provider, its model, and its key or sign-in). The adjacent ⚙ button opens the configurations in **Settings › Model assistant** ([Settings](settings.md); Settings also opens from ⚙ in the titlebar, or ⌘,).

The page provides:

- **Run a model on this computer** ([above](#run-a-model-on-this-computer));
- a searchable list of saved configurations;
- local and hosted provider settings;
- model discovery before saving;
- connection testing;
- custom model identifiers;
- configurable request timeouts;
- whether an Ollama model reasons before answering;
- seamless editing and deletion.

The **Your models** tab shows each model as a card, the one in use first and marked **In use**, each saying how it was set up ("Signed in · through Claude Code", "API key · Anthropic", "On this computer · Ollama", "On your network · Ollama · 192.168.1.20:11434") and which model it asks. A model not in use has **Use**. A subscription's card holds its accounts, each by email with its plan's limits and **Remove**, and which account confidential projects use. A subscription you are signed in to but have not used yet has a card too, with **Use it**. A card's name opens its settings on a page of its own; **‹ Model assistant** goes back. The other tabs are for adding: each lists briefly what you already have that way, with **Manage ›** to go to its card, then the ways to add more. **API keys** names the providers that take a key, and **Add API key…** opens a new configuration on the first of them (Anthropic), named after its provider until you type a name of your own, with a link to where that provider's keys are made. **Another provider or endpoint…** opens a new configuration of any provider, for another endpoint (an Ollama on another computer) or another timeout. Selecting a saved configuration in the assistant panel makes it active, and saving one in Settings also does. Unlike the rest of Settings, a configuration is kept only when **Save** is pressed, since its API key is stored only then; leaving it or closing Settings with changes not saved asks first.

## Ollama

Ollama runs models locally. Konjugate uses `http://127.0.0.1:11434` as its default Ollama endpoint. [Run a model on this computer](#run-a-model-on-this-computer) does the steps below in a few clicks; to set up a configuration by hand instead:

1. Install Ollama from [ollama.com](https://ollama.com/).
2. Download at least one model using Ollama.
3. Ensure the Ollama service is running.
4. Create a configuration and select **Ollama**.
5. Allow discovery to complete or select **Discover**.
6. Choose an installed model, test the connection and save the configuration.

If Ollama is not reachable, Konjugate prompts the user to install or start it. Running `ollama serve` is not necessary when the desktop application or an existing background service is already listening on port `11434`.

Local models vary significantly in their ability to follow the proposal format. Small models may work for simple changes but struggle with multi-node models, equations or reference-heavy operations. A larger instruction-following model will generally produce more reliable proposals.

New Ollama configurations use a longer default timeout because a model may need to load into memory before responding. The timeout can be increased in the configuration manager.

## A model on another computer

A computer on your network that runs Ollama, such as a workstation with a stronger graphics card, can answer for the assistant too. On the **Local** tab, **Ollama on another computer** › **Add…** opens a new configuration for Ollama with its address left for you to type, in the shape `http://192.168.1.20:11434`. On that computer, Ollama has to accept connections from the network, which it does not by default: start it with `OLLAMA_HOST=0.0.0.0`. Requests to it are not encrypted, so use this on a network you trust: Settings marks the address red, with ⛔ and a sentence saying so. Such a model is listed on the **Local** tab, and on **Your models** as "On your network".

## Hosted providers

Konjugate currently supports:

- OpenAI;
- NVIDIA NIM;
- Hugging Face Inference Providers;
- OpenRouter ([or sign in instead](#sign-in-to-a-provider));
- Anthropic (Claude);
- Google Gemini.

Create an API key through the chosen provider, enter it in the configuration manager, discover or enter a model and test the connection before saving. Below the **API key** field, a link opens the page where that provider's keys are made, in your browser; for Gemini it is **Get a free key from Google AI Studio ›**, since keys made there are free and come with a free tier. An Anthropic key is made in the Claude Console; a Claude subscription (Pro, Max) is not an API key and cannot be used here, but Claude models are also reachable by [signing in to OpenRouter](#sign-in-to-a-provider).

Provider documentation:

- [OpenAI API](https://platform.openai.com/docs/overview)
- [NVIDIA NIM APIs](https://docs.nvidia.com/nim/large-language-models/latest/api-reference.html)
- [Hugging Face Inference Providers](https://huggingface.co/docs/inference-providers/index)
- [Gemini API](https://ai.google.dev/gemini-api/docs)
- [OpenRouter API](https://openrouter.ai/docs/api-reference/overview)
- [Claude API](https://platform.claude.com/docs)

Provider availability, model identifiers, account requirements and pricing are controlled by the provider and may change independently of Konjugate.

## Credentials and privacy

API keys are handled by Electron's main process. Saved keys are encrypted through the operating system's secure-storage facility and are not returned by renderer-facing configuration APIs. Konjugate refuses to persist a key when the available Linux storage backend would keep it as plain text.

A key entered while discovering models or testing a draft configuration remains transient. It is persisted only when **Save** is selected. Leaving the key field blank while editing a saved configuration preserves and securely reuses the existing key.

When an online provider is selected, the request, a summary of the active model, and the conversation history described above are sent to that provider. Users should not send confidential model information to a service they are not authorised to use. A project marked confidential asks before its first request to each online provider, and again each time it is opened; agreeing for one provider does not agree for another. Ollama on this computer, or on another computer on your network (a private address such as `192.168.1.20`, or a `.local` name), keeps your requests off the internet and counts as local; an Ollama at an address on the internet counts as online, so a confidential project asks before it goes there, naming its address.

Endpoints may use HTTPS or plain HTTP, since Ollama has no HTTPS of its own. Plain HTTP is not encrypted: on this computer or a network you trust that is fine, but across the internet your requests, the model's description and any API key can be read on the way. Settings marks an address over plain HTTP that leaves this computer red under the Endpoint field, with ⛔ and a sentence: across the internet it says what could be read, and on your network that anyone on that network can read and change the requests, so it is fine only on a network you really trust. An address on this computer is never marked. An Ollama on the internet over HTTPS has its own note, that it is outside your network; a hosted provider at its own HTTPS address has none. The same marks are used for every connection Konjugate makes for you ([Connection security](proposals/connectionSecurity.md)). Whether an address is on your network is read from the address alone (`src/endpointReach.mjs`), never by looking the name up.

## Proposal lifecycle

The assistant workflow is:

1. Konjugate prepares a compact summary of the current model and recent conversation history.
2. The provider generates a versioned operation proposal, a clarifying-question response, or an answer that what you asked is done in the app, not by the assistant.
3. If it's a clarifying question, Konjugate shows it (with any suggestions) and waits for a reply — it never reaches validation or the active model. If it's done in the app, Konjugate says what and where ([What the assistant leaves to the app](#what-the-assistant-leaves-to-the-app)), and nothing waits on you.
4. Otherwise, Konjugate validates the proposal structure.
5. Correctable output errors are returned to the provider for a bounded number of repair attempts.
6. Konjugate prepares the resulting model without modifying the active document.
7. The native validator checks the prepared model.
8. If the prepared model is rejected (by the structure checks or the native validator), the proposal and its problems, each naming what it is about, go back to the provider once more to be fixed, and whatever comes back is prepared and checked again. A second rejection is shown as it is.
9. The user reviews the summary, any problems, the assumptions and the individual changes.
10. The user applies or discards the proposal.

Invalid intermediate proposals are never applied. Authentication failures, connection failures and timeouts remain visible because repeating the same request cannot normally correct them.

## The assistant's panel

The panel reads like a chat. The conversation fills it and scrolls: each request you sent, what came of it, and the reply to the latest request (a question or a proposal) as a card at the end. The prompt stays pinned below the conversation, and grows as you type, up to a few lines. While a proposal is open, **Discard proposal** and **Apply proposal** stay in sight at the bottom of the conversation however long the proposal is.

- **Resize** the panel by dragging any edge or corner. The size is kept for next time; a smaller window shrinks the panel to fit, and a larger one gives the size back. Double-click the header to return to the panel's own size and place.
- **Dock** it with **⇥** in its header: it then fills the height of the window against the right edge, and its left edge sets its width. **⧉** floats it again. In a window narrower than 1100 or shorter than 600 pixels the panel docks by itself, until you choose either way. Docked, the inspector opens over the panel; closing the inspector shows it again.
- On a phone-sized window the panel fills the screen.

A proposal of more than eight changes is folded into one group for each node or relationship its changes touch, in the order the proposal touches them; open a group to see its changes. Problems come first, under **Problems to fix**, each naming the node or relationship it is about, and the group a problem concerns is opened and marked **Needs fixing**.

## What a request uses

Under each turn, the panel says what the request used, as the provider reported it: the tokens sent (and how many of them the provider read from its cache, which costs less), the tokens written, and, where the provider reports one, the cost: OpenRouter in dollars of credit, Claude Code as its own estimate at API prices. A subscription (Claude through Claude Code, a ChatGPT plan, GitHub Copilot) is not charged by the token, but its usage counts against the plan's limits, which the line says; Copilot counts premium requests. History shows each conversation's total.

While Claude through Claude Code answers, a line under the prompt shows how much of your plan's limits is used: **Session** (the five-hour limit) and **Week**, as meters that turn amber past three quarters and red past nine tenths, with when each resets in their tooltips. It is read again after each request, at most once a minute otherwise. Reading it runs Claude Code's own `/usage`, which asks the model nothing and costs nothing.

A large model is not described whole with every request. The assistant is told in full about the nodes your request names, the ones selected on the canvas, and the ones next to them; the rest it gets by name. The line under the turn then says how much was described in full ("3 of 84 nodes described in full"). To have a part of a large model described in full, name it in the request or select it before you ask. If the request is about something the assistant was told only by name, it asks you rather than guessing. A local model gets less in full than a hosted one, because it has less room.

The instructions Konjugate sends are the same for every request and come first, so providers that cache a repeated start of a prompt (Anthropic, OpenAI, Gemini) charge less for them after the first request; where the provider enforces the response's format, the format's description is not sent a second time.

## Choosing the Claude model

When Claude answers, the line under the prompt starts with **Model**: Default for your plan, Fable, Opus, Sonnet or Haiku. Each name is passed to Claude Code, which runs the latest model of that kind, so the list does not need updating with each release. Your plan decides which models it offers. The menu shows the exact version each name stands for now, for the account asked with ("Fable 5.2", "Default · Opus 5.5"), read when the panel opens and again once a day, without asking the model anything; and the line under each turn names the exact model that answered ("Claude Fable 5.2"), as does the exported conversation. That way a result can be traced to the model that gave it. The model chosen asks from the next request on and is remembered by the app. It begins as the model set in that Claude model's settings. Choosing another model, or another of your models in the panel's menu, does not end the conversation: the next request goes to the new model, and the line under each turn names the model that answered whenever a conversation has more than one.

## Choosing the account

When Claude answers and Konjugate keeps more than one Claude account, the line under the prompt shows **As** and a menu of the accounts, by email, next to that account's plan limits. The request goes to the account shown. It begins as the account you chose last. In a project marked confidential, it begins as the account Settings names under **Confidential projects use**, and says "for confidential projects". You can change it at any time, even partway through a conversation: the next request goes to the other account, and the conversation carries on, because each request sends the recent turns with it. When a conversation's turns came from more than one account, the line under each turn says which account answered ("as me@work.example"); the exported conversation always does. An earlier answer is reused only for the same account. The first request after changing account is not helped by the provider's cache, which belongs to each account. An account that is signed out is listed but cannot be chosen; sign it in again in Settings.

## When a request fails

When a request fails, the panel says plainly what went wrong ("The provider is busy just now.") and which model and account it asked, with the provider's own words under **What the provider said**. The request stays in the conversation as a turn that did not go through, so you can see later that it was tried. Such a turn is not sent to the model with later requests. **Dismiss** puts the message away. Under it are the things you can do:

- **Try again** sends the same request to the same model and account. Use it when the connection dropped, the provider was busy, or the answer stalled.
- **Sign in again** appears when the sign-in is no longer accepted. For a Claude account, it signs that account in again right there, in your browser, and then **Try again** sends the request. For a provider you signed in to in the browser, it opens Settings.
- **Ask with another model…** sends the request to another of your models, or, for Claude, to another of your accounts. A different model answers this one request, and the panel's own model stays as it was, as with **Try with**. A different account answers from then on, as though you had chosen it on the line under the prompt.

When a plan's limit is reached, the panel says when it resets, as the provider reports it, and **Try again** waits until then. Konjugate never retries on its own, and never moves to another model or account unless you choose one.

## What the assistant knows about your model

With each request, the assistant is told the model open now: its nodes and their states, and its relationships, each with its equation and its parameters and their values. It also gets each node's own source terms and any shared parameters. So you can ask it to change what is there, for example "double the convective heat transfer coefficient" or "make the cooling depend on the air temperature", as well as to add to it. The source of a program (C++ or Python) is not sent, only its language, how long it is and what its inputs read. For a large model, see [What a request uses](#what-a-request-uses).

## Documents the assistant reads

On the desktop, the assistant can take values from your datasheets, drawings, manuals, test reports and papers. Press the paperclip under the request box and choose **Point to a document…**, or drop one on the panel: a PDF, a picture (a photo of a nameplate, a scanned drawing saved as JPEG or PNG), a spreadsheet (CSV, TSV or Excel's .xlsx), a text or Markdown file, or a Word document (.docx). An Excel or Word file in the older .xls or .doc format is refused with a note to save it as .xlsx or .docx. The document stays where it is: the project keeps where it is, its fingerprint and its page count, never a copy, and never its text. An FMU pointed to or dropped there goes into your FMU library instead, where **Add › FMU…** places it.

A whole folder can be a source too: choose **Point to a folder…** from the same paperclip, or drop a folder on the panel, for a project's docs folder or a vendor's package. The folder is linked where it is, and its documents (PDFs and pictures, in its folders too, up to 200) are listed under it (its arrow folds and opens them), read from the folder as it is. Add a file to the folder and it is listed the next time you come back to the window or ask the assistant; take one out and it leaves the list, unless values were taken from it. The folder's button sets where all its documents may be sent, and each document's own button where that one may. Taking the folder out of the list keeps each document a value was taken from. A project opened on a computer where its folder was never pointed to (a colleague's, or one shared with its documents) reads nothing from the folder until you press **Read this folder**, and its documents stay local only until you allow hosted models for them on that computer: a project file alone cannot have a folder read or its documents sent online. The same holds for a document by itself: allowing hosted models for it is remembered on your computer, not in the project, so a project from someone else asks first. A long first read of a folder says how far it has got in the status line.

Ask as you would of a colleague: "take the pump's parameters from its datasheet", or "what is the exchanger's area?" with the drawing listed. The pages that match the request go with it, and the model may ask for one more round of pages it needs. Each value the assistant takes from a document comes with its source: the document, the page and the words it came from. Before you see the proposal, Konjugate looks for those words on that page and checks that they give the value, in its unit or converted to it. The proposal shows each value with its source, "From pump-datasheet.pdf, page 2", and the quote beside it; press the source to open the document at that page in Konjugate's own viewer, with the quote's words marked on it. The viewer turns pages and zooms, **Go to the quote** brings the marked words back into view, and **Open in another app** opens the file in the app your computer opens it with. A value's source on a parameter's row or a state's fields opens it the same way; if the document has changed since and the words are no longer on that page, the viewer says so. A quote that is not found says why (on another page, nowhere in the document, or not giving the value). A changed value whose quote was not found is held back until you tick **Use this value anyway**; a new value is applied without a source, and the proposal says so.

A page with no text, such as a scan, a drawing or a photo, is sent as a picture to a model that reads pictures. The assistant reads the value from it and cites it the same way, but Konjugate cannot check words in a picture, so the proposal says the value was read from the picture of that page, with a button to open it in the viewer, which shows the page and the quote to look for. A changed value is held back, and a new one added without a source, until you look at the page and tick **I checked it on the page**. A model that does not read pictures is not sent these pages, and the panel says which pages were not read. To have them read, choose a model that reads pictures, or type the values.

Once applied, the value keeps its source. Its row in the card and in the Parameters table, or the state's fields, say "From pump-datasheet.pdf, page 2", with the quote on hover. A value read from a picture says so: "From nameplate.jpg, page 1 (read from the picture)". Change the value yourself and the card says it was changed by hand since it was taken from the document.

Each document in the strip says where its pages may go. **This computer**, the default, sends them only to a model running on this computer or your network; an online model asks first, once, and keeps the answer. Press it to change it to **Online too**. A confidential project's documents go to no online provider but your own Claude Code, Copilot or Antigravity account.

When a document has changed since values were taken from it, or is no longer where it was, a notice says so. **Check again** looks for each value's words in the new version: the same, moved to another page (the source follows), changed (shown with the new words, for you to ask the assistant or leave), or gone (the value keeps no source). **Locate…** finds a moved document. A document that values cite stays in the list while they cite it.

To send the project with its documents, use **Share with documents** in the window's frame: it makes a folder with a copy of the project and of each document it points to, linked to each other, so the folder can be sent as it is. A project moved together with its documents beside it still finds them.

The text read from documents is kept in the system's temporary folder, so a long manual is read once. **Settings › Model assistant › History › Text kept from documents** shows how much is kept and clears it. Nothing of a confidential or encrypted project's documents is kept there.

### Spreadsheets, text and Word documents

A spreadsheet is read as pages of up to 50 rows of one sheet, each page starting with the sheet's header row, so the columns are named on every page. The assistant quotes a value's whole row, and when the row has no unit, the unit in its column's header ("Flow [m³/h]") counts: Konjugate checks the value against the row with that unit, converting it as it does any unit. Numbers, percentages and dates are read as Excel shows them. In the viewer a spreadsheet's page is drawn as a table under its sheet's name and the rows it holds ("Limits · rows 1–50"), the header row shaded and the quoted row's cells marked. A Word document is split into the pages Word last laid out, its tables as rows; a text file, at its page breaks or about every 3,000 characters. Their pages always have text, so none is ever sent as a picture.

### Documents in the web edition

The web edition has no assistant yet, but a project's documents and every value's source work there too, so someone reviewing a model in the browser can follow each number back. The paperclip in the assistant panel offers **Point to a document…**, and a document of any of these kinds dropped on the panel is linked the same way. In Chrome and Edge the browser keeps a link to the file for this site, never a copy, and the project opened again in that browser finds it. Some visits the browser asks again before it lets the file be read: the document then shows **Allow reading**, and pressing it asks. In other browsers a document is read for that visit only and nothing of it is kept; the panel says so, and the documents are chosen again next time. Pressing a value's source opens the document in the viewer over the page, at its page with the quote marked; **Open in a new tab** shows it in the browser's own viewer. A changed or missing document gets the same notice, **Check again** and **Locate…** as on the desktop. Folders, Share with documents and the text kept in the temporary folder are the desktop's.

## What the assistant leaves to the app

Some things are yours to change in the app, and the assistant does not change them yet: a node's or a relationship's description, a relationship's colour, a parameter's live range, fitting a model to data, how a run is shared across your computer's cores, the live twin's connection and the like. Ask for one and the assistant says so, and where you change it, for example "A node's description — The node's card › Details › Description", in your language and in the app's own words, so the place it names is the one you see. When a request also asks for something the assistant can do, the proposal does that part and lists the rest under **Done in the app**. Konjugate works in SI units, so a request for another unit system is answered the same way.

## Writing a program's body in C++

There is one exception to a program's source not being sent, and you start it. In the code editor, while writing the C++ version of a Python program ([Write it in C++](programs.md#write-it-in-c)), **Ask the assistant to write the body** brings the project window forward with the assistant's panel open and a request written in its prompt ("Write the body of the C++ version of Heater's Python program…"), which you may change; nothing is sent until you send it. A note above the prompt says what goes with it: while it shows, each request also carries, in the model summary's `writeInCpp`, that one program's id, its name, its Python source and the C++ draft as it was in the editor when you asked, and nothing of any other program. Remove the note (its ×) and the requests are ordinary again. The answer is a proposal with one change, "Write the C++ program of "Heater" into the code editor (the model is not changed)", which is reviewed like any proposal; a proposal that changes the model as well, writes another program or gives anything but C++ is refused, and the model is asked to fix it as usual. **Apply** puts the C++ program in the editor's draft, not in the model, and the note goes; run **Test** there, which compares every output with the Python program's, and **Use the C++ program** when it agrees. If the editor was closed meanwhile, Apply says so and nothing changes. A project marked confidential asks before this request goes to a hosted provider, as for any request.

## Another proposal

If you don't like a proposal, choose **Regenerate…** beside **Discard proposal**. You can say what should be different ("use five cells, not ten") or leave it empty, then choose **Regenerate**. Konjugate sends the same request again, with the proposals you didn't take and your note, and asks for a different approach. A local model is asked to vary its answer for that request, since it otherwise gives the same answer every time. The new proposal is checked like any other, and if the checks find problems, the model gets one round to fix them.

Each answer is another version of the same turn, not a new turn. The arrows beside the proposal's summary (‹ 2 of 3 ›) move between versions, and **Apply proposal** applies the one on screen. That version is also what the model is told about the turn later. Every version is kept in the history, and the exported conversation lists them with the note each was asked with and which one was applied. Each regenerate is a request to the model, so it costs what a request costs; the line under the turn adds them up.

If you have more than one model set up, **Try with** under the note picks which one gives the other answer, so you can ask, say, a hosted model when the local one's proposal falls short. The panel's own model stays as it was. When a turn's versions came from different models, each version says which model gave it, under the summary and in the line under the turn, and the export lists it too.

To ask again for an earlier request, not the last one, choose **Regenerate…** under that turn (under **More** when the turn has many actions). Say what should be different, or leave it empty, and choose where: **In this window** or **In a new window**. Konjugate forks the conversation from the turn before it, puts the model back as it was then (one undoable step, asked first), and asks again there. The fork's turn keeps the earlier answers as its first versions, so you can still go back to them. The original conversation is left as it was.

A turn with many actions shows the two most used ones and puts the rest under **More**.

## The same request again

If you send exactly the same request about the same, unchanged model, after the same turns, to the same model, Konjugate shows the answer it got before and sends nothing, so it costs nothing. The line under the turn says when that answer was given. If you want a new answer, choose **Ask the model instead**. An answer you discarded is never reused.

## While the assistant works

The panel shows what is happening as the assistant's turn in the conversation, under the request you sent: waiting for the model, whether it is thinking or writing the proposal, checking the proposal, with how long it has been going, and, when a proposal was rejected, that the model was asked to fix it and why. **What the model is doing** opens the model's reasoning, where the provider shares it, and the proposal text as it is written. **Cancel** stops the request at any time.

A model's timeout counts silence: the request is stopped only when nothing has arrived from the model for that many seconds, so a slow model that keeps writing is not cut off, and a repair attempt starts a fresh clock. A request is also stopped after 20 minutes in total. If a model needs a long time to load or to start answering, raise the timeout in its configuration.

## Reviewing a proposal

Review the assistant's assumptions as engineering decisions, not merely explanatory text. Inspect referenced nodes and edges where available. Pay particular attention to:

- units and initial values;
- source and target directionality;
- state-variable ownership;
- parameter modes and values;
- equation signs, symbols and output states;
- inferred geometry or appearance;
- deletions and their cascading effects.

Applying a proposal does not imply that the resulting model is physically complete or suitable for a particular engineering decision. The user remains responsible for model formulation, numerical settings and interpretation.

## Troubleshooting

### The API key can't be read

A saved key is encrypted by the operating system, and reading it needs its permission. If that is refused, Konjugate says it could not read the configuration's API key, and how to get it back:

* **macOS:** the Keychain asked whether Konjugate may use "konjugate Safe Storage", and Deny was chosen. Quit and reopen Konjugate, and choose **Allow** (or **Always Allow**) when macOS asks again. A choice made earlier can be changed in the Keychain Access app, on that item's Access Control tab.
* **Linux:** the keyring is locked. Unlock it, or sign in to the desktop session again, then quit and reopen Konjugate.
* **Anywhere:** enter the key again in the configuration and save it.

Only configurations that use a key ask for it. An Ollama configuration never does.

### Ollama is not reachable

Confirm that Ollama is installed and running, then test `http://127.0.0.1:11434`. If another endpoint is configured, verify its address and transport security.

### The request timed out

The model sent nothing for the configuration's timeout. Increase the timeout or choose a faster model. Local models may take longer on their first request while loading into memory.

### The proposal could not be repaired

The model was given the problems and asked to fix them, and its second proposal had problems too; they are listed under **Problems to fix**. Try a more capable model or divide the request into smaller changes. State units, values, intended node roles and connection direction explicitly.

### A hosted provider rejects the request

Check the API key, endpoint, model identifier, provider account access and quota. Use model discovery when the provider supports it.

### The desired model is not listed

Select **Custom model ID…** and enter the provider's model identifier manually.
