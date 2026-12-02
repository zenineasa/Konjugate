<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## 개요

실시간으로 조절할 수 있는 목표 각도를 따라가는 관절입니다. 제어기가 관절 자신의 각도와 각속도를 읽고 모터에 전력을 주는 전원 전압을 조절하여, 관절에 직접 명령하는 대신 전기 구동 사슬 전체를 통해 루프를 닫습니다. Position control의 관계 편집기를 열고(또는 그냥 실행을 지켜보며) 설정값 슬라이더를 움직여 보십시오. 관절이 어디에 두든 오버슈트 없이 부드럽게 자리 잡는 것이 보입니다.

## 모델 구조

- **Voltage source:** Position control이 직접 조절하므로 고정 전원이 아니라 0 V에서 시작
- **Motor**와 **Joint link:** Two Link Arm과 같은 액추에이터/링크 쌍으로 Rotational drive를 쓰며, 한 가지가 추가됨: Joint link에는 이 예제 고유의 관절 점성 마찰 소스항($\dot{\omega}_{link} = -10\,\omega_{link}$)이 하나 더 있으며, 그 이유는 예상 동작에서 설명함
- **Position control:** 링크 자신의 각도*와* 각속도를 읽고, 각도를 라이브 `setpointAngle` 파라미터(1.2 rad에서 시작)와 비교하여, 누적 오차와 감쇠 항을 모두 전압원에 보냄

## 방정식

### 지배 방정식

키르히호프의 전압 법칙, (Two Link Arm처럼 직접 구동되는) 링크에 대한 뉴턴의 제2법칙, 그리고 링크 자신의 운동학 관계:

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

“시간에 따라 오차를 누적한다”를 쓰는 표준적인 방법인 적분 제어 법칙:

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### 관계와 소스항의 기여로

적분 제어 법칙을 미분하면 정확히 Konjugate의 변화율 형태가 됩니다. 모든 관계는 미분을 계산하며, $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$는 추가 장치 없이 그 형태에 들어맞습니다:

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

Position control 자신의 변화율 식에는 실제로 위의 순수 적분 법칙 말고 두 번째 항이 있습니다. 그 이유는 예상 동작을 보십시오:

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**상태**:

- $\theta$ (`sourceAngle`)와 $\omega_{link}$ (`sourceAngularVelocity`) — Joint link 자신의 상태로, 둘 다 Position control이 읽음
- $i$ (Rotational drive에서는 `sourceCurrent`, Armature dynamics에서는 `targetCurrent`) — Motor 자신의 전류
- $\omega_{motor}$ (`targetAngularVelocity`) — Motor 자신의 각속도로, Armature dynamics가 역기전력을 위해 읽지만 이 모델에서는 결코 구동되지 않음(Two Link Arm이 설명하는 것과 같은 빈틈)
- $V$ (`targetVoltage`) — Voltage source 자신의 상태: Position control의 출력이자 Armature dynamics가 읽는 입력

**파라미터**:

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, 라이브) — Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive
- 관절 마찰 소스항 자신의 계수 $k_d$(10)는 이름 있는 파라미터가 아니라 LaTeX 안의 숫자 리터럴입니다. 소스항은 (관계와 달리) 자기 노드의 상태만 연결할 수 있고 자체 파라미터 장치가 없기 때문입니다

## 예상 동작

여기서 순수 적분 법칙만으로는 불안정합니다. 단지 “게인을 키우거나 줄여야 한다”는 것이 아니라 *어떤* 양의 게인에서도 구조적으로 불안정합니다. 전압(각도 오차의 적분기)을 전류(감쇠된 1차 지연)로, 각속도(전류의 순수 적분기)로, 각도(각속도의 순수 적분기)로 이으면 감쇠 항이 하나뿐인 4차 루프가 됩니다. 특성 다항식을 쓰면 $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$이 되어 $\lambda^2$와 $\lambda^1$의 계수가 정확히 0이며, 이는 안정성에 대한 Routh-Hurwitz 필요조건을 곧바로 어깁니다. 이는 유도만 한 것이 아니라 직접 확인한 것입니다. 보완하지 않은 루프의 각도는 20초 안에 수백 라디안으로 커지고, 같은 모델을 20배 작은 시간 스텝으로 실행해도 거의 똑같은 발산이 재현됩니다. 더 작은 시간 스텝으로 고칠 수 있는 수치적 인공물이 아니라 진짜 연속 시간 불안정성이라는 증거입니다.

두 감쇠 항이 그 빈틈을 메웁니다. 관절 마찰(Joint link의 추가 소스항)과 속도 피드백(링크 자신의 각속도를 읽는 Position control의 `rateGain` 항)입니다. 어느 하나만으로는 충분하지 않습니다. 같은 특성 다항식 분석에 따르면 마찰만 있으면 $\lambda^1$ 계수가 0으로 남고 속도 피드백만 있으면 $\lambda^2$ 계수가 0으로 남습니다. 하지만 함께라면 모든 계수가 양수가 되며, 여기 담긴 구체적인 값(마찰 계수 10, 속도 게인 10)은 그 분석이 예측하는 안정 범위 안에 넉넉히 들어갑니다. 둘 다 있으면 전압은 0에서 부드럽게 오르고, 전류와 각속도가 뒤따르며, 각도는 오버슈트 없이 올라 정확히 설정값(기본 1.2 rad)에 자리 잡고 각속도는 함께 0으로 줄어듭니다. 시뮬레이션 중에 설정값 슬라이더를 움직이면 오차가 다시 생기고 관절은 새 목표에 부드럽게 자리 잡습니다.

## 단순화

속도 피드백은 실제로 쓰이는 표준 기법이지만(PID 제어기에서 미분 항이 하는 역할과 같음), 이것을 “순수 적분” 이야기의 일부로 부르는 데는 솔직해질 필요가 있습니다. 이 차수의 플랜트에는 순수한 형태가 실제로 동작하지 않으므로, 이것은 더 이상 순수 적분 제어기가 아니라 적분에 속도를 더한 제어기입니다. 관절 마찰 값과 속도 게인은 실제 관절에서 측정한 감쇠가 아니라 해석적으로 유도한 안정 범위 안에 드는지 확인하여 조정했습니다. 실제 로봇 관절의 마찰은 가정하는 것이 아니라 측정하는 것입니다.
