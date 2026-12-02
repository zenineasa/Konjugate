<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## 개요

물탱크 네 개와 펌프 두 개로 된, Karl Henrik Johansson (2000)이 다변수 제어를 가르치려고 만든 실험 장치입니다. 각 펌프는 아래 탱크 하나를 직접 채우고, 밸브를 거쳐 반대쪽 위 탱크도 채우며, 그 위 탱크는 다른 아래 탱크로 흘러내립니다. PI 제어기 두 개가 아래쪽 두 수위를 유지합니다. 밸브를 한쪽으로 두면 장치는 제어하기 쉽고, 반대쪽으로 두면 같은 장치에 우반평면 영점이 생깁니다. 펌프 하나를 세게 돌리면 그것이 먼저 채우는 수위가 올랐다가 내려가며, 쉬운 설정에 맞춰 조정한 제어기는 손을 놓게 됩니다.

## 모델 구조

- **Tank 1, Tank 2 (아래), Tank 3, Tank 4 (위):** 탱크마다 노드 하나로, 각각 상태 하나, 즉 cm 단위의 수위 $h$를 가짐. 각 탱크는 바닥의 구멍으로 물이 빠짐.
- **Pump 1, Pump 2:** PI 제어기를 포함한 펌프마다 노드 하나. 각각 상태 두 개를 가짐: 제어기가 읽는 수위($m$, 1 s 지연이 있는 수위 센서를 거침)와 오차의 적분(`integral`).
- **관계 여덟 개:** 각 펌프에서 자기 아래 탱크로(유량 중 밸브의 몫 $\gamma$)와 반대쪽 위 탱크로(나머지 $1-\gamma$); Tank 3이 Tank 1로, Tank 4가 Tank 2로 흘러내림; 그리고 각 수위 센서, Tank 1 → Pump 1과 Tank 2 → Pump 2.
- **공유 파라미터:** 모든 상수가 파라미터 표의 한 곳에 있음. 두 밸브, 두 펌프의 수동 전압, 두 설정값, 두 제어기의 켜기 스위치는 **라이브**이므로 데스크톱 앱에서 시뮬레이션이 진행되는 동안 바꿀 수 있음. Tank 1의 설정값은 100 s 뒤 2 cm 올라감.
- **시뮬레이션 설정 “600 seconds”:** 상대 허용 오차 1e-8의 적응형(Dormand–Prince), 1초마다 샘플 하나. 600 s 동안 시뮬레이션하십시오. 단위는 논문처럼 cm, s, V임.

## 방정식

### 지배 방정식

Johansson과 동료들(1999)이 쓴 장치의 방정식으로, $q_i = a_i\sqrt{2 g h_i}$는 탱크 $i$의 유출량, $v_1$, $v_2$는 펌프 전압입니다:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

각 펌프의 전압은 수동 값에, 이득 $k_c$인 센서가 볼트로 잰 아래 탱크 수위에 대한 PI 제어기를 더한 것입니다:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

운전점 주위에서 선형화하면 장치 전달 행렬의 두 유한 영점은 다음 식의 근입니다

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

여기서 $T_i = (A_i/a_i)\sqrt{2h_i/g}$입니다. $\gamma_1 + \gamma_2 < 1$이면 그중 하나가 우반평면에 있고 장치는 비최소 위상입니다.

### 관계와 소스항의 기여로

- 각 탱크 자신의 소스항이 $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$를 줍니다.
- Pump $i$ → 자기 아래 탱크는 $\gamma_i k_i v_i / A$를, → 반대쪽 위 탱크는 $(1-\gamma_i) k_i v_i / A$를 주며, $v_i$는 위와 같이 펌프 자신의 상태로 계산합니다.
- Tank 3 → Tank 1과 Tank 4 → Tank 2는 위 탱크의 $a\sqrt{2 g \max(h, 0)}/A$를 아래 탱크에 줍니다.
- 각 센서는 자기 펌프의 측정 수위에 $(h - m)/\tau_s$를 주며, 각 펌프 자신의 소스항은 제어기가 켜져 있는 동안 $r - m$을 적분합니다.

**파라미터**: 탱크 면적(`area1`에서 `area4`) 28, 32, 28, 32 cm²; 유출구 면적(`a1`에서 `a4`) 0.071, 0.057, 0.071, 0.057 cm²; `g` 981 cm/s²; 센서 이득 `kc` 0.5 V/cm, 센서 지연 `tauS` 1 s. 최소 위상 운전점 P−에서: 펌프 이득 `k1`, `k2` 3.33과 3.35 cm³/(V s), 밸브 `gamma1`, `gamma2` 0.70과 0.60, 펌프 전압 `v1`, `v2` 3.00 V, 제어기 `kp1` 3.0과 `ti1` 30 s, `kp2` 2.7과 `ti2` 40 s. 비최소 위상 운전점 P+에서 논문의 설정은 `k1`, `k2` 3.14와 3.29, `gamma1`, `gamma2` 0.43과 0.34, `v1`, `v2` 3.15 V, 그리고 `kp1` 1.5와 `ti1` 110 s, `kp2` −0.12와 `ti2` 220 s입니다(한 출처는 −0.1로 인용).

## 예상 동작

예제는 두 제어기가 켜진 P−에서 시작합니다. 두 펌프 모두 3.00 V일 때 수위는 12.26, 12.78, 1.63, 1.41 cm에 머뭅니다(논문의 운전점: 12.4, 12.7, 1.8, 1.4 cm). 100 s 뒤 Tank 1의 설정값이 2 cm, 센서에서 1 V 올라갑니다. Tank 1은 작은 오버슈트로 따라가 7.19 V에서 정점을 찍고, 두 수위는 스텝 46 s 뒤 설정값의 0.05 V 이내, 70 s 뒤 0.02 V 이내에 듭니다. Tank 2는 최대 0.15 cm만 움직입니다.

논문의 P+ 설정으로 P+에서는 같은 스텝이 0.05 V 이내로 자리 잡는 데 약 2,400 s가 걸리고, 그 사이 Tank 2가 3 cm 출렁입니다. 제어기 없이 P+에서 펌프 1을 0.5 V 올리고 펌프 2를 0.5 V 내리면, Tank 1은 처음 27 s 동안 0.27 cm 오르다가 70 s 뒤 시작점 아래로 내려가 0.90 cm 낮게 자리 잡습니다. $s = +0.013$ s⁻¹의 우반평면 영점입니다. P−에서는 같은 변화가 Tank 1을 꾸준히 1.13 cm 올립니다.

P− 제어기가 동작하는 동안 300 s에 Valve 1을 0.43, Valve 2를 0.34로 바꾸면 제어기는 손을 놓습니다. 약 3분 뒤 펌프 2는 0 V가 되어 그대로 머물고, Tank 3은 비며, 펌프 1이 Tank 4를 거쳐 채우는 Tank 2는 20 cm를 넘어 38.9 cm에 자리 잡는 동안 Tank 1은 설정값을 유지합니다. 같은 순간에 제어기를 논문의 P+ 설정으로 바꾸면 두 수위가 유지되고, Tank 2가 3.9 cm 출렁인 뒤 약 2,500 s 뒤 0.05 V 이내로 자리 잡습니다. 논문의 수위에서 선형화하면 모델의 시정수는 P−에서 62.7, 90.3, 23.9, 30.0 s, P+에서 63.2, 91.4, 39.0, 56.1 s이고(논문: 62, 90, 23, 30과 63, 91, 39, 56 s), 정적 이득은 P−에서 2.6, 1.5, 1.4, 2.8, P+에서 1.5, 2.5, 2.6, 1.6입니다(논문: 2.6, 1.5, 1.4, 2.8과 1.5, 2.5, 2.5, 1.6). 이 시뮬레이션들에서 수위는 허용 오차 1e-10의 SciPy DOP853으로 구한 독립된 해와 최대 0.000001 cm만 다릅니다.

## 단순화

- 상수는 논문 자신의 장치의 값입니다. 그로부터 계산한 모델의 정지 수위는 논문의 운전점과 최대 0.17 cm 다릅니다.
- 펌프는 거꾸로 돌 수 없고 탱크는 0보다 적게 담을 수 없지만, 탱크가 넘치는 것을 막는 것은 없습니다. 실제 장치의 탱크라면 38.9 cm 전에 넘쳤을 것입니다.
- 제어기에는 적분기 와인드업 방지가 없어서, 포화된 제어기는 적분을 계속 쌓습니다.
- 수위 센서의 1 s 지연은 우리가 넣은 것이며, 어느 출처도 지연을 밝히지 않습니다.
- 영점은 논문에서 인용한 것이 아니라 논문의 방정식과 상수로 계산한 것입니다.

## 출처

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: 장치, 그 모델, 운전점, PI 제어기.
- K. H. Johansson, A. Horch, O. Wijk, A. Hansson (1999), [Teaching multivariable control using the quadruple-tank process](https://people.kth.se/~kallej/papers/quadtank_cdc99.pdf), 38th IEEE Conference on Decision and Control: 모델의 방정식과 비최소 위상이 되는 조건.
- Q. Saeed, V. Uddin, R. Katebi (2010), [Multivariable predictive PID control for quadruple tank](https://strathprints.strath.ac.uk/42140/), World Academy of Science, Engineering and Technology 43: 논문의 상수, 운전점, PI 설정의 인용.
- M. K. Wafi, B. L. Widjiantoro (2023), [Distributed estimation with decentralized control for quadruple-tank process](https://arxiv.org/abs/2304.04763): 같은 상수와 운전점, 그리고 논문의 시정수와 전달 행렬의 인용.
