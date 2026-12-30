<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## 概述

Modelica Standard Library 的传动系示例（Modelica.Mechanics.Rotational.Examples.First），其中的理想齿轮为刚性。由正弦转矩驱动的电机转子通过传动比为 10 的齿轮带动 inertia2，inertia2 再通过一根刚性很大的弹簧带动负载。齿轮在每个时刻都保持两个转速之比，这是列在 **在每个时刻都成立** 下的一个条件，它的转矩是一个求得状态：不需要手工把任何量折算到齿轮另一侧。该条件只读取转速，而转速通过其变化率改变，因此 Konjugate 对它求一次导以得到转矩（指标 2）。

## 模型结构

- **Motor inertia：** $\varphi$ 和 $\omega$，$J$ = 0.1 kg m²，由 **Drive torque** $10\sin(2\pi\cdot 5\,t)$ N m 驱动；幅值是一个实时控件。
- **Ideal gear：** 除了求得的 **Torque**（N m）之外没有状态。**Gear torque on the motor** 从电机取走 $\tau/i$；**Gear torque on inertia 2** 把 $\tau$ 传给 inertia2。
- **Ideal gear ratio：** 一个从电机到 inertia2 的关系，不添加任何项，保持 $\omega_1 = i\,\omega_2$，其中 $i$ = 10。
- **Inertia 2：** $J$ = 2 kg m²，带一个 10 N m s/rad 的轴承阻尼器。
- **Load inertia：** $J$ = 2 kg m²，通过一根 $10^4$ N m/rad 的弹簧与 inertia2 相连。

运行配置为自适应，相对容差 $10^{-9}$，1 s，与 Modelica 示例相同。

## 方程

### 惯量

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### 齿轮

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

第二个形式读取 $\tau$，因此它给出每个时刻的齿轮转矩。该约束是线性的，所以积分器能将它保持到舍入误差水平，无需投影。

## 预期行为

电机的振荡驱动 inertia2 和负载，负载弹簧在驱动之上还以自身频率振荡。在 1 s 的运行中，inertia2 和负载的每个角度与转速与精确解相差约 $10^{-8}$ 以内（相对于其变化范围），与已发布的 Modelica 参考结果相差在该结果自身精度（约 $3\times10^{-4}$）以内。电机转速是 inertia2 的十倍，误差在 $10^{-14}$ rad/s 以内，其角度保持为 inertia2 角度的十倍。齿轮转矩最高约 37.7 N m。基准测试套件将本示例与手工消去齿轮的同一传动系进行比较。

## 简化

齿轮是理想的：无间隙、无摩擦，也没有自身惯量。轴承阻尼器是唯一的损耗。在 Modelica 模型中，inertia2 的法兰指向与负载的法兰相反，因此基准测试读取 inertia2 时要改变其符号。
