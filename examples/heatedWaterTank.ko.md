<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## 개요

100 kg의 집중 물 부피가 일정한 2 kW 전기 히터로 가열되면서 주변 공기로 열을 잃습니다. 이 예제 모음에서 가장 단순한 열 예제로, 양방향 관계도 여러 노드의 연쇄도 없이 두 개의 독립적인 기여가 같은 상태에 더해질 뿐입니다.

## 모델 구조

- **Water tank:** 물 온도, 293.15 K에서 시작
- **Electric heater:** 고정된 2 kW의 지정 열 흐름
- **Ambient air:** 293.15 K로 고정된 온도 경계
- **Heater input / Ambient heat loss:** 두 개의 독립적인 열 관계로, 둘 다 탱크 자신의 온도에 씁니다

## 방정식

### 지배 방정식

히터에서 들어오는 지정된 열 주입과, 탱크가 주변으로 잃는 열에 대한 뉴턴의 냉각 법칙:

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### 관계와 소스항의 기여로

두 관계 모두 *다른* 노드의 상태(히터 자신의 열 흐름 또는 주변 자신의 온도)가 필요하므로 어느 쪽도 소스항이 될 수 없으며, 각각이 하나의 관계입니다:

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

Water tank의 온도는 두 개의 별도 기여(Heater input과 Ambient heat loss)를 받아 합산합니다. 이 모음의 다른 모든 예제가 기대는 것과 같은 덧셈 규칙입니다.

**상태**:

- $Q_{heater}$ (`sourceQDot`) — Electric heater 자신의 상태, Heater input이 읽음
- $T$ (`targetTemperature`, 두 관계 모두) — Water tank 자신의 온도, 둘 다 씀
- $T_{ambient}$ (`sourceTemperature`) — Ambient air 자신의 온도, Ambient heat loss가 읽음

**파라미터**:

- $C_{water}$ (`waterThermalCapacitance`) — Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (별도의 `waterThermalCapacitance` 인스턴스로, 여기서는 값이 같지만 자동으로 맞춰 주는 것은 없음) — Ambient heat loss

## 예상 동작

물 온도는 히터 출력과 주변 손실이 정하는 정상값을 향해 단조롭게 오르며, 1시간짜리 기준 시뮬레이션(전역 시간 스텝 1 s)이 끝날 때 309.31 K에 이릅니다. 이론적 정상 상태인 약 426 K를 향해 여전히 오르는 중이며, 이 시뮬레이션은 그곳에 닿기에는 너무 짧습니다.

## 단순화

탱크는 완전히 혼합되어 있고, 물의 질량, 열용량, 전체 열 손실 계수는 일정하게 유지됩니다.
