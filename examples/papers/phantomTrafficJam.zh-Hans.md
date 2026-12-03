<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## 概述

二十二辆车在一条 230 m 的环形道路上行驶，路上没有任何东西阻挡它们，但交通堵塞仍然出现，并沿环路向后传播。本模型根据已发表的跟驰方程和常数，重建了 Sugiyama 等人（2008）的环形道路实验，并在 300 秒时让车 1 切换到 Stern 等人（2018）的 FollowerStopper 自动驾驶，使堵塞消散。

## 模型结构

- **Car 1 (autopilot) … Car 22：** 每辆车一个节点，带有位置 $x$（m，沿环路测量）和速度 $v$（m/s）。车辆起初相距 10.45 m，以环路的稳态速度 6.276 m/s（22.6 km/h）行驶；车 1 起初慢 1 m/s，这就是堵塞由之发展而来的微小扰动。
- **Car $k+1$ → Car $k$：** 从每辆车到其后方车辆各有一个关系，承载驾驶规律。最后一个关系 Car 1 → Car 22 在距离上加上环路长度，使车 22 跨过起点线跟随车 1。
- **共享参数：** 五个驾驶常数（敏感度 $a$、跟随前车的权重 $b$、最大速度、车长、间距尺度）、环路长度以及自动驾驶的设置，都在“参数”表中的同一处设置。自动驾驶的设定速度是**实时**参数：在桌面应用中可以在运行时修改，或绑定到游戏控制器。
- **运行配置“Ring road”：** 四阶龙格-库塔，步长 0.02 s，每 0.1 s 采样一次。运行 450 秒，即可看到堵塞形成然后消失。

## 方程

### 控制方程

每位人类驾驶员都遵循 Bando-FtL 规律，即带有跟随前车项的最优速度模型，其中 $s$ 是与前车的间距，$v_\ell$ 是前车速度：

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ 是 Bando 等人（1995，式 24）的最优速度函数，在他们的单位下为 $\tanh(\Delta x - 2) + \tanh 2$，这里按最高速度 $v_{max}$ 和间距尺度 $d$ 缩放；他们从车到车测量车头间距 $\Delta x$，不计车长，而这里的 $s$ 是保险杠之间的空隙。当 $b = 0$ 时这就是他们的模型，他们证明当 $V'(s) > a/2$ 时均匀车流不稳定（他们的式 12）；加上跟驰项后，同样的推导给出 $V'(s) > a/2 + b/s^2$。在这个环上 $V'(s)$ 为每秒 1.64，大于 0.81，所以均匀车流无法维持；对 22 辆车来说，灵敏度 $a$ 要超过每秒 2.05 才能保持它。

从 300 秒起，车 1 改为以一阶响应 $\dot{v} = (u - v)/\tau$ 跟随 FollowerStopper 的指令 $u$。间距在停车边界以内时指令为 0，超出安全边界时为设定速度 $U$，在两者之间则跨越三条边界线性过渡，先趋向 $\bar{v} = \min(\max(v_\ell, 0), U)$，再趋向 $U$；车辆接近前车时这三条边界会变宽：

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### 作为关系与源项的贡献

- 每辆车自身的源项给出 $\dot{x} = v$。
- 每个关系 Car $k+1$ → Car $k$ 给出车 $k$ 的 $\dot{v}$，读取两辆车的位置和速度；Car 1 → Car 22 还读取环路长度。Car 2 → Car 1 包含两种规律，按仿真时间选择：`tOn` 之前为人类规律，之后为自动驾驶。

**参数**：$a$ = 每秒 0.5（`a`），$b$ = 20 m²/s（`b`），$v_{max}$ = 9.28 m/s（`vMax`），$\ell_{car}$ = 4.5 m（`carLength`），$d$ = 2.5 m（`spacingScale`），环路长度 230 m（`ringLength`）；自动驾驶的 $U$ = 6 m/s（`setSpeed`），启用时间 300 s（`tOn`），$\tau$ = 0.73 s（`tau`），$\Delta x^0$ = 4.5、5.25、6.0 m（`xa`、`xb`、`xc`），$d_j$ = 1.5、1.0、0.5 m/s²（`da`、`db`、`dc`）。

## 预期行为

均匀车流是不稳定的：车速的离散程度（标准差）在 39 秒后超过 1 m/s，一段缓慢、拥挤的车队形成并沿环路向后移动。在没有自动驾驶的运行中（把 `tOn` 设在运行结束之后），于 400 到 600 秒之间稳定下来后，堵塞以 23.4 km/h 向后移动，车速在 6.1 到 31.3 km/h 之间，环路每小时通过 1,934 辆车。Sugiyama 等人拍摄到的堵塞以约 20 km/h 向后移动，车辆在其中完全停下，在其外达到约 40 km/h。

Konjugate 会为该模型给出一条警告，说它“无论步长如何”都会增长：每个 0.02 s 步长放大 1.00173 倍，即每秒 0.0865。这正是交通不稳定性本身，而不是数值不稳定。对环路线性化得到每秒 0.0879 的增长率，而从小得多的扰动开始的运行以每秒 0.0869 增长。在 600 秒内，速度与用 SciPy 的 DOP853 在容差 1e-10 下独立求得的解相差至多 0.0000095 m/s。

当车 1 在 300 秒切换到自动驾驶后，车速的离散程度在切换 29 秒后降到 1 m/s 以下，83 秒后降到 0.01 m/s 以下；随后每辆车都以 6 m/s 行驶，环路每小时通过 2,066 辆车。任何不超过 6 m/s 的设定速度都能消除这一波动；从 6.5 m/s 起，即高于环路自身的稳态速度时，波动会保留下来。Stern 等人在他们真实的环路上测得了同样的规律：在设定速度 7.0 和 7.5 m/s 时，车速的离散程度从 3.31 m/s 降到 0.67 和 0.64 m/s，在 8.0 m/s 时又升回 1.56 m/s。他们的环路是 260 m 上 21 辆车，因此这些数字不能一一对比。

## 简化

- 驾驶员完全相同且始终一致，没有随机误差，因此模型中最慢的车减速到 6.1 km/h，而真实的车辆会完全停下；一旦自动驾驶使车流平顺，车速的离散程度就降到零，而在真实环路上从未如此。
- 常数 $a$、$b$、$\ell_{car}$ 和 $d$ 取自 Kardous 等人为该模型列出的值，是环路实验标定的典型值。两篇论文都没有给出 $v_{max}$：9.28 m/s 是根据 Hayat、Piccoli 和 Xiang 给出的 10.4 m 间距下的稳定裕度推算出来的，是一个推断，而不是已发表的值。模型的稳态速度 22.6 km/h 低于要求驾驶员保持的 30 km/h。
- 在相同常数下，Stern 等人的环路（260 m 上 21 辆车）只是勉强不稳定：十分钟内不会形成可见的波，而真实的波在 79 秒后就形成了。
- 自动驾驶车辆的油门和刹车合成为一个 0.73 s 的一阶滞后，其选取是为了匹配 Stern 等人报告的速度控制器 1.6 s 上升时间。
- 环路没有车道、匝道或变道：之所以采用环路，正是因为它排除了堵塞的其他所有原因。

## 来源

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001：该实验。
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221：FollowerStopper 及其实测结果。
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035：最优速度模型、其速度函数（式 24）以及均匀车流何时不稳定（式 12）。
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913)：Bando-FtL 模型及其常数。
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381)：推算最大速度所依据的稳定裕度。
