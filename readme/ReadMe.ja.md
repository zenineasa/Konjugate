<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/ja.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · **日本語** · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>未レビュー</sub> エージェントによる翻訳で、まだ人によるチェックを受けていません

# Konjugate

**動的システムをグラフとしてシミュレーション：関係の一つひとつが LaTeX で書く方程式であり、システム全体をネイティブの C++ エンジンが解きます。**

システムを、関係で結ばれたコンポーネントとして描き、それぞれの方程式を書いて実行します。同じモデルを、実行中に操作し、測定データに合わせて同定し、デジタルツインとして実システムと歩調を合わせ続け、あるいは C++、Python、FMU としてエクスポートできます。無料のオープンソースで、macOS、Windows、Linux、そしてブラウザーで動きます。

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89&style=for-the-badge&color=0f9d8a" alt="最新リリースをダウンロード"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/%E3%83%96%E3%83%A9%E3%82%A6%E3%82%B6%E3%83%BC%E3%81%A7%E8%A9%A6%E3%81%99-2a78d6?style=for-the-badge" alt="ブラウザーで Konjugate を試す"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="WhatsApp の Konjugate コミュニティに参加"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="OpenSSF Best Practices バッジ"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="FMI ツール一覧に掲載: FMI 2.0 と 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.ja.png">
	<img src="../assets/ForReadme/konjugateTour.ja.webp" alt="実際の画面で見る Konjugate のツアー：グラフとして描いた気候ティッピング要素のネットワーク、LaTeX で書いた一つの関係の方程式、その実行結果のプロット、実行中に変えた目標値、分岐させて比較する実行、測定データに合わせて同定する二つのパラメーター、CSV から提案される構造、そして C++、Python、FMU へのエクスポート" width="880">
</picture>
</p>

## 仕組み

動的システムは通常、すべての状態 $x$、入力 $u$、時間 $t$ についての一つの大きな関数 $\dot{x} = f(x, u, t)$ として書かれます。システムが大きくなるにつれて、$f$ は連成した項が絡み合ったものになり、読むのも、変えるのも、拡張するのも難しくなります。

Konjugate は代わりに、小さな部品から $f$ を組み立てます。各ノード $i$ はいくつかの状態 $x_i$ を持ち、その変化率は、関係が持ち込むものの和に、そのノードで局所的に起きることを加えたものです：

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

ここで $f_{ij}$ はノード $j$ からノード $i$ への相互作用（たとえばバッテリーから周囲の空気への対流熱伝達）、$s_i$ は湧き出し、吸い込み、または局所的な過程（たとえば電気加熱や外から与える入力）です。

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="向きのある相互作用で結ばれた五つのノード：ノード j からノード i への矢印が f_ij を運び、各ノードには局所項 s_i がある" width="800">
</picture>
</p>

どの項も時間に依存でき、区分的にも書けるので、勤務時間中だけ動くヒーターもその方程式に直接書けます：

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

これは初日の 08:00 から 18:00 まで出力 $P$ で加熱します（$t$ は秒）。どの部品も局所的なので、モデルは全体を書き直すのではなく再利用できるコンポーネントから組み立てられ、同じプロジェクトがアプリでも、ブラウザーでも、コマンドラインでも、エクスポートしたコードとしても、そのまま動きます。

**得意なこと。** 集中定数系の動的システム：硬い（stiff）ものもそうでないものも含む常微分方程式と、キルヒホッフの法則や剛体の棒のように各瞬間に成り立つ条件（微分代数方程式、指数 3 まで低減）で、他の状態から設定される値や、イベントとして位置を特定する切り替えを伴うもの。熱回路網、電気回路、機構から、制御器、個体群、電力系統、市場まで扱えます。陽解法、適応、硬い系向け（Rosenbrock）、多段（BDF）、シンプレクティックの各手法を内蔵しています。どれが何に向くかは [Choosing a method](../docs/choosingAMethod.md) にあります。**向いていないこと：** 空間的な場（偏微分方程式、有限要素法、CFD）。

## 精度と速度

**精度チェック 671 件中 671 件が合格、うち 254 件は私たちが書いたものではない問題です：** 123 件は公開されたものをそのまま使用（Modelica Standard Library の参照結果、FMI Reference FMUs、公開テストセットの二つの問題）、131 件は文献の古典的な方程式、417 件は独立したツールと照合した私たち自身のモデルです。

**同じ精度での速度：** 誤差が 1e-6 以下となる最速の求解。どのツールでも同じ方程式、許容誤差、出力サンプルを使い、それを達成した手法を示します。小さいほど良く、★ は各行で最速のものです。

| 問題 | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Robertson の反応速度論**<br><sub>速度定数が 0.04 から 3·10⁷ にわたる三つの化学種、硬い系の古典的なテスト</sub> | ★&nbsp;**0.63&nbsp;ms**<br><sub>Rodas4</sub> | 1.15&nbsp;ms<br><sub>Rodas5P</sub> | 1.19&nbsp;ms<br><sub>Radau IIA</sub> |
| **降圧コンバーター**<br><sub>156 スイッチング周期にわたるスイッチング電源</sub> | ★&nbsp;**5.43&nbsp;ms**<br><sub>Rodas4</sub> | 46.2&nbsp;ms<br><sub>Rodas4</sub> | 6.31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol、μ = 1000**<br><sub>弛張発振器、硬い系</sub> | 1.80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1.41&nbsp;ms**<br><sub>Rodas5P</sub> | 4.52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Lorenz 系**<br><sub>カオス、最初の 10 秒、適応的な陽解法で</sub> | ★&nbsp;**0.49&nbsp;ms**<br><sub>Tsit5</sub> | 0.56&nbsp;ms<br><sub>Tsit5</sub> | 1.77&nbsp;ms<br><sub>Tsit5</sub> |
| **熱グリッド、1,024 ノード**<br><sub>32 × 32 の熱容量の格子上の熱伝導、硬い系</sub> | ★&nbsp;**12.0&nbsp;ms**<br><sub>Rodas5P</sub> | 15.2&nbsp;ms<br><sub>Rodas5P</sub> | 13.9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>MacBook Air（M1）1 台で、Konjugate 3.1.4 を Julia の DifferentialEquations.jl および OpenModelica 1.28と比較。レポートのうち 5 行です。完全な比較は Konjugate のエクスポートした C++ も含めて 11 問題 × 8 許容誤差からなり、Konjugate が最も遅れをとる箇所も示しています（ノードの変化率が代数的な Modelica Standard Library の Cauer ローパスフィルター、Julia の 1.12 ms に対して Rodas5P で 31.7 ms）。降圧コンバーターでは、どのツールにも方程式だけを与え、Konjugate と OpenModelica はそこから切り替えを見つけます。正確な切り替え時刻を与えると、Julia は 1.7 ms です。各セルはそのツールで最速の硬い系向け手法で（Lorenz 系では適応型の陽的手法）、Konjugate と Julia はどちらも Rodas4 と Rodas5P、OpenModelica は Radau IIA と ESDIRK を備えています。手法どうしで比べると、Konjugate の Rodas4 は Robertson の反応速度論を Julia の 2.22 ms に対して 0.63 ms で解き、Rodas5P どうしでは Julia の 1.15 ms に対して 0.76 ms です。</sub>

すべての数値、プロット、生データは[ベンチマークレポート](https://web.konjugate.com/benchmarks/)にあります。どう測ったか、そしてどこまで言えるかは [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) にあります。テスト一式そのものは [benchmarks/](../benchmarks/README.md) にあります。

## 論文を再現する

公開された結果を、論文自身の方程式と定数から Konjugate のグラフとして再現しました。それぞれアプリに例題として同梱され、ワンクリックでブラウザーで開け、論文と比較した解説があります。

| 論文 | 見られるもの | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 環状道路の 22 台の車：ボトルネックがないのに渋滞が生まれ、1 台の自動運転車がそれを解消する | [実行する](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [解説](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut and Timme (2012) | 電力網のブライスのパラドックス：送電線を 1 本増やすと、系統が崩れる | [実行する](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [解説](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | 互いに引き合う気候のティッピング要素：グリーンランドが転換したら、アマゾンも続くのか？ | [実行する](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [解説](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | 四タンクプロセス：バルブを二つ回すと、制御器がお手上げになる | [実行する](https://web.konjugate.com/open?example=papers/quadrupleTank) · [解説](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Sakov and Oke (2008) に基づく | カオス的な Lorenz-96 に追従するアンサンブルカルマンフィルター | [実行する](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [解説](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | 二つの連成シミュレーション部分に分けた 1/4 車両モデルが、どの部分にもないエネルギーを得る | [実行する](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [解説](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## なぜスクリプトではないのか

SciPy や Julia のモデルは関数です。Konjugate のモデルは、実行中に読み、変え、問いかけることのできるグラフです：

- **大きくなっても読みやすいまま。** 各方程式はそれが記述する関係の上にあり、何が何に影響するかをグラフが示します。
- **操作できる。** 実行中にパラメーターを変え、任意の時点で実行を分岐させ、ブランチどうしを比較できます。
- **データと出会う。** 測定値にパラメーターを合わせて同定し、因果推論に CSV から構造を提案させ、あるいはデジタルツインとして稼働中のシステムと歩調を合わせ続けます。
- **どこでもそのまま動く：** アプリでも、ブラウザーでも、コマンドラインでも、エクスポートしたコードとしても。

スクリプトがほしいときは、エクスポートしてください：エンジン自身の積分器を使う単体の C++ または Python です。プロジェクトは[公開されて文書化された形式](../docs/projectSchema.md)で、FMU は入出力の両方向に対応し、Konjugate は MPL 2.0 なので、モデルが使えるかどうかが Konjugate に依存することはありません。

## できること

- **システムをグラフとしてモデル化する。** ノードが状態を持ち、関係がその間の方程式を運びます。方程式は普通の LaTeX で書きます。繰り返す構造はサブシステムや関係グループにまとめて再利用できます。
- **実行し、操作する。** 実行の様子をその場で見て、実行中にパラメーターを変え、任意の時点からシナリオを分岐させ、結果を再生できます。大きなモデルは分割されて並列に実行されます。
- **デジタルツインを作る。** 実行中のモデルを、データログ、MQTT ブローカー、OPC UA サーバー、またはスクリプトからのライブ測定に接続し、実システムと歩調を合わせ、ずれてきたら同定し直し、先を予測します。[Connecting a data source](../docs/connectingADataSource.md) を参照してください。
- **データから始める。** 時系列の CSV を取り込むと、どの変数がどの変数を動かすのか、どの向きに、どんな方程式でかを Konjugate が提案し、何かが追加される前にあなたが確認します。[Causal inference](../docs/causalInference.md) を参照してください。
- **言葉で説明する。** モデルアシスタントが、普段の言葉による依頼を、確認して元に戻せるモデルの変更に変えます。ローカルのモデルでもホストされたモデルでも使えます。[モデルアシスタントのガイド](../docs/aiAssistantGuide.md)を参照してください。
- **よそへ持ち出す。** 単体の C++ や Python、または FMI 2.0 や 3.0 の Co-Simulation か Model Exchange の FMU をエクスポートし、どちらの種類の FMU も取り込み、FMU からなるシステムを SSP 1.0 や 2.0 として開いてエクスポートし、プロジェクトをコマンドラインから画面なしで実行できます。[Code export](../docs/codeExport.md) を参照してください。

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="YouTube で Konjugate の紹介動画を見る" width="560"></a>
<br>
はじめての方は、紹介動画を見てから <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">On-Ramp シリーズ</a>を第 1 話からどうぞ。
</p>

## Konjugate を入手する

Konjugate は macOS、Windows、Linux で動きます。現在パブリックベータです。実際の仕事に使われていますが、エンジン、ファイルスキーマ、インターフェースはリリースごとにまだ変わります。まず見てみたい方は、何もインストールせずに **[ブラウザーで試してください](https://web.konjugate.com/)**。ブラウザー版はモデルをバッチで実行し、C++ プロバイダー、FMU、アドオン、モデルアシスタントは含みません。

### macOS

[Homebrew](https://brew.sh) でインストールしてください。公開されたチェックサムでダウンロードを検証し、警告なしで開きます：

```bash
brew install --cask zenineasa/konjugate/konjugate
```

または、Apple シリコン用か Intel 用の DMG を[最新リリース](https://github.com/zenineasa/Konjugate/releases/latest)からダウンロードします。

### Windows

[Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj) からインストールしてください。Microsoft によって署名され、警告は出ず、Konjugate を最新に保ちます。

または、インストーラーを[最新リリース](https://github.com/zenineasa/Konjugate/releases/latest)からダウンロードします。SmartScreen が「Windows によって PC が保護されました」と表示したら、**詳細情報** をクリックし、**実行** をクリックします。

### Linux

**Debian 12、Ubuntu 22.04 以降** では、Konjugate の apt リポジトリを追加し、ほかのパッケージと同じようにインストール、更新します：

```bash
repo=https://github.com/zenineasa/Konjugate/releases/latest/download
key=/etc/apt/keyrings/konjugate.gpg

# Add the Konjugate archive signing key
sudo install -d -m 0755 /etc/apt/keyrings
sudo wget -nv -O "$key" "$repo/konjugate-archive-keyring.gpg"

# Add the Konjugate APT repository
sudo tee /etc/apt/sources.list.d/konjugate.sources > /dev/null <<EOF
Types: deb
URIs: $repo/
Suites: ./
Signed-By: $key
EOF

# Install Konjugate
sudo apt update
sudo apt install konjugate
```

**2022 年以降のどのディストリビューション**（Ubuntu 22.04、Debian 12、Fedora 36 などの glibc 2.35）でも、何もインストールせずに AppImage を実行できます：

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

または、お使いのマシン用の AppImage を[最新リリース](https://github.com/zenineasa/Konjugate/releases/latest)から自分でダウンロードし、最後の二つのコマンドを実行します。

## Konjugate の上に作る

Konjugate は拡張されることを前提にしています。以下のそれぞれに専用のガイドがあります：

- **アドオン**（`.kja`）は、プロジェクトとその結果に対して独自のウィンドウを開きます：可視化、ダッシュボード、ツールなど。[Add-on development](../docs/addonDevelopment.md) と [Hello World add-on](../docs/helloWorldAddon.md) から始めてください。
- **プラグイン**（`.kjp`）は、C++ や Python で書いた関係プロバイダーと、再利用できるコンポーネントのテンプレートを追加します。[Plugin development](../docs/pluginDevelopment.md) を参照してください。
- **公開：** アドオンとプラグインは、Konjugate 自身の Extensions Explorer から、誰でもホストできるレジストリーを通じて見つけてインストールできます。中央のマーケットプレイスはありません。[Extensions Explorer](../docs/extensionsExplorer.md) と [Package registry](../docs/registry.md) を参照してください。
- **AI エージェント：** 自分のエージェント（Claude Code、Claude Desktop、その他の MCP クライアント）に、Konjugate のエンジンでモデルを作成・実行させ、データに合わせて調整させてから、アプリで開いて確認できます。設定 › AI agents に貼り付ける行が表示され、それが `konjugate --cli mcp` を起動します（[Command-line use](../docs/engineCli.md#konjugates-mcp-server)、[Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)）。Claude Code では、プラグイン [Konjugate for Claude](../plugins/claude/konjugate/README.md) がこれを一度に設定します：`/plugin install konjugate --marketplace zenineasa/Konjugate`。
- **スクリプトと自動化：** `konjugate --cli` でプロジェクトを画面なしで実行または検証し（[Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)）、自分のプログラムから稼働中のツインに測定値を送り（[Connecting a data source](../docs/connectingADataSource.md)）、あるいはプロジェクトを直接読み書きできます（[Project schema](../docs/projectSchema.md)、[KJT format](../docs/kjtFormat.md)）。

今すぐインストールできる公開済みの拡張機能：

| 拡張機能 | 内容 |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | 港、倉庫、道路と鉄道の路線で、コンテナとトラックをストックとフローとして保存し、さらにどの地域の OpenStreetMap データも実行可能なネットワークモデルに変えるツール。 |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | 定量ファイナンスとシステミックリスク：銀行間の伝染のストレステストと、市場ダイナミクスの因果的な伝播。 |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | ソリッドとジョイントから 3D でロボットを描き、キャンバスに組み込みます。ソリッドはそれぞれノードに、ジョイントはそれぞれ独自の方程式を持つエッジになります。 |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | 結果のための Three.js 製 6 自由度ポーズ可視化ツール。タイムラインに同期して再生します。 |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | 結果を探り比べるための時系列、散布図、分布のプロット。CSV エクスポート付き。 |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | 考えうる最小のアドオン。自分で書くときの出発点に。 |

## ソースからビルドする

Node.js 24.19 以降、CMake 3.20 以降、Git、C++20 のツールチェーン（macOS では Xcode Command Line Tools、Windows では **Desktop development with C++** を含む Visual Studio 2022、Debian と Ubuntu では `build-essential`）が必要です。そのうえで：

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` はお使いのプラットフォーム用のインストーラーを `out/release/` に作り、`npm test` は単体テストを実行します。[Development setup](../docs/developmentSetup.md) では各プラットフォームの詳細、テストスイート、ブラウザー版のツールチェーン、リリースビルドを扱い、[ドキュメントの索引](../docs/index.md)にそのほかの一覧があります。

## Konjugate を引用する

Konjugate が研究の一部であれば、引用をお願いします。[CITATION.cff](../CITATION.cff) に詳細があり、GitHub の **Cite this repository** ボタンで APA や BibTeX に変換できます：

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## コミュニティと貢献

質問、アイデア、モデルは [WhatsApp コミュニティ](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ)で歓迎しています。バグの報告や機能の要望は [GitHub の Issues](https://github.com/zenineasa/Konjugate/issues) へ、セキュリティ上の脆弱性は [SECURITY.md](../SECURITY.md) の手順に従って非公開でご報告ください。コードで貢献するには [CONTRIBUTING.md](../CONTRIBUTING.md) をお読みください。プルリクエストでは、プルリクエストの中で短い著作権譲渡契約に署名していただきます。

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Konjugate のインストーラーのダウンロード数。プラットフォーム別に分け、リリースごとに合計したもの" width="800">
</picture>
</p>

## ライセンス

Konjugate は [Mozilla Public License 2.0](../LICENSE) でライセンスされています。`examples/` に同梱の例題プロジェクトとそのガイドは [Zero-Clause BSD license](../examples/LICENSE) で公開しているので、どんな目的でも使い、変え、共有できます。

Copyright © 2026-2027 Zenin Easa Panthakkalakath
