<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## 개요

하나의 구동 바퀴가 모터의 회전을 섀시의 직선 운동으로 바꿉니다. 바퀴 달린 로봇 구동계의 핵심인 회전-병진 변환입니다. 운동은 한 축으로 제한되며, 요점이 완전한 2D 주행이 아니라 변환 자체이므로 방향이나 조향 상태는 없습니다.

## 모델 구조

- **Drive supply:** 고정된 24 V 전압원
- **Drive motor:** 전기자 전류와 각속도
- **Bearing friction:** 베어링과 기어박스 손실을 대신하는 작은(0.02 N·m) 고정 저항 토크
- **Chassis:** 한 축을 따른 위치와 속도, 그리고 하나를 다른 하나로 적분하는 자기 참조 소스항
- **Traction:** 바퀴 반지름을 통해 모터 전류를 섀시 가속도로 바꿈. 이 예제가 새로 소개하는 템플릿

Two Link Arm과 달리 이 예제는 Rotational drive가 아니라 (Bearing friction에 맞서는) **Shaft dynamics**를 씁니다. 그래서 여기서는 모터 자신의 각속도가 실제로 구동되고, 역기전력도 제대로 작용합니다.

## 방정식

### 지배 방정식

전기자 회로에 대한 키르히호프의 전압 법칙:

$$V = L\dot{i} + Ri + k_e\omega$$

회전자에 대한 뉴턴의 제2법칙:

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

섀시에 대한 뉴턴의 제2법칙으로, 견인력(모터 토크를 바퀴 반지름으로 나눈 것)이 아무 저항 없이 질량을 가속합니다:

$$m\dot{v} = \frac{k_t i}{r}$$

섀시 자신의 운동학 관계:

$$\dot{x} = v$$

### 관계와 소스항의 기여로

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**상태**:

- $V$ (`sourceVoltage`) — Drive supply 자신의 전압, Armature dynamics가 읽음
- $i$ (Armature dynamics와 Shaft dynamics에서는 `targetCurrent`, Traction에서는 `sourceCurrent`) — Drive motor 자신의 전류로, 세 관계가 모두 읽되 각 관계에서 모터가 맡는 역할에 따라 연결된 이름이 다름
- $\omega$ (`targetAngularVelocity`) — Drive motor 자신의 각속도로, (역기전력을 위해) 읽히고 (Shaft dynamics가) 씀. Two Link Arm의 Rotational drive 조합과 달리 여기서는 제대로 구동됨
- $\tau_{bearing}$ (`sourceTorque`) — Bearing friction 자신의 상태, Shaft dynamics가 읽음
- $v$ — Chassis 자신의 속도: Traction의 출력이며, 섀시 자신의 운동학 소스항이 직접 읽음

**파라미터**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $k_t$ (별도의 `torqueConstant` 인스턴스), $r$ (`wheelRadius`), $m$ (`chassisMass`) — Traction

## 예상 동작

전류와 각속도는 Single Joint Actuator와 같은 방식으로 오르고, 모터 토크가 베어링 마찰과 균형을 이루면 0이 아닌 정상 전류로 안정됩니다. Traction이 그 안정된 전류를 아무 저항 없이 곧바로 섀시 가속도로 넘기므로 섀시는 종단 속도에 이르지 않습니다. 전류가 안정된 뒤에는 거의 일정한 비율로 끝없이 가속합니다.

## 단순화

Traction은 바퀴 미끄러짐, 구름 저항, 섀시 관성이 모터 축에 되돌려 주는 반작용 없이 모터 전류를 직접 읽습니다. 바로 그 때문에 여기서 섀시는 종단 속도에 결코 이르지 않습니다. 실제 구동계라면 정상 견인력과 균형을 이루어 종단 속도를 만들 속도 의존 저항 항(공기 저항, 구름 저항)이 적어도 하나는 필요합니다.
