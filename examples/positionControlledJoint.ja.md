<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## 概要

ライブで動かせる目標角度に追従する関節です。制御器は関節自身の角度と角速度を読み取り、モーターに電力を送る電源電圧を動かします。関節に直接指令するのではなく、電気的な駆動の連鎖全体を通してループを閉じています。Position control の関係のエディターを開いて（または実行を見ながら）目標値のスライダーを動かすと、関節はオーバーシュートせず滑らかに、置いた位置にはっきりと落ち着きます。

## モデルの構成

- **Voltage source：** Position control が直接動かすので、固定の電源ではなく 0 V から始まります
- **Motor** と **Joint link：** Two Link Arm と同じアクチュエーターとリンクの組で、Rotational drive を使います。ただし 1 つ追加があります。Joint link は、この例題に固有の関節の粘性摩擦のソース項（$\dot{\omega}_{link} = -10\,\omega_{link}$）を余分に持ちます。必要な理由は「想定される挙動」で説明します
- **Position control：** リンク自身の角度*と*角速度を読み取り、角度をライブのパラメーター `setpointAngle`（開始値 1.2 rad）と比べ、累積した誤差と減衰の項の両方を電圧源に送ります

## 式

### 支配方程式

キルヒホッフの電圧則、リンクのニュートンの第 2 法則（Two Link Arm と同じく直接駆動）、リンク自身の運動学の関係です。

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

積分制御則は、「誤差を時間とともに蓄積する」を表す標準的な書き方です。

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### 関係とソース項の寄与として

積分制御則を微分すると、Konjugate の変化率の形にそのままなります。どの関係も導関数を計算し、$\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ はそれに合わせるための仕掛けを何も必要としません。

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

Position control 自身の変化率の式は、実は上の純粋な積分則に加えて 2 つ目の項を持っています。理由は「想定される挙動」を参照してください。

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**状態**：

- $\theta$（`sourceAngle`）と $\omega_{link}$（`sourceAngularVelocity`）：Joint link 自身の状態。どちらも Position control が読み取ります
- $i$（Rotational drive では `sourceCurrent`、Armature dynamics では `targetCurrent`）：Motor 自身の電流
- $\omega_{motor}$（`targetAngularVelocity`）：Motor 自身の角速度。Armature dynamics が逆起電力のために読み取りますが、このモデルでは駆動されません（Two Link Arm が記している隙間と同じです）
- $V$（`targetVoltage`）：Voltage source 自身の状態。Position control の出力で、Armature dynamics が読み取る入力です

**パラメーター**：

- $k_i$（`gain`）、$k_d'$（`rateGain`）、$\theta^{*}$（`setpointAngle`、ライブ）：Position control
- $R$（`resistance`）、$L$（`inductance`）、$k_e$（`backEmfConstant`）：Armature dynamics
- $k_t$（`torqueConstant`）、$J$（`momentOfInertia`）：Rotational drive
- 関節の摩擦のソース項自身の係数 $k_d$（10）は、名前の付いたパラメーターではなく、LaTeX の中の単なる数値リテラルです。ソース項はノード自身の状態しか割り当てられず、（関係と違って）独自のパラメーターの仕組みを持たないためです

## 想定される挙動

ここでは純粋な積分則だけでは不安定です。「ゲインを大きくすれば、または小さくすればよい」ではなく、*どんな*正のゲインでも構造的に不安定です。電圧（角度誤差の積分器）を電流（減衰のある 1 次遅れ）、角速度（電流の純粋な積分器）、角度（角速度の純粋な積分器）と連ねると、減衰の項が 1 つしかない 4 次のループになります。特性多項式を書くと $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$ となり、$\lambda^2$ と $\lambda^1$ の係数がちょうど 0 なので、ラウス・フルビッツの安定の必要条件をそもそも満たしません。これは導いただけでなく直接確かめました。手を加えないループの角度は 20 秒以内に数百ラジアンに達し、20 分の 1 のタイムステップで同じモデルを実行しても同じ発散がほぼそのまま再現されます。細かいタイムステップで直せる数値的なアーティファクトではなく、本物の連続時間の不安定性である証拠です。

2 つの減衰の項がこの隙間を埋めます。関節の摩擦（Joint link の追加のソース項）と速度フィードバック（Position control の `rateGain` の項で、リンク自身の角速度を読みます）です。どちらか一方だけでは足りません。同じ特性多項式の解析から、摩擦だけでは $\lambda^1$ の係数が 0 のまま、速度フィードバックだけでは $\lambda^2$ が 0 のままだとわかります。両方そろうとすべての係数が正になり、ここで使っている具体的な値（摩擦係数 10、速度ゲイン 10）は、同じ解析が予測する安定な範囲の中に余裕をもって入っています。両方があれば、電圧は 0 から滑らかに上がり、電流と角速度がそれに続き、角度はオーバーシュートせずに上がって目標値（既定で 1.2 rad）にぴったり落ち着き、角速度もそれとともに 0 に減衰します。シミュレーション中に目標値のスライダーを動かすと誤差が再び生じ、関節は新しい目標に滑らかに落ち着きます。

## 単純化

速度フィードバックは実在する標準的な手法（PID 制御器の微分項と同じ役割）ですが、本来「純粋な積分」の話の一部として出すことについては正直に述べておくべきでしょう。これはもはや純粋な積分制御器ではなく、積分に速度を加えた制御器です。この次数の制御対象では、純粋な形は実際には機能しないからです。関節の摩擦の値と速度ゲインは、実際の関節で計測した減衰ではなく、解析的に導いた安定な範囲に入っていることを確かめて調整しました。実際のロボットの関節の摩擦は、仮定するのではなく計測するものです。
