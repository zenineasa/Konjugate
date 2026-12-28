<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## 概述

KRUSTY 的 15 美分自由运行，即 NASA 与洛斯阿拉莫斯 2018 年在内华达试验的铀反应堆，按 Poston、Gibson、McClure 和 Sanchez（2020）的报告重现。操作员升起反射层，使反应堆超临界 15.7 美分，然后不再干预。功率从百分之一瓦以 51 s 的周期上升，加热 32 kg 燃料，燃料受热膨胀，把反应堆拉了回来：功率在约 12 分半时达到 3.77 kW 的峰值后回落，燃料在无人操作的情况下稳定在 218 °C 附近。模型有五部分：带六组缓发中子的点堆动力学、燃料的一个集总温度、燃料所加热的结构（卡箍和热管壁）的一个温度、与燃料结合良好的那一支热电偶，以及一个用 OpenMC 建立的堆芯蒙特卡罗模型，它给出燃料温度下反应堆的有效增殖因子。Konjugate 在八个燃料温度下运行了这个 OpenMC 模型，并把一个方程拟合到它的结果上；示例运行的是这个方程，因此可在任何地方运行，包括网页版，有没有 OpenMC 都行；用它，模型峰值比实测功率高 5 %，比实测温度高 2 °C。有一个数来自测量本身：结构从燃料吸热的快慢。

## 模型结构

- **Core neutronics：** 一个有七个状态的节点：裂变功率 `power`（瓦），以及六组先驱核 `c1` 至 `c6`，每组写成其缓发中子将给出的功率，同样以瓦为单位。功率从 0.0098 W 开始，先驱核在 51 s 的周期上与功率同步开始，如同长期处于超临界的反应堆。
- **Fuel：** 一个有一个状态的节点，燃料温度 `temperature`，从 292.15 K（19 °C）开始，带有自身向房间的少量散热。
- **Structure：** 一个有一个状态的节点，燃料所加热的卡箍和热管壁的温度 `temperature`，从 292.15 K 开始；它只从燃料吸热。
- **Thermocouple：** 一个有一个状态的节点，结合良好的热电偶读数 `reading`，以 60 s 的滞后跟随燃料。
- **OpenMC：** 一个由 OpenMC 套件的节点程序运行的节点，它把燃料温度读作 `fuelTemperature`，并设置两个状态：`keff`，反应堆的有效增殖因子，以及 `keffStdDev`，它的蒙特卡罗标准差。每次计算时，程序都用其模型文件夹中的 `build.py` 重新建立堆芯，燃料按该温度下的膨胀状态构建。该节点正在使用其拟合版本：一个拟合到程序八次运行结果上的 `fuelTemperature` 的方程，节点把这些运行结果与方程一起保存。运行的是方程，OpenMC 既不加载也不需要。
- **五个关系：** Temperature feedback（OpenMC 的有效增殖因子决定堆芯的反应性）、Fission heating（功率加热燃料）、Thermocouple contact（燃料加热热电偶），以及 Heat into the structure 和 Heat out of the fuel（燃料与结构通过一个热导交换热量，两端各一个关系）。
- **共享参数：** 所有常数集中在参数表中的一处。`Reactivity inserted (dollars)` 为 **Live**，范围 0 到 0.6，因此在桌面应用中可在运行时修改。
- **运行配置“Free run, 34 minutes”：** 刚性，Rosenbrock，五阶（Rodas5P），相对容差 1e-8，每秒采样一次，运行 2040 s。单位全部为 SI，引入的反应性以美元计。

## 方程

### 控制方程

点堆动力学，$\rho_{in}$ 为以美元计的引入量，$\rho_{fb}$ 为燃料的反馈：

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

燃料的反馈，由其温度 $T$ 下和室温下的有效增殖因子得出：

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

有效增殖因子，即 OpenMC 节点的拟合版本：Konjugate 拟合预选的候选，把 k 的对数取为 $\sqrt{T}$ 的二次式，平方根经缩放，在拟合的温度 290 到 1200 K 上从 −1 变到 1：

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

燃料由其吸收的裂变功率份额 $f$ 加热，向房间散失少量热量，并向结构散失热量 $G (T - T_s)$，比热随温度升高：

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

结构的质量为 $m_s$，比热与燃料相同：

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

热电偶：

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### 作为关系与源项的贡献

- 堆芯自身的源项向 $\dot P$ 贡献 $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$，向每个 $\dot C_i$ 贡献 $a_i \beta P/\Lambda - \lambda_i C_i$。
- OpenMC 节点的拟合版本在每一步把 $k$ 设为 $k(T)$。
- OpenMC → Core（Temperature feedback）向 $\dot P$ 贡献 $(1/k_{room} - 1/k)\,P/\Lambda$。
- Core → Fuel（Fission heating）向 $\dot T$ 贡献 $f P/(m\, c_p(T))$；燃料自身的源项贡献 $-k (T - T_{amb})/(m\, c_p(T))$。
- Fuel → Thermocouple（Thermocouple contact）向 $\dot T_{tc}$ 贡献 $(T - T_{tc})/\tau$。
- Fuel → Structure（Heat into the structure）向 $\dot T_s$ 贡献 $G (T - T_s)/(m_s\, c_p(T_s))$，Structure → Fuel（Heat out of the fuel）向 $\dot T$ 贡献 $G (T_s - T)/(m\, c_p(T))$。

**参数**：来自 KRUSTY 临界构型基准 Stolte 等（2021）：`betaEff` β 0.0069 和 `generationTime` Λ 5.2 µs，以及燃料的 32.2 kg。Keepin 针对 U-235 快裂变的六组：产额 0.038、0.213、0.188、0.407、0.128、0.026，衰变常数 0.0127、0.0317、0.115、0.311、1.40、3.87 s⁻¹。`insertion` 0.157，即实测周期给出的 15.7 美分。U-10Mo 的比热取自 Burkes、Mickum 和 Wachs（2010）的式 1：137、0.0512 和 1.99e-5，单位 J/(kg K)，在 800 °C 时燃料为 6.1 kJ/K（系统试验论文给出 6.0）。`fuelFraction` 0.968：94 % 的裂变能沉积在燃料中（系统试验论文），衰变热再增加约 3 %。`lossCoefficient` 0.167 W/K，在 200 °C 附近约 30 W（温态临界论文），`surroundings` 292.15 K，热电偶的 `timeConstant` 60 s。我们自己的：`structureMass` 6.118 kg（燃料 32.2 kg 的 19 %）和 `conductance` 1.935 W/K（结构在 100 °C 时用 450 s 跟上燃料），二者都在下文说明；拟合版本的 $c_0$ −0.037594、$c_1$ −0.0068242 和 $c_2$ −0.0023408；以及 `keffRoom` 0.9674165，即 292.15 K 时拟合的有效增殖因子，使开始时反馈为零。

## 预期行为

功率从 0.0098 W 以 51.4 s 的周期（实测 51.1 s）上升，10 分钟时超过 1 kW，此时燃料仍为 31 °C。功率在 12.45 min 达到 3.97 kW 的峰值（实测 3.77 kW，同一时刻），此时燃料接近 111 °C，已收回 15.7 美分中的 12.2 美分；随后功率在 21 分钟左右降到 100 W，结束时不到 1 瓦。燃料在 19 分钟时达到 220.3 °C 的峰值，热电偶一分半钟后在其下 0.8 °C 达到峰值，实测为 24 分钟时 218 °C（论文正文为 220 °C）；之后仍在升温的结构吸走其热量，房间带走 30 W，两者都缓慢冷却，燃料在结束时降到 207 °C（实测 212 °C）。峰值时燃料与热电偶如此接近，是因为那时燃料温度变化很慢，远慢于热电偶 60 s 的滞后。

峰值功率由反馈和燃料本身升温的快慢决定；之后的温度还取决于结构。把结构和燃料当作一个整体加热，模型峰值为 4.60 kW 和 233 °C；去掉结构，则为 3.87 kW 和 233 °C。结构的质量决定温度，而它吸热缓慢，让功率几乎像没有它一样达到峰值。用论文自己的燃料反馈运行（从系统试验论文图 14 数字化，并拟合为以美元计的二次式，$a_1$ 每 K −0.0013714，$a_2$ 每 K² −3.046e-7），模型峰值为 3.63 kW 和 220.5 °C，比用我们的反馈更接近实测功率；洛斯阿拉莫斯的模型把卡箍和热管分开处理，误差在 1 °C 以内。

把 `Reactivity inserted (dollars)` 调高，可以看到更大的功率脉冲：温态临界论文中的 30 美分和 60 美分运行达到了更高的功率，60 美分运行达到 467 °C，此时本模型略去的真空罐和反射层也会升温，并在数小时内反向作用。拟合版本覆盖燃料 290 到 1200 K，运行若把燃料加热到这个范围之外，会给出提示。

## 实时运行 OpenMC

在桌面应用中，OpenMC 节点可以运行 OpenMC 本身，而不是它的拟合版本：

1. 从扩展安装 OpenMC 套件，并为 Konjugate 指定一个装有 OpenMC 及其核数据的 Python（设置 › 运行环境），或在节点的 Cross sections 设置中指定数据的 `cross_sections.xml`。
2. 把示例另存为项目，并在它旁边放上套件的示例文件夹 `krusty`（套件中的 `samples/krusty`，含 `build.py`），命名为 `krusty`；或为节点的 Model folder 选择该文件夹。
3. 在 OpenMC 节点的卡片上选择 实时。

按拟合时的精度（100 个有效批次各 300,000 个中子），一次计算用 8 个线程约需 11 分钟，节点每一分钟模拟时间计算一次，因此自由运行约需 6 小时。减少粒子会更快，但每个有效增殖因子的噪声更大：15.7 美分只有约 108 pcm，噪声大时运行会跟着噪声走。卡片上的 重新拟合… 会在一个温度范围内重新运行节点并重新拟合，比较实时与拟合… 会显示拟合版本带来的变化。

## 简化

- **反馈是我们自己的。** 我们用 ENDF/B-VIII.0 数据在 OpenMC 0.16 中建立了一个简单的堆芯模型，即套件的 `build.py`：燃料环、其上下的 BeO 塞、径向 BeO 反射层和钢屏蔽，尺寸和质量取自 Stolte 等，没有真空罐、卡箍、热管或空气。在每个温度下，燃料按 Burkes、Mickum 和 Wachs 的热膨胀（其式 2，自室温起的平均系数）从底部向上膨胀，其截面也被展宽。Konjugate 的 制作拟合版本… 在它自己选定的、290 到 1200 K 之间的八个温度下运行了这个模型，每个温度对 100 个有效批次各运行 300,000 个中子，约 ±16 pcm，并按这一噪声加权拟合方程；每次运行都在所保留方程的 1.4 个标准差之内。它给出 300 K 时每 K −0.11 美分，800 K 时增至每 K −0.25 美分，从室温到 800 °C 共 1.70 美元（系统试验论文给出 800 °C 时每 °C 0.2 美分和 1.42 美元）。几乎全部来自膨胀：600 K 时，仅膨胀给出 −0.43 美元，仅多普勒展宽给出 +0.02 美元，在噪声之内，正如快堆所预期。
- **选哪个方程很重要。** 运行开始时只比临界高 15.7 美分，约 108 pcm，而方程在室温时的值决定反馈从哪里开始，所以都在噪声范围内贴合八次运行的方程，会给出不同的运行结果：Konjugate 拟合认为与最佳几乎一样好的那些方程，峰值在 3.28 到 3.97 kW、199 到 220 °C 之间；我们最先尝试的 $T$ 的二次式贴合运行较差，为 3.19 kW 和 194 °C。我们保留了 Konjugate 预选的方程。在室温附近增加运行会缩小这一离散。
- **燃料如何膨胀，比什么都重要。** 我们让燃料从底部向上伸长。若改为从顶部向下伸长，反馈弱 18–31 %，模型峰值为 272 °C；若把径向反射层升高 2 cm，与燃料顶部齐平，反馈强 17 %，模型峰值为 196 °C。真实的燃料由卡箍固定、坐在支座上，两种选择都不完全是它；实测的 218 °C 落在这个范围内，我们的选择比它高 2 °C；这个约 75 °C 宽的范围，才是如此简单的模型所能说明之事的诚实度量。
- **结构来自测量。** 把实测功率在整个脉冲上积分，约有 1090 kJ 进入堆芯，这能把裸燃料加热到约 250 °C 而不是 218 °C，因此有比燃料多约 19 % 的质量（卡箍和热管壁）一起被加热。我们给它燃料的比热，让它通过一个热导从燃料吸热，并设定为 450 s 跟上燃料。这个时间是选定的，不是算出来的：它是用早先的一次反馈计算对照实测功率和热电偶选定的；用这次的计算，300 到 600 s 给出的峰值为 3.95 到 4.02 kW、219 到 222 °C，所以在这个范围内怎么选影响不大。若把结构与燃料当作一个整体加热，它会在脉冲期间拖慢燃料升温，反馈来得晚，模型峰值比实测功率高 22 %。
- **燃料只有一个温度。** 燃料是一整块；中心与边缘、顶部与底部温度相同。热电偶是对该温度的滞后，而不是其安装位置的模型。
- **只有燃料产生反馈。** 真空罐和径向反射层升温时也会改变反应性，但它们需要数小时才能升温（系统试验论文图 14），而本次运行只有 34 分钟。
- **起点。** 论文图 6 显示功率在其坐标轴 −3.88 min 处从 0.0098 W 开始；我们的运行从那里开始，即 0 s，所以论文中的时间等于我们的时间减去 3.88 min。先驱核在周期上与功率同步开始，正如倒时方程对 15.7 美分给出的那样。

## 来源

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88：15 美分自由运行、其实测功率（图 6 和 7）与热电偶温度、周期以及散热。
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117：燃料所得的裂变能份额、其热容，以及燃料、真空罐和反射层的反应性随温度的变化（图 14）。
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology：β、Λ，以及我们 OpenMC 模型的几何与质量。
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory：燃料的比热与热膨胀。
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley：U-235 快裂变的六组缓发中子。
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97：我们反馈计算所用的程序。
