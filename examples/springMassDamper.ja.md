<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## 概要

平衡位置から 0.1 m ずらした質量を、並列のばねとダンパーの関係で固定された支持につないだモデルです。典型的な機械振動子で、このシリーズで唯一、ソース項と関係が同じノードで協力する例題です。質量自身の運動学は外から何も必要としませんが、質量に働く 2 つの力はどちらも外のものを必要とします。

## モデルの構成

- **Suspended mass：** 変位と速度。0.1 m ずれた静止状態から始まります
- **Fixed support：** 変位 0、速度 0 の境界
- **Spring force：** 支持自身の（固定された）変位からの復元力
- **Damper force：** 支持自身の（固定された）速度からの粘性による散逸力
- **Kinematic source term：** 質量自身の変位の変化率。自身の速度から計算します

## 式

### 支配方程式

質量のニュートンの第 2 法則（固定された支持を基準とするばねとダンパーの力が質量を加速させます）と、速度と変位の間の通常の運動学の関係です。

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### 関係とソース項の寄与として

変位の変化率は速度だけで決まり、速度はすでに同じノードの状態なので、ソース項になります。2 つの力は支持自身の変位や速度も必要とするので、それぞれ関係にする必要があります。

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

Suspended mass の速度は 2 つの別々の寄与（Spring force と Damper force）を受け、それらは足し合わされます。このシリーズのほかのすべての例題が頼っているのと同じ加法の規則です。一方、変位に書き込むのはソース項だけなので、そこでは足し合わせは起こりません。

**状態**：

- $x$（`displacement`。直接読み取ります。ソース項は自身のノードしか読まないので source/target の接頭辞はありません）：Suspended mass 自身の変位。Kinematic source term が書き込みます
- $v$（`velocity`。ソース項は直接読み取り、両方の関係では `targetVelocity`）：Suspended mass 自身の速度。Spring force と Damper force が書き込みます
- $x_s$（`sourceDisplacement`）：Fixed support 自身の（固定された）変位。Spring force が読み取ります
- $v_s$（`sourceVelocity`）：Fixed support 自身の（固定された）速度。Damper force が読み取ります

**パラメーター**：

- $k$（`stiffness`）、$m$（`mass`）：Spring force
- $c$（`dampingCoefficient`）、$m$（別の `mass` のインスタンス。ここでは数値が同じですが、両者を自動でそろえる仕組みはありません）：Damper force

## 想定される挙動

質量は固定された支持のまわりで振動し、その間ダンパーが機械的エネルギーを散逸させます。運動エネルギーとばねの位置エネルギーの和は、シミュレーションを通して厳密に減少します。グローバルタイムステップごとに 4 つのローカルなサブステップを使います。基準シミュレーションでは、変位は最初の 0.1 m から、5 s で -0.034 m、10 s で 0.008 m へと減衰し、まだ振動しながら 0 に向かって小さくなっています。

## 単純化

ばねは線形、減衰は粘性で、運動は 1 次元に限られます。
