<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## 概述

两个热区各自通过自己的围护结构向寒冷的室外空气散热，并通过内部隔墙彼此换热——这是本系列中唯一一个有两个以上热节点的示例，也展示了如何把隔墙建模为两个普通的有向关系，而不是一个双向关系。

## 模型结构

- **Living room：** 空气温度，初始为 295.15 K
- **Bedroom：** 空气温度，初始为 290.15 K
- **Outdoor air：** 温度固定为 278.15 K 的边界
- **Living room envelope loss / Bedroom envelope loss：** 相互独立的从室外到热区的关系，各有自己的围护结构热导和热容
- **Heat transfer to living room / Heat transfer to bedroom：** 隔墙，写成两个单独的有向关系，而不是一个双向关系

## 方程

### 控制方程

每个热区通过自己的围护结构向室外空气散热，并通过共用的隔墙与另一个热区换热：

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### 作为关系与源项的贡献

这里的每个关系都需要另一个节点的状态，因此整个模型中没有源项——共四个关系，控制方程中的每一项对应一个：

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

与 Thermal Equilibrium 中单个双向的 Conduction 关系不同，这里的隔墙是两个单独的有向关系，共用相同的隔墙热导（80 W/K），但各自带有自己热区的热容——这与 Battery Powered Joint 的 Ambient air 在有多个传入导热关系时遇到的取舍相同，只是这里手动编写了两次，而不是依赖一次双向功能。每个热区的温度接收两个独立的贡献（自身的围护结构散热和隔墙传热中自己的一侧），二者相加。

**状态**：

- $T_o$（两个围护结构散热关系中的 `sourceTemperature`）——Outdoor air 自身的温度
- $T_{living}$（在 Living room envelope loss 和 Heat transfer to living room 中为 `targetTemperature`；在 Heat transfer to bedroom 中为 `sourceTemperature`）——Living room 自身的温度
- $T_{bed}$（在 Bedroom envelope loss 和 Heat transfer to bedroom 中为 `targetTemperature`；在 Heat transfer to living room 中为 `sourceTemperature`）——Bedroom 自身的温度

**参数**：

- $U_{env,living}$（`envelopeConductance`），$C_{living}$（`zoneThermalCapacitance`）——Living room envelope loss
- $U_{env,bed}$（另一个单独的 `envelopeConductance` 实例），$C_{bed}$（另一个单独的 `zoneThermalCapacitance` 实例）——Bedroom envelope loss
- $U_p$（`partitionConductance`），$C_{living}$（单独的实例，与 Living room envelope loss 自己的值一致）——Heat transfer to living room
- $U_p$（单独的实例，数值相同），$C_{bed}$（单独的实例，与 Bedroom envelope loss 自己的值一致）——Heat transfer to bedroom

## 预期行为

两个房间都向室外空气的温度冷却，同时通过隔墙彼此接近。客厅起初较暖（295.15 K 对 290.15 K），并在整个一小时参考仿真中始终较暖，结束时为 287.52 K，卧室为 286.51 K。

## 简化

每个热区是单个热质量。忽略太阳得热、人员、渗透和暖通空调设备。
