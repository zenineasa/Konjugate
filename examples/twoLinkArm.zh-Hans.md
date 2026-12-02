<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## 概述

两个独立驱动的关节，每个都是一台电机驱动自己的转动连杆，通过两次套用相同的 Motor/Rotational link/Armature dynamics/Rotational drive 模板搭建而成。重点不在于新的物理——而在于证明这些模板可以组合：搭建一个关节的四模板模式完全相同，搭建第二个关节同样容易，除了选择数值之外不需要额外编写任何内容。

## 模型结构

- **Joint 1 supply → Joint 1 motor → Joint 1 link：** 24 V 电源驱动第一个关节
- **Joint 2 supply → Joint 2 motor → Joint 2 link：** 12 V 电源驱动第二个关节，驱动电压减半，使两个关节明显以不同的速率摆动
- 与 Single Joint Actuator 不同，这里的每个连杆都是 **Rotational link**（有自己的角度和角速度，并带有把其中一个积分为另一个的自引用源项），而不是固定的 Torque load——因为重点是跟踪每个关节自身变化的角度，而不是对抗已知的扰动。这正是 **Rotational drive** 的用途：把电机直接连接到连杆的惯量上，而不是像 Single Joint Actuator 示例那样使用 **Shaft dynamics**。

## 方程

### 控制方程

电枢电路的基尔霍夫电压定律：

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

连杆的牛顿第二定律，直接驱动，没有单独的摩擦或负载项：

$$J\dot{\omega}_{link} = k_t i$$

连杆自身的运动学关系——角度是其自身角速度的积分：

$$\dot{\theta} = \omega_{link}$$

### 作为关系与源项的贡献

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**状态**：

- $V$（`sourceVoltage`）——Joint supply 自身的电压，由 Armature dynamics 读取
- $i$（在 Armature dynamics 中为 `targetCurrent`，在 Rotational drive 中为 `sourceCurrent`）——Motor 自身的电流，由*两个*关系以不同的绑定名称读取，因为 Motor 是其中一个的目标、另一个的来源
- $\omega_{motor}$（`targetAngularVelocity`）——Motor 自身的角速度，由 Armature dynamics 读取用于反电动势——但正如下面“预期行为”所解释的，这个模型中没有任何东西写入它
- $\omega_{link}$——Joint link 自身的角速度：Rotational drive 的输出，并由连杆自身的运动学源项直接读取（没有角色前缀，因为它是源项）

**参数**：

- $R$（`resistance`），$L$（`inductance`），$k_e$（`backEmfConstant`）——Armature dynamics
- $k_t$（`torqueConstant`），$J$（`momentOfInertia`）——Rotational drive

## 预期行为

电流迅速上升并稳定在 $V/R$——Joint 1 为 12 A，Joint 2 为 6 A——而不是受反电动势限制的值。这是因为 Rotational drive 把角速度写到*连杆*上，而不是写到电机自身的 `angularVelocity` 状态上，因此 Armature dynamics 中的反电动势项（读取电机自身的角速度）永远看不到任何运动：在整个仿真中它都恰好保持为零。电流稳定且没有任何阻力时，连杆也不会收敛到稳定的角速度——它会无限地以恒定角加速度（$k_t i/J$：Joint 1 为 120 rad/s²，Joint 2 为 60 rad/s²）运动，因此其角度无限增长。这两种效果都源于同一个原因：Rotational drive 有意设计为电机 → 连杆的关系，没有回到电机自身转速状态的路径。

## 简化

两个关节完全解耦——这里模拟的是两个独立的执行器，而不是真实双连杆臂的耦合动力学，在后者中第二个连杆自身的惯量和姿态会成为第一个关节电机的负载。要建立这种耦合，需要真正的多体动力学（共享的惯量项、与重力相关的负载），超出了一对模板所能表达的范围；在此基础上继续搭建时，把每个关节的三个节点归入一个子系统，是让两者在视觉上保持条理的合理方式。

上面描述的电机/连杆状态拆分本身也是一个值得直接点明的简化：真实的直驱关节只有一个物理上转动的质量，但这个模型把电机自身的 `angularVelocity` 和连杆的 `angularVelocity` 作为两个独立的状态，没有任何方程把它们联系起来。这在这里没有问题，因为本示例中没有任何东西需要电机自身的转速——但这正是 Position Controlled Joint 在闭环使这种缺失的耦合不仅影响精度、还影响稳定性之后，不得不修复的那种缺口（用一个显式的速率反馈项）。
