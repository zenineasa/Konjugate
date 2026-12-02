<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## 개요

DC 모터가 고정된 외부 부하에 맞서 하나의 회전 관절을 구동합니다. 이 모음의 다른 모든 로봇 예제를 조립하는 기본 전기기계 구성 요소입니다. 컴포넌트 라이브러리의 템플릿 세 개(Voltage source, Motor, Torque load)와 이들을 잇는 두 개(Armature dynamics, Shaft dynamics)만으로 만들어졌으므로, 라이브러리를 보여 주는 가장 단순한 예이기도 합니다. 값을 고른 것 외에는 손으로 작성한 것이 없습니다.

## 모델 구조

- **DC supply:** 고정된 24 V 전압원
- **Motor:** 전기자 전류와 각속도 상태, 정지 상태에서 시작
- **Load torque:** 고정된 0.1 N·m의 외부 저항 토크(베어링 마찰, 들고 있는 하중, 팔에 작용하는 중력 등 응용에 따라)
- **Armature dynamics:** 전원에서 모터로 가는 전기적 관계
- **Shaft dynamics:** 부하에서 모터 자신의 회전자로 가는 기계적 관계

## 방정식

### 지배 방정식

전기자 회로에 대한 키르히호프의 전압 법칙으로, 전원 전압이 저항 강하, 역기전력, 인덕터에 나뉘어 쓰입니다:

$$V = L\dot{i} + Ri + k_e\omega$$

회전자에 대한 뉴턴의 제2법칙으로, 순 토크(모터 토크에서 점성 마찰과 부하를 뺀 것)가 관성을 가속합니다:

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### 관계와 소스항의 기여로

각 식을 자기 미분에 대해 풀면 이 모델이 쓰는 두 관계가 정확히 나옵니다. 각 식이 모터 자신의 상태뿐 아니라 *다른* 노드의 상태(전압 또는 부하 토크)도 필요하므로 식마다 관계가 하나씩입니다. 둘 다 소스항이 아닙니다. 소스항은 자기 노드에 이미 있는 상태만 참조할 수 있는데, 두 식 모두 다른 곳에 있는 상태가 필요하기 때문입니다.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**상태** — 연결된 노드에서 읽으며, 이름으로 자동 연결됨(`sourceX`/`targetX`):

- $V$ (`sourceVoltage`) — DC supply 자신의 전압, Armature dynamics가 읽음
- $i$ (`targetCurrent`) — Motor 자신의 전류, 두 관계 모두 읽음
- $\omega$ (`targetAngularVelocity`) — Motor 자신의 각속도, 두 관계 모두 읽음
- $\tau_{load}$ (`sourceTorque`) — Load torque 자신의 상태, Shaft dynamics가 읽음

**파라미터** — 노드에서 읽지 않고 관계에 직접 설정하는 상수:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics

## 예상 동작

전류는 정상 상태의 전기적 한계를 향해 빠르게 오르고, 각속도는 회전자 자신의 관성에 맞서 더 천천히 오르다가 모터 토크가 점성 마찰과 부하 토크의 합과 정확히 균형을 이루면 안정됩니다. 두 상태는 양방향으로 결합되어 있습니다. 역기전력($k_e\omega$ 항)이 전류 식으로 되먹임되므로, 모터가 가속할수록 자신의 속도가 끌어 쓰는 전류를 제한합니다.

## 단순화

부하 토크는 관절 자신의 움직임에 따라 변하지 않고 고정되어 있으며(중력과 같은 $\sin(\theta)$ 의존성 없음), 모터와 관절 사이에 감속비가 없고, 모터의 전기적·기계적 시정수는 특정 실제 모터의 데이터시트 값이 아니라 교과서에 흔한 단순화된 값입니다.
