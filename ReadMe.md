<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->

**English** · [Deutsch](readme/ReadMe.de.md) · [Español](readme/ReadMe.es.md) · [Français](readme/ReadMe.fr.md) · [Italiano](readme/ReadMe.it.md) · [日本語](readme/ReadMe.ja.md) · [한국어](readme/ReadMe.ko.md) · [Português (Brasil)](readme/ReadMe.pt-BR.md) · [简体中文](readme/ReadMe.zh-Hans.md)

# Konjugate

**Simulate dynamical systems as graphs: each relationship an equation you write in LaTeX, the whole system solved by a native C++ engine.**

Draw a system as components connected by relationships, write each one's equations, and run it. The same model can be steered while it runs, fitted to measured data, kept in step with a real system as a digital twin, or exported as C++, Python or an FMU. Free and open source, for macOS, Windows, Linux and the browser.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=Download&style=for-the-badge&color=0f9d8a" alt="Download the latest release"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Try%20in%20browser-2a78d6?style=for-the-badge" alt="Try Konjugate in your browser"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Join the Konjugate community on WhatsApp"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="OpenSSF Best Practices badge"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="Listed on the FMI tools page: FMI 2.0 and 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="assets/ForReadme/konjugateTour.png">
	<img src="assets/ForReadme/konjugateTour.webp" alt="A tour of Konjugate in real footage: a climate tipping network drawn as a graph, one relationship's equation in LaTeX, its run plotted, a setpoint changed mid-run, a run forked and compared, two parameters fitted to measured data, structure proposed from a CSV, and the export to C++, Python or an FMU" width="880">
</picture>
</p>

## How it works

A dynamic system is usually written as one large function, $\dot{x} = f(x, u, t)$, of every state $x$, input $u$ and time $t$. As a system grows, $f$ becomes a tangle of coupled terms that is hard to read, change or extend.

Konjugate builds $f$ from small pieces instead. Each node $i$ holds some states $x_i$, and its rate of change is the sum of what its relationships bring in plus what happens locally:

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

where $f_{ij}$ is the interaction from node $j$ to node $i$, such as convective heat transfer from a battery to the air around it, and $s_i$ is a source, sink or local process, such as electrical heating or an applied input.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/ForReadme/graphRepresentation-dark.svg">
	<img src="assets/ForReadme/graphRepresentation-light.svg" alt="Five nodes joined by directed interactions: an arrow from node j to node i carries f_ij, and each node has a local term s_i" width="800">
</picture>
</p>

Any term can depend on time and be piecewise, so a heater that only runs during working hours is written directly in its equation:

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

which heats with power $P$ from 08:00 to 18:00 on the first day ($t$ in seconds). Because every piece is local, a model is assembled from reusable components rather than rewritten as a whole, and the same project runs unchanged in the app, in the browser, from the command line or as exported code.

**What it is for.** Lumped-parameter dynamical systems: ordinary differential equations, stiff or not, and conditions that hold at every instant, such as Kirchhoff's laws or a rigid rod (differential-algebraic, reduced up to index 3), with values set from other states and switches located as events, from thermal networks, circuits and mechanisms to controllers, populations, grids and markets. Explicit, adaptive, stiff (Rosenbrock), multistep (BDF) and symplectic methods are built in; [Choosing a method](docs/choosingAMethod.md) says which suits what. **What it is not for:** spatial fields (PDEs, finite elements, CFD).

## Accuracy and speed

**671 of 671 accuracy checks pass, 254 of them on problems we did not write:** 123 used exactly as published (Modelica Standard Library reference results, the FMI Reference FMUs, two problems from a published test set), 131 classic equations from the literature, and 417 of our own models checked against independent tools.

**Speed at matched accuracy:** the fastest solve whose error is at most 1e-6, the same equations, tolerances and output samples in each tool, with the method that achieved it. Lower is better; ★ marks the fastest in each row.

| Problem | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Robertson's kinetics**<br><sub>Three chemical species with rate constants from 0.04 to 3·10⁷, a classic stiff test</sub> | ★&nbsp;**0.63&nbsp;ms**<br><sub>Rodas4</sub> | 1.15&nbsp;ms<br><sub>Rodas5P</sub> | 1.19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Buck converter**<br><sub>A switched power converter over 156 switching periods</sub> | ★&nbsp;**5.43&nbsp;ms**<br><sub>Rodas4</sub> | 46.2&nbsp;ms<br><sub>Rodas4</sub> | 6.31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>A relaxation oscillator, stiff</sub> | 1.80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1.41&nbsp;ms**<br><sub>Rodas5P</sub> | 4.52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Lorenz system**<br><sub>Chaotic, its first 10 s, with adaptive explicit methods</sub> | ★&nbsp;**0.49&nbsp;ms**<br><sub>Tsit5</sub> | 0.56&nbsp;ms<br><sub>Tsit5</sub> | 1.77&nbsp;ms<br><sub>Tsit5</sub> |
| **Thermal grid, 1,024 nodes**<br><sub>Heat conduction on a 32 × 32 grid of thermal masses, stiff</sub> | ★&nbsp;**12.0&nbsp;ms**<br><sub>Rodas5P</sub> | 15.2&nbsp;ms<br><sub>Rodas5P</sub> | 13.9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>One MacBook Air (M1), Konjugate 3.1.4 against Julia's DifferentialEquations.jl and OpenModelica 1.28. 5 of the report's rows: the full comparison, Konjugate's exported C++ included, has 11 problems at 8 tolerances, and shows where Konjugate trails most (the Modelica Standard Library's Cauer low-pass filter with its nodes' rates algebraic, 31.7 ms with Rodas5P against Julia's 1.12 ms). In the buck converter every tool is given only the equations, and Konjugate and OpenModelica find the switches from them; told the exact switching instants, Julia takes 1.7 ms. Each cell is that tool's fastest stiff method (adaptive explicit for the Lorenz system): Konjugate and Julia both offer Rodas4 and Rodas5P, OpenModelica Radau IIA and ESDIRK. Method for method, Konjugate's Rodas4 solves Robertson's kinetics in 0.63 ms against Julia's 2.22 ms, and its Rodas5P in 0.76 ms against Julia's 1.15 ms.</sub>

Every number, plot and the raw data are in the [benchmark report](https://web.konjugate.com/benchmarks/); how it was measured, and where it stops, is in [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) The suite itself is in [benchmarks/](benchmarks/README.md).

## Papers, rebuilt

Published results, rebuilt as Konjugate graphs from the papers' own equations and constants. Each one ships with the app as an example, opens in your browser with one click, and has a write-up comparing it with the paper.

| Paper | What you will see | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 cars on a ring road: a traffic jam forms with no bottleneck, and one automated car dissolves it | [Run it](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Write-up](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut and Timme (2012) | Braess's paradox in a power grid: one more line, and it falls apart | [Run it](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Write-up](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Climate tipping elements pulling on each other: if Greenland tips, does the Amazon follow? | [Run it](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Write-up](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | The quadruple-tank process: turn two valves and the controller gives up | [Run it](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Write-up](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| After Sakov and Oke (2008) | An ensemble Kalman filter keeping up with chaotic Lorenz-96 | [Run it](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Write-up](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | A quarter car split into two co-simulated parts gains energy no part of it holds | [Run it](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Write-up](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## Why not a script?

A model in SciPy or Julia is a function. A Konjugate model is a graph you can read, change and question while it runs:

- **It stays readable as it grows.** Each equation sits on the relationship it describes, and the graph shows what affects what.
- **It can be steered.** Change parameters while it runs, fork a run at any moment and compare the branches.
- **It meets data.** Fit parameters to measurements, let causal inference propose structure from a CSV, or keep the model in step with a live system as a digital twin.
- **It runs everywhere unchanged:** in the app, in the browser, from the command line and as exported code.

When you do want a script, export one: standalone C++ or Python with the engine's own integrators. Projects are an [openly documented format](docs/projectSchema.md), FMUs go both ways, and Konjugate is MPL 2.0, so a model never depends on Konjugate to stay usable.

## What you can do with it

- **Model a system as a graph.** Nodes hold states, relationships carry the equations between them, written in ordinary LaTeX. Group repeated structure into subsystems and relationship groups, and reuse it.
- **Run it and steer it.** Watch a run as it happens, change a parameter mid-run, fork a scenario from any point, and replay the result. Larger models are partitioned and run in parallel.
- **Build digital twins.** Connect a running model to live measurements from a data log, an MQTT broker, an OPC UA server or a script, keep it in step with the real system, refit it as it drifts, and forecast ahead. See [Connecting a data source](docs/connectingADataSource.md).
- **Start from data.** Import a CSV of time series and Konjugate proposes which variables drive which, in what direction and with what equation, for you to review before anything is added. See [Causal inference](docs/causalInference.md).
- **Describe it in words.** The Model Assistant turns a plain-language request into model changes you can review and undo, with local or hosted models. See [the Model Assistant guide](docs/aiAssistantGuide.md).
- **Take it elsewhere.** Export standalone C++ or Python, or an FMI 2.0 or 3.0 FMU for Co-Simulation or Model Exchange, import FMUs of either kind, open and export systems of FMUs as SSP 1.0 or 2.0, or run projects headlessly from the command line. See [Code export](docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="assets/ForReadme/youtubeVideoThumbnail.png" alt="Watch the Konjugate introduction video on YouTube" width="560"></a>
<br>
New here? Watch the introduction, then follow the <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">On-Ramp series</a> from Episode 1.
</p>

## Get Konjugate

Konjugate runs on macOS, Windows and Linux. It is in public beta: used for real work, but the engine, file schema and interface still change between releases. To look around first, **[try it in your browser](https://web.konjugate.com/)** with nothing to install; the browser edition runs models in batch and leaves out C++ providers, FMUs, add-ons and the Model Assistant.

### macOS

Install with [Homebrew](https://brew.sh), which checks the download against its published checksum and opens without a warning:

```bash
brew install --cask zenineasa/konjugate/konjugate
```

Or download the DMG for Apple silicon or Intel from the [latest release](https://github.com/zenineasa/Konjugate/releases/latest).

### Windows

Install from the [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj), which is signed by Microsoft, shows no warning and keeps Konjugate up to date.

Or download the installer from the [latest release](https://github.com/zenineasa/Konjugate/releases/latest). If SmartScreen then shows "Windows protected your PC", click **More info**, then **Run anyway**.

### Linux

On **Debian 12, Ubuntu 22.04 or newer**, add Konjugate's apt repository, then install and update it like any other package:

```bash
repo=https://github.com/zenineasa/Konjugate/releases/latest/download
key=/etc/apt/keyrings/konjugate.gpg

# Add the Konjugate archive signing key
sudo install -d -m 0755 /etc/apt/keyrings
sudo wget -nv -O "$key" "$repo/konjugate-archive-keyring.gpg"

# Add the Konjugate APT repository
sudo tee /etc/apt/sources.list.d/konjugate.sources > /dev/null <<EOF
Types: deb
URIs: $repo/
Suites: ./
Signed-By: $key
EOF

# Install Konjugate
sudo apt update
sudo apt install konjugate
```

On **any distribution from 2022 or newer** (glibc 2.35, as in Ubuntu 22.04, Debian 12 or Fedora 36), run the AppImage, with nothing to install:

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

Or download the AppImage for your machine from the [latest release](https://github.com/zenineasa/Konjugate/releases/latest) yourself, then run the last two commands.

## Build on Konjugate

Konjugate is meant to be extended. Each of these has its own guide:

- **Add-ons** (`.kja`) open their own windows on a project and its results: visualizers, dashboards, tools. Start with [Add-on development](docs/addonDevelopment.md) and the [Hello World add-on](docs/helloWorldAddon.md).
- **Plugins** (`.kjp`) add relationship providers written in C++ or Python and reusable component templates. See [Plugin development](docs/pluginDevelopment.md).
- **Publishing:** add-ons and plugins are found and installed from Konjugate's own Extensions Explorer, from registries anyone can host, with no central marketplace. See [the Extensions Explorer](docs/extensionsExplorer.md) and [Package registry](docs/registry.md).
- **AI agents:** let your own agent (Claude Code, Claude Desktop or another MCP client) build models, run them and fit them to your data with Konjugate's engine, then open them in the app to see them. Settings › AI agents gives the line to paste; it starts `konjugate --cli mcp` ([Command-line use](docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](docs/proposals/mcpServer.md)). In Claude Code, the plugin [Konjugate for Claude](plugins/claude/konjugate/README.md) sets this up in one step: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Scripting and automation:** run or validate a project headlessly with `konjugate --cli` ([Command-line use](docs/engineCli.md#getting-a-portable-result-konjugate---cli)), feed a running twin readings from your own program ([Connecting a data source](docs/connectingADataSource.md)), or read and write projects directly ([Project schema](docs/projectSchema.md), [KJT format](docs/kjtFormat.md)).

Published extensions you can install today:

| Extension | What it does |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Ports, warehouses, and road and rail lanes conserving containers and trucks as stocks and flows, plus a tool that turns any region's OpenStreetMap data into a runnable network model. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Quantitative finance and systemic risk: interbank contagion stress tests and market-dynamics causal transmission. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Draw a robot from solids and joints in 3D and build it into the canvas, each solid a node and each joint an edge with its own equations. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | A Three.js 6-DOF pose visualizer for results, with timeline-synced playback. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Time-series, scatter and distribution plots for exploring and comparing results, with CSV export. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | The smallest possible add-on, as a starting point for writing your own. |

## Build from source

You need Node.js 24.19 or newer, CMake 3.20 or newer, Git and a C++20 toolchain (Xcode Command Line Tools on macOS, Visual Studio 2022 with **Desktop development with C++** on Windows, `build-essential` on Debian and Ubuntu). Then:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` builds an installer for your platform into `out/release/`, and `npm test` runs the unit tests. [Development setup](docs/developmentSetup.md) covers each platform in detail, the test suites, the browser edition's toolchain and release builds, and [the documentation index](docs/index.md) lists the rest.

## Citing Konjugate

If Konjugate is part of your research, please cite it. [CITATION.cff](CITATION.cff) holds the details, and GitHub's **Cite this repository** button turns them into APA or BibTeX:

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Community and contributing

Questions, ideas and models are welcome in the [WhatsApp community](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ). Report bugs and ask for features in [GitHub issues](https://github.com/zenineasa/Konjugate/issues), and report a security vulnerability privately as [SECURITY.md](SECURITY.md) describes. To contribute code, read [CONTRIBUTING.md](CONTRIBUTING.md): pull requests ask you to sign a short copyright assignment agreement in the pull request itself.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="assets/ForReadme/downloads-dark.svg">
	<img src="assets/ForReadme/downloads-light.svg" alt="Konjugate installer downloads, split by platform and totalled release by release" width="800">
</picture>
</p>

## License

Konjugate is licensed under the [Mozilla Public License 2.0](LICENSE). The bundled example projects in `examples/` and their guides are released under the [Zero-Clause BSD license](examples/LICENSE), so you may use, change and share them for any purpose.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
