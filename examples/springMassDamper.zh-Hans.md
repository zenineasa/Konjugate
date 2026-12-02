<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## 概述

一个偏离平衡位置 0.1 m 的质量块，通过并联的弹簧关系和阻尼器关系连接到固定支撑上——这是经典的机械振子，也是本系列中唯一一个源项与关系在同一节点上协同作用的示例：质量块自身的运动学不需要外部的任何东西，而作用在它上面的两个力都需要。

## 模型结构

- **Suspended mass：** 位移和速度，初始时偏离 0.1 m 且静止
- **Fixed support：** 位移为零、速度为零的边界
- **Spring force：** 恢复力，取自支撑自身（固定）的位移
- **Damper force：** 黏性耗散力，取自支撑自身（固定）的速度
- **Kinematic source term：** 质量块自身位移的变化率，由其自身速度计算

## 方程

### 控制方程

质量块的牛顿第二定律——以固定支撑为参照的弹簧力和阻尼力使其加速——以及速度与位移之间的普通运动学关系：

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### 作为关系与源项的贡献

位移的变化率只取决于速度，而速度已是同一节点上的状态，因此它是源项。两个力还需要支撑自身的位移或速度，因此各自必须是关系：

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

Suspended mass 的速度接收两个独立的贡献（Spring force 和 Damper force），二者相加——本系列其他所有示例都依赖同样的加法规则；而位移只由源项写入，因此那里不涉及相加。

**状态**：

- $x$（`displacement`，直接读取——源项没有 source/target 前缀，因为它只读取自身节点）——Suspended mass 自身的位移，由 Kinematic source term 写入
- $v$（`velocity`，由源项直接读取；在两个关系中为 `targetVelocity`）——Suspended mass 自身的速度，由 Spring force 和 Damper force 写入
- $x_s$（`sourceDisplacement`）——Fixed support 自身（固定）的位移，由 Spring force 读取
- $v_s$（`sourceVelocity`）——Fixed support 自身（固定）的速度，由 Damper force 读取

**参数**：

- $k$（`stiffness`），$m$（`mass`）——Spring force
- $c$（`dampingCoefficient`），$m$（另一个单独的 `mass` 实例，此处数值相同，但没有任何机制自动让两者保持一致）——Damper force

## 预期行为

质量块绕固定支撑振荡，同时阻尼器耗散机械能——动能加弹簧势能在整个仿真中严格减小。每个全局时间步使用四个局部子步。在参考仿真中，位移从初始的 0.1 m 衰减，5 s 时为 -0.034 m，10 s 时为 0.008 m——仍在振荡并向零收缩。

## 简化

弹簧是线性的，阻尼是黏性的，运动限制在一维。
