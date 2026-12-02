<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## 概要

独立に駆動される 3 つの関節（Shoulder、Elbow、Wrist）を、Two Link Arm が 2 つをつなぐのと同じ方法で連ねたモデルで、それぞれ同じ Motor/Rotational link/Armature dynamics/Rotational drive のテンプレートのパターンで作られています。Two Link Arm の主題はパターンが組み合わせられること自体でしたが、この例題の主題は、物理的に妥当な先細りで 3 段に組み合わせたときに何が起こるかです。実際のアームの外側の関節がふつう非力なアクチュエーターを持つように、電圧は連鎖に沿って下がり（24 V、18 V、12 V）、実際のアームの外側のリンクがそれを支える部分より軽いように、慣性モーメントはさらに速く下がります（0.02、0.01、0.005 kg·m²）。2 つの先細りは打ち消し合いません。軽く非力な Wrist は、3 つの中で最も遅いのではなく*最も速く*加速することになります。

## モデルの構成

- **Shoulder supply → Shoulder motor → Shoulder link：** 24 V、慣性モーメント 0.02 kg·m²
- **Elbow supply → Elbow motor → Elbow link：** 18 V、慣性モーメント 0.01 kg·m²
- **Wrist supply → Wrist motor → Wrist link：** 12 V、慣性モーメント 0.005 kg·m²

3 つの関節は、電機子の抵抗、インダクタンス、逆起電力定数、トルク定数を共有し、違うのは電源電圧と慣性モーメントだけです。そのため、上で述べた先細りだけが関節ごとの挙動を分けています。Two Link Arm と同じく、各リンクは固定の Torque load ではなく、**Rotational drive** が駆動する **Rotational link**（自身の角度と角速度を持ち、一方を積分してもう一方を得る、自身を参照するソース項を持ちます）です。主題は既知の外乱ではなく、各関節自身の動く角度です。

## 式

### 支配方程式

各関節の電機子回路のキルヒホッフの電圧則です。

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

各リンクのニュートンの第 2 法則。直接駆動され、摩擦や負荷の項は別にありません。

$$J\dot{\omega}_{link} = k_t i$$

各リンク自身の運動学の関係。角度は自身の角速度の積分です。

$$\dot{\theta} = \omega_{link}$$

### 関係とソース項の寄与として

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**状態**（関節ごと）：

- $V$（`sourceVoltage`）：Joint supply 自身の電圧。Armature dynamics が読み取ります
- $i$（Armature dynamics では `targetCurrent`、Rotational drive では `sourceCurrent`）：Motor 自身の電流。Motor は一方の行き先でもう一方の出発点なので、*両方*の関係が別々の割り当ての名前で読み取ります
- $\omega_{motor}$（`targetAngularVelocity`）：Motor 自身の角速度。Armature dynamics が逆起電力のために読み取ります。ただし下の「想定される挙動」で説明するとおり、このモデルの中でこれに書き込むものは何もありません
- $\omega_{link}$：Joint link 自身の角速度。Rotational drive の出力で、リンク自身の運動学のソース項が直接読み取ります（ソース項なので役割の接頭辞はありません）

**パラメーター**（3 つの関節で共有）：

- $R$（`resistance`）= 2 Ω、$L$（`inductance`）= 0.5 H、$k_e$（`backEmfConstant`）= 0.1 V·s/rad：Armature dynamics
- $k_t$（`torqueConstant`）= 0.1 N·m/A：Rotational drive。$J$（`momentOfInertia`）は関節ごとに異なります（「モデルの構成」を参照）

## 想定される挙動

Two Link Arm とまったく同じく、Rotational drive は角速度を*リンク*に書き込み、モーター自身の `angularVelocity` の状態には決して書き込みません。そのため Armature dynamics の逆起電力の項はシミュレーションを通して 0 のままで、どの関節の電流も、逆起電力で制限された値ではなく、すっきりと $V/R$ に落ち着きます。モデルを実行して確認したとおり、**12 A**（Shoulder）、**9 A**（Elbow）、**6 A**（Wrist）です。電流が落ち着き、逆らうものがないので、各リンクは一定の角加速度 $k_t i/J$ でいつまでも加速します。これもモデルを実行し、電流が落ち着いた後の角速度の傾きを読んで確認しました：**60 rad/s²**（Shoulder）、**90 rad/s²**（Elbow）、**120 rad/s²**（Wrist）。

この順序こそ、この例題がある理由です。電圧も電流も連鎖に沿って単調に下がり、Wrist が引き込む電流は 3 つで最も少なく、Shoulder のちょうど半分です。そのため Wrist が生むトルクも最も小さくなります（$k_t i$：Shoulder の 1.2 N·m から Wrist の 0.6 N·m へ、これもちょうど半分）。もし慣性モーメントがほかのパラメーターと同じく関節間で共有されていれば、トルクだけで順序が決まり、Wrist が最も遅く加速するはずです。そうならないのは、慣性モーメントがトルクより*速く*下がるからです。Wrist では Shoulder の 4 分の 1 になり、トルクは半分にしかなりません。そのため小さい分母が勝ち、Wrist が 3 つの中で最大の角加速度を持つことになります。同じ 2 つの先細りの構造は、実際の多段関節のアームにも当てはまります。連鎖に沿って速く下がるのが駆動力と支える質量のどちらかによって、どちらの端が最も速く動くかが決まり、それは電圧だけから予想する端とは限りません。

## 単純化

Two Link Arm とまったく同じです。3 つの関節は完全に独立しており（これは 3 つの独立したアクチュエーターのモデルで、外側のリンク自身の重さと姿勢がその上流のすべての関節の負荷になる、実際のアームの連成した動力学ではありません。その結合を作るには、テンプレートのパターンで表せる範囲を超えた本格的なマルチボディの動力学が必要です）、各関節はモーター自身の `angularVelocity` とリンクの `angularVelocity` を、つながりのない 2 つの別々の状態として持つため、逆起電力がここで実際に運動に逆らうことはありません。これを土台に作り込むときは、各関節の 3 つのノードをサブシステムにまとめると、3 つを見た目のうえで整理しておけます。サブシステムがないと、この連鎖は 2 つのときよりも「1 本のアーム」として読み取りにくいので、なおさらです。
