---
type: Questionnaire
title: Japanese glossary questionnaire
description: Konjugate's core terms for a Japanese-speaking engineer to choose their Japanese words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Japanese, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, japanese]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Japanese glossary questionnaire

**日本語での説明：** Konjugate は動的システムをモデル化し、シミュレーションするためのソフトウェアです。日本語に翻訳する前に、77 の専門用語について、どの日本語を使うかを決めたいと考えています。各用語には、意味、アプリのどこに出てくるか、2〜3 の訳語候補とその根拠（同種のエンジニアリングソフトウェア、規格、教科書での言い方）、そして私たちの推奨を載せています。**Your choice** の欄には、エンジニアとして自然だと思う語をご記入ください。候補にない語でも構いません。**Note** の欄には、参考になりそうなことを自由にお書きください。推奨のままでよければ「ok」とだけ書いていただければ十分です。

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Japanese text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a Japanese speaker looks over the app afterwards.

Conventions already chosen, which you may question too: polite です/ます style in sentences and plain noun or verb forms on buttons and labels (「実行」, 「保存」); Japanese corner brackets for quotes (「…」, 『…』 inside); katakana loan words with the final long vowel written, as Microsoft's Japanese style and MathWorks do (パラメーター, コンピューター, コントローラー), though OMEdit writes パラメータ (please say under **Note** on *parameter* if your field prefers the short form, and we will apply it throughout); full-width punctuation (、。「」) in sentences, half-width digits and units; English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [OM] | OpenModelica's editor OMEdit, its Japanese interface translation `OMEdit_ja.ts` ([GitHub](https://github.com/OpenModelica/OpenModelica/blob/master/OMEdit/OMEditLIB/Resources/nls/OMEdit_ja.ts)); about a third of its messages are translated, and those cited here are among them unless marked *unfinished*. |
| [MW] | MathWorks' Japanese documentation for Simulink: the relative tolerance (相対許容誤差, 可変ステップ ソルバー) ([jp.mathworks.com](https://jp.mathworks.com/help/simulink/gui/relativetolerance.html)), subsystems (サブシステム, 入力ポート, 出力ポート, 信号ポート) ([jp.mathworks.com](https://jp.mathworks.com/help/simulink/subsystems.html)), saving and resuming from an operating point (動作点) ([jp.mathworks.com](https://jp.mathworks.com/help/simulink/ug/initial-state-operating-point-resume-simulation.html)), DC servo motor parameter estimation (パラメーター推定) ([jp.mathworks.com](https://jp.mathworks.com/help/sldo/ug/dc-servo-motor-parameter-estimation.html)). MathWorks' site refuses automated reading, so its wording was taken from search-engine excerpts of these pages; please correct it from your own MATLAB if it differs. |
| [NI] | NI LabVIEW documentation in Japanese: *ノードをサイズ変更する* ([ni.com](https://www.ni.com/docs/ja-JP/bundle/labview/page/resizing-nodes.html)), block diagram objects ([ni.com](https://www.ni.com/docs/ja-JP/bundle/labview/page/block-diagram-objects.html)), *オブジェクトを自動配線する* ([ni.com](https://www.ni.com/docs/ja-JP/bundle/labview/page/automatically-wiring-objects.html)): ノード, 端子, コネクタペーン. |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in Japanese tools, as in [OM]: 「Model ExchangeとCo-Simulation」 (marked *unfinished* there, that is, not yet reviewed). |
| [CT] | Control engineering course notes: 山形大学, *制御工学演習：現代制御* (状態方程式, 初期値応答) ([PDF](https://mulab.yz.yamagata-u.ac.jp/library/0c2.pdf)); 長崎大学, *第1章 状態方程式* ([PDF](https://nagasaki-u.repo.nii.ac.jp/record/2483/files/Chapter%201.pdf)); 宮崎, *動的システム入門* (状態変数) ([PDF](https://ktysd.github.io/lec/dsys/files/Miyazaki_book2012.pdf)). |
| [KU] | 三井斌友, *常微分方程式離散変数法における最近の動向*, 京都大学数理解析研究所講究録 ([PDF](https://repository.kulib.kyoto-u.ac.jp/dspace/bitstream/2433/61095/1/0990-13.pdf)), writing of stiff systems as 「stiff系」. |
| [FV] | 中島研吾, 東京大学情報基盤センター, *有限体積法* lecture (一次元熱伝導, 体積発熱) ([PDF](https://www.cc.u-tokyo.ac.jp/events/lectures/17/fvm-1.pdf)). |
| [DT] | 総務省, *令和5年版 情報通信白書*, 「デジタルツイン」 ([soumu.go.jp](https://www.soumu.go.jp/johotsusintokei/whitepaper/ja/r05/html/nd131220.html)). |
| [HV] | @IT, *仮想マシンの状態を保存する「チェックポイント」* ([itmedia.co.jp](https://atmarkit.itmedia.co.jp/ait/articles/2009/10/news017.html)): Hyper-V's 「チェックポイント」, which was earlier called 「スナップショット」. |

Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL and Ansys were looked for too, but their Japanese wording could not be checked from public pages, so they are not cited. If you use one of them in Japanese, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **ノード**: LabVIEW's word for the objects of its block diagram (「ノードをサイズ変更する」 [NI]); also graph theory's word. · **ブロック**: Simulink's word, for a block of a block diagram (general usage). · **要素**: general usage for a part of a model.
- **Recommended:** ノード
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **関係**: the plain translation, general usage. · **接続**: OMEdit's word for a line joining two components (「コネクションを作成」, 「接続」 [OM]), but there it carries no equation of its own. · **リレーション**: the loan word, general usage in software.
- **Recommended:** 関係 (接続 would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **関係グループ** (follows the word for relationship). · **関係のグループ**.
- **Recommended:** 関係グループ
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **状態**: control engineering's 「状態方程式」 [CT]. · **状態変数**: course notes define the state as 状態変数 [CT]. · **状態量**: general usage in thermodynamics and control.
- **Recommended:** 状態 (状態変数 where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **レート** (keep the English sound, as a name of a kind). · **変化率**: general usage, says what it is. · **微分**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** 変化率
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **更新**: general usage. · **アップデート**: the loan word. · **代入**: says what happens, less common.
- **Recommended:** 更新
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **ステップ内で収束させる**: numerics' word for iterating until agreement (general usage). · **ステップ内で反復する**. · **整定**: control engineering's word for coming to rest, but there over time, not within a step.
- **Recommended:** 収束させる (「ステップ内で収束させる」; 「収束しませんでした」)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **ステップごとに1回** · **1ステップにつき1回**
- **Recommended:** ステップごとに1回
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **ソース項**: general usage in Japanese CFD and heat transfer. · **生成項**: general usage in transport phenomena. · **発熱項**: heat transfer's own word; the finite-volume lecture speaks of 「体積発熱」 [FV], but it fits heat only.
- **Recommended:** ソース項
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **パラメーター**: MathWorks' spelling [MW]. · **パラメータ**: OMEdit's spelling (「Parameters → パラメータ」 [OM]).
- **Recommended:** パラメーター (see the long-vowel convention above)
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **共有パラメーター** · **グローバルパラメーター**: the usual word in simulation tools for a project-wide value (general usage). · **プロジェクトパラメーター**.
- **Recommended:** 共有パラメーター (グローバル suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **ライブパラメーター** · **実行中に変更できるパラメーター** · **オンライン調整パラメーター**
- **Recommended:** ライブパラメーター
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **時系列**: general usage for values over time. · **スケジュール**: the loan word, but suggests appointments. · **時間プロファイル**: general usage in process engineering.
- **Recommended:** 時系列
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **データ点**: general usage for a given point between which one interpolates. · **サンプル**: signal processing's word (Simulink's 「サンプル時間」, general usage). · **標本**: statistics' word, a different sense.
- **Recommended:** データ点 for schedules; 計測値 for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **式**: general usage, short for a tab. · **方程式**: general mathematical usage. · **等式**: OMEdit's word (「Equations → 等式」 [OM]).
- **Recommended:** 式 (方程式 in explanations)
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **記号** · **量記号**: the JIS word for a quantity's letter (general usage in engineering). · **シンボル**.
- **Recommended:** 記号 (量記号 is right but long for a column header)
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **単位**: [OM] (「Unit → 単位」).
- **Recommended:** 単位
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **初期値**: course notes (「初期値応答」 [CT]). · **開始値**: Modelica's `start` attribute, general usage. · **初期状態**: [CT], but for the whole system's state.
- **Recommended:** 初期値
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **微分**: general usage, also for the value. · **導関数**: mathematics' strict word for the function.
- **Recommended:** 微分
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **コンポーネント**: [OM] (「Component → コンポーネント」). · **部品**: also in [OM]'s messages (「部品%1を…」).
- **Recommended:** コンポーネント
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **コンポーネントライブラリ**: following [OM] (「Libraries → ライブラリ」). · **部品ライブラリ**.
- **Recommended:** コンポーネントライブラリ
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **サブシステム**: Simulink's word [MW]. · **部分システム**: the plain Japanese, general usage. · **サブモデル**: Modelica tools' word for a submodel, general usage.
- **Recommended:** サブシステム
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **ポート**: Simulink's 「入力ポート」, 「出力ポート」 [MW]. · **端子**: LabVIEW's word [NI]. · **コネクタ**: Modelica's `connector`, as [OM] has it (「入力コネクタピンの生成」), a stricter idea.
- **Recommended:** ポート
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **公開**: the word the app uses today ("パラメーターを公開"), general usage. · **外部に出す**: general usage, plainer. · **露出**: a literal rendering, unusual in Japanese software.
- **Recommended:** 公開
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **解除**: the word the app uses today ("サブシステムを解除"), general usage. · **グループ解除**: general usage in drawing programs for ungrouping. · **解体**: general usage, stronger.
- **Recommended:** 解除
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **入力 / 出力**: [OM] (「Output → 出力」), [MW].
- **Recommended:** 入力 / 出力
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **信号**: Simulink's 「信号ポート」 [MW]. · **シグナル**: the loan word.
- **Recommended:** 信号
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **キャンバス**: general usage in drawing software. · **作業領域**. · **ダイアグラムビュー**: [OM] for its model drawing (「Diagram View → ダイアグラムビュー」), though Konjugate's is 3D.
- **Recommended:** キャンバス
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **カード** (literal) · **編集パネル** · **プロパティ**: many tools show an element's settings under 「プロパティ」 (general usage).
- **Recommended:** カード, if it reads naturally to you; otherwise 編集パネル
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **プロジェクト**: general usage in engineering software.
- **Recommended:** プロジェクト
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **テンプレート**: general usage. · **ひな形**.
- **Recommended:** テンプレート
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **例題** · **サンプル**: the usual word in Japanese software, but it collides with *sample* above. · **サンプルモデル**
- **Recommended:** 例題 (サンプルモデル if you find 例題 too school-like)
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **実行 / 実行する**: general usage for a button. · **シミュレーション / シミュレートする**: [OM] (「Simulate → シミュレート」, 「Simulation → シミュレーション」). · **計算**.
- **Recommended:** シミュレーション (noun); button 「実行」
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **シミュレーション設定**: [OM] (「シミュレーション設定のセットアップ」). · **実行設定**.
- **Recommended:** シミュレーション設定
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **ステップ / ステップサイズ**: [OM] (「初期ステップサイズ」). · **タイムステップ**: general usage in numerics. · **刻み幅**: numerical analysis textbooks' word for the length (general usage).
- **Recommended:** タイムステップ for the advance, ステップサイズ for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **サブステップ** · **小ステップ** · **内部ステップ**
- **Recommended:** サブステップ
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **積分法**: numerical analysis' word (数値積分法, general usage). · **ソルバー**: Simulink's word [MW]. · **手法**: [OM] (「Method: → 手法:」).
- **Recommended:** 積分法 (手法 in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **適応 / 適応型**: general usage (適応刻み幅制御). · **可変ステップ**: Simulink's 「可変ステップ ソルバー」 [MW].
- **Recommended:** 適応型
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **スティッフ**: loan word; Japanese numerical analysis often keeps "stiff" (「stiff系」 [KU]). · **硬い**: the translated word in textbooks (硬い方程式, general usage).
- **Recommended:** スティッフ (硬い in explanations)
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **許容誤差**: [MW] (「相対許容誤差」, 「絶対許容誤差」). · **許容値**: [OM] (「Tolerance: → 許容値:」).
- **Recommended:** 許容誤差 (絶対許容誤差 / 相対許容誤差)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **開始時間 / 終了時間**: [OM]. · **開始時刻 / 終了時刻**: more exact for a point in time (general usage).
- **Recommended:** 開始時刻 / 終了時刻
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **シミュレーション時間** · **シミュレーション時刻** · **モデル時間**
- **Recommended:** シミュレーション時間
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **チェックポイント**: Hyper-V's Japanese word for a saved machine state [HV]. · **スナップショット**: Hyper-V's earlier word for the same [HV]. · **動作点**: Simulink's word for a saved simulation state to resume from [MW], though it means an operating point in control.
- **Recommended:** チェックポイント
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **結果**: [OM] (「結果ファイルを開く」, 「結果を削除」).
- **Recommended:** 結果
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **グラフ**: general usage. · **プロット**: [OM] (「新規プロットウィンドウ」). · **時間応答**: control engineering's word for one curve over time.
- **Recommended:** グラフ
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **イベント**: [OM] (「イベントの後でリスタート」).
- **Recommended:** イベント
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **線形補間 / 次のデータ点まで保持** · **ゼロ次ホールド**: control engineering's zero-order hold (general usage).
- **Recommended:** 線形補間 / 次のデータ点まで保持
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **モデルチェック / 問題**: [OM] (「Check Model → モデルチェック」). · **検証 / 指摘事項**.
- **Recommended:** チェック; 「モデルは有効です」; each issue a 「問題」
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **シミュレーションエンジン** · **計算エンジン** · **ソルバー**: often used loosely for the same, but here it would clash with the integration method.
- **Recommended:** シミュレーションエンジン
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **パーティション** · **分割領域** · **分割** (for the act)
- **Recommended:** パーティション
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **プログラム**
- **Recommended:** プログラム
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **プロバイダー** (keep) · **実行環境** · **ランタイム**
- **Recommended:** 実行環境 for the idea, プロバイダー kept as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **コンパイラー / インタープリター**: with the long vowel, as the convention above. · **コンパイラ / インタプリタ**: [OM] (「OpenModelicaコンパイラ」), the form common in programming books.
- **Recommended:** コンパイラー / インタープリター; コンパイルする
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **ビルド / ビルドする**: general usage in Japanese software. · **コンパイル**. · **生成**: general usage for making an FMU (「FMUを生成」); [OM] says 「モデルをFMUとして書き出し」 instead.
- **Recommended:** ビルド
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **バイナリ** · **バイナリファイル**
- **Recommended:** バイナリ
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Japanese version, and [OM] keeps all four (「Model ExchangeとCo-Simulation」) [FMI]. · **コシミュレーション / 連成シミュレーション** for Co-Simulation, general usage in Japanese papers.
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **拡張機能**: general usage (browsers, editors). · **エクステンション**.
- **Recommended:** 拡張機能
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **アドオン** (as Japanese software commonly does) · **追加モジュール**
- **Recommended:** アドオン
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **プラグイン**: general usage.
- **Recommended:** プラグイン
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **パッケージ**: general usage, also Modelica's `package`. · **レジストリ / 一覧**.
- **Recommended:** パッケージ; レジストリ
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **エクスポート / インポート**: general usage in Japanese software. · **書き出し / 読み込み**: [OM] (「Export → 書き出し」, 「Import FMU → FMU読込み」).
- **Recommended:** エクスポート / インポート
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **暗号化されたプロジェクト** · **暗号化プロジェクト**
- **Recommended:** 暗号化されたプロジェクト (「暗号化して保存」 for the command)
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **所有者 / ライセンス** · **権利者 / ライセンス**
- **Recommended:** 所有者 / ライセンス
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **デジタルツイン**: the established term [DT], broader than Konjugate's. · **ライブツイン**: keeps the "live" that sets it apart. · **リアルタイムツイン**.
- **Recommended:** ライブツイン (with デジタルツイン in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **コントロールルーム**: general usage. · **中央制御室**: plants' word for their control room (general usage), long for a window title. · **監視画面**: says what the window is.
- **Recommended:** コントロールルーム
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **計測値** · **測定値** · **計測データ**: all general usage.
- **Recommended:** 計測値
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **ドリフト** (general usage in measurement) · **ずれ** · **乖離**
- **Recommended:** ドリフト
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **データソース** · **試験装置 / テストリグ / 実験装置** for rig.
- **Recommended:** データソース; 試験装置
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **プッシュサービス** · **受信サービス**
- **Recommended:** プッシュサービス
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **パラメーター推定**: Simulink Design Optimization's word for fitting parameters to measured data [MW]. · **パラメーター同定**: control engineering's term (general usage). · **キャリブレーション**.
- **Recommended:** パラメーター推定
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **因果推論**: general usage. · **因果探索**: general usage for finding a causal graph from data, which is closer to what this does.
- **Recommended:** 因果推論
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **コントローラー / 割り当て** · **ゲームパッド / キー設定**
- **Recommended:** コントローラー / 割り当て
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **モデルアシスタント** · **AIアシスタント**
- **Recommended:** モデルアシスタント
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **プロバイダー / APIキー / サインイン** · **提供元 / APIキー / ログイン**
- **Recommended:** プロバイダー / APIキー / サインイン
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **提案** · **変更案**
- **Recommended:** 提案
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **チュートリアル / ガイドツアー** · **演習**
- **Recommended:** チュートリアル / ガイドツアー
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **ようこそ画面**: following [OM] (「Welcome → ようこそ」). · **スタート画面** · **ウェルカムウィンドウ**
- **Recommended:** ようこそ画面
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **設定**: [OM] (「設定を読み込み中」). · **環境設定**: the usual word for an application's preferences (general usage).
- **Recommended:** 設定
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **診断ログ** · **メッセージ**: [OM] (「Messages → メッセージ」).
- **Recommended:** 診断ログ
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Japanese, please write it here:

-
