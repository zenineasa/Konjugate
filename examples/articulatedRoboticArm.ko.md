<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## 개요

독립적으로 구동되는 세 관절(Shoulder, Elbow, Wrist)을 Two Link Arm이 두 관절을 잇는 것과 같은 방식으로 이었으며, 각 관절은 같은 Motor/Rotational link/Armature dynamics/Rotational drive 템플릿 패턴으로 만들었습니다. Two Link Arm의 요점이 패턴이 조합된다는 것 자체였다면, 이 예제의 요점은 물리적으로 그럴듯하게 점점 작아지는 값으로 세 단계를 조합했을 때 어떤 일이 일어나는가입니다. 실제 팔의 바깥 관절에는 보통 덜 강력한 액추에이터가 달리듯 전압은 사슬을 따라 내려가고(24 V, 18 V, 12 V), 실제 팔의 바깥 링크가 그것을 지탱하는 쪽보다 가볍듯 관성 모멘트는 더 빠르게 줄어듭니다(0.02, 0.01, 0.005 kg·m²). 두 감소는 서로 상쇄되지 않습니다. 더 가볍고 덜 강력한 Wrist가 셋 중 가장 느리게가 아니라 *가장 빠르게* 가속합니다.

## 모델 구조

- **Shoulder supply → Shoulder motor → Shoulder link:** 24 V, 관성 모멘트 0.02 kg·m²
- **Elbow supply → Elbow motor → Elbow link:** 18 V, 관성 모멘트 0.01 kg·m²
- **Wrist supply → Wrist motor → Wrist link:** 12 V, 관성 모멘트 0.005 kg·m²

세 관절은 같은 전기자 저항, 인덕턴스, 역기전력 상수, 토크 상수를 공유하고 전원 전압과 관성 모멘트만 다르므로, 위에서 말한 감소만이 한 관절의 동작을 다른 관절과 구별합니다. Two Link Arm처럼 각 링크는 고정된 Torque load가 아니라 **Rotational drive**가 구동하는 **Rotational link**(자신의 각도와 각속도, 그리고 하나를 다른 하나로 적분하는 자기 참조 소스항을 가짐)입니다. 요점은 알려진 외란이 아니라 각 관절 자신의 움직이는 각도입니다.

## 방정식

### 지배 방정식

각 관절의 전기자 회로에 대한 키르히호프의 전압 법칙:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

별도의 마찰이나 부하 항 없이 직접 구동되는 각 링크에 대한 뉴턴의 제2법칙:

$$J\dot{\omega}_{link} = k_t i$$

각 링크 자신의 운동학 관계로, 각도는 자신의 각속도의 적분입니다:

$$\dot{\theta} = \omega_{link}$$

### 관계와 소스항의 기여로

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**상태** (관절마다):

- $V$ (`sourceVoltage`) — Joint supply 자신의 전압, Armature dynamics가 읽음
- $i$ (Armature dynamics에서는 `targetCurrent`, Rotational drive에서는 `sourceCurrent`) — Motor 자신의 전류로, Motor가 한 관계의 대상이자 다른 관계의 출발점이므로 *두* 관계가 서로 다른 연결 이름으로 읽음
- $\omega_{motor}$ (`targetAngularVelocity`) — Motor 자신의 각속도로, Armature dynamics가 역기전력을 위해 읽음. 하지만 아래 예상 동작에서 설명하듯 이 모델에서 이 값에 쓰는 것은 아무것도 없음
- $\omega_{link}$ — Joint link 자신의 각속도: Rotational drive의 출력이며, 링크 자신의 운동학 소스항이 (소스항이므로 역할 접두사 없이) 직접 읽음

**파라미터** (세 관절 공통):

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0.5 H, $k_e$ (`backEmfConstant`) = 0.1 V·s/rad — Armature dynamics
- $k_t$ (`torqueConstant`) = 0.1 N·m/A — Rotational drive; $J$ (`momentOfInertia`)는 관절마다 다름(모델 구조 참고)

## 예상 동작

Two Link Arm과 똑같이 Rotational drive는 각속도를 모터 자신의 `angularVelocity` 상태가 아니라 *링크*에 씁니다. 그래서 Armature dynamics의 역기전력 항은 시뮬레이션 내내 0으로 남고, 모든 관절의 전류는 역기전력으로 제한된 값이 아니라 $V/R$에서 깔끔하게 안정됩니다. **12 A**(Shoulder), **9 A**(Elbow), **6 A**(Wrist)이며, 모델을 실행해 확인했습니다. 전류가 안정되고 아무것도 저항하지 않으므로 각 링크는 끝없이 일정한 각가속도 $k_t i/J$를 받습니다. 이것도 모델을 실행해 전류가 안정된 뒤 각속도 기울기를 읽어 확인했습니다. **60 rad/s²**(Shoulder), **90 rad/s²**(Elbow), **120 rad/s²**(Wrist).

이 순서가 이 예제가 있는 이유입니다. 전압과 전류는 둘 다 사슬을 따라 단조롭게 줄어듭니다. Wrist는 셋 중 가장 적은 전류, 정확히 Shoulder의 절반을 끌어 쓰므로 가장 작은 토크도 냅니다($k_t i$: Shoulder 1.2 N·m에서 Wrist 0.6 N·m까지, 역시 정확히 절반). 관성 모멘트가 다른 모든 파라미터처럼 관절 사이에 공유된다면 토크만으로 순서가 정해져 Wrist가 가장 느리게 가속할 것입니다. 그렇지 않은 것은 관성 모멘트가 토크보다 *더 빠르게* 줄어들기 때문입니다. Wrist에서 관성은 Shoulder의 4분의 1이지만 토크는 절반에 그치므로, 더 작은 분모가 이겨 Wrist가 셋 중 가장 큰 각가속도를 갖게 됩니다. 같은 이중 감소 구조는 관절이 연이어 달린 모든 실제 팔에 적용됩니다. 구동 세기와 실어 나르는 질량 중 사슬을 따라 더 빨리 줄어드는 쪽이 어느 끝이 가장 빨리 움직일지를 정하며, 그것이 늘 전압만 보고 짐작할 끝은 아닙니다.

## 단순화

Two Link Arm과 똑같습니다. 세 관절은 완전히 분리되어 있고(이는 독립된 세 액추에이터를 모델링한 것이지, 바깥 링크의 무게와 자세가 그 위쪽의 모든 관절에 부하를 주는 실제 팔의 결합 동역학이 아닙니다. 그런 결합을 만들려면 템플릿 패턴이 표현할 수 있는 범위를 넘는 진짜 다물체 동역학이 필요합니다), 각 관절은 모터 자신의 `angularVelocity`와 링크의 `angularVelocity`를 연결되지 않은 두 개의 별도 상태로 두므로, 여기서 역기전력은 실제로 움직임을 거스르지 않습니다. 이것을 바탕으로 더 만들어 갈 때는 각 관절의 노드 세 개를 서브시스템으로 묶어 세 관절을 보기 좋게 정리하는 것이 합리적입니다. 묶지 않으면 연쇄가 “하나의 팔”로 곧바로 읽히지 않으므로, 관절이 둘일 때보다 더 그렇습니다.
