<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## 概要

100 kg の集中定数の水を一定の 2 kW の電気ヒーターで加熱し、同時に周囲の空気へ熱を逃がします。このシリーズで最も単純な熱の例題で、双方向の関係も複数ノードにまたがる連鎖もなく、同じ状態に 2 つの独立した寄与が加わるだけです。

## モデルの構成

- **Water tank：** 水温。開始値は 293.15 K
- **Electric heater：** 固定の 2 kW の指定熱流
- **Ambient air：** 293.15 K に固定された温度境界
- **Heater input / Ambient heat loss：** 2 つの独立した熱の関係。どちらもタンク自身の温度に書き込みます

## 式

### 支配方程式

ヒーターからの指定された熱の注入と、タンクから周囲への熱損失を表すニュートンの冷却則です。

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### 関係とソース項の寄与として

どちらの関係も*もう一方*のノードの状態（ヒーター自身の熱流、または周囲自身の温度）を必要とするので、ソース項にはできません。それぞれが独立した関係です。

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

Water tank の温度は 2 つの別々の寄与（Heater input と Ambient heat loss）を受け、それらは足し合わされます。このシリーズのほかのすべての例題が頼っているのと同じ加法の規則です。

**状態**：

- $Q_{heater}$（`sourceQDot`）：Electric heater 自身の状態。Heater input が読み取ります
- $T$（両方の関係の `targetTemperature`）：Water tank 自身の温度。両方が書き込みます
- $T_{ambient}$（`sourceTemperature`）：Ambient air 自身の温度。Ambient heat loss が読み取ります

**パラメーター**：

- $C_{water}$（`waterThermalCapacitance`）：Heater input
- $UA$（`heatLossCoefficient`）、$C_{water}$（別の `waterThermalCapacitance`。ここでは数値が同じですが、両者を自動でそろえる仕組みはありません）：Ambient heat loss

## 想定される挙動

水温は、ヒーターの出力と周囲への損失で決まる定常値に向かって単調に上がり、1 時間の基準シミュレーション（グローバルタイムステップ 1 s）の終わりに 309.31 K に達します。この時点でも約 426 K の理論的な定常状態に向かって上昇中で、このシミュレーションではとても届きません。

## 単純化

タンクは完全に混合されており、水の質量、熱容量、総括熱損失係数は一定です。
