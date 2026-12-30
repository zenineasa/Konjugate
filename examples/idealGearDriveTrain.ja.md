<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## 概要

Modelica Standard Library の駆動系の例題（Modelica.Mechanics.Rotational.Examples.First）で、理想歯車を剛にしたものです。正弦波トルクで駆動されるモーターのロータが、減速比 10 の歯車を通して inertia2 を回し、inertia2 は硬いばねを通して負荷を回します。歯車は各瞬間に 2 つの速度の比を保ちます。これは **各瞬間に成り立つ** の下に並ぶ条件で、歯車のトルクは求解状態です。歯車をまたいで手作業で換算する量はありません。条件が読むのは速度だけで、速度は自身の変化率を通して変わるので、Konjugate は条件を 1 回微分してトルクに届かせます（指数 2）。

## モデルの構成

- **Motor inertia：** $\varphi$ と $\omega$ で、$J$ = 0.1 kg m²、**Drive torque** $10\sin(2\pi\cdot 5\,t)$ N m で駆動します。振幅はライブで変えられる操作量です。
- **Ideal gear：** 求解状態の **Torque**（N m）以外に状態はありません。**Gear torque on the motor** はモーターから $\tau/i$ を取り、**Gear torque on inertia 2** は $\tau$ を inertia2 に渡します。
- **Ideal gear ratio：** モーターから inertia2 への関係で、何も加えず、$i$ = 10 として $\omega_1 = i\,\omega_2$ を保ちます。
- **Inertia 2：** $J$ = 2 kg m² で、10 N m s/rad の軸受ダンパーがあります。
- **Load inertia：** $J$ = 2 kg m² で、$10^4$ N m/rad のばねで inertia2 につながっています。

実行構成は、Modelica の例題と同じく、適応型、相対許容誤差 $10^{-9}$、1 s です。

## 式

### 慣性

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### 歯車

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

2 番目の形は $\tau$ を読むので、各瞬間の歯車のトルクを与えます。拘束は線形なので、積分器は丸め誤差の範囲で保ち、射影は必要ありません。

## 想定される挙動

モーターの振動が inertia2 と負荷を駆動し、負荷のばねは駆動の上に自身の固有振動数で振動します。1 s の実行を通して、inertia2 と負荷のすべての角度と速度は、厳密解から約 $10^{-8}$（その値の範囲に対する相対値）以内にあり、公開されている Modelica の参照結果とも、その参照結果自身の精度（約 $3\times10^{-4}$）以内で一致します。モーターは $10^{-14}$ rad/s 以内で inertia2 の 10 倍の速さで回り、角度も inertia2 の 10 倍に保たれます。歯車のトルクは約 37.7 N m に達します。ベンチマーク一式では、この例題を、歯車を手作業で取り除いた同じ駆動系と比較します。

## 単純化

歯車は理想的で、バックラッシも摩擦も自身の慣性もありません。損失は軸受ダンパーだけです。Modelica のモデルでは inertia2 のフランジが負荷のフランジと反対を向いているため、ベンチマークは inertia2 の符号を反転して読みます。
