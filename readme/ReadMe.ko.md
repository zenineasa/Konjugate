<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/ko.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · **한국어** · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>미검토</sub> 에이전트가 번역했으며 아직 사람이 확인하지 않았습니다

# Konjugate

**동적 시스템을 그래프로 시뮬레이션합니다. 관계 하나하나가 LaTeX로 쓰는 방정식이고, 시스템 전체는 네이티브 C++ 엔진이 풉니다.**

시스템을 관계로 연결된 컴포넌트로 그리고, 각각의 방정식을 쓰고, 실행하세요. 같은 모델을 실행 중에 조종하고, 측정 데이터에 맞춰 추정하고, 디지털 트윈으로서 실제 시스템과 보조를 맞추게 하거나, C++, Python, FMU로 내보낼 수 있습니다. 무료 오픈 소스이며 macOS, Windows, Linux와 브라우저에서 동작합니다.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C&style=for-the-badge&color=0f9d8a" alt="최신 릴리스 다운로드"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/%EB%B8%8C%EB%9D%BC%EC%9A%B0%EC%A0%80%EC%97%90%EC%84%9C%20%EC%82%AC%EC%9A%A9%ED%95%B4%20%EB%B3%B4%EA%B8%B0-2a78d6?style=for-the-badge" alt="브라우저에서 Konjugate 사용해 보기"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="WhatsApp의 Konjugate 커뮤니티에 참여하기"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="OpenSSF Best Practices 배지"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="FMI 도구 목록에 등재: FMI 2.0 및 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.ko.png">
	<img src="../assets/ForReadme/konjugateTour.ko.webp" alt="실제 화면으로 보는 Konjugate 둘러보기: 그래프로 그린 기후 티핑 요소 네트워크, LaTeX로 쓴 한 관계의 방정식, 그 실행 결과 플롯, 실행 중에 바꾼 설정값, 분기해 비교하는 실행, 측정 데이터에 맞춰 추정한 두 파라미터, CSV에서 제안된 구조, 그리고 C++, Python, FMU로 내보내기" width="880">
</picture>
</p>

## 작동 방식

동적 시스템은 보통 모든 상태 $x$, 입력 $u$, 시간 $t$에 대한 하나의 큰 함수 $\dot{x} = f(x, u, t)$로 씁니다. 시스템이 커질수록 $f$는 서로 얽힌 항들의 덩어리가 되어 읽기도, 바꾸기도, 확장하기도 어려워집니다.

Konjugate는 대신 작은 조각들로 $f$를 만듭니다. 각 노드 $i$는 몇 개의 상태 $x_i$를 가지며, 그 변화율은 관계들이 가져오는 것의 합에 그 노드에서 국소적으로 일어나는 것을 더한 것입니다.

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

여기서 $f_{ij}$는 노드 $j$에서 노드 $i$로의 상호작용(예: 배터리에서 주변 공기로의 대류 열전달)이고, $s_i$는 소스, 싱크 또는 국소 과정(예: 전기 가열이나 가해진 입력)입니다.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="방향이 있는 상호작용으로 연결된 다섯 노드: 노드 j에서 노드 i로 가는 화살표가 f_ij를 나르고, 각 노드에는 국소 항 s_i가 있음" width="800">
</picture>
</p>

어떤 항이든 시간에 의존할 수 있고 구간별로 정의할 수 있으므로, 근무 시간에만 켜지는 히터도 그 방정식에 바로 쓸 수 있습니다.

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

이 히터는 첫째 날 08:00부터 18:00까지 출력 $P$로 가열합니다($t$는 초 단위). 모든 조각이 국소적이므로 모델은 통째로 다시 쓰는 대신 재사용 가능한 컴포넌트로 조립되며, 같은 프로젝트가 앱에서, 브라우저에서, 명령줄에서, 내보낸 코드로서 그대로 실행됩니다.

**무엇에 쓰는가.** 집중 파라미터 동적 시스템: 강성(stiff)이든 아니든 상미분 방정식과, 키르히호프 법칙이나 강체 막대처럼 매 순간 성립하는 조건(미분 대수 방정식, 인덱스 3까지 축소)으로, 다른 상태에서 정해지는 값과 이벤트로 위치를 찾는 스위칭을 포함하며, 열 회로망, 전기 회로, 기구부터 제어기, 개체군, 전력망, 시장까지 다룹니다. 명시적, 적응형, 강성(Rosenbrock), 다단계(BDF), 심플렉틱 방법이 내장되어 있으며, 어떤 방법이 어디에 맞는지는 [Choosing a method](../docs/choosingAMethod.md)에 있습니다. **무엇에 쓰지 않는가:** 공간적인 장(편미분 방정식, 유한 요소, CFD).

## 정확도와 속도

**정확도 검사 671개 중 671개 통과, 그중 254개는 우리가 작성하지 않은 문제입니다.** 123개는 공개된 그대로 사용했고(Modelica Standard Library 참조 결과, FMI Reference FMUs, 공개된 테스트 모음의 두 문제), 131개는 문헌의 고전 방정식, 417개는 독립적인 도구와 대조한 자체 모델입니다.

**같은 정확도에서의 속도:** 오차가 1e-6 이하인 가장 빠른 풀이로, 각 도구에서 같은 방정식, 허용 오차, 출력 샘플을 쓰고 그 결과를 낸 방법을 함께 보여 줍니다. 낮을수록 좋으며, ★는 각 행에서 가장 빠른 것입니다.

| 문제 | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Robertson 반응 속도론**<br><sub>속도 상수가 0.04에서 3·10⁷에 이르는 세 화학종, 고전적인 강성 테스트</sub> | ★&nbsp;**0.63&nbsp;ms**<br><sub>Rodas4</sub> | 1.15&nbsp;ms<br><sub>Rodas5P</sub> | 1.19&nbsp;ms<br><sub>Radau IIA</sub> |
| **벅 컨버터**<br><sub>156 스위칭 주기에 걸친 스위칭 전력 변환기</sub> | ★&nbsp;**5.43&nbsp;ms**<br><sub>Rodas4</sub> | 46.2&nbsp;ms<br><sub>Rodas4</sub> | 6.31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>이완 발진기, 강성</sub> | 1.80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1.41&nbsp;ms**<br><sub>Rodas5P</sub> | 4.52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Lorenz 시스템**<br><sub>카오스, 처음 10초, 적응형 명시적 방법으로</sub> | ★&nbsp;**0.49&nbsp;ms**<br><sub>Tsit5</sub> | 0.56&nbsp;ms<br><sub>Tsit5</sub> | 1.77&nbsp;ms<br><sub>Tsit5</sub> |
| **열 격자, 1,024 노드**<br><sub>32 × 32 열용량 격자에서의 열전도, 강성</sub> | ★&nbsp;**12.0&nbsp;ms**<br><sub>Rodas5P</sub> | 15.2&nbsp;ms<br><sub>Rodas5P</sub> | 13.9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>MacBook Air(M1) 한 대에서 Konjugate 3.1.4를 Julia의 DifferentialEquations.jl 및 OpenModelica 1.28과 비교했습니다. 보고서의 5개 행입니다. Konjugate가 내보낸 C++까지 포함한 전체 비교는 11개 문제를 8개 허용 오차에서 다루며, Konjugate가 가장 뒤처지는 곳도 보여 줍니다(노드의 변화율이 대수적인 Modelica Standard Library의 Cauer 저역 통과 필터, Julia의 1.12 ms 대비 Rodas5P로 31.7 ms). 벅 컨버터에서는 모든 도구에 방정식만 주며, Konjugate와 OpenModelica는 거기서 스위칭을 찾아냅니다. 정확한 스위칭 시각을 알려 주면 Julia는 1.7 ms가 걸립니다. 각 셀은 그 도구에서 가장 빠른 강성 방법이며(Lorenz 시스템은 적응형 명시적 방법), Konjugate와 Julia는 둘 다 Rodas4와 Rodas5P를, OpenModelica는 Radau IIA와 ESDIRK를 제공합니다. 방법끼리 비교하면 Konjugate의 Rodas4는 Robertson 반응 속도론을 Julia의 2.22 ms 대비 0.63 ms에 풀고, Rodas5P끼리는 Julia의 1.15 ms 대비 0.76 ms입니다.</sub>

모든 수치, 플롯, 원시 데이터는 [벤치마크 보고서](https://web.konjugate.com/benchmarks/)에 있습니다. 어떻게 측정했는지, 어디까지 믿을 수 있는지는 [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html)에 있습니다. 테스트 모음 자체는 [benchmarks/](../benchmarks/README.md)에 있습니다.

## 논문 재현

공개된 결과를 논문 자체의 방정식과 상수로부터 Konjugate 그래프로 재현했습니다. 각각 앱에 예제로 포함되어 있고, 한 번의 클릭으로 브라우저에서 열리며, 논문과 비교한 해설이 있습니다.

| 논문 | 보게 될 것 | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 원형 도로의 자동차 22대: 병목 없이 정체가 생기고, 자율주행차 한 대가 이를 풀어냄 | [실행](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [해설](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut and Timme (2012) | 전력망의 브라에스 역설: 선로를 하나 더 놓자 전력망이 무너짐 | [실행](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [해설](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | 서로를 끌어당기는 기후 티핑 요소: 그린란드가 무너지면 아마존도 뒤따를까? | [실행](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [해설](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | 4탱크 공정: 밸브 두 개를 돌리면 제어기가 손을 듦 | [실행](https://web.konjugate.com/open?example=papers/quadrupleTank) · [해설](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Sakov and Oke (2008) 기반 | 카오스적인 Lorenz-96을 따라가는 앙상블 칼만 필터 | [실행](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [해설](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | 두 개의 연성 시뮬레이션 부분으로 나눈 1/4 차량이 어느 부분에도 없는 에너지를 얻음 | [실행](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [해설](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## 왜 스크립트가 아닌가?

SciPy나 Julia의 모델은 함수입니다. Konjugate 모델은 실행되는 동안 읽고, 바꾸고, 따져 볼 수 있는 그래프입니다.

- **커져도 읽기 쉽습니다.** 각 방정식은 그것이 설명하는 관계 위에 있고, 무엇이 무엇에 영향을 주는지 그래프가 보여 줍니다.
- **조종할 수 있습니다.** 실행 중에 파라미터를 바꾸고, 언제든 실행을 분기하고, 분기끼리 비교하세요.
- **데이터와 만납니다.** 측정값에 파라미터를 맞춰 추정하고, 인과 추론이 CSV에서 구조를 제안하게 하거나, 디지털 트윈으로서 가동 중인 시스템과 보조를 맞추게 하세요.
- **어디서나 그대로 실행됩니다.** 앱에서, 브라우저에서, 명령줄에서, 내보낸 코드로서.

스크립트가 필요하다면 내보내세요. 엔진 자체의 적분기를 쓰는 독립 실행형 C++ 또는 Python입니다. 프로젝트는 [공개적으로 문서화된 형식](../docs/projectSchema.md)이고, FMU는 양방향으로 오가며, Konjugate는 MPL 2.0이므로 모델이 계속 쓸모 있기 위해 Konjugate에 의존할 일은 없습니다.

## 할 수 있는 일

- **시스템을 그래프로 모델링합니다.** 노드는 상태를 가지고, 관계는 그 사이의 방정식을 나르며, 방정식은 평범한 LaTeX로 씁니다. 반복되는 구조는 서브시스템과 관계 그룹으로 묶어 재사용하세요.
- **실행하고 조종합니다.** 실행되는 모습을 지켜보고, 실행 중에 파라미터를 바꾸고, 어느 지점에서든 시나리오를 분기하고, 결과를 다시 재생하세요. 큰 모델은 분할되어 병렬로 실행됩니다.
- **디지털 트윈을 만듭니다.** 실행 중인 모델을 데이터 로그, MQTT 브로커, OPC UA 서버 또는 스크립트의 실시간 측정값에 연결하고, 실제 시스템과 보조를 맞추게 하고, 어긋나면 다시 추정하고, 앞을 예측하세요. [Connecting a data source](../docs/connectingADataSource.md)를 참고하세요.
- **데이터에서 시작합니다.** 시계열 CSV를 가져오면 Konjugate가 어떤 변수가 어떤 변수를, 어느 방향으로, 어떤 방정식으로 움직이는지 제안하고, 무엇이든 추가되기 전에 직접 검토합니다. [Causal inference](../docs/causalInference.md)를 참고하세요.
- **말로 설명합니다.** 모델 어시스턴트가 평범한 말로 한 요청을 검토하고 되돌릴 수 있는 모델 변경으로 바꿉니다. 로컬 모델이나 호스팅된 모델을 쓸 수 있습니다. [모델 어시스턴트 가이드](../docs/aiAssistantGuide.md)를 참고하세요.
- **다른 곳으로 가져갑니다.** 독립 실행형 C++나 Python, 또는 FMI 2.0이나 3.0의 Co-Simulation 또는 Model Exchange FMU를 내보내고, 두 종류의 FMU를 모두 가져오고, FMU로 이루어진 시스템을 SSP 1.0이나 2.0으로 열고 내보내거나, 명령줄에서 화면 없이 프로젝트를 실행하세요. [Code export](../docs/codeExport.md)를 참고하세요.

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="YouTube에서 Konjugate 소개 영상 보기" width="560"></a>
<br>
처음이신가요? 소개 영상을 본 다음 <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">On-Ramp 시리즈</a>를 1화부터 따라가 보세요.
</p>

## Konjugate 받기

Konjugate는 macOS, Windows, Linux에서 실행됩니다. 공개 베타 단계로, 실제 작업에 쓰이고 있지만 엔진, 파일 스키마, 인터페이스는 릴리스마다 아직 바뀝니다. 먼저 둘러보고 싶다면 아무것도 설치하지 않고 **[브라우저에서 사용해 보세요](https://web.konjugate.com/)**. 브라우저 버전은 모델을 일괄 실행하며 C++ 프로바이더, FMU, 애드온, 모델 어시스턴트는 포함하지 않습니다.

### macOS

[Homebrew](https://brew.sh)로 설치하세요. 공개된 체크섬으로 다운로드를 검증하고 경고 없이 열립니다.

```bash
brew install --cask zenineasa/konjugate/konjugate
```

또는 [최신 릴리스](https://github.com/zenineasa/Konjugate/releases/latest)에서 Apple 실리콘용 또는 Intel용 DMG를 받으세요.

### Windows

[Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj)에서 설치하세요. Microsoft가 서명했으며 경고가 없고 Konjugate를 최신 상태로 유지합니다.

또는 [최신 릴리스](https://github.com/zenineasa/Konjugate/releases/latest)에서 설치 프로그램을 받으세요. SmartScreen이 "Windows의 PC 보호"를 표시하면 **추가 정보**를 클릭한 다음 **실행**을 클릭하세요.

### Linux

**Debian 12, Ubuntu 22.04 이상**에서는 Konjugate의 apt 저장소를 추가한 다음, 다른 패키지처럼 설치하고 업데이트하세요.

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

**2022년 이후의 모든 배포판**(Ubuntu 22.04, Debian 12, Fedora 36 등의 glibc 2.35)에서는 아무것도 설치하지 않고 AppImage를 실행할 수 있습니다.

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

또는 [최신 릴리스](https://github.com/zenineasa/Konjugate/releases/latest)에서 내 컴퓨터에 맞는 AppImage를 직접 받은 다음, 마지막 두 명령을 실행하세요.

## Konjugate 위에 만들기

Konjugate는 확장하도록 만들어졌습니다. 아래 각각에 전용 가이드가 있습니다.

- **애드온**(`.kja`)은 프로젝트와 그 결과에 대해 자체 창을 엽니다. 시각화 도구, 대시보드, 도구 등입니다. [Add-on development](../docs/addonDevelopment.md)와 [Hello World add-on](../docs/helloWorldAddon.md)부터 시작하세요.
- **플러그인**(`.kjp`)은 C++나 Python으로 쓴 관계 프로바이더와 재사용 가능한 컴포넌트 템플릿을 추가합니다. [Plugin development](../docs/pluginDevelopment.md)를 참고하세요.
- **배포:** 애드온과 플러그인은 Konjugate 자체의 Extensions Explorer에서, 누구나 운영할 수 있는 레지스트리를 통해 찾고 설치합니다. 중앙 마켓플레이스는 없습니다. [Extensions Explorer](../docs/extensionsExplorer.md)와 [Package registry](../docs/registry.md)를 참고하세요.
- **AI 에이전트:** 직접 쓰는 에이전트(Claude Code, Claude Desktop 또는 다른 MCP 클라이언트)가 Konjugate의 엔진으로 모델을 만들고 실행하고 데이터에 맞추게 한 다음, 앱에서 열어 확인할 수 있습니다. 설정 › AI agents에서 붙여 넣을 줄을 알려 주며, 이 줄이 `konjugate --cli mcp`를 시작합니다([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). Claude Code에서는 플러그인 [Konjugate for Claude](../plugins/claude/konjugate/README.md)이 한 번에 설정해 줍니다: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **스크립팅과 자동화:** `konjugate --cli`로 프로젝트를 화면 없이 실행하거나 검증하고([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), 직접 만든 프로그램에서 실행 중인 트윈에 측정값을 보내거나([Connecting a data source](../docs/connectingADataSource.md)), 프로젝트를 직접 읽고 쓸 수 있습니다([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

지금 설치할 수 있는 공개 확장 프로그램:

| 확장 프로그램 | 하는 일 |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | 항구, 창고, 도로와 철도 노선이 컨테이너와 트럭을 저량과 유량으로 보존하며, 어느 지역의 OpenStreetMap 데이터든 실행 가능한 네트워크 모델로 바꾸는 도구도 함께 제공합니다. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | 계량 금융과 시스템 리스크: 은행 간 전염 스트레스 테스트와 시장 동학의 인과적 전파. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | 솔리드와 조인트로 3D 로봇을 그려 캔버스에 넣습니다. 각 솔리드는 노드가, 각 조인트는 자체 방정식을 가진 엣지가 됩니다. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | 결과를 위한 Three.js 기반 6자유도 자세 시각화 도구로, 타임라인에 맞춰 재생합니다. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | 결과를 탐색하고 비교하기 위한 시계열, 산점도, 분포 플롯과 CSV 내보내기. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | 가능한 가장 작은 애드온으로, 직접 작성할 때의 출발점입니다. |

## 소스에서 빌드하기

Node.js 24.19 이상, CMake 3.20 이상, Git, C++20 툴체인(macOS에서는 Xcode Command Line Tools, Windows에서는 **Desktop development with C++**를 포함한 Visual Studio 2022, Debian과 Ubuntu에서는 `build-essential`)이 필요합니다. 그다음:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make`는 현재 플랫폼용 설치 프로그램을 `out/release/`에 만들고, `npm test`는 단위 테스트를 실행합니다. [Development setup](../docs/developmentSetup.md)은 각 플랫폼의 세부 사항, 테스트 스위트, 브라우저 버전의 툴체인, 릴리스 빌드를 다루며, 나머지는 [문서 색인](../docs/index.md)에 있습니다.

## Konjugate 인용하기

Konjugate가 연구의 일부라면 인용해 주세요. [CITATION.cff](../CITATION.cff)에 자세한 정보가 있고, GitHub의 **Cite this repository** 버튼으로 APA나 BibTeX로 바꿀 수 있습니다.

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## 커뮤니티와 기여

질문, 아이디어, 모델은 [WhatsApp 커뮤니티](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ)에서 환영합니다. 버그 신고와 기능 요청은 [GitHub 이슈](https://github.com/zenineasa/Konjugate/issues)에 남겨 주시고, 보안 취약점은 [SECURITY.md](../SECURITY.md)에 설명된 대로 비공개로 신고해 주세요. 코드로 기여하려면 [CONTRIBUTING.md](../CONTRIBUTING.md)를 읽어 주세요. 풀 리퀘스트에서는 풀 리퀘스트 안에서 짧은 저작권 양도 계약에 서명하도록 요청합니다.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Konjugate 설치 프로그램 다운로드 수, 플랫폼별로 나누고 릴리스마다 합산" width="800">
</picture>
</p>

## 라이선스

Konjugate는 [Mozilla Public License 2.0](../LICENSE)으로 배포됩니다. `examples/`에 포함된 예제 프로젝트와 그 가이드는 [Zero-Clause BSD license](../examples/LICENSE)로 공개되므로 어떤 목적으로든 사용하고, 바꾸고, 공유할 수 있습니다.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
