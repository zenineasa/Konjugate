<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## 概述

一个跟踪实时、可拖动调节的目标角度的关节：控制器读取关节自身的角度和角速度，并驱动为其电机供电的电源电压，通过电气执行链闭合回路，而不是直接命令关节。打开 Position control 的关系编辑器（或者只是观察它运行），移动目标值滑块——关节会明显地稳定在您设置的位置，平滑且没有超调。

## 模型结构

- **Voltage source：** 从 0 V 开始，而不是固定电源，因为 Position control 直接驱动它
- **Motor** 和 **Joint link：** 与 Two Link Arm 相同的执行器/连杆组合，使用 Rotational drive——外加一点：Joint link 带有一个本示例特有的额外源项，用于关节黏性摩擦（$\dot{\omega}_{link} = -10\,\omega_{link}$），其必要性在“预期行为”中解释
- **Position control：** 读取连杆自身的角度*和*角速度，将角度与实时参数 `setpointAngle`（初始为 1.2 rad）比较，并把累积误差和一个阻尼项一起送入电压源

## 方程

### 控制方程

基尔霍夫电压定律、连杆的牛顿第二定律（与 Two Link Arm 一样直接驱动），以及连杆自身的运动学关系：

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

积分控制律，这是表达“随时间累积误差”的标准写法：

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### 作为关系与源项的贡献

对积分控制律求导，恰好得到 Konjugate 的变化率形式——每个关系计算的都是导数，而 $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ 无需额外机制就能适配：

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

Position control 自身的变化率方程实际上在上面的纯积分律之外还带有第二项——原因见“预期行为”：

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**状态**：

- $\theta$（`sourceAngle`）和 $\omega_{link}$（`sourceAngularVelocity`）——Joint link 自身的状态，都由 Position control 读取
- $i$（在 Rotational drive 中为 `sourceCurrent`；在 Armature dynamics 中为 `targetCurrent`）——Motor 自身的电流
- $\omega_{motor}$（`targetAngularVelocity`）——Motor 自身的角速度，由 Armature dynamics 读取用于反电动势，但在这个模型中从未被驱动（与 Two Link Arm 记录的缺口相同）
- $V$（`targetVoltage`）——Voltage source 自身的状态：Position control 的输出，也是 Armature dynamics 读取的输入

**参数**：

- $k_i$（`gain`），$k_d'$（`rateGain`），$\theta^{*}$（`setpointAngle`，实时）——Position control
- $R$（`resistance`），$L$（`inductance`），$k_e$（`backEmfConstant`）——Armature dynamics
- $k_t$（`torqueConstant`），$J$（`momentOfInertia`）——Rotational drive
- $k_d$，即关节摩擦源项自身的系数（10），在其 LaTeX 中是一个普通的数字字面量，而不是命名参数——源项只能绑定节点自身的状态，没有自己的参数机制（不同于关系）

## 预期行为

在这里，纯积分律本身是不稳定的——不只是“需要更大或更小的增益”，而是对*任何*正增益在结构上都不稳定。把电压（角度误差的积分器）串接到电流（有阻尼的一阶滞后），再到角速度（电流的纯积分器），再到角度（角速度的纯积分器），构成一个只有一个阻尼项的四阶回路。写出其特征多项式为 $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$——$\lambda^2$ 和 $\lambda^1$ 的系数恰好为零，直接不满足 Routh-Hurwitz 稳定性的必要条件。这一点不仅经过推导，还经过了直接确认：未修补的回路在 20 秒内角度就增长到数百弧度，而以小 20 倍的时间步运行同一模型，几乎完全复现了同样的发散——这证明它是真正的连续时间不稳定，而不是更细的时间步就能修复的数值伪影。

两个阻尼项弥补了这个缺口：关节摩擦（Joint link 上的额外源项）和速率反馈（Position control 的 `rateGain` 项，读取连杆自身的角速度）。单独任何一个都不够——同样的特征多项式分析表明，只有摩擦时 $\lambda^1$ 的系数仍为零，只有速率反馈时 $\lambda^2$ 仍为零——但两者结合使每个系数都为正，而这里采用的具体数值（摩擦系数 10，速率增益 10）稳妥地位于同一分析所预测的稳定范围内。两者都存在时，电压从零平稳上升，电流和角速度随之变化，角度无超调地上升并精确稳定在目标值（默认 1.2 rad），角速度也随之衰减到零。在仿真期间移动目标值滑块会重新产生误差，关节会平稳地稳定到新目标。

## 简化

速率反馈是一种真实、标准的技术（与 PID 控制器中微分项的作用相同），但在一个原本讲“纯积分”的故事中引入它，值得坦白说明：这已不再是纯积分控制器，而是积分加速率控制器，因为对于这种阶数的被控对象，纯积分形式实际上行不通。关节摩擦值和速率增益是通过检查它们落在解析推导出的稳定范围内来整定的，而不是依据真实关节实测的阻尼——真实机器人关节的摩擦应当测量，而不是假设。
