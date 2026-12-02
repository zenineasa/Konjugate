<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## 概述

一个单关节执行器，但由逐渐耗尽的电池而不是固定电源供电，并有两条独立的电阻发热路径——电机自身的绕组损耗和电池自身的内阻——各自向同一个环境边界传导散热。热、电和机械行为通过一条连续的链耦合在一起——这是本组示例中跨学科的旗舰示例，把三个领域的模板结合在一起，而不是分别演示它们。

## 模型结构

- **Battery：** 电压、荷电状态及其自身的温度——横跨电和热两个领域，因为真实电池的电行为和热行为是耦合的
- **Motor** 和 **Load torque：** 与 Single Joint Actuator 相同的执行器组合
- **Motor housing：** 代表电机外壳的热质量，初始为环境温度
- **Ambient air：** 温度固定的边界
- **Resistive heating：** 电机电流产生的 I²R 损耗，注入外壳
- **Internal resistance heating：** 同一个 Resistive heating 模板第二次使用，从电机电流注入电池自身的温度——它只需要一个带电流的起点和一个带温度的终点，因此描述电池自身的内阻与描述电机绕组同样准确，只是电阻小得多、热质量更大，以体现电池组自身的特性
- **Discharge：** 按所取电流成比例地消耗电池的荷电状态
- **Housing conduction、Battery conduction：** 都是通向同一个 Ambient air 节点的*双向* Conduction 关系——离开任一物体的热量与进入环境的热量严格相等，而不只是近似平衡

## 方程

### 控制方程

电枢回路的基尔霍夫电压定律和转子的牛顿第二定律——与 Single Joint Actuator 相同的一对方程，只是用电池代替了固定电源：

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

电池放电，与所取电流成正比：

$$\dot{Q}_{batt} = -\alpha i$$

I²R（欧姆）发热——同一规律适用于任何通有电流的电阻，无论是绕组还是电芯自身的内阻：

$$C\dot{T} = Ri^2$$

两个热物体之间传导的牛顿冷却定律：

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### 作为关系与源项的贡献

本模型中的每个关系都连接两个节点——这五个节点的状态都无法仅由其自身的状态算出，因此这里没有任何源项：

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Motor housing 和 Battery 的温度各自接收*两份*独立的贡献（自身的发热加上自身的传导关系），而 Ambient air 的温度接收来自*两个*传导关系的贡献——按照 Konjugate 的规则，指向同一状态的多个关系的贡献相加。

**状态**：

- $V$（`sourceVoltage`）——Battery 自身的电压，由 Armature dynamics 读取
- $i$（在 Armature dynamics 和 Shaft dynamics 中为 `targetCurrent`；在 Resistive heating、Internal resistance heating 和 Discharge 中为 `sourceCurrent`）——Motor 自身的电流，由全部五个使用电流的关系读取
- $\omega$（`targetAngularVelocity`）——Motor 自身的角速度，用于反电动势的读取，并由 Shaft dynamics 写入
- $\tau_{load}$（`sourceTorque`）——Load torque 自身的状态，由 Shaft dynamics 读取
- $T_{housing}$（在 Resistive heating 中为 `targetTemperature`；在 Housing conduction 中按角色为 `sourceTemperature`/`targetTemperature`）——Motor housing 自身的温度
- $T_{batt}$（在 Internal resistance heating 中为 `targetTemperature`；在 Battery conduction 中为 `sourceTemperature`）——Battery 自身的温度
- $Q_{batt}$（`targetStateOfCharge`）——Battery 自身的荷电状态，由 Discharge 写入
- $T_{ambient}$（两个双向传导关系的另一侧）——Ambient air 自身的温度

**参数**：

- $R$（`resistance`），$L$（`inductance`），$k_e$（`backEmfConstant`）——Armature dynamics
- $k_t$（`torqueConstant`），$b$（`viscousFriction`），$J$（`rotorInertia`）——Shaft dynamics
- $R_{winding}$（`resistance`），$C_{housing}$（`thermalCapacitance`）——Resistive heating
- $R_{internal}$（另一个独立的 `resistance` 实例），$C_{batt}$（另一个独立的 `thermalCapacitance` 实例）——Internal resistance heating
- $\alpha$（`dischargeCoefficient`）——Discharge
- $k_1$（`conductance`），$C_{housing}$（与 Resistive heating 自身的值一致）——Housing conduction
- $k_2$（`conductance`），$C_{batt}$（与 Internal resistance heating 自身的值一致）——Battery conduction

## 预期行为

电流和角速度的上升与稳定与 Single Joint Actuator 完全相同，电流稳定在 9.8 A 左右。外壳和电池都因自身的 I²R 损耗而升温，但速率差别很大：外壳的绕组电阻较大（2 Ω）而热质量较小（50 J/K），升温很快（在一次参考运行中 60 s 内从 293.15 K 升到 424 K）；而电池的内阻小得多（0.2 Ω）而热质量较大（100 J/K），升温慢得多（同样 60 s 内升到 328 K）——这一对比本身就是一个合理的教学要点，说明为什么绕组损耗通常主导小型执行器的总热量预算。只要电机持续汲取其稳定电流，电池的荷电状态就会稳定、线性地下降。

在这里 Ambient air 并不是被动的旁观者：它同时从*两个*传导关系接收实际的热量，自身却没有向外的路径，因此它的温度也会上升（在那次参考运行中，同样 60 s 内升到 368 K）——比电池自身的升温更快，因为它同时累积来自两个来源的贡献。

## 简化

电池电压无论荷电状态如何都保持不变（真实电池在耗尽时电压会下降），放电系数是一个简单的线性比例，而不是真实电芯的非线性容量曲线。Resistive heating 的绕组电阻和内阻是简化的示意值，并非来自共享的物理模型或真实元件的数据手册。

Ambient air 的温度更直接地说明了 Thermal Equilibrium 式双向关系中已经存在的一个简化：每个 Conduction 关系都把*远端*视为与*它自身*共享同一个热容参数，因为方程只带有一个这样的值。只有一个传入关系时，这是一个适度的近似；而在这里，两个传入关系使用不同的热容（来自外壳的 50 J/K，来自电池的 100 J/K），Ambient air 根本没有一个一致的有效热质量——它实际上是两个独立的近似落在同一个状态上并相加。真正的无限边界，或者一个确实接收多条热路径并进行量纲一致记账的节点，需要一个属于接收节点自身而不是属于每个关系的热容——这是超出共享参数双向关系所能表达的真正建模升级，而不是在这里可以掩盖过去的东西。
