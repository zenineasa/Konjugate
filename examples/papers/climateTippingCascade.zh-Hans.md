<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## 概述

气候系统中有四个部分可能倾覆到另一种状态：格陵兰冰盖和西南极冰盖、大西洋经向翻转环流（AMOC）以及亚马孙雨林，它们在变化时会相互牵引。本模型用 Wunderling 等人（2021）所发表示例的参数，重建了他们的概念网络：在 1.6 °C 的升温下，格陵兰发生倾覆，其融水和海平面上升随后把西南极也拉过临界点。

## 模型结构

- **Greenland Ice Sheet、West Antarctic Ice Sheet、AMOC、Amazon rainforest：** 每个临界要素一个节点，各有一个状态 $x$：−1 是今天的状态（被冰覆盖、强劲的环流、雨林），+1 是倾覆后的状态（几乎无冰、崩溃、稀树草原）。每个要素都从 −1 开始。
- **七个关系：** 论文建模的每种相互作用对应一个关系，每个关系推动它所指向的要素，推动量随它所来自的要素的变化而增大。Greenland → AMOC、Greenland → West Antarctica、West Antarctica → Greenland 和 AMOC → West Antarctica 起失稳作用；AMOC → Greenland 起稳定作用；AMOC → Amazon 和 West Antarctica → AMOC 的符号不明确，与论文示例一样取 0。
- **共享参数：** 全球升温和相互作用强度 $d$ 都是**实时**参数，因此在桌面应用中可以在运行时修改；每个要素的临界温度和时间尺度以及每条连接的强度，都在“参数”表中的同一处设置。
- **运行配置“150,000 years”：** 自适应（Dormand–Prince），相对容差 1e-8，每 100 年采样一次。Konjugate 以秒计时：这里每一秒代表一年。运行 150,000 秒。

## 方程

### 控制方程

每个要素都遵循一个尖点（cusp），即在两个阈值之间有两个稳定状态的折叠，由升温 $\Delta T$ 驱动，并受其他要素推动（论文的式 3）：

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

单独来看，当 $\Delta T$ 超过要素的临界温度 $T_{limit,i}$ 时，该要素离开其较低的状态。只要来源要素处于其初始状态 $x_j = -1$，耦合就为零，并随该要素倾覆而增大。

### 作为关系与源项的贡献

- 每个要素自身的源项给出 $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$。
- 每个关系 $j \to i$ 给它所指向的要素贡献 $d\,s_{ij}\,(x_j + 1)/\tau_i$。

**参数**：全球升温 $\Delta T$ = 比工业化前高 1.6 K（`warming`），相互作用强度 $d$ = 0.16（`d`）。临界温度（`tLimitGreenland`、`tLimitWestAntarctica`、`tLimitAmoc`、`tLimitAmazon`）：1.55、5.0、5.5 和 3.8 K。时间尺度（`tauGreenland`、`tauWestAntarctica`、`tauAmoc`、`tauAmazon`）：1,865.5、913.7、114.2 和 19.0 年，按论文中 4,900 : 2,400 : 300 : 50 年的比例，并经过缩放，使临界温度为 1.8 °C 的格陵兰单独在 4 °C 升温下用 4,900 年从 −1 变到 +1。连接强度 $s_{ij}$（`sGreenlandAmoc` 等）：Greenland → AMOC 0.64，AMOC → Greenland −0.57，Greenland → West Antarctica 0.77，West Antarctica → Greenland 0.13，AMOC → West Antarctica 0.12，两条符号不明确的连接为 0。

## 预期行为

在 1.6 °C、$d$ = 0.16 时，格陵兰在 51,700 年后越过其折叠的中点（$x$ = 0），被它牵引的西南极在 75,200 年后越过；两者都稳定在 +1.16 附近。AMOC 减弱到 −0.74 但没有倾覆，亚马孙停留在 −0.91。与论文一样，一个要素稳定在 $1/\sqrt{3}$ 以上即算作已倾覆。

在 1.4、1.5、1.6 和 1.7 °C 以及相互作用强度 0.08、0.16 和 0.24 下运行，模型给出论文图 3 的每一个子图：在 1.4 或 1.5 °C 时没有要素倾覆；在 1.6 和 1.7 °C 时，强度为 0.08 时只有格陵兰倾覆，0.16 时它带着西南极一起倾覆，0.24 时带着西南极和 AMOC 一起倾覆。相互作用更强时，格陵兰倾覆得更晚（在 1.6 °C 时为 95,300 年后，而不是 51,700 年后），因为减弱的 AMOC 对它的冷却更强，但随后它会带着两个要素一起倾覆。在所有这些运行中，状态与用 SciPy 的 DOP853 在容差 1e-10 下独立求得的解相差至多 0.000027。

## 简化

- 这是一个概念模型，而不是预估：每个要素只是一个具有两种状态的数，论文本身也提醒绝对时间不应按字面理解，只有它们之间的比较才有意义。
- 格陵兰的临界温度为 1.55 °C。论文补充材料印的是 1.6 °C，但在恰好 1.6 °C 的升温下，格陵兰会停在其折叠的边缘而不倾覆，而图 3 显示它倾覆了。1.49 到 1.555 °C 之间的每个值都能给出完整的图 3；1.55 是其中四舍五入后等于所印 1.6 的值。
- 这些参数是论文集合中的一次抽样，而不是最佳估计：论文从已发表的范围中抽样每个临界温度（格陵兰 0.8 到 3.2 °C，西南极 0.8 到 5.5 °C，AMOC 3.5 到 6.0 °C，亚马孙 3.5 到 4.5 °C），并从专家征询中抽样每条连接的强度，共数百万次。
- 与论文的平衡实验一样，升温在一次运行中保持不变。已经倾覆的会保持倾覆：从上面运行的终点出发，把升温降回 0 °C，格陵兰和西南极稳定在 +1.02 和 +1.11，仍处于倾覆状态，因为只要升温高于零，折叠的上方状态就会一直保持。
- 两条符号不明确的连接保持为零，因此亚马孙无法跟随 AMOC。如果给 AMOC → Amazon 取其最大值 0.4（`sAmocAmazon`），亚马孙会在 $d$ = 0.24、2.0 °C 时继 AMOC 之后倾覆，尽管它自身的临界温度是 3.8 °C。

## 来源

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619：模型、其参数范围及其补充材料的表 S1。
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176：计算论文结果所用的软件。
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046：连接强度所依据的专家征询。
