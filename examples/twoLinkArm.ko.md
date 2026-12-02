<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## 개요

독립적으로 구동되는 두 관절로, 각각 모터가 자신의 회전 링크를 움직이며, 같은 Motor/Rotational link/Armature dynamics/Rotational drive 템플릿을 두 번 적용해 만들었습니다. 요점은 새로운 물리가 아니라 그 템플릿들이 조합된다는 것을 보이는 것입니다. 관절 하나를 만드는 똑같은 네 템플릿 패턴이, 값을 고르는 것 외에 추가 작성 없이 두 번째 관절도 똑같이 쉽게 만듭니다.

## 모델 구조

- **Joint 1 supply → Joint 1 motor → Joint 1 link:** 첫 번째 관절을 구동하는 24 V 전원
- **Joint 2 supply → Joint 2 motor → Joint 2 link:** 두 번째 관절을 구동하는 12 V 전원으로, 구동 전압이 절반이라 두 관절이 눈에 띄게 다른 속도로 움직임
- Single Joint Actuator와 달리 여기서 각 링크는 고정된 Torque load가 아니라 **Rotational link**(자신의 각도와 각속도, 그리고 하나를 다른 하나로 적분하는 자기 참조 소스항을 가짐)입니다. 요점이 알려진 외란에 맞서는 것이 아니라 각 관절 자신의 움직이는 각도를 따라가는 것이기 때문입니다. **Rotational drive**가 바로 그 용도입니다. Single Joint Actuator 예제가 대신 쓰는 **Shaft dynamics**와 달리, 모터를 링크의 관성에 직접 연결합니다.

## 방정식

### 지배 방정식

전기자 회로에 대한 키르히호프의 전압 법칙:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

별도의 마찰이나 부하 항 없이 직접 구동되는 링크에 대한 뉴턴의 제2법칙:

$$J\dot{\omega}_{link} = k_t i$$

링크 자신의 운동학 관계로, 각도는 자신의 각속도의 적분입니다:

$$\dot{\theta} = \omega_{link}$$

### 관계와 소스항의 기여로

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**상태**:

- $V$ (`sourceVoltage`) — Joint supply 자신의 전압, Armature dynamics가 읽음
- $i$ (Armature dynamics에서는 `targetCurrent`, Rotational drive에서는 `sourceCurrent`) — Motor 자신의 전류로, Motor가 한 관계의 대상이자 다른 관계의 출발점이므로 *두* 관계가 서로 다른 연결 이름으로 읽음
- $\omega_{motor}$ (`targetAngularVelocity`) — Motor 자신의 각속도로, Armature dynamics가 역기전력을 위해 읽음. 하지만 아래 예상 동작에서 설명하듯 이 모델에서 이 값에 쓰는 것은 아무것도 없음
- $\omega_{link}$ — Joint link 자신의 각속도: Rotational drive의 출력이며, 링크 자신의 운동학 소스항이 (소스항이므로 역할 접두사 없이) 직접 읽음

**파라미터**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive

## 예상 동작

전류는 빠르게 올라 역기전력으로 제한된 값이 아니라 $V/R$에서 안정됩니다. Joint 1은 12 A, Joint 2는 6 A입니다. Rotational drive가 각속도를 모터 자신의 `angularVelocity` 상태가 아니라 *링크*에 쓰기 때문에, (모터 자신의 각속도를 읽는) Armature dynamics의 역기전력 항은 어떤 움직임도 보지 못하고 시뮬레이션 내내 정확히 0으로 남습니다. 전류가 안정되고 아무것도 저항하지 않으므로 링크도 정상 각속도로 수렴하지 않습니다. 끝없이 일정한 각가속도($k_t i/J$: Joint 1은 120 rad/s², Joint 2는 60 rad/s²)를 받아 각도가 한없이 커집니다. 두 효과는 같은 원인에서 나옵니다. Rotational drive는 의도적으로 모터 자신의 속도 상태로 돌아가는 경로가 없는 모터 → 링크 관계입니다.

## 단순화

두 관절은 완전히 분리되어 있습니다. 이는 독립된 두 액추에이터를 모델링한 것이지, 두 번째 링크의 관성과 자세가 첫 번째 관절의 모터에 부하를 주는 실제 2링크 팔의 결합 동역학이 아닙니다. 그런 결합을 만들려면 템플릿 한 쌍이 표현할 수 있는 범위를 넘어서는 진짜 다물체 동역학(공유 관성 항, 중력에 따른 부하)이 필요합니다. 이것을 바탕으로 더 만들어 갈 때는 각 관절의 노드 세 개를 서브시스템으로 묶어 두 관절을 보기 좋게 정리하는 것이 합리적입니다.

위에서 설명한 모터/링크 상태 분리는 그 자체로 분명히 밝혀 둘 만한 단순화입니다. 실제 직접 구동 관절에는 물리적으로 회전하는 질량이 하나뿐이지만, 이 모델은 모터 자신의 `angularVelocity`와 링크의 `angularVelocity`를 둘을 잇는 방정식 없이 두 개의 별도 상태로 둡니다. 이 예제에서는 모터 자신의 속도가 어디에도 필요하지 않으므로 괜찮지만, 폐루프 때문에 그 빠진 결합이 정확도뿐 아니라 안정성에도 중요해지자 Position Controlled Joint가 (명시적인 속도 피드백 항으로) 고쳐야 했던 것이 바로 이런 빈틈입니다.
