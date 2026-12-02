<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## 개요

자동차 22대가 길 위에 가로막는 것이 하나도 없는 230 m 원형 도로를 달리는데도 정체가 생기고, 그 정체가 원형 도로를 따라 뒤로 이동합니다. 이 예제는 Sugiyama et al. (2008)의 원형 도로 실험을 발표된 차량 추종 방정식과 상수로 재구성하고, 300초에 1번 차를 Stern et al. (2018)의 FollowerStopper 자율 주행으로 전환하여 정체를 해소합니다.

## 모델 구조

- **Car 1 (autopilot) … Car 22:** 차마다 노드 하나로, 위치 $x$(m, 원형 도로를 따라 잼)와 속도 $v$(m/s)를 가짐. 차들은 10.45 m 간격으로, 원형 도로의 정상 속도인 6.276 m/s(22.6 km/h)로 출발하며, 1번 차는 1 m/s 느리게 출발함. 이것이 정체가 자라나는 작은 교란임.
- **Car $k+1$ → Car $k$:** 각 차에서 그 뒤차로 가는 관계 하나로, 주행 법칙을 담음. 마지막 관계인 Car 1 → Car 22는 거리에 원형 도로 길이를 더하므로, 22번 차가 출발선을 넘어 1번 차를 따라감.
- **공유 파라미터:** 다섯 주행 상수(민감도 $a$, 선행차 추종 가중치 $b$, 최고 속도, 차 길이, 간격 척도), 원형 도로 길이, 자율 주행 설정으로, 각각 파라미터 표의 한 곳에서 정함. 자율 주행의 설정 속도는 **라이브**: 데스크톱 앱에서는 시뮬레이션이 진행되는 동안 바꾸거나 게임 컨트롤러에 할당할 수 있음.
- **시뮬레이션 설정 “Ring road”:** 스텝 0.02 s의 Runge–Kutta 4, 0.1 s마다 샘플 하나. 450초 동안 시뮬레이션하면 정체가 생겼다가 사라지는 것을 볼 수 있음.

## 방정식

### 지배 방정식

모든 사람 운전자는 Bando-FtL 법칙, 즉 선행차 추종 항이 있는 최적 속도 모델을 따릅니다. 여기서 $s$는 앞차와의 간격이고 $v_\ell$은 앞차의 속도입니다:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

300초부터 1번 차는 대신 FollowerStopper 명령 $u$를 1차 응답 $\dot{v} = (u - v)/\tau$로 따릅니다. 명령은 간격이 정지 경계 안이면 0, 안전 경계 너머면 설정 속도 $U$이며, 그 사이에서는 차가 다가오고 있을 때 넓어지는 세 경계에 걸쳐 $\bar{v} = \min(\max(v_\ell, 0), U)$로, 그다음 $U$로 선형으로 넘어갑니다:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### 관계와 소스항의 기여로

- 각 차 자신의 소스항이 $\dot{x} = v$를 줍니다.
- 각 관계 Car $k+1$ → Car $k$는 두 차의 위치와 속도를 읽어 $k$번 차의 $\dot{v}$를 줍니다. Car 1 → Car 22는 원형 도로 길이도 읽습니다. Car 2 → Car 1은 두 법칙을 모두 지니며 시뮬레이션 시간에 따라 고릅니다. `tOn` 전에는 사람의 법칙, 그 뒤에는 자율 주행입니다.

**파라미터**: $a$ = 초당 0.5 (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9.28 m/s (`vMax`), $\ell_{car}$ = 4.5 m (`carLength`), $d$ = 2.5 m (`spacingScale`), 원형 도로 길이 230 m (`ringLength`); 자율 주행은 $U$ = 6 m/s (`setSpeed`), 전환 300 s (`tOn`), $\tau$ = 0.73 s (`tau`), $\Delta x^0$ = 4.5, 5.25, 6.0 m (`xa`, `xb`, `xc`), $d_j$ = 1.5, 1.0, 0.5 m/s² (`da`, `db`, `dc`).

## 예상 동작

균일한 흐름은 불안정합니다. 차들의 속도 퍼짐(표준 편차)이 39초 뒤 1 m/s를 넘고, 느리게 뭉친 차들의 띠가 생겨 원형 도로를 따라 뒤로 이동합니다. 자율 주행 없는 시뮬레이션(`tOn`을 시뮬레이션 끝 너머로 설정)에서 자리 잡은 뒤인 400초에서 600초 사이에, 정체는 23.4 km/h로 뒤로 이동하고, 차들의 속도는 6.1에서 31.3 km/h에 걸치며, 원형 도로는 시간당 1,934대를 통과시킵니다. Sugiyama et al.은 약 20 km/h로 뒤로 이동하는 정체를 촬영했으며, 차들은 그 안에서 완전히 멈추고 밖에서는 약 40 km/h에 이르렀습니다.

Konjugate는 이 모델에 경고 하나를 표시합니다. “스텝과 관계없이” 커진다는 것으로, 0.02 s 스텝마다 1.00173배, 즉 초당 0.0865의 증폭입니다. 이는 수치적 불안정성이 아니라 교통 불안정성 그 자체입니다. 원형 도로를 선형화하면 초당 0.0879의 성장률이 나오고, 훨씬 작은 교란에서 시작한 시뮬레이션은 초당 0.0869로 자랍니다. 600초 동안 속도는 허용 오차 1e-10의 SciPy DOP853으로 구한 독립된 해와 최대 0.0000095 m/s만 다릅니다.

300초에 1번 차가 자율 주행으로 전환되면, 속도 퍼짐은 전환 29초 뒤 1 m/s 아래로, 83초 뒤 0.01 m/s 아래로 떨어집니다. 그 뒤로 모든 차가 6 m/s로 달리고 원형 도로는 시간당 2,066대를 통과시킵니다. 6 m/s 이하의 설정 속도라면 어느 것이든 파동을 없앱니다. 원형 도로 자신의 정상 속도보다 높은 6.5 m/s부터는 파동이 살아남습니다. Stern et al.은 실제 원형 도로에서 같은 모양을 측정했습니다. 속도 퍼짐은 설정 속도 7.0과 7.5 m/s에서 3.31 m/s로부터 0.67과 0.64 m/s로 떨어졌고, 8.0 m/s에서 다시 1.56 m/s로 올랐습니다. 그들의 원형 도로는 260 m에 21대였으므로 숫자를 하나하나 비교할 수는 없습니다.

## 단순화

- 운전자들은 똑같고 완벽하게 일관되며 무작위 오차가 없습니다. 그래서 실제 차들이 멈춘 곳에서 모델의 가장 느린 차들은 6.1 km/h로 느려지고, 자율 주행이 흐름을 고르게 만든 뒤에는 속도 퍼짐이 0으로 떨어지는데, 실제 원형 도로에서는 결코 그렇지 않았습니다.
- 상수 $a$, $b$, $\ell_{car}$, $d$는 Kardous et al.이 이 모델에 대해 제시한 값으로, 원형 도로 실험에 대한 보정에서 전형적인 값입니다. 두 논문 모두 $v_{max}$를 밝히지 않습니다. 9.28 m/s는 Hayat, Piccoli, Xiang이 10.4 m 간격에서 제시한 안정성 여유로부터 구한 것으로, 발표된 값이 아니라 추론입니다. 모델의 정상 속도 22.6 km/h는 운전자들에게 유지하라고 한 30 km/h보다 느립니다.
- 같은 상수로는 Stern et al.의 원형 도로(260 m에 21대)가 간신히 불안정할 뿐입니다. 실제로는 79초 뒤 파동이 생겼지만 모델에서는 10분 안에 눈에 보이는 파동이 생기지 않습니다.
- 자율 주행 차의 가속 페달과 브레이크는 0.73 s의 1차 지연 하나로, Stern et al.이 그 속도 제어기에 대해 보고한 1.6 s 상승 시간에 맞게 골랐습니다.
- 원형 도로에는 차로, 진출입로, 차로 변경이 없습니다. 정체의 다른 모든 원인을 없애기 때문에 쓰는 것입니다.

## 출처

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: 실험.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: FollowerStopper와 그 측정 결과.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035), Physical Review E 51, 1035: 최적 속도 모델.
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): Bando-FtL 모델과 그 상수.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): 최대 속도를 구하는 데 쓴 안정성 여유.
