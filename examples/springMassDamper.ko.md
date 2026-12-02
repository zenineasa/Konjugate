<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## 개요

평형에서 0.1 m 변위된 질량이 병렬 스프링 관계와 댐퍼 관계로 고정 지지대에 연결되어 있습니다. 대표적인 기계 진동자이며, 이 모음에서 소스항과 관계들이 같은 노드에서 함께 일하는 유일한 예제입니다. 질량 자신의 운동학은 외부에서 아무것도 필요로 하지 않지만, 질량에 작용하는 두 힘은 모두 외부를 필요로 합니다.

## 모델 구조

- **Suspended mass:** 변위와 속도, 0.1 m 변위된 정지 상태에서 시작
- **Fixed support:** 변위 0, 속도 0인 경계
- **Spring force:** 지지대 자신의 (고정된) 변위로부터 오는 복원력
- **Damper force:** 지지대 자신의 (고정된) 속도로부터 오는 점성 소산력
- **Kinematic source term:** 질량 자신의 속도로 계산하는 질량 자신의 변위 변화율

## 방정식

### 지배 방정식

질량에 대한 뉴턴의 제2법칙(고정 지지대를 기준으로 한 스프링 힘과 댐퍼 힘이 질량을 가속함)과, 속도와 변위 사이의 일반적인 운동학 관계:

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### 관계와 소스항의 기여로

변위의 변화율은 같은 노드에 이미 있는 상태인 속도에만 의존하므로 소스항입니다. 두 힘은 지지대 자신의 변위나 속도도 필요하므로 각각 관계여야 합니다:

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

Suspended mass의 속도는 두 개의 별도 기여(Spring force와 Damper force)를 받아 합산합니다. 이 모음의 다른 모든 예제가 기대는 것과 같은 덧셈 규칙입니다. 반면 변위는 소스항만 쓰므로 합산이 없습니다.

**상태**:

- $x$ (`displacement`, 직접 읽음 — 소스항은 자기 노드만 읽으므로 source/target 접두사가 없음) — Suspended mass 자신의 변위, Kinematic source term이 씀
- $v$ (`velocity`, 소스항이 직접 읽음; 두 관계에서는 `targetVelocity`) — Suspended mass 자신의 속도, Spring force와 Damper force가 씀
- $x_s$ (`sourceDisplacement`) — Fixed support 자신의 (고정된) 변위, Spring force가 읽음
- $v_s$ (`sourceVelocity`) — Fixed support 자신의 (고정된) 속도, Damper force가 읽음

**파라미터**:

- $k$ (`stiffness`), $m$ (`mass`) — Spring force
- $c$ (`dampingCoefficient`), $m$ (별도의 `mass` 인스턴스로, 여기서는 값이 같지만 자동으로 맞춰 주는 것은 없음) — Damper force

## 예상 동작

질량은 고정 지지대를 중심으로 진동하고 댐퍼는 기계적 에너지를 소산합니다. 운동 에너지와 스프링 위치 에너지의 합은 시뮬레이션 내내 엄격하게 감소합니다. 전역 시간 스텝마다 네 개의 로컬 서브스텝을 씁니다. 기준 시뮬레이션에서 변위는 처음 0.1 m에서 5 s에 -0.034 m를 거쳐 10 s에 0.008 m로 감소하며, 여전히 진동하면서 0을 향해 줄어듭니다.

## 단순화

스프링은 선형이고, 감쇠는 점성 감쇠이며, 운동은 1차원으로 제한됩니다.
