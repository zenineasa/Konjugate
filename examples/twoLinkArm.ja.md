<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## 概要

独立に駆動される 2 つの関節で、それぞれモーターが自身の回転リンクを駆動します。同じ Motor/Rotational link/Armature dynamics/Rotational drive のテンプレートを 2 回当てはめて組み立てています。新しい物理が主題ではなく、これらのテンプレートが組み合わせられることを示すのが目的です。1 つの関節を作る 4 つのテンプレートのパターンそのままで、2 つ目の関節も同じように簡単に作れ、値を選ぶ以外に書くものはありません。

## モデルの構成

- **Joint 1 supply → Joint 1 motor → Joint 1 link：** 24 V の電源が 1 つ目の関節を駆動します
- **Joint 2 supply → Joint 2 motor → Joint 2 link：** 12 V の電源が 2 つ目の関節を駆動します。駆動電圧が半分なので、2 つの関節は目に見えて異なる速さで振れます
- Single Joint Actuator と違い、ここの各リンクは固定の Torque load ではなく **Rotational link**（自身の角度と角速度を持ち、一方を積分してもう一方を得る、自身を参照するソース項を持ちます）です。既知の外乱に対抗するのではなく、各関節自身の動く角度を追うのが目的だからです。そのために **Rotational drive** があります。Single Joint Actuator の例題が使う **Shaft dynamics** ではなく、モーターをリンクの慣性に直接つなぎます。

## 式

### 支配方程式

電機子回路のキルヒホッフの電圧則です。

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

リンクのニュートンの第 2 法則。直接駆動され、摩擦や負荷の項は別にありません。

$$J\dot{\omega}_{link} = k_t i$$

リンク自身の運動学の関係。角度は自身の角速度の積分です。

$$\dot{\theta} = \omega_{link}$$

### 関係とソース項の寄与として

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**状態**：

- $V$（`sourceVoltage`）：Joint supply 自身の電圧。Armature dynamics が読み取ります
- $i$（Armature dynamics では `targetCurrent`、Rotational drive では `sourceCurrent`）：Motor 自身の電流。Motor は一方の行き先でもう一方の出発点なので、*両方*の関係が別々の割り当ての名前で読み取ります
- $\omega_{motor}$（`targetAngularVelocity`）：Motor 自身の角速度。Armature dynamics が逆起電力のために読み取ります。ただし下の「想定される挙動」で説明するとおり、このモデルの中でこれに書き込むものは何もありません
- $\omega_{link}$：Joint link 自身の角速度。Rotational drive の出力で、リンク自身の運動学のソース項が直接読み取ります（ソース項なので役割の接頭辞はありません）

**パラメーター**：

- $R$（`resistance`）、$L$（`inductance`）、$k_e$（`backEmfConstant`）：Armature dynamics
- $k_t$（`torqueConstant`）、$J$（`momentOfInertia`）：Rotational drive

## 想定される挙動

電流はすばやく上がり、逆起電力で制限された値ではなく $V/R$（Joint 1 で 12 A、Joint 2 で 6 A）に落ち着きます。Rotational drive が角速度をモーター自身の `angularVelocity` の状態ではなく*リンク*に書き込むため、Armature dynamics の逆起電力の項（モーター自身の角速度を読みます）は動きをまったく見ず、シミュレーションを通してちょうど 0 のままだからです。電流が落ち着き、逆らうものがないので、リンクも一定の角速度には収束せず、一定の角加速度（$k_t i/J$：Joint 1 で 120 rad/s²、Joint 2 で 60 rad/s²）でいつまでも加速し、角度は際限なく大きくなります。どちらも同じ原因によるものです。Rotational drive は意図的にモーター → リンクの関係で、モーター自身の速度の状態に戻る経路がありません。

## 単純化

2 つの関節は完全に独立しています。これは 2 つの独立したアクチュエーターのモデルで、2 つ目のリンク自身の慣性と姿勢が 1 つ目の関節のモーターの負荷になる、実際の 2 リンクアームの連成した動力学ではありません。その結合を作るには、テンプレートの組で表せる範囲を超えた本格的なマルチボディの動力学（共有する慣性の項、重力に依存する負荷）が必要です。これを土台に作り込むときは、各関節の 3 つのノードをサブシステムにまとめると、2 つを見た目のうえで整理しておけます。

上で述べたモーターとリンクの状態の分割自体も、はっきり名前を挙げておくべき単純化です。実際のダイレクトドライブの関節には物理的に回る質量が 1 つしかありませんが、このモデルはモーター自身の `angularVelocity` とリンクの `angularVelocity` を、両者を結ぶ式のない 2 つの別々の状態として持ちます。この例題ではモーター自身の速度を何にも使わないので問題ありませんが、閉ループによってその欠けた結合が精度だけでなく安定性にも効くようになったとき、Position Controlled Joint が（明示的な速度フィードバックの項で）埋めなければならなかったのが、まさにこの種の隙間です。
