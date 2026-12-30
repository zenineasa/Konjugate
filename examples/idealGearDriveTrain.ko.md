<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## 개요

Modelica Standard Library의 구동계 예제(Modelica.Mechanics.Rotational.Examples.First)를 이상 기어를 강체로 두고 옮긴 것입니다. 사인파 토크로 구동되는 모터의 회전자가 기어비 10의 기어를 통해 inertia2를 돌리고, inertia2는 강한 스프링을 통해 부하를 돌립니다. 기어는 매 순간 두 속도의 비를 유지하며, 이는 **매 순간 성립** 아래에 나열된 조건이고, 기어의 토크는 구해지는 상태입니다. 기어를 거쳐 손으로 환산하는 것은 없습니다. 조건은 속도만 읽는데, 속도는 자신의 변화율을 통해 바뀌므로 Konjugate는 조건을 한 번 미분해 토크에 닿습니다(지수 2).

## 모델 구조

- **Motor inertia:** $\varphi$와 $\omega$, $J$ = 0.1 kg m²이며 **Drive torque** $10\sin(2\pi\cdot 5\,t)$ N m로 구동됩니다. 진폭은 라이브 조절 항목입니다.
- **Ideal gear:** 구해지는 **Torque** (N m) 말고는 상태가 없습니다. **Gear torque on the motor**는 모터에서 $\tau/i$를 가져가고, **Gear torque on inertia 2**는 $\tau$를 inertia2에 넘깁니다.
- **Ideal gear ratio:** 모터에서 inertia2로 가는 관계로, 아무것도 더하지 않고 $i$ = 10으로 $\omega_1 = i\,\omega_2$를 유지합니다.
- **Inertia 2:** $J$ = 2 kg m²이며 10 N m s/rad의 베어링 댐퍼가 있습니다.
- **Load inertia:** $J$ = 2 kg m²이며 $10^4$ N m/rad의 스프링으로 inertia2에 연결됩니다.

실행 설정은 Modelica 예제와 같이 적응형, 상대 허용 오차 $10^{-9}$, 1 s입니다.

## 방정식

### 관성

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### 기어

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

두 번째 형태는 $\tau$를 읽으므로 매 순간 기어의 토크를 줍니다. 구속이 선형이므로 적분기가 반올림 오차 수준으로 유지하며 투영이 필요 없습니다.

## 예상 동작

모터의 진동이 inertia2와 부하를 구동하고, 부하의 스프링은 구동 위에서 자신의 고유 진동수로 울립니다. 1 s 실행 동안 inertia2와 부하의 모든 각도와 속도는 정확한 해에서 약 $10^{-8}$(해당 값의 범위에 대한 상대값) 이내이며, 공개된 Modelica 참조 결과와는 그 결과 자체의 정확도인 약 $3\times10^{-4}$ 이내로 일치합니다. 모터는 $10^{-14}$ rad/s 이내로 inertia2보다 10배 빠르게 돌고, 각도도 inertia2의 10배를 유지합니다. 기어의 토크는 약 37.7 N m에 이릅니다. 벤치마크 모음은 이 예제를 기어를 손으로 없앤 같은 구동계와 비교합니다.

## 단순화

기어는 이상적이어서 백래시도, 마찰도, 자체 관성도 없습니다. 손실은 베어링 댐퍼뿐입니다. Modelica 모델에서는 inertia2의 플랜지가 부하의 플랜지와 반대 방향을 향하므로, 벤치마크는 inertia2의 부호를 바꿔 읽습니다.
