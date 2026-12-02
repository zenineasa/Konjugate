<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## 概述

三个独立驱动的关节——Shoulder、Elbow、Wrist——以 Two Link Arm 串联两个关节的方式串联在一起，每个都用相同的 Motor/Rotational link/Armature dynamics/Rotational drive 模板模式搭建。Two Link Arm 的重点在于这个模式能够组合，而本示例的重点在于：当它以物理上合理的逐级递减方式组合到三层时会发生什么。电压沿链逐级降低（24 V、18 V、12 V），就像真实机械臂外侧的关节通常配备功率较小的执行器；转动惯量降得更快（0.02、0.01、0.005 kg·m²），就像真实机械臂外侧的连杆比承载它的部分更轻。这两种递减并不会相互抵消——更轻、功率更小的 Wrist 最终是三者中加速*最快*的，而不是最慢的。

## 模型结构

- **Shoulder supply → Shoulder motor → Shoulder link：** 24 V，转动惯量 0.02 kg·m²
- **Elbow supply → Elbow motor → Elbow link：** 18 V，转动惯量 0.01 kg·m²
- **Wrist supply → Wrist motor → Wrist link：** 12 V，转动惯量 0.005 kg·m²

三个关节共用相同的电枢电阻、电感、反电动势常数和转矩常数——只有电源电压和转动惯量不同——因此上述递减是区分各关节行为的唯一因素。与 Two Link Arm 一样，每个连杆都是由 **Rotational drive** 驱动的 **Rotational link**（有自己的角度和角速度，并带有把其中一个积分为另一个的自引用源项），而不是固定的 Torque load——重点是每个关节自身变化的角度，而不是已知的扰动。

## 方程

### 控制方程

每个关节电枢电路的基尔霍夫电压定律：

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

每个连杆的牛顿第二定律，直接驱动，没有单独的摩擦或负载项：

$$J\dot{\omega}_{link} = k_t i$$

每个连杆自身的运动学关系——角度是其自身角速度的积分：

$$\dot{\theta} = \omega_{link}$$

### 作为关系与源项的贡献

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**状态**（每个关节）：

- $V$（`sourceVoltage`）——Joint supply 自身的电压，由 Armature dynamics 读取
- $i$（在 Armature dynamics 中为 `targetCurrent`，在 Rotational drive 中为 `sourceCurrent`）——Motor 自身的电流，由*两个*关系以不同的绑定名称读取，因为 Motor 是其中一个的目标、另一个的来源
- $\omega_{motor}$（`targetAngularVelocity`）——Motor 自身的角速度，由 Armature dynamics 读取用于反电动势——但正如下面“预期行为”所解释的，这个模型中没有任何东西写入它
- $\omega_{link}$——Joint link 自身的角速度：Rotational drive 的输出，并由连杆自身的运动学源项直接读取（没有角色前缀，因为它是源项）

**参数**（三个关节共用）：

- $R$（`resistance`）= 2 Ω，$L$（`inductance`）= 0.5 H，$k_e$（`backEmfConstant`）= 0.1 V·s/rad——Armature dynamics
- $k_t$（`torqueConstant`）= 0.1 N·m/A——Rotational drive；$J$（`momentOfInertia`）因关节而异（见“模型结构”）

## 预期行为

与 Two Link Arm 完全相同，Rotational drive 把角速度写到*连杆*上，从不写到电机自身的 `angularVelocity` 状态上——因此 Armature dynamics 中的反电动势项在整个仿真中保持为零，每个关节的电流都干净地稳定在 $V/R$，而不是受反电动势限制的值：**12 A**（Shoulder）、**9 A**（Elbow）、**6 A**（Wrist），运行模型即可确认。电流稳定且没有任何阻力时，每个连杆都无限地以恒定角加速度 $k_t i/J$ 运动——同样可以运行模型确认，在电流稳定后读取角速度的斜率：**60 rad/s²**（Shoulder）、**90 rad/s²**（Elbow）、**120 rad/s²**（Wrist）。

这个顺序正是本示例存在的原因。电压和电流都沿链单调下降——Wrist 吸取的电流是三者中最少的，恰好是 Shoulder 的一半——因此 Wrist 产生的转矩也最小（$k_t i$：从 Shoulder 的 1.2 N·m 降到 Wrist 的 0.6 N·m，同样恰好一半）。如果转动惯量像其他所有参数一样在各关节间共用，那么只由转矩决定顺序，Wrist 会加速得最慢。事实并非如此，因为转动惯量比转矩下降得*更快*——到 Wrist 时只有 Shoulder 的四分之一，而转矩只降到一半——所以更小的分母胜出，Wrist 最终拥有三者中最大的角加速度。同样的双重递减结构适用于任何真实的级联关节机械臂：沿链下降更快的是驱动力还是所承载的质量，决定了哪一端运动最快，而这并不总是只看电压就能猜到的那一端。

## 简化

与 Two Link Arm 完全相同：三个关节完全解耦（这里模拟的是三个独立的执行器，而不是真实机械臂的耦合动力学，在后者中外侧连杆自身的重量和姿态会成为其上游每个关节的负载——要建立这种耦合，需要真正的多体动力学，超出了模板模式所能表达的范围），并且每个关节都把电机自身的 `angularVelocity` 和连杆的 `angularVelocity` 作为两个独立、互不相连的状态，因此反电动势在这里实际上从不阻碍运动。在此基础上继续搭建时，把每个关节的三个节点归入一个子系统，是让三个关节在视觉上保持条理的合理方式——比两个关节时更有必要，因为没有子系统时，这个级联不那么容易一眼看出是“一条臂”。
