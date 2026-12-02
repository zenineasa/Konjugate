<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## 概要

バッテリーモジュールは電気的な損失で発熱し、限られた量の密閉空気と対流で熱をやり取りします。

## モデルの構成

- **Battery module：** 温度と充電状態
- **Enclosed air：** 空気の温度
- **Electrical losses：** 指定された熱流
- **Air convection gain / Battery convection loss：** 互いに補い合うエネルギー伝達の関係

## 式

### 支配方程式

バッテリーと密閉空気の間の対流熱伝達を表すニュートンの冷却則です。

$$Q_{conv} = hA(T_b-T_a)$$

各物体のエネルギー収支。入る熱から出る熱を引き、熱容量で割ります。

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### 関係とソース項の寄与として

この例題はコンポーネントライブラリの*双方向*の関係（このシリーズのほかの例題、たとえば Battery Powered Joint の Conduction で使われています）より前に作られたため、同じ対流の法則を手で 2 回書いています。向きごとに 1 回ずつで、それぞれが 1 つを共有させられることなく独自の熱容量を使えます。

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

Battery module の温度は 2 つの別々の寄与（Battery convection loss と Heat source）を受け、それらは足し合わされます。このシリーズのほかのすべての例題が頼っているのと同じ加法の規則です。

**状態**：

- $T_b$（Air convection gain では `sourceTemperature`、Battery convection loss と Heat source では `targetTemperature`）：Battery module 自身の温度
- $T_a$（Air convection gain では `targetTemperature`、Battery convection loss では `sourceTemperature`）：Enclosed air 自身の温度
- $Q_{loss}$（`sourceQDot`）：Electrical losses 自身の状態。Heat source が読み取ります

**パラメーター**：

- $h$（`heatTransferCoefficient`）、$A$（`surfaceArea`）、$C_a$（`airThermalCapacitance`）：Air convection gain
- $h$、$A$（別のインスタンス。ここでは数値が同じですがリンクされていません）、$C_b$（`batteryThermalCapacitance`）：Battery convection loss
- $C_b$（`heatCapacity`。Battery convection loss 自身のものとは別のパラメーターのインスタンスで、ここでは数値が同じですが、両者を自動でそろえる仕組みはありません）：Heat source

## 想定される挙動

初めは熱いバッテリーが冷え、密閉空気が温まり、両者の合計のエネルギーは電気的な損失の入力の分だけ増えます。数値の回帰テストはグローバルタイムステップ 0.01 s で 1 s 実行します。

## 単純化

温度は空間的に一様で、材料特性は一定です。放射と構造の支持部を通る伝導は省いています。
