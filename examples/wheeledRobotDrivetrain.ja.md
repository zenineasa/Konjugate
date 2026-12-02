<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## 概要

1 つの駆動輪がモーターの回転をシャシーの直線運動に変えます。車輪型ロボットの駆動系の中心にある、回転から並進への変換です。運動は 1 つの軸に限られ、向きや操舵の状態はありません。完全な 2 次元のナビゲーションではなく、変換そのものが主題だからです。

## モデルの構成

- **Drive supply：** 固定の 24 V の電圧源
- **Drive motor：** 電機子電流と角速度
- **Bearing friction：** 軸受とギアボックスの損失を表す、小さな（0.02 N·m）固定の抵抗トルク
- **Chassis：** 1 つの軸に沿った位置と速度。一方を積分してもう一方を得る、自身を参照するソース項を持ちます
- **Traction：** 車輪の半径を介してモーターの電流をシャシーの加速度に変えます。この例題で新しく登場するテンプレートです

Two Link Arm と違い、ここでは Rotational drive ではなく **Shaft dynamics**（Bearing friction に対して）を使います。そのためモーター自身の角速度がここでは本当に駆動され、逆起電力もきちんと働きます。

## 式

### 支配方程式

電機子回路のキルヒホッフの電圧則です。

$$V = L\dot{i} + Ri + k_e\omega$$

ロータのニュートンの第 2 法則です。

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

シャシーのニュートンの第 2 法則。牽引力（モータートルクを車輪の半径で割ったもの）が質量を加速させ、逆らうものは何もありません。

$$m\dot{v} = \frac{k_t i}{r}$$

シャシー自身の運動学の関係です。

$$\dot{x} = v$$

### 関係とソース項の寄与として

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**状態**：

- $V$（`sourceVoltage`）：Drive supply 自身の電圧。Armature dynamics が読み取ります
- $i$（Armature dynamics と Shaft dynamics では `targetCurrent`、Traction では `sourceCurrent`）：Drive motor 自身の電流。3 つの関係すべてが読み取り、割り当ての名前はそれぞれでモーターが果たす役割によって変わります
- $\omega$（`targetAngularVelocity`）：Drive motor 自身の角速度。読み取られ（逆起電力のため）、書き込まれます（Shaft dynamics が）。Two Link Arm の Rotational drive の組み合わせとは違い、ここでは本当に駆動されます
- $\tau_{bearing}$（`sourceTorque`）：Bearing friction 自身の状態。Shaft dynamics が読み取ります
- $v$：Chassis 自身の速度。Traction の出力で、シャシー自身の運動学のソース項が直接読み取ります

**パラメーター**：

- $R$（`resistance`）、$L$（`inductance`）、$k_e$（`backEmfConstant`）：Armature dynamics
- $k_t$（`torqueConstant`）、$b$（`viscousFriction`）、$J$（`rotorInertia`）：Shaft dynamics
- $k_t$（別の `torqueConstant` のインスタンス）、$r$（`wheelRadius`）、$m$（`chassisMass`）：Traction

## 想定される挙動

電流と角速度は Single Joint Actuator と同じように上がり、モータートルクが軸受の摩擦と釣り合うと、0 でない一定の電流に落ち着きます。Traction はその落ち着いた電流を、逆らうものなしにそのままシャシーの加速度にするので、シャシーは終端速度に落ち着くことがありません。電流が落ち着いた後は、ほぼ一定の割合でいつまでも加速します。

## 単純化

Traction はモーターの電流を直接読み取り、車輪の滑り、転がり抵抗、シャシーの慣性からモーター軸への反作用はありません。シャシーがここで終端速度に達しないのは、まさにそれらがないためです。実際の駆動系で終端速度が生じるには、一定の牽引力と釣り合う、少なくとも速度に依存する抵抗の項（空気抵抗、転がり抵抗）が必要です。
