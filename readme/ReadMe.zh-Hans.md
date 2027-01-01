<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/zh-Hans.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · **简体中文**

<sub>未审校</sub> 由智能体翻译，尚未经人工审校

# Konjugate

**把动态系统当作图来仿真：每个关系都是一条用 LaTeX 写的方程，整个系统由原生 C++ 引擎求解。**

把系统画成由关系连接的组件，写下每个关系的方程，然后运行。同一个模型可以在运行时操控、用测量数据拟合、作为数字孪生与真实系统保持同步，也可以导出为 C++、Python 或 FMU。免费且开源，支持 macOS、Windows、Linux 和浏览器。

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=%E4%B8%8B%E8%BD%BD&style=for-the-badge&color=0f9d8a" alt="下载最新版本"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/%E5%9C%A8%E6%B5%8F%E8%A7%88%E5%99%A8%E4%B8%AD%E8%AF%95%E7%94%A8-2a78d6?style=for-the-badge" alt="在浏览器中试用 Konjugate"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="加入 WhatsApp 上的 Konjugate 社区"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="OpenSSF 最佳实践徽章"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="列于 FMI 工具列表：FMI 2.0 和 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.zh-Hans.png">
	<img src="../assets/ForReadme/konjugateTour.zh-Hans.webp" alt="用真实画面导览 Konjugate：画成图的气候临界要素网络、用 LaTeX 写的一个关系的方程、它的运行曲线、运行中途更改的设定值、分叉并对比的运行、用测量数据拟合的两个参数、从 CSV 提出的结构，以及导出为 C++、Python 或 FMU" width="880">
</picture>
</p>

## 工作原理

动态系统通常写成一个关于所有状态 $x$、输入 $u$ 和时间 $t$ 的大函数 $\dot{x} = f(x, u, t)$。随着系统变大，$f$ 会变成一团相互耦合的项，难以阅读、修改或扩展。

Konjugate 则用小块来构建 $f$。每个节点 $i$ 持有若干状态 $x_i$，它的变化率等于它的各个关系带来的量之和，加上本地发生的过程：

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

其中 $f_{ij}$ 是节点 $j$ 对节点 $i$ 的作用，例如电池向周围空气的对流换热；$s_i$ 是源、汇或本地过程，例如电加热或施加的输入。

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="由有向作用连接的五个节点：从节点 j 指向节点 i 的箭头携带 f_ij，每个节点都有一个本地项 s_i" width="800">
</picture>
</p>

任何项都可以依赖时间并分段定义，因此一个只在工作时间运行的加热器可以直接写进它的方程：

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

它在第一天 08:00 到 18:00 以功率 $P$ 加热（$t$ 以秒计）。因为每一块都是本地的，模型由可复用的组件拼装而成，而不必整体重写；同一个项目可以不加修改地在应用中、浏览器中、命令行中或作为导出的代码运行。

**适用范围。** 集总参数动态系统：刚性或非刚性的常微分方程，以及在每一时刻都成立的条件，例如基尔霍夫定律或刚性杆（微分代数方程，最高约简到指标 3），可以有由其他状态设定的值和作为事件定位的切换，从热网络、电路和机构到控制器、种群、电网和市场。内置显式、自适应、刚性（Rosenbrock）、多步（BDF）和辛方法；[Choosing a method](../docs/choosingAMethod.md) 说明哪种适合什么。**不适用的范围：** 空间场（偏微分方程、有限元、CFD）。

## 精度与速度

**671 项精度检查全部通过，其中 254 项针对的并非我们自己编写的问题：** 123 项完全按发表的原样使用（Modelica Standard Library 的参考结果、FMI Reference FMUs、已发表测试集中的两个问题），131 项是文献中的经典方程，417 项是我们自己的模型，与独立工具进行了核对。

**相同精度下的速度：** 误差不超过 1e-6 的最快求解，各工具使用相同的方程、容差和输出采样，并给出达到该结果的方法。越低越好；★ 标出每行最快者。

| 问题 | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Robertson 动力学**<br><sub>三种化学物质，速率常数从 0.04 到 3·10⁷，经典的刚性测试</sub> | ★&nbsp;**0.63&nbsp;ms**<br><sub>Rodas4</sub> | 1.15&nbsp;ms<br><sub>Rodas5P</sub> | 1.19&nbsp;ms<br><sub>Radau IIA</sub> |
| **降压变换器**<br><sub>经历 156 个开关周期的开关电源变换器</sub> | ★&nbsp;**5.43&nbsp;ms**<br><sub>Rodas4</sub> | 46.2&nbsp;ms<br><sub>Rodas4</sub> | 6.31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol，μ = 1000**<br><sub>张弛振荡器，刚性</sub> | 1.80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1.41&nbsp;ms**<br><sub>Rodas5P</sub> | 4.52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Lorenz 系统**<br><sub>混沌，前 10 秒，使用自适应显式方法</sub> | ★&nbsp;**0.49&nbsp;ms**<br><sub>Tsit5</sub> | 0.56&nbsp;ms<br><sub>Tsit5</sub> | 1.77&nbsp;ms<br><sub>Tsit5</sub> |
| **热网格，1,024 个节点**<br><sub>32 × 32 热质量网格上的热传导，刚性</sub> | ★&nbsp;**12.0&nbsp;ms**<br><sub>Rodas5P</sub> | 15.2&nbsp;ms<br><sub>Rodas5P</sub> | 13.9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>一台 MacBook Air（M1），Konjugate 3.1.4 对比 Julia 的 DifferentialEquations.jl 和 OpenModelica 1.28。这是报告中的 5 行：完整比较还包括 Konjugate 导出的 C++，共 11 个问题、8 种容差，并展示了 Konjugate 落后最多之处（Modelica Standard Library 的 Cauer 低通滤波器，其节点变化率为代数量，Rodas5P 用时 31.7 ms，Julia 为 1.12 ms）。在降压变换器中，每个工具都只得到方程，Konjugate 和 OpenModelica 从中找出切换；若告知精确的切换时刻，Julia 用时 1.7 ms。每个单元格是该工具最快的刚性方法（Lorenz 系统为自适应显式方法）：Konjugate 和 Julia 都提供 Rodas4 和 Rodas5P，OpenModelica 提供 Radau IIA 和 ESDIRK。按方法对比，Konjugate 的 Rodas4 求解 Robertson 动力学用时 0.63 ms，Julia 为 2.22 ms；Rodas5P 为 0.76 ms，Julia 为 1.15 ms。</sub>

所有数字、图表和原始数据都在[基准测试报告](https://web.konjugate.com/benchmarks/)中；如何测量、结论适用到哪里，见 [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) 测试套件本身在 [benchmarks/](../benchmarks/README.md)。

## 重建论文

已发表的结果，按论文自己的方程和常数重建为 Konjugate 图。每一个都作为示例随应用提供，一键即可在浏览器中打开，并附有与论文对比的文章。

| 论文 | 你会看到 | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 环形道路上的 22 辆车：没有瓶颈也会形成拥堵，一辆自动驾驶车让它消散 | [运行](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [文章](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut and Timme (2012) | 电网中的布雷斯悖论：多加一条线路，电网就崩溃了 | [运行](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [文章](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | 相互牵引的气候临界要素：如果格陵兰越过临界点，亚马孙会跟着倒下吗？ | [运行](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [文章](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | 四水箱过程：拧动两个阀门，控制器就失效了 | [运行](https://web.konjugate.com/open?example=papers/quadrupleTank) · [文章](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| 参照 Sakov and Oke (2008) | 一个跟上混沌 Lorenz-96 的集合卡尔曼滤波器 | [运行](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [文章](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | 拆成两个联合仿真部分的四分之一车辆，获得了任何部分都不具有的能量 | [运行](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [文章](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## 为什么不用脚本？

SciPy 或 Julia 中的模型是一个函数。Konjugate 的模型是一张图，你可以在它运行时阅读、修改和追问它：

- **规模变大仍然可读。** 每条方程都放在它所描述的关系上，图显示了什么影响什么。
- **可以操控。** 在运行时更改参数，在任意时刻让运行分叉，并对比各个分支。
- **与数据相遇。** 用测量数据拟合参数，让因果推断从 CSV 中提出结构，或者把模型作为数字孪生与运行中的系统保持同步。
- **在哪里都能原样运行：** 在应用中、浏览器中、命令行中，以及作为导出的代码。

如果你确实想要脚本，就导出一个：使用引擎自带积分器的独立 C++ 或 Python。项目采用[公开文档化的格式](../docs/projectSchema.md)，FMU 可以双向使用，而且 Konjugate 采用 MPL 2.0 许可，所以模型永远不必依赖 Konjugate 才能继续使用。

## 你可以用它做什么

- **把系统建模为图。** 节点持有状态，关系携带它们之间的方程，用普通的 LaTeX 书写。把重复的结构归入子系统和关系组，并复用它们。
- **运行并操控。** 在运行发生时观察它，在运行中途更改参数，从任意时刻分叉出一个场景，并回放结果。较大的模型会被划分并行运行。
- **构建数字孪生。** 把运行中的模型连接到来自数据日志、MQTT 代理、OPC UA 服务器或脚本的实时测量，让它与真实系统保持同步，在它漂移时重新拟合，并向前预测。参见 [Connecting a data source](../docs/connectingADataSource.md)。
- **从数据出发。** 导入时间序列 CSV，Konjugate 会提出哪些变量驱动哪些变量、方向如何、用什么方程，在添加任何内容之前由你审查。参见 [Causal inference](../docs/causalInference.md)。
- **用文字描述。** 模型助手把日常语言的请求变成你可以审查和撤销的模型修改，可使用本地或托管的模型。参见[模型助手指南](../docs/aiAssistantGuide.md)。
- **带到别处。** 导出独立的 C++ 或 Python，或 FMI 2.0 或 3.0 的 Co-Simulation 或 Model Exchange FMU，导入这两种 FMU，以 SSP 1.0 或 2.0 打开和导出由 FMU 组成的系统，或在命令行中无界面运行项目。参见 [Code export](../docs/codeExport.md)。

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="在 YouTube 上观看 Konjugate 介绍视频" width="560"></a>
<br>
初来乍到？先看介绍，然后从第 1 集开始跟着 <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">On-Ramp 系列</a>学习。
</p>

## 获取 Konjugate

Konjugate 可在 macOS、Windows 和 Linux 上运行。它处于公开测试阶段：已用于实际工作，但引擎、文件结构和界面在版本之间仍会变化。想先看看，可以**[在浏览器中试用](https://web.konjugate.com/)**，无需安装任何东西；浏览器版以批处理方式运行模型，不包含 C++ 提供程序、FMU、附加模块和模型助手。

### macOS

用 [Homebrew](https://brew.sh) 安装，它会用公布的校验和核对下载，打开时没有警告：

```bash
brew install --cask zenineasa/konjugate/konjugate
```

也可以从[最新版本](https://github.com/zenineasa/Konjugate/releases/latest)下载适用于 Apple 芯片或 Intel 的 DMG。

### Windows

从 [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj) 安装：由 Microsoft 签名，没有警告，并会让 Konjugate 保持最新。

也可以从[最新版本](https://github.com/zenineasa/Konjugate/releases/latest)下载安装程序。如果 SmartScreen 显示“Windows 已保护你的电脑”，请点击 **更多信息**，然后点击 **仍要运行**。

### Linux

在 **Debian 12、Ubuntu 22.04 或更新版本** 上，添加 Konjugate 的 apt 软件源，然后像其他软件包一样安装和更新：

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

在 **2022 年及以后的任何发行版** 上（glibc 2.35，如 Ubuntu 22.04、Debian 12 或 Fedora 36），运行 AppImage，无需安装：

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

也可以自己从[最新版本](https://github.com/zenineasa/Konjugate/releases/latest)下载适合你机器的 AppImage，然后运行最后两条命令。

## 基于 Konjugate 构建

Konjugate 生来就是为了扩展。以下每一种都有自己的指南：

- **附加模块**（`.kja`）在项目及其结果上打开自己的窗口：可视化工具、仪表板、各类工具。从 [Add-on development](../docs/addonDevelopment.md) 和 [Hello World add-on](../docs/helloWorldAddon.md) 开始。
- **插件**（`.kjp`）添加用 C++ 或 Python 编写的关系提供程序和可复用的组件模板。参见 [Plugin development](../docs/pluginDevelopment.md)。
- **发布：** 附加模块和插件通过 Konjugate 自带的 Extensions Explorer 查找和安装，来源是任何人都可以托管的注册表，没有中央市场。参见 [Extensions Explorer](../docs/extensionsExplorer.md) 和 [Package registry](../docs/registry.md)。
- **AI 智能体：** 让你自己的智能体（Claude Code、Claude Desktop 或其他 MCP 客户端）用 Konjugate 的引擎构建模型、运行模型并按你的数据拟合，然后在应用中打开查看。设置 › AI agents 给出要粘贴的那一行，它会启动 `konjugate --cli mcp`（[Command-line use](../docs/engineCli.md#konjugates-mcp-server)、[Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)）。在 Claude Code 中，插件 [Konjugate for Claude](../plugins/claude/konjugate/README.md) 一步就能设置好：`/plugin install konjugate --marketplace zenineasa/Konjugate`。
- **脚本与自动化：** 用 `konjugate --cli` 无界面地运行或验证项目（[Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)），从你自己的程序向运行中的孪生体输送读数（[Connecting a data source](../docs/connectingADataSource.md)），或直接读写项目（[Project schema](../docs/projectSchema.md)、[KJT format](../docs/kjtFormat.md)）。

现在就可以安装的已发布扩展：

| 扩展 | 功能 |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | 港口、仓库以及公路和铁路线路，把集装箱和卡车作为存量和流量守恒，另有一个工具可把任何地区的 OpenStreetMap 数据变成可运行的网络模型。 |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | 量化金融与系统性风险：银行间传染压力测试和市场动态的因果传导。 |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | 用实体和关节在 3D 中画出机器人并放入画布，每个实体是一个节点，每个关节是一条带有自己方程的边。 |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | 基于 Three.js 的结果 6 自由度位姿可视化工具，播放与时间轴同步。 |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | 用于探索和比较结果的时间序列图、散点图和分布图，支持导出 CSV。 |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | 尽可能小的附加模块，作为编写你自己的附加模块的起点。 |

## 从源代码构建

你需要 Node.js 24.19 或更新版本、CMake 3.20 或更新版本、Git 以及 C++20 工具链（macOS 上为 Xcode Command Line Tools，Windows 上为带有 **Desktop development with C++** 的 Visual Studio 2022，Debian 和 Ubuntu 上为 `build-essential`）。然后：

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` 会在 `out/release/` 中为你的平台生成安装程序，`npm test` 运行单元测试。[Development setup](../docs/developmentSetup.md) 详细介绍了各个平台、测试套件、浏览器版的工具链和发布构建，[文档索引](../docs/index.md)列出了其余内容。

## 引用 Konjugate

如果 Konjugate 是你研究的一部分，请引用它。[CITATION.cff](../CITATION.cff) 中有详细信息，GitHub 的 **Cite this repository** 按钮可将其转换为 APA 或 BibTeX：

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## 社区与贡献

欢迎在 [WhatsApp 社区](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ)提问、分享想法和模型。请在 [GitHub issues](https://github.com/zenineasa/Konjugate/issues) 中报告缺陷和提出功能建议，并按 [SECURITY.md](../SECURITY.md) 所述私下报告安全漏洞。如需贡献代码，请阅读 [CONTRIBUTING.md](../CONTRIBUTING.md)：拉取请求会请你在拉取请求中签署一份简短的版权转让协议。

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Konjugate 安装程序的下载量，按平台划分，并逐个版本累计" width="800">
</picture>
</p>

## 许可证

Konjugate 采用 [Mozilla Public License 2.0](../LICENSE) 许可。`examples/` 中附带的示例项目及其指南以 [Zero-Clause BSD license](../examples/LICENSE) 发布，因此你可以出于任何目的使用、修改和分享它们。

Copyright © 2026-2027 Zenin Easa Panthakkalakath
