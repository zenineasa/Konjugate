<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## 概述

一个 100 kg 的集总水体由恒定 2 kW 的电加热器加热，同时向周围空气散热——这是本系列中最简单的热学示例，没有双向关系，也没有跨多个节点的链，只有两个相互独立的贡献作用在同一个状态上。

## 模型结构

- **Water tank：** 水温，初始为 293.15 K
- **Electric heater：** 固定的 2 kW 给定热流
- **Ambient air：** 温度固定为 293.15 K 的边界
- **Heater input / Ambient heat loss：** 两个相互独立的热关系，都写入水箱自身的温度

## 方程

### 控制方程

来自加热器的给定热量注入，以及描述水箱向环境散热的牛顿冷却定律：

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### 作为关系与源项的贡献

两个关系都需要*另一个*节点的状态（加热器自身的热流，或环境自身的温度），因此都不能是源项——每个都是单独的关系：

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

Water tank 的温度接收两个独立的贡献（Heater input 和 Ambient heat loss），二者相加——本系列其他所有示例都依赖同样的加法规则。

**状态**：

- $Q_{heater}$（`sourceQDot`）——Electric heater 自身的状态，由 Heater input 读取
- $T$（两个关系中的 `targetTemperature`）——Water tank 自身的温度，由两者写入
- $T_{ambient}$（`sourceTemperature`）——Ambient air 自身的温度，由 Ambient heat loss 读取

**参数**：

- $C_{water}$（`waterThermalCapacitance`）——Heater input
- $UA$（`heatLossCoefficient`），$C_{water}$（另一个单独的 `waterThermalCapacitance`，此处数值相同，但没有任何机制自动让两者保持一致）——Ambient heat loss

## 预期行为

水温单调上升，趋向由加热功率和环境散热决定的稳态值，在一小时参考仿真（全局时间步 1 s）结束时达到 309.31 K——此时仍在向约 426 K 的理论稳态攀升，这次仿真远不足以达到该稳态。

## 简化

水箱充分混合，水的质量、热容和总散热系数保持不变。
