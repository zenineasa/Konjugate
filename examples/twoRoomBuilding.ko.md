<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## 개요

두 열 구역이 각자의 외피를 통해 차가운 외기로 열을 잃으면서, 실내 칸막이를 통해 서로 열을 주고받습니다. 이 모음에서 열 노드가 둘보다 많은 유일한 예제이며, 칸막이를 하나의 양방향 관계 대신 두 개의 일반 방향 관계로 모델링하는 방법을 보여 줍니다.

## 모델 구조

- **Living room:** 공기 온도, 295.15 K에서 시작
- **Bedroom:** 공기 온도, 290.15 K에서 시작
- **Outdoor air:** 278.15 K로 고정된 온도 경계
- **Living room envelope loss / Bedroom envelope loss:** 외기에서 각 구역으로 가는 독립적인 관계로, 각각 자신의 외피 컨덕턴스와 열용량을 가짐
- **Heat transfer to living room / Heat transfer to bedroom:** 칸막이로, 하나의 양방향 관계가 아니라 두 개의 별도 방향 관계로 작성됨

## 방정식

### 지배 방정식

각 구역은 자신의 외피를 통해 외기로 열을 잃고, 공유 칸막이를 통해 다른 구역과 열을 주고받습니다:

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### 관계와 소스항의 기여로

여기서는 모든 관계가 다른 노드의 상태를 필요로 하므로 이 모델에는 소스항이 하나도 없습니다. 지배 방정식의 항마다 하나씩, 관계 네 개입니다:

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

Thermal Equilibrium의 하나뿐인 양방향 Conduction 관계와 달리, 여기서 칸막이는 같은 칸막이 컨덕턴스(80 W/K)를 공유하지만 각자 자기 구역의 열용량을 지니는 두 개의 별도 방향 관계입니다. Battery Powered Joint의 Ambient air가 여러 들어오는 전도 관계에서 마주치는 것과 같은 절충이며, 다만 여기서는 양방향 기능을 한 번 쓰는 대신 손으로 두 번 작성했습니다. 각 구역의 온도는 두 개의 별도 기여(자신의 외피 손실과 칸막이 전달 중 자기 쪽)를 받아 합산합니다.

**상태**:

- $T_o$ (두 외피 손실 관계에서 `sourceTemperature`) — Outdoor air 자신의 온도
- $T_{living}$ (Living room envelope loss와 Heat transfer to living room에서는 `targetTemperature`, Heat transfer to bedroom에서는 `sourceTemperature`) — Living room 자신의 온도
- $T_{bed}$ (Bedroom envelope loss와 Heat transfer to bedroom에서는 `targetTemperature`, Heat transfer to living room에서는 `sourceTemperature`) — Bedroom 자신의 온도

**파라미터**:

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`) — Living room envelope loss
- $U_{env,bed}$ (별도의 `envelopeConductance` 인스턴스), $C_{bed}$ (별도의 `zoneThermalCapacitance` 인스턴스) — Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (별도 인스턴스로, Living room envelope loss의 값과 같음) — Heat transfer to living room
- $U_p$ (별도 인스턴스로, 값이 같음), $C_{bed}$ (별도 인스턴스로, Bedroom envelope loss의 값과 같음) — Heat transfer to bedroom

## 예상 동작

두 방은 외기를 향해 식으면서 칸막이를 통해 서로 가까워집니다. 거실은 더 따뜻하게 시작하고(295.15 K 대 290.15 K) 1시간 기준 시뮬레이션 내내 더 따뜻하게 유지되어, 끝날 때 침실의 286.51 K에 대해 287.52 K에 이릅니다.

## 단순화

각 구역은 하나의 열 질량입니다. 일사 획득, 재실, 침기, 냉난방 설비는 생략합니다.
