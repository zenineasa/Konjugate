<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## 概述

四个水箱和两台泵，这是 Karl Henrik Johansson（2000）为讲授多变量控制而搭建的实验装置。每台泵直接注入一个下水箱，并通过其阀门注入另一侧的上水箱，上水箱再排入另一个下水箱。两个 PI 控制器维持两个下水箱的液位。把阀门调到一种方式，装置很容易控制；调到另一种方式，同一个装置就有一个右半平面零点：加大一台泵的出力，它最先供水的液位会先上升、再下降，而为容易情形整定的控制器就会失效。

## 模型结构

- **Tank 1、Tank 2（下）、Tank 3、Tank 4（上）：** 每个水箱一个节点，各有一个状态，即以 cm 计的液位 $h$。每个水箱都通过底部的孔排水。
- **Pump 1、Pump 2：** 每台泵一个节点，带有其 PI 控制器。每个节点有两个状态：控制器读取的液位（$m$，经过一个滞后 1 s 的液位传感器）和其误差的积分（`integral`）。
- **八个关系：** 每台泵注入其下水箱（阀门分配的比例 $\gamma$）和另一侧的上水箱（其余的 $1-\gamma$）；Tank 3 排入 Tank 1，Tank 4 排入 Tank 2；以及每个液位传感器，Tank 1 → Pump 1 和 Tank 2 → Pump 2。
- **共享参数：** 所有常数都在“参数”表中的同一处。两个阀门、两台泵的手动电压、两个设定值和两个控制器的开关都是**实时**参数，因此在桌面应用中可以在运行时修改。Tank 1 的设定值在 100 s 后阶跃升高 2 cm。
- **运行配置“600 seconds”：** 自适应（Dormand–Prince），相对容差 1e-8，每秒采样一次。运行 600 s。与论文一样，单位为 cm、s 和 V。

## 方程

### 控制方程

装置的方程，按 Johansson 等人（1999）的写法，其中 $q_i = a_i\sqrt{2 g h_i}$ 是水箱 $i$ 的流出量，$v_1$、$v_2$ 是泵的电压：

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

每台泵的电压是其手动值加上一个作用于其下水箱液位的 PI 控制器，液位由增益为 $k_c$ 的传感器以伏特测量：

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

在工作点附近线性化后，装置传递矩阵的两个有限零点是下式的根：

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

其中 $T_i = (A_i/a_i)\sqrt{2h_i/g}$。当 $\gamma_1 + \gamma_2 < 1$ 时，其中一个零点位于右半平面，装置为非最小相位。

### 作为关系与源项的贡献

- 每个水箱自身的源项给出 $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$。
- Pump $i$ → 其下水箱给出 $\gamma_i k_i v_i / A$，→ 另一侧的上水箱给出 $(1-\gamma_i) k_i v_i / A$，其中 $v_i$ 按上式由泵自身的状态算出。
- Tank 3 → Tank 1 和 Tank 4 → Tank 2 把上方水箱的 $a\sqrt{2 g \max(h, 0)}/A$ 给到下方水箱。
- 每个传感器给其泵的测量液位贡献 $(h - m)/\tau_s$，每台泵自身的源项在其控制器开启时对 $r - m$ 积分。

**参数**：水箱面积（`area1` 到 `area4`）28、32、28 和 32 cm²；出口面积（`a1` 到 `a4`）0.071、0.057、0.071 和 0.057 cm²；`g` 981 cm/s²；传感器增益 `kc` 0.5 V/cm，传感器滞后 `tauS` 1 s。在最小相位工作点 P− 处：泵增益 `k1`、`k2` 为 3.33 和 3.35 cm³/(V s)，阀门 `gamma1`、`gamma2` 为 0.70 和 0.60，泵电压 `v1`、`v2` 为 3.00 V，控制器 `kp1` 3.0、`ti1` 30 s，`kp2` 2.7、`ti2` 40 s。在非最小相位工作点 P+ 处，论文的设置为 `k1`、`k2` 3.14 和 3.29，`gamma1`、`gamma2` 0.43 和 0.34，`v1`、`v2` 3.15 V，`kp1` 1.5、`ti1` 110 s，`kp2` −0.12、`ti2` 220 s（有一个来源引用为 −0.1）。

## 预期行为

示例从 P− 开始，两个控制器都开启：两台泵都为 3.00 V 时，液位静止在 12.26、12.78、1.63 和 1.41 cm（论文的工作点：12.4、12.7、1.8 和 1.4 cm）。100 s 后，Tank 1 的设定值阶跃升高 2 cm，即传感器处 1 V。Tank 1 以很小的超调跟随，峰值为 7.19 V，阶跃后 46 s 两个液位都在其设定值的 0.05 V 以内，70 s 后在 0.02 V 以内；Tank 2 的变化至多 0.15 cm。

在 P+ 处使用论文的 P+ 设置，同样的阶跃大约需要 2,400 s 才能稳定在 0.05 V 以内，期间 Tank 2 摆动 3 cm。不用控制器时，在 P+ 处把泵 1 提高 0.5 V、把泵 2 降低 0.5 V，会使 Tank 1 在最初 27 s 内上升 0.27 cm，然后在 70 s 后降到起始值以下，最终稳定在低 0.90 cm 处：这就是位于 $s = +0.013$ s⁻¹ 的右半平面零点。在 P− 处，同样的改变使 Tank 1 平稳上升 1.13 cm。

在 P− 控制器运行时，于 300 s 把 Valve 1 设为 0.43、Valve 2 设为 0.34，控制器就会失效：大约三分钟后泵 2 降到 0 V 并保持不变，Tank 3 排空，而由泵 1 经 Tank 4 供水的 Tank 2 升过 20 cm，稳定在 38.9 cm，同时 Tank 1 保持其设定值。如果在同一时刻把控制器设为论文的 P+ 设置，两个液位都能保持，Tank 2 摆动 3.9 cm，大约 2,500 s 后稳定在 0.05 V 以内。在论文的液位处线性化，模型的时间常数在 P− 处为 62.7、90.3、23.9 和 30.0 s，在 P+ 处为 63.2、91.4、39.0 和 56.1 s（论文：62、90、23、30 和 63、91、39、56 s），静态增益在 P− 处为 2.6、1.5、1.4 和 2.8，在 P+ 处为 1.5、2.5、2.6 和 1.6（论文：2.6、1.5、1.4、2.8 和 1.5、2.5、2.5、1.6）；在这些运行中，液位与用 SciPy 的 DOP853 在容差 1e-10 下独立求得的解相差至多 0.000001 cm。

## 简化

- 常数取自论文自己的装置。由这些常数算出的模型静止液位，与论文的工作点相差至多 0.17 cm。
- 泵不能反转，水箱也不能少于空，但没有什么能阻止水箱溢出：真实装置的水箱在到达 38.9 cm 之前就会溢出。
- 控制器没有积分饱和保护，因此饱和的控制器会持续累积其积分。
- 液位传感器 1 s 的滞后是我们加的；所有来源都没有给出。
- 零点是根据论文的方程和常数推算出来的，而不是引自论文。

## 来源

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465：装置、其模型、其工作点及其 PI 控制器。
- K. H. Johansson, A. Horch, O. Wijk, A. Hansson (1999), [Teaching multivariable control using the quadruple-tank process](https://people.kth.se/~kallej/papers/quadtank_cdc99.pdf), 38th IEEE Conference on Decision and Control：模型的方程，以及何时为非最小相位。
- Q. Saeed, V. Uddin, R. Katebi (2010), [Multivariable predictive PID control for quadruple tank](https://strathprints.strath.ac.uk/42140/), World Academy of Science, Engineering and Technology 43：引用的论文常数、工作点和 PI 设置。
- M. K. Wafi, B. L. Widjiantoro (2023), [Distributed estimation with decentralized control for quadruple-tank process](https://arxiv.org/abs/2304.04763)：引用的相同常数和工作点，以及论文的时间常数和传递矩阵。
