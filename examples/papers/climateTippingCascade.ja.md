<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## 概要

気候のうち別の状態へ転換しうる 4 つの部分、つまりグリーンランド氷床と西南極氷床、大西洋子午面循環（AMOC）、アマゾンの熱帯雨林は、変化するにつれて互いを引き合います。このモデルは、Wunderling ら（2021）の概念的なネットワークを、彼らが公表した例のパラメーターで作り直したものです。1.6 °C の温暖化でグリーンランドが転換し、その融解水と海面上昇が続いて西南極を転換点の向こうへ引き込みます。

## モデルの構成

- **Greenland Ice Sheet、West Antarctic Ice Sheet、AMOC、Amazon rainforest：** 転換要素ごとに 1 つのノードで、それぞれ 1 つの状態 $x$ を持ちます。−1 が現在の状態（氷に覆われている、強い循環、熱帯雨林）、+1 が転換後の状態（ほぼ氷がない、崩壊、サバンナ）です。どの要素も −1 から始まります。
- **7 つの関係：** 論文がモデル化した相互作用ごとに 1 つで、それぞれが指す先の要素を、出発点の要素の変化につれて大きくなる量だけ押します。Greenland → AMOC、Greenland → West Antarctica、West Antarctica → Greenland、AMOC → West Antarctica は不安定化させ、AMOC → Greenland は安定化させます。符号がはっきりしない AMOC → Amazon と West Antarctica → AMOC は、論文の例と同じく 0 です。
- **共有パラメーター：** 地球の温暖化と相互作用の強さ $d$ はどちらも**ライブ**なので、デスクトップアプリでは実行中に変更できます。各要素の臨界温度と時間スケール、各結合の強さは、すべて「パラメーター」の表の 1 か所で設定します。
- **実行構成「150,000 years」：** 適応型（Dormand–Prince）、相対許容誤差 1e-8、100 年ごとにサンプル。Konjugate は時間を秒で数えます。ここでは 1 秒が 1 年を表します。150,000 秒実行してください。

## 式

### 支配方程式

各要素はカスプ、つまり 2 つのしきい値の間に 2 つの安定状態を持つ折り目に従い、温暖化 $\Delta T$ に駆動され、ほかの要素に押されます（論文の式 3）。

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

単独では、要素は $\Delta T$ が臨界温度 $T_{limit,i}$ を超えると下側の状態を離れます。結合は、出発点の要素が開始時の状態 $x_j = -1$ にある間は 0 で、その要素が転換するにつれて大きくなります。

### 関係とソース項の寄与として

- 各要素自身のソース項は $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$ を与えます。
- 各関係 $j \to i$ は、指す先の要素に $d\,s_{ij}\,(x_j + 1)/\tau_i$ を与えます。

**パラメーター**：地球の温暖化 $\Delta T$ = 産業革命前より 1.6 K 高い（`warming`）、相互作用の強さ $d$ = 0.16（`d`）。臨界温度（`tLimitGreenland`、`tLimitWestAntarctica`、`tLimitAmoc`、`tLimitAmazon`）：1.55、5.0、5.5、3.8 K。時間スケール（`tauGreenland`、`tauWestAntarctica`、`tauAmoc`、`tauAmazon`）：1,865.5、913.7、114.2、19.0 年。論文の 4,900 : 2,400 : 300 : 50 年の比に従い、臨界温度 1.8 °C のグリーンランドが単独で 4 °C の温暖化のもと 4,900 年で −1 から +1 に移るように縮尺しています。結合の強さ $s_{ij}$（`sGreenlandAmoc` など）：Greenland → AMOC 0.64、AMOC → Greenland −0.57、Greenland → West Antarctica 0.77、West Antarctica → Greenland 0.13、AMOC → West Antarctica 0.12、符号がはっきりしない 2 つの結合は 0。

## 想定される挙動

1.6 °C、$d$ = 0.16 では、グリーンランドが 51,700 年後に折り目の中央（$x$ = 0）を越え、それに引かれた西南極が 75,200 年後に越えます。どちらも +1.16 付近に落ち着きます。AMOC は転換せずに −0.74 まで弱まり、アマゾンは −0.91 にとどまります。論文と同じく、$1/\sqrt{3}$ より上に落ち着いた要素を転換したとみなします。

1.4、1.5、1.6、1.7 °C と相互作用の強さ 0.08、0.16、0.24 で実行すると、モデルは論文の図 3 のすべてのパネルを再現します。1.4 °C と 1.5 °C では何も転換しません。1.6 °C と 1.7 °C では、0.08 でグリーンランドだけが転換し、0.16 で西南極を道連れにし、0.24 で西南極と AMOC を道連れにします。相互作用が強いほどグリーンランドの転換は遅れます（1.6 °C で 51,700 年後ではなく 95,300 年後）。弱まる AMOC がグリーンランドをより冷やすためですが、その後 2 つの要素を道連れにします。これらすべての実行で、状態は SciPy の DOP853 を許容誤差 1e-10 で使った独立な解と最大でも 0.000027 しか違いません。

## 単純化

- これは予測ではなく概念モデルです。各要素は 2 つの状態を持つ 1 つの数にすぎず、論文自身も絶対的な時間を文字どおりに受け取らないよう注意しています。意味があるのは時間どうしの比較だけです。
- グリーンランドの臨界温度は 1.55 °C です。論文の補足資料には 1.6 °C と記されていますが、ちょうど 1.6 °C の温暖化ではグリーンランドが折り目の縁にとどまって転換せず、図 3 では転換しています。1.49～1.555 °C のどの値でも図 3 がすべて再現され、1.55 はそのうち四捨五入すると記載の 1.6 になる値です。
- パラメーターは論文のアンサンブルの 1 回の抽出であって、最良推定ではありません。論文は各臨界温度を公表された範囲（グリーンランド 0.8～3.2 °C、西南極 0.8～5.5 °C、AMOC 3.5～6.0 °C、アマゾン 3.5～4.5 °C）から、各結合の強さを専門家への聞き取りから、何百万回も抽出しています。
- 論文の平衡実験と同じく、温暖化は 1 回の実行の間一定に保たれます。転換したものは転換したままです。上の実行の終わりから温暖化を 0 °C に戻して始めても、グリーンランドと西南極は +1.02 と +1.11 に落ち着き、転換したままです。温暖化が 0 より上である限り、折り目の上側の状態は続くからです。
- 符号がはっきりしない 2 つの結合は 0 のままなので、アマゾンは AMOC に追随できません。AMOC → Amazon に最大値の 0.4（`sAmocAmazon`）を与えると、アマゾン自身の臨界温度は 3.8 °C なのに、$d$ = 0.24 では 2.0 °C で AMOC に続いて転換します。

## 出典

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619：モデル、そのパラメーターの範囲、補足資料の表 S1。
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176：論文の結果の計算に使われたソフトウェア。
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046：結合の強さの出典である専門家への聞き取り。
