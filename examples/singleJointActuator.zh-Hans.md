<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## 概述

一台直流电机驱动单个转动关节，对抗固定的外部负载——这是本系列中其他所有机器人示例赖以搭建的基础机电构件。它完全由三个组件库模板（Voltage source、Motor、Torque load）构成，并由另外两个模板（Armature dynamics、Shaft dynamics）连接，因此它也是组件库最简单的演示：这里除了挑选数值之外，没有任何手工编写的内容。

## 模型结构

- **DC supply：** 固定的 24 V 电压源
- **Motor：** 电枢电流和角速度状态，从静止开始
- **Load torque：** 固定的 0.1 N·m 外部阻力矩（轴承摩擦、持有的负载、作用在臂上的重力——视应用而定）
- **Armature dynamics：** 电气关系，从电源指向电机
- **Shaft dynamics：** 机械关系，从负载指向电机自身的转子

## 方程

### 控制方程

电枢电路的基尔霍夫电压定律——电源电压消耗在电阻压降、反电动势和电感上：

$$V = L\dot{i} + Ri + k_e\omega$$

转子的牛顿第二定律——净转矩（电机转矩减去黏性摩擦再减去负载）使其惯量加速：

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### 作为关系与源项的贡献

把每个方程解出其自身的导数，就恰好得到这个模型使用的两个关系——每个方程一个关系，因为每个都需要*另一个*节点的状态（电压或负载转矩）以及电机自身的状态。两者都不是源项：源项只能引用其自身节点上已有的状态，而这两个都需要位于别处的状态。

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**状态**——从相连节点读取，按名称自动绑定（`sourceX`/`targetX`）：

- $V$（`sourceVoltage`）——DC supply 自身的电压，由 Armature dynamics 读取
- $i$（`targetCurrent`）——Motor 自身的电流，由两个关系读取
- $\omega$（`targetAngularVelocity`）——Motor 自身的角速度，由两个关系读取
- $\tau_{load}$（`sourceTorque`）——Load torque 自身的状态，由 Shaft dynamics 读取

**参数**——直接在关系上设置的常量，不从任何节点读取：

- $R$（`resistance`），$L$（`inductance`），$k_e$（`backEmfConstant`）——Armature dynamics
- $k_t$（`torqueConstant`），$b$（`viscousFriction`），$J$（`rotorInertia`）——Shaft dynamics

## 预期行为

电流迅速升向其稳定的电气极限，而角速度因转子自身的惯量上升得较慢，在电机转矩恰好与黏性摩擦加负载转矩平衡时稳定下来。两个状态双向耦合——反电动势（$k_e\omega$ 项）反馈到电流方程中，因此电机在加速过程中，自身的转速限制了它吸取的电流。

## 简化

负载转矩是固定的，而不是关节自身运动的函数（没有类似重力的 $\sin(\theta)$ 依赖），电机与关节之间没有减速比，电机的电气和机械时间常数采用简化的、教科书中典型的数值，而不是某台真实电机数据手册中的数值。
