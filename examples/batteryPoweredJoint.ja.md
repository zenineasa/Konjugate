<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## 概要

1 つの関節のアクチュエーターですが、固定の電源ではなく消耗していくバッテリーで駆動され、抵抗による発熱の経路が 2 つ別々にあります。モーター自身の巻線の損失と、バッテリー自身の内部抵抗で、それぞれが同じ周囲の境界へ熱を伝えて逃がします。熱、電気、機械の挙動が 1 本の連続した連鎖で結合しています。これはセットの中の分野横断の代表例で、3 つの分野のテンプレートを別々に示すのではなく、1 つに結び付けています。

## モデルの構成

- **Battery：** 電圧、充電状態、自身の温度。実際のバッテリーの電気的な挙動と熱的な挙動は結合しているので、電気と熱の両方にまたがります
- **Motor** と **Load torque：** Single Joint Actuator と同じアクチュエーターの組
- **Motor housing：** モーターのケースを表す熱容量の塊で、周囲温度から始まります
- **Ambient air：** 温度が固定された境界
- **Resistive heating：** モーターの電流による I²R 損失で、ハウジングに注入されます
- **Internal resistance heating：** 同じ Resistive heating のテンプレートを 2 回目に使い、モーターの電流からバッテリー自身の温度へ注入します。必要なのは電流を持つ出発点と温度を持つ行き先だけなので、モーターの巻線と同じくらい正確にバッテリー自身の内部抵抗を表せます。抵抗はずっと小さく、熱容量は大きくして、バッテリーパック自身の特性を反映しています
- **Discharge：** 引き出した電流に比例してバッテリーの充電状態を減らします
- **Housing conduction、Battery conduction：** どちらも同じ Ambient air ノードへの*双方向*の Conduction の関係です。どちらかの物体から出る熱は、周囲に入る熱とおおよそ釣り合うだけでなく、厳密に等しくなります

## 式

### 支配方程式

電機子回路のキルヒホッフの電圧則と、ローターのニュートンの第 2 法則です。Single Joint Actuator と同じ組で、固定の電源の代わりにバッテリーがあるだけです。

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

バッテリーの放電は、引き出した電流に比例します。

$$\dot{Q}_{batt} = -\alpha i$$

I²R（ジュール）発熱です。巻線でもセル自身の内部抵抗でも、電流が流れるどの抵抗にも同じ法則が当てはまります。

$$C\dot{T} = Ri^2$$

2 つの熱的な物体の間の伝導についてのニュートンの冷却の法則です。

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### 関係とソース項の寄与として

このモデルのどの関係もエッジです。5 つのノードのどの状態も自身の状態だけからは計算できないので、ソース項はどこにもありません。

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Motor housing と Battery の温度はそれぞれ*2 つ*の別々の寄与（自身の発熱と自身の伝導の関係）を受け取り、Ambient air の温度は*両方*の伝導の関係から寄与を受け取ります。同じ状態を行き先とする複数の関係の寄与は足し合わされるという Konjugate の規則により、これらは合計されます。

**状態**：

- $V$（`sourceVoltage`）：Battery 自身の電圧。Armature dynamics が読み取ります
- $i$（Armature dynamics と Shaft dynamics では `targetCurrent`、Resistive heating、Internal resistance heating、Discharge では `sourceCurrent`）：Motor 自身の電流。電流を使う 5 つの関係すべてが読み取ります
- $\omega$（`targetAngularVelocity`）：Motor 自身の角速度。逆起電力のために読み取られ、Shaft dynamics が書き込みます
- $\tau_{load}$（`sourceTorque`）：Load torque 自身の状態。Shaft dynamics が読み取ります
- $T_{housing}$（Resistive heating では `targetTemperature`、Housing conduction では役割に応じて `sourceTemperature`/`targetTemperature`）：Motor housing 自身の温度
- $T_{batt}$（Internal resistance heating では `targetTemperature`、Battery conduction では `sourceTemperature`）：Battery 自身の温度
- $Q_{batt}$（`targetStateOfCharge`）：Battery 自身の充電状態。Discharge が書き込みます
- $T_{ambient}$（2 つの双方向の伝導の関係の反対側）：Ambient air 自身の温度

**パラメーター**：

- $R$（`resistance`）、$L$（`inductance`）、$k_e$（`backEmfConstant`）：Armature dynamics
- $k_t$（`torqueConstant`）、$b$（`viscousFriction`）、$J$（`rotorInertia`）：Shaft dynamics
- $R_{winding}$（`resistance`）、$C_{housing}$（`thermalCapacitance`）：Resistive heating
- $R_{internal}$（別の `resistance` のインスタンス）、$C_{batt}$（別の `thermalCapacitance` のインスタンス）：Internal resistance heating
- $\alpha$（`dischargeCoefficient`）：Discharge
- $k_1$（`conductance`）、$C_{housing}$（Resistive heating 自身の値と一致）：Housing conduction
- $k_2$（`conductance`）、$C_{batt}$（Internal resistance heating 自身の値と一致）：Battery conduction

## 想定される挙動

電流と角速度は Single Joint Actuator とまったく同じように上がって落ち着き、電流は 9.8 A 前後に落ち着きます。ハウジングとバッテリーはどちらも自身の I²R 損失で温まりますが、その速さは大きく違います。ハウジングは巻線の抵抗が大きく（2 Ω）熱容量が小さい（50 J/K）ので速く温まり（参照の実行では 60 s で 293.15 K → 424 K）、バッテリーは内部抵抗がずっと小さく（0.2 Ω）熱容量が大きい（100 J/K）ので、はるかにゆっくり温まります（同じ 60 s で → 328 K）。この対比自体が、小さなアクチュエーターの熱の収支全体でふつう巻線の損失が支配的になる理由を教える、もっともな題材になります。バッテリーの充電状態は、モーターが落ち着いた電流を引き出し続ける限り、着実に直線的に減っていきます。

ここでは Ambient air は受け身の傍観者ではありません。*両方*の伝導の関係から同時に実際の熱を受け取り、自身には出ていく経路がないので、その温度も上がります（同じ参照の実行で、同じ 60 s で → 368 K）。2 つの出どころからの寄与を同時に蓄積するので、バッテリー自身の上昇より速くなります。

## 単純化

バッテリーの電圧は充電状態にかかわらず一定のままで（実際のバッテリーは消耗するにつれて電圧が下がります）、放電係数は実際のセルの非線形な容量曲線ではなく、単純な線形の比例です。Resistive heating の巻線の抵抗と内部抵抗は、共通の物理モデルや実際の部品のデータシートから導いたものではなく、説明用に単純化した値です。

Ambient air の温度は、Thermal Equilibrium 型の双方向の関係にすでにある単純化を、よりはっきり示しています。式はそのような値を 1 つしか持たないので、どの Conduction の関係も*遠い側*が*自身の*熱容量のパラメーターを共有しているものとして扱います。入ってくる関係が 1 つならほどほどの近似ですが、ここでは入ってくる 2 つの関係が異なる熱容量（ハウジングからの 50 J/K、バッテリーからの 100 J/K）を使うので、Ambient air には一貫した実効的な熱容量がそもそもありません。実際には 2 つの別々の近似が同じ状態に降りてきて足し合わされているのです。本当の無限の境界や、次元の整合した記帳で複数の熱の経路を本当に受け取る 1 つのノードには、それぞれの関係ではなく受け取る側のノード自身に属する熱容量が必要です。これは共有パラメーターを使った双方向の関係で表せる範囲を超える、本物のモデル化の改良で、ここで取りつくろってよいものではありません。
