<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## 概述

电池模组因电气损耗而发热，并通过对流与有限的封闭空气体积交换热量。

## 模型结构

- **Battery module：** 温度和荷电状态
- **Enclosed air：** 空气温度
- **Electrical losses：** 给定热流
- **Air convection gain / Battery convection loss：** 互补的能量传递关系

## 方程

### 控制方程

描述电池与封闭空气之间对流换热的牛顿冷却定律：

$$Q_{conv} = hA(T_b-T_a)$$

每个物体的能量平衡——流入的热量减去流出的热量，再除以热容：

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### 作为关系与源项的贡献

这个示例早于组件库的*双向*关系功能（本系列其他地方用到了它，例如 Battery Powered Joint 的 Conduction），因此同一个对流定律是手动编写了两次——每个方向一次，各自可以使用自己的热容，而不必共用一个：

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

Battery module 的温度接收两个独立的贡献（Battery convection loss 和 Heat source），二者相加——本系列其他所有示例都依赖同样的加法规则。

**状态**：

- $T_b$（在 Air convection gain 中为 `sourceTemperature`；在 Battery convection loss 和 Heat source 中为 `targetTemperature`）——Battery module 自身的温度
- $T_a$（在 Air convection gain 中为 `targetTemperature`；在 Battery convection loss 中为 `sourceTemperature`）——Enclosed air 自身的温度
- $Q_{loss}$（`sourceQDot`）——Electrical losses 自身的状态，由 Heat source 读取

**参数**：

- $h$（`heatTransferCoefficient`），$A$（`surfaceArea`），$C_a$（`airThermalCapacitance`）——Air convection gain
- $h$，$A$（单独的参数实例，此处数值相同但没有链接），$C_b$（`batteryThermalCapacitance`）——Battery convection loss
- $C_b$（`heatCapacity`，与 Battery convection loss 自己的参数是不同的实例——此处数值相同，但没有任何机制自动让两者保持一致）——Heat source

## 预期行为

起初较热的电池冷却，封闭空气升温，二者的总能量只因电气损耗的输入而增加。数值回归测试以 0.01 s 的全局时间步运行 1 s。

## 简化

温度在空间上均匀，材料属性恒定，忽略辐射以及通过结构支撑的导热。
