<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## 개요

배터리 모듈이 전기적 손실로 열을 만들고, 유한한 밀폐 공기 부피와 대류로 열을 주고받습니다.

## 모델 구조

- **Battery module:** 온도와 충전 상태
- **Enclosed air:** 공기 온도
- **Electrical losses:** 지정된 열 흐름
- **Air convection gain / Battery convection loss:** 서로 보완하는 에너지 전달 관계

## 방정식

### 지배 방정식

배터리와 밀폐 공기 사이의 대류 열전달에 대한 뉴턴의 냉각 법칙:

$$Q_{conv} = hA(T_b-T_a)$$

각 물체의 에너지 균형으로, 들어오는 열에서 나가는 열을 빼고 열용량으로 나눕니다:

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### 관계와 소스항의 기여로

이 예제는 컴포넌트 라이브러리의 *양방향* 관계 기능(이 모음의 다른 곳, 예를 들어 Battery Powered Joint의 Conduction에서 쓰임)보다 먼저 만들어졌기 때문에, 같은 대류 법칙을 방향마다 한 번씩 손으로 두 번 작성합니다. 그래서 각각이 하나를 공유하도록 강제되지 않고 자신의 열용량을 쓸 수 있습니다:

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

Battery module의 온도는 두 개의 별도 기여(Battery convection loss와 Heat source)를 받아 합산합니다. 이 모음의 다른 모든 예제가 기대는 것과 같은 덧셈 규칙입니다.

**상태**:

- $T_b$ (Air convection gain에서는 `sourceTemperature`, Battery convection loss와 Heat source에서는 `targetTemperature`) — Battery module 자신의 온도
- $T_a$ (Air convection gain에서는 `targetTemperature`, Battery convection loss에서는 `sourceTemperature`) — Enclosed air 자신의 온도
- $Q_{loss}$ (`sourceQDot`) — Electrical losses 자신의 상태, Heat source가 읽음

**파라미터**:

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`) — Air convection gain
- $h$, $A$ (별도 인스턴스로, 여기서는 값이 같지만 연결되어 있지 않음), $C_b$ (`batteryThermalCapacitance`) — Battery convection loss
- $C_b$ (`heatCapacity`, Battery convection loss의 것과는 별도의 파라미터 인스턴스로, 여기서는 값이 같지만 자동으로 맞춰 주는 것은 없음) — Heat source

## 예상 동작

처음에 뜨거운 배터리는 식고 밀폐 공기는 데워지며, 둘을 합친 에너지는 전기적 손실 입력만큼만 늘어납니다. 수치 회귀 시뮬레이션은 전역 시간 스텝 0.01 s로 1 s 동안 진행됩니다.

## 단순화

온도는 공간적으로 균일하고, 재료 특성은 일정하며, 복사와 구조 지지대를 통한 전도는 생략합니다.
