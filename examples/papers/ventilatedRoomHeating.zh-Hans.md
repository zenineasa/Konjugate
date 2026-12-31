<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## 概述

一个边长 2.44 m 的房间，依据 Zuo、Wetter、Tian、Li、Jin 和 Chen（2016）的第 4.2 节：22.2 °C 的空气从一面墙天花板下的缝隙流入，从对面墙贴近地板的缝隙流出，一个 PI 控制器向空气加热，使房间保持在 30 °C。模型里并排放着两个房间，各自带着同一个控制器的一份副本。第一个是建筑模拟中的完全混合房间，整个房间只有一个空气温度，用的是论文中独立房间的数据。第二个是由 OpenFOAM 计算的房间，在 57,996 个单元中求解空气流动和温度，作为 OpenFOAM 套件的一个节点。完全混合房间要保持 30 °C 需要 614 W。OpenFOAM 房间只需要 314 W，约为一半：完全混合房间像论文那样省略了地板上的加热箱，而它给房间约 100 W；天花板和墙带走的热量比把全部空气当作一个温度时要少；从地板附近流出的空气比房间平均温度低，带走的热量也更少。它在 1.22 m 以下的人员活动区也比它的平均温度低。Konjugate 用四个加热量运行了 OpenFOAM 房间，并对它稳定下来的值拟合了方程；示例运行的是这些方程，因此可以在任何地方运行，包括网页版，无论是否装有 OpenFOAM 套件。在桌面应用中装有套件和 OpenFOAM 时，OpenFOAM 节点会运行 OpenFOAM 本身。

## 模型结构

- **Well-mixed room：** 一个节点，含一个状态：空气温度 `temperature`，从入口温度 295.35 K（22.2 °C）开始。它自身的部分是气流带入和带出的热量，以及天花板、地板和墙与它交换的热量。
- **OpenFOAM room：** 一个由 OpenFOAM 套件的节点程序运行的节点，使用套件示例 Ventilated room, paper's flow 的算例。它读取 `heating`，即在所有单元中均匀加给空气的热量（瓦），并设置三个状态：`roomTemperature`，房间空气的平均温度；`occupiedTemperature`，地板上箱子顶面 1.22 m 以下的平均温度；`outletTemperature`，出口上的平均温度。该节点以其拟合版本使用：每个输出都有一个关于 `heating` 的方程，拟合自该算例的四次运行，节点将其与方程一起保存。运行的是方程，既不加载也不需要套件或 OpenFOAM。
- **Heating：** 一个节点，含一个状态 `heating`，即 OpenFOAM 房间得到的热量，由它的控制器设定。
- **两个 PI 控制器，** 每个房间一个，各由四个节点组成：Error（设定值减去房间温度）、Integral（误差的积分）、Demand（比例作用与积分作用之和）和 Heater（把需求限制在 0 与加热器上限之间）。每个控制器的 Heater 通过一个名为 Heating 的关系加热自己的房间。
- **共享参数：** 所有常数都集中在参数表的一处。`Set point`、`Controller gain` 和 `Integral time` 是 **Live**，因此在桌面应用中可以在运行时修改，对两个房间同时生效。
- **运行配置“Heating, 800 s”：** 每 6 s 一步、一个采样，运行 800 s。单位全部为 SI。

## 方程

### 控制方程

完全混合房间，体积为 $V$，密度为 $\rho$、比热为 $c_p$ 的空气以流量 $F$、温度 $T_{in}$ 流入，加入热量 $Q$，天花板、地板和墙保持固定温度，通过系数 $h$ 与它换热：

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

OpenFOAM 房间的拟合版本：Konjugate 的拟合预先选定的候选，每个都是热量的多项式，热量经过缩放，在拟合范围 0 到 596 W 上从 −1 变到 1：

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

每个控制器，误差为 $e$，其积分为 $I$：

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

$dI/dt$ 的第二项在加热器被限制在 0 或上限时阻止积分不断累积；其他时候为零。

### 作为关系与源项的贡献

- 完全混合房间自身的源项向 $\dot T$ 贡献 $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$。
- Heater → Well-mixed room（Heating）向 $\dot T$ 贡献 $Q/(\rho\, c_p V)$。
- Heater → Heating（Heating）把 OpenFOAM 房间得到的热量设为 $Q$。
- OpenFOAM 节点的拟合版本由它在每一步设定 $T_{room}$、$T_{occupied}$ 和 $T_{outlet}$。
- 在每个控制器中：房间 → Error（Error）设定 $e$，Error → Integral（Integrating）向 $\dot I$ 贡献 $e$，Demand → Integral（Anti-windup）向它贡献 $(Q - u_d)/K_p$，Error → Demand（Proportional）和 Integral → Demand（Integral action）设定 $u_d$，Demand → Heater（Limit）设定 $Q$。

**参数**：来自 Zuo et al.（2016）：房间边长 2.44 m，$V$ 14.53 m³；入口 22.2 °C，沿 2.44 m 的墙高 0.03 m，风速 0.455 m/s，$F$ 0.0333 m³/s；天花板 25.8 °C，地板 26.9 °C，墙 27.4 °C；$h$ 3 W/(m² K)，由论文在 30 °C 时的热流得出（见下文）；设定值 $T_{set}$ 30 °C。$A_c$ 5.954 m²，$A_f$ 4.465 m²（地板减去边长 1.22 m 的箱子的占地面积），$A_w$ 23.55 m²（墙减去两条缝隙）。$\rho$ 1.2 kg/m³，$c_p$ 1006 J/(kg K)。我们自己定的：论文没有给出的控制器增益 $K_p$ 50 W/K 和积分时间 $T_i$ 60 s，论文图 14b 所提示的加热器上限 $Q_{max}$ 4 kW，以及来自下文 OpenFOAM 房间运行的拟合版本系数。

## 预期行为

完全混合房间从入口的 22.2 °C 开始，加热器为 390 W，以约两分钟的时间常数升温，在 312 s 达到 30 °C，在 462 s 达到最高的 30.39 °C，加热器最多 735 W，到 800 s 时以 614 W 稳定在 30.08 °C。不加热时它会稳定在 25.7 °C，与论文独立房间的 25.7 °C 一致。在 30 °C 时，它的东墙从空气中带走 45 W，地板 42 W，与论文的 45 W 和 42 W（其图 14d）一致，流出的空气带走 314 W。

OpenFOAM 房间的拟合版本是房间在某个加热量下稳定下来的值，因此它在一个窗口内就作出响应，没有空气升温所需的几分钟：得到控制器最初的 390 W 后，它立刻处于 30.69 °C，控制器随即减小输出，它在 30 °C 上下摆动半分钟，之后积分才把它平稳地往上带。从 534 s 起它与 30 °C 相差不到 0.1 °C，最后以 314 W 停在 29.98 °C，人员活动区为 29.82 °C，出口为 29.05 °C。不加热时它稳定在 26.9 °C，论文的耦合模拟为 26.8 °C。

所以，同一个房间，由同一个控制器保持在同一个温度，一旦不再假设空气完全混合，所需热量就只有大约一半。完全混合房间的 614 W 中，流出的空气带走 314 W，天花板、地板和墙带走 300 W。在实时运行的 OpenFOAM 房间里，从 600 到 800 s，箱子给出 100 W，天花板、地板和墙带走 141 W，空气以 29.1 °C 流出并带走 278 W，同时房间仍在从高于 30 °C 的状态冷却，释放出它的空气中储存的约 40 W 热量。

把 `Controller gain` 调高，两个房间的响应都会变快，OpenFOAM 房间的摆动也会变大。超过约 105 W/K（它的拟合版本每瓦升温量的倒数）后，它在每个窗口的摆动会越来越大而不是越来越小；增益的调节最大到 90 W/K。把 `Set point` 设在 20 到 35 °C 之间可以保持另一个温度：低于各房间不加热时稳定的 25.7 °C 和 26.9 °C 时，加热器保持关闭。

## 实时运行 OpenFOAM

在桌面应用中，OpenFOAM 房间可以运行 OpenFOAM 本身，而不是它的拟合版本：

1. 安装 OpenFOAM（套件经过检验的是 openfoam.com 的 v2512），并从扩展中安装 OpenFOAM 套件。
2. 把示例另存为项目，并把套件的示例文件夹 Ventilated room, paper's flow（套件中的 `samples/ventilatedRoomPaper`）放在它旁边，命名为 `ventilatedRoomPaper`；或者把该文件夹选为节点的算例。
3. 在 OpenFOAM 房间的卡片上选择实时。

每个 6 s 的窗口是算例中 60 个 0.1 s 的时间步。在一台 2019 年笔记本电脑的四个核心上，每个窗口约需 36 s，因此 800 s 用了 82 分钟。实时运行时，房间要用几分钟才能升温，这是拟合版本做不到的：它在 210 s 达到 30 °C，由于控制器减小输出时空气仍在升温，在 366 s 超调到 31.2 °C，到 800 s 时以 280 W 处于 29.98 °C，人员活动区为 29.68 °C，仍未稳定，随着超调积存的热量耗尽，加热量又在回升。卡片上的“重新拟合…”会在它选定的加热量下再次运行房间并重新拟合，“比较实时与拟合…”则显示拟合版本改变了什么。

## 简化

- **控制是我们自己的。** Zuo et al. 像这里一样把一个 PI 控制器接到加给房间空气的热量上，但没有给出它的增益。我们的增益比较保守，因为拟合的房间没有热容：它是房间在某个加热量下稳定下来的值，所以超过约 105 W/K 的增益会在每个窗口中过度修正。用 50 W/K 和 60 s 时，完全混合房间要五分钟才达到 30 °C，而论文中的房间不到一分钟；各房间稳定时所需的热量与增益无关。
- **拟合版本是房间稳定下来的值。** Konjugate 的“制作拟合版本…”在 0、56、394 和 596 W 下运行了 OpenFOAM 房间，每个加热量保持 960 s，约为房间时间常数的六倍，并取每个输出在最后 120 s 内的平均值，因为加热房间的温度即使稳定后也会有最多一开尔文的波动。房间温度沿一条穿过四次运行的直线，误差在 0.22 °C 以内；人员活动区温度沿一条二次曲线，误差在 0.04 °C 以内。在 30 °C 时，这条直线比运行结果低约 0.1 °C，因此拟合房间比运行结果多需要约 10 W。拟合版本省略了房间如何到达那里：实时运行 OpenFOAM 时，房间要用几分钟升温并会超调（见上文）。
- **两个房间，一篇论文。** 论文给出的房间入口风速为 0.455 m/s，是它所依据的 Wang 和 Chen（2009）实验中 1.37 m/s 的三分之一。我们使用论文的 0.455 m/s。套件示例 Ventilated room 使用实验的 1.37 m/s，与 Wang 和 Chen 的测量相差在 0.4 °C 和 0.05 m/s 以内。
- **论文中加热的房间收支对不上。** 论文的独立房间在 30 °C 时通过东墙损失 45 W，通过地板损失 42 W（其图 14d），结合墙的温度得出 $h$ 3 W/(m² K)，再结合论文的风量，总共 614 W，与我们的完全混合房间相同。它的图 14b 显示约 1.0 kW，这需要 0.074 m³/s 的风量，是论文风量的两倍多。它的耦合房间在 30 °C 时需要 1.8 kW，比它不加热时的 26.8 °C 高 3.2 °C，约为每度 560 W，而我们的 OpenFOAM 房间约为每度 105 W。我们不知道这个差别从何而来。
- **完全混合房间里没有箱子。** 论文的独立房间省略了地板上的加热箱，我们的也一样。OpenFOAM 房间有这个箱子，温度为 36.7 °C，在 30 °C 时给房间约 100 W。
- **热量均匀加给空气。** 热量按体积比例进入 OpenFOAM 房间的每个单元，与论文耦合模型加热的方式相同，而不是来自某一处的加热器。
- **墙保持固定温度。** 墙的温度取自实验，不随空气升温。OpenFOAM 房间的湍流模型是带壁面函数的 RNG k-epsilon 模型；论文的耦合房间由一个层流的快速流体动力学（fast fluid dynamics）模型在 20 × 20 × 20 个单元上计算。

## 来源

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381：房间、它的独立模型和耦合模型、它在不加热和保持 30 °C 时的温度和热流（第 4 节），以及其热量的 PI 控制。
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119：房间所依据的实验，及其测得的气流和温度。
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631：OpenFOAM，我们房间所用的代码。
