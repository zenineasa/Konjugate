<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## 概要

DC モーターが 1 つの回転関節を、固定された外部負荷に逆らって駆動します。このシリーズのほかのすべてのロボットの例題を組み立てる、基本となる電気機械の構成要素です。3 つのコンポーネントライブラリのテンプレート（Voltage source、Motor、Torque load）だけでできていて、さらに 2 つのテンプレート（Armature dynamics、Shaft dynamics）でつないでいるので、ライブラリの最も単純な実例にもなっています。値を選んだ以外、手で書いたものは何もありません。

## モデルの構成

- **DC supply：** 固定の 24 V の電圧源
- **Motor：** 電機子電流と角速度の状態。静止から始まります
- **Load torque：** 固定の 0.1 N·m の外部抵抗トルク（軸受の摩擦、保持した荷物、アームにかかる重力など、用途に応じて）
- **Armature dynamics：** 電気の関係。電源からモーターへ
- **Shaft dynamics：** 機械の関係。負荷からモーター自身のロータへ

## 式

### 支配方程式

電機子回路のキルヒホッフの電圧則。電源電圧は抵抗による降下、逆起電力、インダクタンスで消費されます。

$$V = L\dot{i} + Ri + k_e\omega$$

ロータのニュートンの第 2 法則。正味のトルク（モータートルクから粘性摩擦と負荷を引いたもの）が慣性を加速させます。

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### 関係とソース項の寄与として

それぞれの式を自身の導関数について解くと、このモデルが使う 2 つの関係がそのまま得られます。どちらもモーター自身の状態に加えて*もう一方*のノードの状態（電圧または負荷トルク）を必要とするので、式ごとに 1 つの関係になります。どちらもソース項ではありません。ソース項は自身のノードにある状態しか参照できませんが、この 2 つはほかにある状態を必要とします。

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**状態**：つながったノードから読み取り、名前で自動的に割り当てられます（`sourceX`/`targetX`）。

- $V$（`sourceVoltage`）：DC supply 自身の電圧。Armature dynamics が読み取ります
- $i$（`targetCurrent`）：Motor 自身の電流。両方の関係が読み取ります
- $\omega$（`targetAngularVelocity`）：Motor 自身の角速度。両方の関係が読み取ります
- $\tau_{load}$（`sourceTorque`）：Load torque 自身の状態。Shaft dynamics が読み取ります

**パラメーター**：関係に直接設定する定数で、どのノードからも読み取りません。

- $R$（`resistance`）、$L$（`inductance`）、$k_e$（`backEmfConstant`）：Armature dynamics
- $k_t$（`torqueConstant`）、$b$（`viscousFriction`）、$J$（`rotorInertia`）：Shaft dynamics

## 想定される挙動

電流は電気的な定常値に向かってすばやく上がり、角速度はロータ自身の慣性に逆らってゆっくり上がって、モータートルクが粘性摩擦と負荷トルクの和にちょうど釣り合ったところで落ち着きます。2 つの状態は両方向に結合しています。逆起電力（$k_e\omega$ の項）が電流の式に戻ってくるので、回り始めたモーターは自身の速度によって引き込む電流が制限されます。

## 単純化

負荷トルクは関節自身の運動の関数ではなく固定です（重力のような $\sin(\theta)$ への依存はありません）。モーターと関節の間に減速比はなく、モーターの電気的・機械的な時定数は、実在する特定のモーターのデータシートの値ではなく、簡略化した教科書的な値です。
