<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## 概要

2 つの熱ゾーンが、それぞれ自身の外皮を通して冷たい外気へ熱を失い、室内の間仕切りを通して互いに熱をやり取りします。このシリーズで唯一、熱のノードが 2 つより多い例題で、間仕切りを 1 つの双方向の関係ではなく、2 つの通常の向きのある関係としてモデル化する方法も示します。

## モデルの構成

- **Living room：** 空気の温度。開始値は 295.15 K
- **Bedroom：** 空気の温度。開始値は 290.15 K
- **Outdoor air：** 278.15 K に固定された温度境界
- **Living room envelope loss / Bedroom envelope loss：** 外気からゾーンへの独立した関係。それぞれ独自の外皮の熱コンダクタンスと熱容量を持ちます
- **Heat transfer to living room / Heat transfer to bedroom：** 間仕切り。1 つの双方向の関係ではなく、2 つの別々の向きのある関係として書いています

## 式

### 支配方程式

各ゾーンは自身の外皮を通して外気へ熱を失い、共有する間仕切りを通してもう一方のゾーンと熱をやり取りします。

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### 関係とソース項の寄与として

ここのどの関係もほかのノードの状態を必要とするので、このモデルにはソース項がまったくありません。支配方程式の項ごとに 1 つ、計 4 つの関係です。

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

Thermal Equilibrium の 1 つの双方向の Conduction 関係とは違い、ここの間仕切りは 2 つの別々の向きのある関係で、同じ間仕切りの熱コンダクタンス（80 W/K）を共有しつつ、それぞれ自身のゾーンの熱容量を持ちます。Battery Powered Joint の Ambient air が複数の伝導の関係を受けるときに直面するのと同じトレードオフで、ここでは双方向の機能に 1 回頼る代わりに手で 2 回書いています。各ゾーンの温度は 2 つの別々の寄与（自身の外皮からの損失と、間仕切りの伝熱の自分の側）を受け、それらは足し合わされます。

**状態**：

- $T_o$（両方の外皮の損失の関係の `sourceTemperature`）：Outdoor air 自身の温度
- $T_{living}$（Living room envelope loss と Heat transfer to living room では `targetTemperature`、Heat transfer to bedroom では `sourceTemperature`）：Living room 自身の温度
- $T_{bed}$（Bedroom envelope loss と Heat transfer to bedroom では `targetTemperature`、Heat transfer to living room では `sourceTemperature`）：Bedroom 自身の温度

**パラメーター**：

- $U_{env,living}$（`envelopeConductance`）、$C_{living}$（`zoneThermalCapacitance`）：Living room envelope loss
- $U_{env,bed}$（別の `envelopeConductance` のインスタンス）、$C_{bed}$（別の `zoneThermalCapacitance` のインスタンス）：Bedroom envelope loss
- $U_p$（`partitionConductance`）、$C_{living}$（別のインスタンス。Living room envelope loss 自身の値と同じ）：Heat transfer to living room
- $U_p$（別のインスタンス。数値は同じ）、$C_{bed}$（別のインスタンス。Bedroom envelope loss 自身の値と同じ）：Heat transfer to bedroom

## 想定される挙動

どちらの部屋も外気に向かって冷えながら、間仕切りを通して互いに近づきます。リビングは初めのほうが暖かく（295.15 K と 290.15 K）、1 時間の基準シミュレーションを通してずっと暖かいままで、終わりには寝室の 286.51 K に対して 287.52 K になります。

## 単純化

各ゾーンは 1 つの熱容量です。日射取得、在室者、すき間風、空調設備は省いています。
