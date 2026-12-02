<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## 概述

单个驱动轮把电机的转动转换为底盘的直线运动——这种从转动到平动的转换正是轮式机器人传动系统的核心。运动限制在一个轴上；没有航向或转向状态，因为重点在于转换本身，而不是完整的二维导航。

## 模型结构

- **Drive supply：** 固定的 24 V 电压源
- **Drive motor：** 电枢电流和角速度
- **Bearing friction：** 一个小的（0.02 N·m）固定阻力矩，代表轴承和齿轮箱损耗
- **Chassis：** 沿单个轴的位置和速度，带有把其中一个积分为另一个的自引用源项
- **Traction：** 通过车轮半径把电机电流转换为底盘加速度——这是本示例引入的新模板

与 Two Link Arm 不同，这里使用的是 **Shaft dynamics**（对抗 Bearing friction），而不是 Rotational drive——因此电机自身的角速度在这里是真正被驱动的，反电动势也会正常起作用。

## 方程

### 控制方程

电枢电路的基尔霍夫电压定律：

$$V = L\dot{i} + Ri + k_e\omega$$

转子的牛顿第二定律：

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

底盘的牛顿第二定律——牵引力（电机转矩除以车轮半径）使其质量加速，没有任何阻力：

$$m\dot{v} = \frac{k_t i}{r}$$

底盘自身的运动学关系：

$$\dot{x} = v$$

### 作为关系与源项的贡献

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**状态**：

- $V$（`sourceVoltage`）——Drive supply 自身的电压，由 Armature dynamics 读取
- $i$（在 Armature dynamics 和 Shaft dynamics 中为 `targetCurrent`；在 Traction 中为 `sourceCurrent`）——Drive motor 自身的电流，由全部三个关系读取，绑定的名称取决于电机在各关系中扮演的角色
- $\omega$（`targetAngularVelocity`）——Drive motor 自身的角速度，被读取（用于反电动势）并被写入（由 Shaft dynamics）——这里是真正被驱动的，不同于 Two Link Arm 的 Rotational drive 组合
- $\tau_{bearing}$（`sourceTorque`）——Bearing friction 自身的状态，由 Shaft dynamics 读取
- $v$——Chassis 自身的速度：Traction 的输出，并由底盘自身的运动学源项直接读取

**参数**：

- $R$（`resistance`），$L$（`inductance`），$k_e$（`backEmfConstant`）——Armature dynamics
- $k_t$（`torqueConstant`），$b$（`viscousFriction`），$J$（`rotorInertia`）——Shaft dynamics
- $k_t$（另一个单独的 `torqueConstant` 实例），$r$（`wheelRadius`），$m$（`chassisMass`）——Traction

## 预期行为

电流和角速度的上升方式与 Single Joint Actuator 相同，在电机转矩与轴承摩擦平衡后稳定在一个非零的稳态电流。由于 Traction 把这个稳定的电流直接转为底盘加速度，且没有任何阻力，底盘不会滑行到某个终端速度——电流稳定后，它会以大致恒定的加速度无限加速。

## 简化

Traction 直接读取电机电流，没有车轮打滑、滚动阻力或底盘惯性对电机轴的反作用。正是由于缺少这些，底盘在这里永远达不到终端速度——真实的传动系统至少需要一个与速度相关的阻力项（空气阻力、滚动阻力）来平衡稳定的牵引力，才会产生终端速度。
