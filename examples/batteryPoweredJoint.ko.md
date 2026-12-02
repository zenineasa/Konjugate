<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## 개요

단일 관절 액추에이터이지만 고정 전원 대신 방전되는 배터리로 구동되며, 두 개의 별도 저항 발열 경로(모터 자신의 권선 손실과 배터리 자신의 내부 저항)가 각각 같은 주변 경계로 열을 전도합니다. 열, 전기, 기계 동작이 하나의 연속된 사슬로 결합되어 있습니다. 세 도메인의 템플릿을 따로 보여 주는 대신 하나로 묶는, 이 모음의 대표적인 학제 간 예제입니다.

## 모델 구조

- **Battery:** 전압, 충전 상태, 그리고 자신의 온도. 실제 배터리의 전기적 동작과 열적 동작은 결합되어 있으므로 전기와 열에 걸쳐 있음
- **Motor**와 **Load torque:** Single Joint Actuator와 같은 액추에이터 쌍
- **Motor housing:** 모터 케이스를 나타내는 열 질량으로, 주변 온도에서 시작
- **Ambient air:** 온도가 고정된 경계
- **Resistive heating:** 모터 전류에서 나오는 I²R 손실을 하우징에 주입
- **Internal resistance heating:** 같은 Resistive heating 템플릿을 두 번째로, 모터 전류에서 배터리 자신의 온도로 적용한 것. 전류를 가진 출발점과 온도를 가진 대상만 있으면 되므로 모터 권선만큼이나 배터리 자신의 내부 저항도 정확히 기술하며, 배터리 팩 고유의 특성을 반영해 저항은 훨씬 작고 열 질량은 더 큼
- **Discharge:** 끌어 쓰는 전류에 비례해 배터리의 충전 상태를 줄임
- **Housing conduction, Battery conduction:** 둘 다 같은 Ambient air 노드로 가는 *양방향* Conduction 관계. 어느 물체에서 나가는 열도 주변으로 들어가는 열과 대략이 아니라 정확히 같음

## 방정식

### 지배 방정식

전기자 회로에 대한 키르히호프의 전압 법칙과 회전자에 대한 뉴턴의 제2법칙으로, Single Joint Actuator와 같은 쌍이되 고정 전원 대신 배터리가 있습니다:

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

끌어 쓰는 전류에 비례하는 배터리 방전:

$$\dot{Q}_{batt} = -\alpha i$$

I²R(옴) 발열. 권선이든 셀 자신의 내부 저항이든, 전류가 흐르는 모든 저항에 같은 법칙이 적용됩니다:

$$C\dot{T} = Ri^2$$

두 열 물체 사이의 전도에 대한 뉴턴의 냉각 법칙:

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### 관계와 소스항의 기여로

이 모델의 모든 관계는 노드 사이의 관계입니다. 다섯 노드의 어떤 상태도 자기 상태만으로는 계산할 수 없으므로, 여기에는 소스항이 하나도 없습니다:

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Motor housing과 Battery의 온도는 각각 *두* 개의 별도 기여(자신의 발열과 자신의 전도 관계)를 받고, Ambient air의 온도는 *두* 전도 관계 모두에서 기여를 받습니다. 같은 상태를 대상으로 하는 여러 관계는 더해서 기여한다는 Konjugate의 규칙에 따라 이들은 합산됩니다.

**상태**:

- $V$ (`sourceVoltage`) — Battery 자신의 전압, Armature dynamics가 읽음
- $i$ (Armature dynamics와 Shaft dynamics에서는 `targetCurrent`, Resistive heating, Internal resistance heating, Discharge에서는 `sourceCurrent`) — Motor 자신의 전류로, 전류를 쓰는 다섯 관계가 모두 읽음
- $\omega$ (`targetAngularVelocity`) — Motor 자신의 각속도로, 역기전력을 위해 읽히고 Shaft dynamics가 씀
- $\tau_{load}$ (`sourceTorque`) — Load torque 자신의 상태, Shaft dynamics가 읽음
- $T_{housing}$ (Resistive heating에서는 `targetTemperature`, Housing conduction에서는 역할에 따라 `sourceTemperature`/`targetTemperature`) — Motor housing 자신의 온도
- $T_{batt}$ (Internal resistance heating에서는 `targetTemperature`, Battery conduction에서는 `sourceTemperature`) — Battery 자신의 온도
- $Q_{batt}$ (`targetStateOfCharge`) — Battery 자신의 충전 상태, Discharge가 씀
- $T_{ambient}$ (두 양방향 전도 관계의 반대쪽) — Ambient air 자신의 온도

**파라미터**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`) — Resistive heating
- $R_{internal}$ (별도의 `resistance` 인스턴스), $C_{batt}$ (별도의 `thermalCapacitance` 인스턴스) — Internal resistance heating
- $\alpha$ (`dischargeCoefficient`) — Discharge
- $k_1$ (`conductance`), $C_{housing}$ (Resistive heating의 값과 같음) — Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (Internal resistance heating의 값과 같음) — Battery conduction

## 예상 동작

전류와 각속도는 Single Joint Actuator와 똑같이 올라 안정되며, 전류는 약 9.8 A에서 안정됩니다. 하우징과 배터리는 둘 다 자신의 I²R 손실로 데워지지만 속도가 매우 다릅니다. 하우징은 권선 저항이 더 크고(2 Ω) 열 질량이 더 작아서(50 J/K) 빠르게 데워지는 반면(기준 시뮬레이션에서 60 s 동안 293.15 K → 424 K), 배터리는 내부 저항이 훨씬 작고(0.2 Ω) 열 질량이 더 커서(100 J/K) 훨씬 천천히 데워집니다(같은 60 s 동안 → 328 K). 이 대비 자체가 소형 액추에이터의 전체 열 예산에서 왜 보통 권선 손실이 지배적인지를 가르쳐 주는 좋은 예입니다. 배터리의 충전 상태는 모터가 안정된 전류를 끌어 쓰는 동안 꾸준히 선형으로 줄어듭니다.

여기서 Ambient air는 수동적인 구경꾼이 아닙니다. *두* 전도 관계 모두에서 동시에 실제 열을 받고 자신이 내보낼 경로는 없으므로 온도가 함께 오르며(그 기준 시뮬레이션에서 같은 60 s 동안 → 368 K), 두 출처의 기여를 한꺼번에 쌓기 때문에 배터리 자신보다 더 빨리 오릅니다.

## 단순화

배터리 전압은 충전 상태와 관계없이 고정되어 있고(실제 배터리는 방전되면서 전압이 떨어짐), 방전 계수는 실제 셀의 비선형 용량 곡선이 아니라 평평한 선형 배율입니다. Resistive heating의 권선 저항과 내부 저항은 단순화한 예시 값으로, 공통 물리 모델이나 실제 부품의 데이터시트에서 유도한 것이 아닙니다.

Ambient air의 온도는 Thermal Equilibrium 방식의 양방향 관계에 이미 있는 단순화를 더 분명히 보여 줍니다. 방정식에는 그런 값이 하나뿐이므로, 각 Conduction 관계는 *먼* 쪽이 *자신의* 열용량 파라미터를 공유하는 것처럼 다룹니다. 들어오는 관계가 하나라면 가벼운 근사이지만, 여기서는 들어오는 두 관계가 서로 다른 열용량(하우징의 50 J/K, 배터리의 100 J/K)을 쓰므로 Ambient air에는 일관된 유효 열 질량이 전혀 없습니다. 실제로는 두 개의 별도 근사가 같은 상태에 내려앉아 합산되는 것입니다. 진짜 무한 경계, 또는 차원적으로 일관된 장부로 여러 열 경로를 실제로 받는 노드라면 각 관계가 아니라 받는 노드 자신에게 속하는 열용량이 필요합니다. 이는 공유 파라미터를 쓰는 양방향 관계가 표현할 수 있는 범위를 넘는 진짜 모델링 개선이며, 여기서 덮어 둘 일이 아닙니다.
