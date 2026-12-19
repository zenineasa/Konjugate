---
type: Questionnaire
title: Simplified Chinese glossary questionnaire
description: Konjugate's core terms for a Chinese-speaking engineer to choose their Simplified Chinese words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Chinese, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, chinese]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplified Chinese glossary questionnaire

**中文说明：** Konjugate 是一款用于动态系统建模与仿真的软件。在把它翻译成简体中文之前，我们希望先为 77 个专业术语确定合适的中文用词。每个术语都列出了它的含义、在软件中出现的位置、两到三个候选译法及其依据（同类工程软件、标准和教材中的说法），以及我们的推荐。请在 **Your choice** 一栏填写您作为工程师认为最自然的用词，也可以是候选之外的词；在 **Note** 一栏写下任何可能有帮助的说明。如果同意推荐，只需填写“ok”即可。

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Chinese text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a Chinese speaker looks over the app afterwards.

Conventions already chosen, which you may question too: mainland Simplified Chinese terms (项目, 文件, 设置); sentences that avoid a pronoun where they can, and 您 where one is needed, as MathWorks' Chinese documentation does; Chinese quotation marks (“…”, ‘…’ inside) and full-width punctuation (，。：) in sentences, with half-width digits and units and a space neither added nor removed around Latin words beyond what reads naturally; English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [OM] | OpenModelica's editor OMEdit, its Simplified Chinese interface translation `OMEdit_zh_CN.ts` ([GitHub](https://github.com/OpenModelica/OpenModelica/blob/master/OMEdit/OMEditLIB/Resources/nls/OMEdit_zh_CN.ts)); about two thirds of its messages are translated, and those cited here are among them unless marked *unfinished* (not yet reviewed). |
| [MW] | MathWorks' Chinese documentation: configuring a simulation (求解器, 定步长, 变步长, 相对容差) ([mathworks.cn](https://ww2.mathworks.cn/help/simulink/configure-simulation.html)), ports and subsystems (子系统, 输入端口) ([mathworks.cn](https://ww2.mathworks.cn/help/simulink/ports-and-subsystems.html)), solving stiff ODEs (刚性问题) ([mathworks.cn](https://ww2.mathworks.cn/help/matlab/math/solve-stiff-odes.html)), operating points in Stateflow (“保存 Stateflow 中的工作点”) ([mathworks.cn](https://ww2.mathworks.cn/help/stateflow/operating-points.html)). MathWorks' site refuses automated reading, so its wording was taken from search-engine excerpts of these pages; please correct it from your own MATLAB if it differs. |
| [NI] | NI LabVIEW documentation in Chinese: block diagram objects ([ni.com](https://www.ni.com/docs/zh-CN/bundle/labview/page/block-diagram-objects.html)), wiring objects with VI scripting ([ni.com](https://www.ni.com/docs/zh-CN/bundle/labview/page/tutorial-wiring-objects-using-vi-scripting.html)): 「程序框图上的大多数对象为节点……节点上有若干个可以连线的接线端」, 连线板. |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in Chinese tools as FMU and FMI, while [OM] translates the other two (“模型交互”, “联合仿真”, both *unfinished*). |
| [NA] | Numerical analysis course notes: 中山大学, *第七章 常微分方程的数值解法* ([sysu.edu.cn](https://lms.sysu.edu.cn/mod/resource/view.php?id=69315)); 西安交通大学, *Computational Physics* 第二章 (多步法, 隐式法, 稳定性) ([PDF](https://jpkc.xjtu.edu.cn/__local/B/51/91/59216D6520F761BC7E124A60E42_C3807AB9_8F8044.pdf)); 韩天敏, on stiff ODEs (刚性比) ([sciengine.com](https://www.sciengine.com/doi/pdfView/5396b5fbbd674717ab9a5df2b5fab6a8)). |
| [DT] | 中国电子技术标准化研究院, *数字孪生应用白皮书* (2020), as reported by 澎湃新闻 ([thepaper.cn](https://m.thepaper.cn/newsDetail_forward_10003569)); 中国信通院, *数字孪生城市白皮书* ([secrss.com](https://www.secrss.com/articles/62492)). |

Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL, Ansys and Chinese tools such as MWorks were looked for too, but their Chinese wording could not be checked from public pages, so they are not cited. If you use one of them in Chinese, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **节点**: LabVIEW's word for the objects of its block diagram (“程序框图上的大多数对象为节点” [NI]); also graph theory's word. · **模块**: Simulink's word for a block [MW]. · **单元**: general usage for a part of a model.
- **Recommended:** 节点
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **关系**: the plain translation, general usage. · **连接**: OMEdit's word for a line joining two components (“建立连接”, “连接 connect(%1, %2) 已存在” [OM]), but there it carries no equation of its own. · **耦合**: general usage for two parts acting on each other.
- **Recommended:** 关系 (连接 would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **关系组** (follows the word for relationship). · **关系分组**.
- **Recommended:** 关系组
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **状态**: [OM] (“State → 状态”). · **状态变量**: control engineering's word (general usage). · **状态量**: general usage.
- **Recommended:** 状态 (状态变量 where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **变化率**: general usage, says what it is. · **速率**: general usage, shorter. · **导数**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** 变化率
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **更新**: general usage. · **赋值**: says what happens, less common. · **递推**: difference equations' word (general usage).
- **Recommended:** 更新
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **步内收敛**: numerics' word for iterating until agreement (general usage). · **步内迭代**. · **稳定 / 调节**: control engineering's 调节时间 is about coming to rest over time, not within a step.
- **Recommended:** 收敛 (“在步内迭代至收敛”; “未收敛”)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **每步一次** · **每个步长计算一次**
- **Recommended:** 每步一次
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **源项**: the usual word in Chinese CFD and numerical heat transfer (数值传热学, general usage). · **内热源**: heat conduction's word for heat made inside, but heat only (general usage). · **自身项**.
- **Recommended:** 源项
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **参数**: [OM] (“Parameters → 参数”), [MW].
- **Recommended:** 参数
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **共享参数** · **全局参数**: the usual word in simulation tools for a project-wide value (general usage). · **项目参数**.
- **Recommended:** 共享参数 (全局 suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **实时参数** · **在线可调参数**: general usage in control (在线调参). · **运行时参数**
- **Recommended:** 实时参数
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **时间序列**: general usage for values over time. · **时间表**: the literal word, but suggests appointments. · **时变曲线**.
- **Recommended:** 时间序列
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **数据点**: general usage for a given point between which one interpolates. · **采样点 / 采样值**: signal processing's word (general usage). · **样本**: statistics' word, a different sense.
- **Recommended:** 数据点 for schedules; 测量值 for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **方程**: [OM] (“Equations → 方程”). · **公式**: general usage, looser.
- **Recommended:** 方程
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **符号** · **量的符号**: the national standard's wording for a quantity's letter (GB 3101, general usage). · **变量名**.
- **Recommended:** 符号
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **单位**: [OM] (“Unit → 单位”).
- **Recommended:** 单位
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **初始值**: general usage. · **初值**: from 初值问题, numerical analysis' word [NA]. · **初始状态**: [OM] (“设置初始状态”), but for the whole system's state.
- **Recommended:** 初始值
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **导数** (general mathematical usage). · **微分**: also used, strictly a different idea.
- **Recommended:** 导数
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **组件**: [OM] (“Component → 组件”). · **元件**: general usage for electrical and physical modelling tools. · **部件**.
- **Recommended:** 组件
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **组件库**: following [OM] (“Library → 库”, “库浏览器”). · **元件库**.
- **Recommended:** 组件库
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **子系统**: Simulink's word [MW]. · **子模型**: [OM] (“SubModel → 子模型”), for an SSP submodel.
- **Recommended:** 子系统
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **端口**: Simulink's “输入端口”, “输出端口” [MW]. · **接线端**: LabVIEW's word [NI]. · **连接器**: Modelica's `connector`, as [OM] translates it (“Connector → 连接器”), a stricter idea.
- **Recommended:** 端口
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **对外提供**: the word the app uses today ("对外提供参数"), general usage. · **公开**: what the assistant’s messages first used, shorter. · **暴露**: a literal rendering, common in programming.
- **Recommended:** 对外提供
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **解散**: the word the app uses today ("解散子系统"), general usage. · **取消组合**: general usage in drawing programs for ungrouping. · **拆分**: general usage, suggests splitting rather than undoing.
- **Recommended:** 解散
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **输入 / 输出**: [OM] (“Inputs → 输入”, “Output → 输出”), [MW].
- **Recommended:** 输入 / 输出
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **信号**: general usage in Simulink and control engineering.
- **Recommended:** 信号
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **画布**: general usage in drawing and modelling software. · **工作区**: but MATLAB's 工作区 is its variable workspace. · **组件视图**: [OM] for its model drawing (“Diagram View → 组件视图”), though Konjugate's is 3D.
- **Recommended:** 画布
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **卡片** (literal) · **编辑面板** · **属性面板**: many tools show an element's settings under “属性” (general usage).
- **Recommended:** 卡片, if it reads naturally to you; otherwise 编辑面板
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **项目**: [OM] (“Project → 项目”). · **工程**: the usual word in many Chinese engineering tools (工程文件, general usage).
- **Recommended:** 项目
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **模板**: general usage.
- **Recommended:** 模板
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **示例**: general usage in Chinese software documentation. · **范例** · **例子**
- **Recommended:** 示例
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **运行**: [OM] (“Run → 运行”). · **仿真**: [OM] (“Simulate → 仿真”, “Simulation → 仿真”), the natural noun in simulation tools. · **计算**.
- **Recommended:** 仿真 (noun); button “运行”
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **仿真设置**: [OM] (“配置仿真设置”). · **仿真配置**: [OM] (“Simulation Setup → 仿真配置”). · **运行配置**.
- **Recommended:** 仿真设置
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **步长**: [OM] (“Step Size → 步长”), [MW] (“定步长”, “变步长”). · **时间步**: general usage in numerics. · **步**: for one advance.
- **Recommended:** 时间步 for the advance, 步长 for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **子步** · **内部步** · **细分步**
- **Recommended:** 子步
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **积分方法**: numerical analysis' word (数值积分方法, general usage [NA]). · **求解器**: [OM] (“Solver → 求解器”, *unfinished*), [MW]. · **方法**: [OM] (“Method: → 方法：”).
- **Recommended:** 积分方法 (方法 in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **自适应**: general usage (自适应步长). · **变步长**: Simulink's “变步长求解器” [MW].
- **Recommended:** 自适应
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **刚性**: [MW] (“刚性问题”), [NA] (“刚性比”). · **病态**: an older word some texts use beside it [NA], broader.
- **Recommended:** 刚性
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **容差**: [MW] (“相对容差”, “绝对容差”). · **误差**: [OM] (“Tolerance: → 误差：”), which reads as the error itself. · **误差限**.
- **Recommended:** 容差 (绝对容差 / 相对容差)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **开始时间 / 结束时间**: [OM]. · **起始时间 / 终止时间**: general usage.
- **Recommended:** 开始时间 / 结束时间
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **仿真时间** · **模型时间**
- **Recommended:** 仿真时间
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **检查点**: general usage in computing for a saved state to continue from. · **快照**: general usage. · **工作点**: MathWorks' word for a saved simulation state (“保存 Stateflow 中的工作点” [MW]), though it means an operating point in control.
- **Recommended:** 检查点
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **结果**: [OM] (“Result File → 结果文件”).
- **Recommended:** 结果
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **曲线图** · **绘图**: [OM] (“New Plot Window → 新绘图窗口”), more the act than the chart. · **图表**
- **Recommended:** 曲线图
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **事件**: [OM] (“处理FMU中的事件”).
- **Recommended:** 事件
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **线性插值 / 保持至下一数据点** · **零阶保持**: control engineering's zero-order hold (general usage).
- **Recommended:** 线性插值 / 保持至下一数据点
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **模型检查 / 问题**: [OM] (“Check Model → 模型检查”). · **校验 / 验证**.
- **Recommended:** 检查; “模型有效”; each issue a “问题”
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **仿真引擎** · **计算内核** · **求解内核**
- **Recommended:** 仿真引擎
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **分区** · **划分** (for the act) · **子域**
- **Recommended:** 分区
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **程序**
- **Recommended:** 程序
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **提供程序**: Microsoft's word for a provider in Windows software (general usage). · **运行环境** · **执行环境**
- **Recommended:** 运行环境 for the idea and the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **编译器 / 解释器**: [OM] (“Compiler Arguments → 编译器参数”).
- **Recommended:** 编译器 / 解释器; 编译
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **构建**: [OM] (“Build → 构建”). · **编译**. · **生成**.
- **Recommended:** 构建
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **二进制文件** · **二进制库**
- **Recommended:** 二进制文件
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Chinese version [FMI]. · **模型交换 / 联合仿真** for the two modes: 联合仿真 is the established Chinese word for co-simulation; [OM] has “模型交互” and “联合仿真” (*unfinished*).
- **Recommended:** keep FMU and FMI; “联合仿真（Co-Simulation）” and “模型交换（Model Exchange）” at first mention? Please advise.
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **扩展**: general usage (editors). · **扩展程序**: browsers' word.
- **Recommended:** 扩展
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **附加组件**: general usage, but it would clash with 组件 for component. · **加载项**: Microsoft Office's word (general usage). · **附加模块**
- **Recommended:** 附加模块
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **插件**: [OM] (“OMSens 插件”).
- **Recommended:** 插件
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **包 / 软件包**: [OM] (“包”, for a Modelica package). · **仓库 / 注册中心**: for the registry, general usage (注册表 is the Windows registry, best avoided).
- **Recommended:** 软件包; 仓库
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **导出 / 导入**: [OM] (“Import → 导入”, “导出包为只读包”).
- **Recommended:** 导出 / 导入
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **加密项目**: following [OM] (“Encrypted Package → 加密包”).
- **Recommended:** 加密项目
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **所有者 / 许可证** · **权利人 / 许可协议**
- **Recommended:** 所有者 / 许可证
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **数字孪生**: the established term [DT], broader than Konjugate's. · **实时孪生**: keeps the "live" that sets it apart. · **在线孪生**.
- **Recommended:** 实时孪生 (with 数字孪生 in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **控制室** · **中控室**: process plants' word for the central control room (general usage). · **监控中心**
- **Recommended:** 监控中心? 控制室 if a room is wanted. Please advise.
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **测量值**: following [OM] (“Measurement Input File → 测量输入文件”). · **测量数据** · **读数**
- **Recommended:** 测量值
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **漂移** (general usage in measurement) · **偏差**
- **Recommended:** 漂移
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **数据源** · **试验台 / 测试台架 / 实验装置** for rig.
- **Recommended:** 数据源; 试验台
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **推送服务** · **数据接收服务**
- **Recommended:** 推送服务
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **参数辨识**: control engineering's term (系统辨识, general usage). · **参数估计**: general usage; MathWorks' Chinese name for its parameter estimation could not be checked. · **参数标定**: the automotive word for calibration.
- **Recommended:** 参数辨识, if your field says so; 参数估计 is plainer
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **因果推断**: general usage. · **因果发现**: general usage for finding a causal graph from data, which is closer to what this does.
- **Recommended:** 因果推断
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **控制器 / 绑定**: but 控制器 also means a feedback controller. · **游戏控制器 / 映射** · **输入设备 / 绑定**
- **Recommended:** 控制器 / 绑定 (the Settings page makes clear it is a device)
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **模型助手** · **AI 助手**
- **Recommended:** 模型助手
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **提供商 / API 密钥 / 登录** · **服务商 / API Key / 登录**
- **Recommended:** 提供商 / API 密钥 / 登录
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **建议** · **修改方案** · **提议**
- **Recommended:** 建议
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **教程 / 新手引导** · **导览** · **练习**
- **Recommended:** 教程 / 新手引导
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **欢迎窗口**: following [OM] (“Welcome → 欢迎”). · **起始页**
- **Recommended:** 欢迎窗口
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **设置**: [OM] (“保存设置”). · **首选项**: [OM] (“OMEdit->Preferences → OMEdit->首选项”).
- **Recommended:** 设置
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **诊断日志** · **消息**: [OM] (“Messages → 消息”).
- **Recommended:** 诊断日志
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Chinese, please write it here:

-
