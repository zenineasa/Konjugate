<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## 概述

KRUSTY 的 15 美分自由运行，即 NASA 与洛斯阿拉莫斯 2018 年在内华达试验的铀反应堆，按 Poston、Gibson、McClure 和 Sanchez（2020）的报告重现。操作员升起反射层，使反应堆超临界 15.7 美分，然后不再干预。功率从百分之一瓦以 51 s 的周期上升，加热 32 kg 燃料，燃料受热膨胀，把反应堆拉了回来：功率在约 12 分半时达到 3.77 kW 的峰值后回落，燃料在无人操作的情况下稳定在 218 °C 附近。模型有三部分：带六组缓发中子的点堆动力学、燃料的一个集总温度，以及与燃料结合良好的那一支热电偶。把反应堆拉回来的反馈，即燃料受热时失去多少反应性，来自我们自己用 OpenMC 做的蒙特卡罗计算，而不是来自论文；用它，模型的峰值比实测功率高 17 %，比实测温度高 19 °C，与论文自己的反馈给出的峰值大致相同。

## 模型结构

- **Core neutronics：** 一个有七个状态的节点：裂变功率 `power`（瓦），以及六组先驱核 `c1` 至 `c6`，每组写成其缓发中子将给出的功率，同样以瓦为单位。功率从 0.0098 W 开始，先驱核在 51 s 的周期上与功率同步开始，如同长期处于超临界的反应堆。
- **Fuel：** 一个有一个状态的节点，燃料温度 `temperature`，从 292.15 K（19 °C）开始，带有自身向房间的少量散热。
- **Thermocouple：** 一个有一个状态的节点，结合良好的热电偶读数 `reading`，以 60 s 的滞后跟随燃料。
- **三个关系：** Temperature feedback（燃料温度从堆芯取走反应性）、Fission heating（功率加热燃料）和 Thermocouple contact（燃料加热热电偶）。
- **共享参数：** 所有常数集中在参数表中的一处。`Reactivity inserted (dollars)` 为 **Live**，范围 0 到 0.6，因此在桌面应用中可在运行时修改。
- **运行配置“Free run, 34 minutes”：** 刚性，Rosenbrock，五阶（Rodas5P），相对容差 1e-8，每秒采样一次，运行 2040 s。单位全部为 SI，反应性以美元计。

## 方程

### 控制方程

点堆动力学，反应性以美元计，$\rho_{in}$ 为引入量，$\rho_{fb}(T)$ 为燃料的反馈：

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

燃料的反馈，是其温度的二次式：

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

燃料由其吸收的裂变功率份额 $f$ 加热，并向房间散失少量热量，比热随温度升高：

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

热电偶：

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### 作为关系与源项的贡献

- 堆芯自身的源项向 $\dot P$ 贡献 $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$，向每个 $\dot C_i$ 贡献 $a_i \beta P/\Lambda - \lambda_i C_i$。
- Fuel → Core（Temperature feedback）向 $\dot P$ 贡献 $\rho_{fb}(T)\,\beta P/\Lambda$。
- Core → Fuel（Fission heating）向 $\dot T$ 贡献 $f P/(m\, c_p(T))$；燃料自身的源项贡献 $-k (T - T_{amb})/(m\, c_p(T))$。
- Fuel → Thermocouple（Thermocouple contact）向 $\dot T_{tc}$ 贡献 $(T - T_{tc})/\tau$。

**参数**：来自 KRUSTY 临界构型基准 Stolte 等（2021）：`betaEff` β 0.0069 和 `generationTime` Λ 5.2 µs，以及燃料的 32.2 kg。Keepin 针对 U-235 快裂变的六组：产额 0.038、0.213、0.188、0.407、0.128、0.026，衰变常数 0.0127、0.0317、0.115、0.311、1.40、3.87 s⁻¹。`insertion` 0.157，即实测周期给出的 15.7 美分。U-10Mo 的比热取自 Burkes、Mickum 和 Wachs（2010）的式 1：137、0.0512 和 1.99e-5，单位 J/(kg K)，在 800 °C 时燃料为 6.1 kJ/K（系统试验论文给出 6.0）。`fuelFraction` 0.968：94 % 的裂变能沉积在燃料中（系统试验论文），衰变热再增加约 3 %。`lossCoefficient` 0.167 W/K，在 200 °C 附近约 30 W（温态临界论文），`surroundings` 292.15 K，热电偶的 `timeConstant` 60 s。我们自己的：`fuelMass` 为燃料的 32.2 kg 乘以 1.19，`feedbackLinear` −0.00123636 和 `feedbackQuadratic` −1.0915e-6（每 K 和每 K² 的美元数）以 `referenceTemperature` 292.15 K 为起点，二者都在下文说明。

## 预期行为

功率从 0.0098 W 以 51.5 s 的周期（实测 51.1 s）上升，10 分钟时超过 1 kW，此时燃料仍为 29 °C。功率在 12.65 min 达到 4.43 kW 的峰值（实测 3.77 kW，早 0.2 min），此时燃料接近 110 °C，已收回 15.7 美分中的 12.4 美分；随后功率在 21 分钟左右降到 100 W，结束时不到 1 瓦。燃料在 23 分钟时达到 236.8 °C 的峰值，热电偶一分钟后在其下 0.1 °C 达到峰值，实测为 218 °C（论文正文为 220 °C）；之后房间带走 30 W 而功率降到这以下，两者都极其缓慢地冷却。峰值时燃料与热电偶如此接近，是因为那时燃料温度变化很慢，远慢于热电偶 60 s 的滞后。

峰值温度由反馈决定，峰值功率由被加热的质量决定。只用燃料质量 32.2 kg 运行，模型峰值为 3.72 kW，温度仍为 236 °C。用论文自己的燃料反馈运行（从系统试验论文图 14 数字化并以同样方式拟合，$a_1$ −0.0013714，$a_2$ −3.046e-7），峰值为 4.18 kW 和 234 °C，比实测高 16 °C，比我们的低 3 °C；洛斯阿拉莫斯的模型把卡箍和热管分开处理，误差在 1 °C 以内。

把 `Reactivity inserted (dollars)` 调高，可以看到更大的功率脉冲：温态临界论文中的 30 美分和 60 美分运行达到了更高的功率，60 美分运行达到 467 °C，此时本模型略去的真空罐和反射层也会升温，并在数小时内反向作用。

## 简化

- **反馈是我们自己的。** 我们用 ENDF/B-VIII.0 数据在 OpenMC 0.16 中建立了一个简单的堆芯模型：燃料环、其上下的 BeO 塞、径向 BeO 反射层和钢屏蔽，尺寸和质量取自 Stolte 等，没有真空罐、卡箍、热管或空气。我们把燃料加热到 293、400、500、600、800、1000 和 1200 K，让它按 Burkes、Mickum 和 Wachs 的热膨胀（其式 2，自室温起的平均系数）膨胀并展宽其截面，在每个温度下对 100 个有效批次各运行 300,000 个中子，约 ±15 pcm。用 Konjugate 自己的拟合功能，以各点的噪声加权，把一个在室温时为零的二次式拟合到七个点，得到 `feedbackLinear` 和 `feedbackQuadratic`：300 K 时每 K −0.13 美分，800 K 时增至每 K −0.23 美分，从室温到 800 °C 共 1.63 美元（系统试验论文给出 800 °C 时每 °C 0.2 美分和 1.42 美元）。这个二次式并不紧贴各点：OpenMC 的反馈从 293 K 到 400 K 几乎不变，之后下降得更快，因此二次式在 400 K 和 500 K 强了 0.05 美元，超过噪声的两倍，在 800 K 和 1000 K 则略弱。几乎全部来自膨胀：600 K 时，仅膨胀给出 −0.43 美元，仅多普勒展宽给出 +0.02 美元，在噪声之内，正如快堆所预期。
- **燃料如何膨胀，比什么都重要。** 我们让燃料从底部向上伸长。若改为从顶部向下伸长，反馈弱 18–31 %，模型峰值为 297 °C；若把径向反射层升高 2 cm，与燃料顶部齐平，反馈强 17 %，模型峰值为 209 °C。真实的燃料由卡箍固定、坐在支座上，两种选择都不完全是它；实测的 218 °C 落在这个范围内，我们的选择比它高 19 °C；这个约 90 °C 宽的范围，才是如此简单的模型所能说明之事的诚实度量。
- **被加热的质量比燃料多 19 %。** 把实测功率在整个脉冲上积分，约有 1090 kJ 进入堆芯，这能把裸燃料加热到约 250 °C 而不是 218 °C，因此有比燃料多约 19 % 的质量（卡箍和热管壁）一起被加热。我们从测量中取得这一点，按燃料的比热并入燃料。它改变峰值功率，而峰值温度不变。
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
