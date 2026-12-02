<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## 概述

两个温度不同的孤立热质量，由单个双向导热关系连接——这是 Konjugate 双向关系功能最简单的演示：一个方程只计算一次，就对两个相连节点施加大小相等、方向相反的贡献。Battery Powered Joint 两次使用了同一功能，每次都与其节点上的其他贡献叠加；当需要核查导热定律本身时，应首先检查的就是这个模型。

## 模型结构

- **Hot body：** 温度，初始为 350 K
- **Cold body：** 温度，初始为 290 K
- **Conduction：** 连接两者的单个双向关系——模型中唯一的热路径

## 方程

### 控制方程

两个物体之间导热的牛顿冷却定律，对两者的作用大小相等、方向相反：

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### 作为关系与源项的贡献

这是模型中唯一的关系，而且必然是一个关系——一个双向关系，因此只编写和计算一次，而不是作为两个独立的有向关系：

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirectional), Hot body ↔ Cold body}$$

两个物体的温度都没有从别处得到第二个贡献——这是双向关系最清晰的示范，没有其他需要相加的东西。

**状态**：

- $T_{hot}$（`sourceTemperature`）——Hot body 自身的温度
- $T_{cold}$（`targetTemperature`）——Cold body 自身的温度

**参数**：

- $k$（`conductance`），$C$（`thermalCapacitance`）——Conduction，两个方向共用一组参数，因为双向关系只有一个方程而不是两个

## 预期行为

温差按指数规律衰减至零，而两个物体的温度之和保持不变，因为它们的热容相同：热物体失去的热量恰好等于冷物体得到的热量。在 60 s 参考仿真（全局时间步 0.01 s）结束时，两个温度都距共同平衡值不到一开尔文——分别为 320.07 K 和 319.93 K，位于两个初始温度的平均值 320 K 的两侧。

## 简化

两个物体的热容相同，因此平衡温度就是简单平均值；导热是瞬时的，并与温差成线性关系，不考虑其他热路径（辐射、环境）。
