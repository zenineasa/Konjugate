<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## 개요

다른 상태로 급변할 수 있는 기후의 네 부분, 즉 그린란드 빙상과 서남극 빙상, 대서양 자오선 역전 순환(AMOC), 아마존 열대우림이 변하면서 서로를 끌어당깁니다. 이 예제는 Wunderling et al. (2021)의 개념적 네트워크를 그들이 발표한 예시의 파라미터로 재구성합니다. 1.6 °C 온난화에서 그린란드가 티핑하고, 그 융빙수와 해수면 상승이 뒤이어 서남극을 넘어가게 끌어당깁니다.

## 모델 구조

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** 티핑 요소마다 노드 하나로, 각각 상태 $x$ 하나를 가짐. −1은 오늘의 상태(얼음으로 덮임, 강한 순환, 열대우림), +1은 티핑한 상태(얼음이 거의 없음, 붕괴됨, 사바나). 모든 요소는 −1에서 시작함.
- **관계 일곱 개:** 논문이 모델링하는 상호작용마다 하나씩으로, 각각 출발 요소가 변할수록 커지는 양만큼 가리키는 요소를 밂. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland, AMOC → West Antarctica는 불안정화하고, AMOC → Greenland는 안정화하며, 부호가 불분명한 AMOC → Amazon과 West Antarctica → AMOC는 논문의 예시처럼 0임.
- **공유 파라미터:** 지구 온난화와 상호작용 강도 $d$(둘 다 **라이브**이므로 데스크톱 앱에서 시뮬레이션이 진행되는 동안 바꿀 수 있음), 그리고 각 요소의 임계 온도와 시간 척도, 각 연결의 강도로, 모두 파라미터 표의 한 곳에서 정함.
- **시뮬레이션 설정 “150,000 years”:** 상대 허용 오차 1e-8의 적응형(Dormand–Prince), 100년마다 샘플 하나. Konjugate는 시간을 초로 셈: 여기서는 1초가 1년을 나타냄. 150,000초 동안 시뮬레이션하십시오.

## 방정식

### 지배 방정식

각 요소는 커스프, 즉 두 문턱 사이에서 안정 상태 두 개를 갖는 접힘을 따르며, 온난화 $\Delta T$가 몰고 다른 요소들이 밉니다(논문의 식 3):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

혼자서라면 요소는 $\Delta T$가 임계 온도 $T_{limit,i}$를 넘을 때 아래 상태를 떠납니다. 결합은 출발 요소가 시작 상태 $x_j = -1$에 있는 동안 0이며, 그 요소가 티핑할수록 커집니다.

### 관계와 소스항의 기여로

- 각 요소 자신의 소스항이 $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$를 줍니다.
- 각 관계 $j \to i$는 가리키는 요소에 $d\,s_{ij}\,(x_j + 1)/\tau_i$를 줍니다.

**파라미터**: 지구 온난화 $\Delta T$ = 산업화 이전 대비 1.6 K (`warming`), 상호작용 강도 $d$ = 0.16 (`d`). 임계 온도(`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1.55, 5.0, 5.5, 3.8 K. 시간 척도(`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1,865.5, 913.7, 114.2, 19.0년으로, 논문의 비율 4,900 : 2,400 : 300 : 50년을 따르되 임계 온도 1.8 °C인 그린란드가 혼자서 4 °C 온난화에서 4,900년 만에 −1에서 +1로 가도록 척도를 맞춤. 연결 강도 $s_{ij}$ (`sGreenlandAmoc` 등): Greenland → AMOC 0.64, AMOC → Greenland −0.57, Greenland → West Antarctica 0.77, West Antarctica → Greenland 0.13, AMOC → West Antarctica 0.12, 부호가 불분명한 두 연결은 0.

## 예상 동작

1.6 °C, $d$ = 0.16에서 그린란드는 51,700년 뒤 접힘의 가운데($x$ = 0)를 지나고, 그린란드에 끌려간 서남극은 75,200년 뒤 지나며, 둘 다 +1.16 근처에 자리 잡습니다. AMOC는 티핑하지 않고 −0.74까지 약해지며, 아마존은 −0.91에 머뭅니다. 논문에서처럼 요소는 $1/\sqrt{3}$ 위에 자리 잡으면 티핑한 것으로 칩니다.

1.4, 1.5, 1.6, 1.7 °C와 상호작용 강도 0.08, 0.16, 0.24로 시뮬레이션하면 모델은 논문 그림 3의 모든 패널을 재현합니다. 1.4나 1.5 °C에서는 아무것도 티핑하지 않습니다. 1.6과 1.7 °C에서 그린란드는 0.08이면 혼자 티핑하고, 0.16이면 서남극을 함께 데려가며, 0.24면 서남극과 AMOC를 함께 데려갑니다. 상호작용이 강할수록 약해지는 AMOC가 그린란드를 더 식히므로 그린란드는 더 늦게, 1.6 °C에서 51,700년이 아니라 95,300년 뒤에 티핑하지만, 그 뒤 두 요소를 함께 데려갑니다. 이 모든 시뮬레이션에서 상태는 허용 오차 1e-10의 SciPy DOP853으로 구한 독립된 해와 최대 0.000027만 다릅니다.

## 단순화

- 이것은 전망이 아니라 개념 모델입니다. 각 요소는 상태가 둘인 하나의 숫자이며, 논문 자체도 절대 시간을 문자 그대로 받아들이지 말라고 경고합니다. 의미 있는 것은 서로의 비교뿐입니다.
- 그린란드의 임계 온도는 1.55 °C입니다. 논문의 보충 자료는 1.6 °C로 적고 있지만, 온난화가 정확히 1.6 °C이면 그린란드는 접힘의 가장자리에 걸려 티핑하지 않는데, 그림 3은 티핑하는 것으로 보여 줍니다. 1.49에서 1.555 °C 사이의 모든 값이 그림 3 전체를 재현하며, 1.55는 그중 적힌 1.6으로 반올림되는 값입니다.
- 파라미터는 최선의 추정값이 아니라 논문 앙상블의 한 표본입니다. 논문은 각 임계 온도를 발표된 범위(그린란드 0.8–3.2 °C, 서남극 0.8–5.5 °C, AMOC 3.5–6.0 °C, 아마존 3.5–4.5 °C)에서, 각 연결 강도를 전문가 의견 조사에서 수백만 번 표본 추출합니다.
- 논문의 평형 실험처럼 온난화는 시뮬레이션 동안 일정하게 유지됩니다. 한번 티핑한 것은 티핑한 채로 남습니다. 위 시뮬레이션의 끝에서 온난화를 0 °C로 되돌려 시작하면 그린란드와 서남극은 +1.02와 +1.11에 자리 잡아 여전히 티핑한 상태인데, 접힘의 위 상태는 온난화가 0보다 큰 한 유지되기 때문입니다.
- 부호가 불분명한 두 연결은 0으로 두었으므로 아마존은 AMOC를 따라갈 수 없습니다. AMOC → Amazon에 가장 큰 값인 0.4 (`sAmocAmazon`)를 주면, 아마존은 자신의 임계 온도가 3.8 °C인데도 $d$ = 0.24일 때 2.0 °C에서 AMOC 다음으로 티핑합니다.

## 출처

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: 모델, 그 파라미터 범위, 보충 자료의 표 S1.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: 논문의 결과를 계산한 소프트웨어.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: 연결 강도의 출처인 전문가 의견 조사.
