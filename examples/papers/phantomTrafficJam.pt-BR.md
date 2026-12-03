<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Visão geral

Vinte e dois carros andam em torno de um anel de 230 m sem nada na pista que os faça parar, e mesmo assim aparece um engarrafamento, que depois se desloca para trás ao redor do anel. Isto reconstrói o experimento da pista circular de Sugiyama et al. (2008) a partir de equações e constantes publicadas de seguimento de veículos e, aos 300 segundos, coloca o carro 1 no piloto automático FollowerStopper de Stern et al. (2018), que desfaz o engarrafamento.

## Estrutura do modelo

- **Car 1 (autopilot) … Car 22:** um nó por carro, com sua posição $x$ (m, medida ao longo do anel) e sua velocidade $v$ (m/s). Os carros começam a 10,45 m um do outro, na velocidade estacionária do anel, de 6,276 m/s (22,6 km/h); o carro 1 começa 1 m/s mais devagar, a pequena perturbação a partir da qual o engarrafamento cresce.
- **Car $k+1$ → Car $k$:** uma relação de cada carro para o carro atrás dele, levando a lei de condução. A última, Car 1 → Car 22, soma o comprimento do anel à distância, para que o carro 22 siga o carro 1 através da linha de partida.
- **Parâmetros compartilhados:** as cinco constantes de condução (sensibilidade $a$, peso de seguir o líder $b$, velocidade máxima, comprimento do carro, escala de espaçamento), o comprimento do anel e as configurações do piloto automático, cada um definido em um só lugar na tabela Parâmetros. A velocidade definida do piloto automático é **Ao vivo**: no aplicativo desktop ela pode ser alterada durante a simulação, ou mapeada a um controle de jogo.
- **Configuração de simulação “Ring road”:** Runge–Kutta 4 com um passo de 0,02 s, uma amostra a cada 0,1 s. Execute por 450 segundos para ver o engarrafamento se formar e depois desaparecer.

## Equações

### As equações de movimento

Todo motorista humano segue a lei Bando-FtL, um modelo de velocidade ótima com um termo de seguir o líder, em que $s$ é a distância até o carro da frente e $v_\ell$ a velocidade dele:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ é a função de velocidade ótima de Bando et al. (1995, eq. 24), $\tanh(\Delta x - 2) + \tanh 2$ nas unidades deles, escalada aqui para a velocidade máxima $v_{max}$ e a escala de espaçamento $d$; eles medem a distância $\Delta x$ de carro a carro e deixam de fora o comprimento dos carros, enquanto aqui $s$ é o espaço entre os para-choques. Com $b = 0$ a lei é a deles, e eles mostram que o fluxo uniforme é instável quando $V'(s) > a/2$ (a eq. 12 deles); com o termo de seguir o líder, a mesma conta dá $V'(s) > a/2 + b/s^2$. Neste anel $V'(s)$ vale 1,64 por segundo contra 0,81, então o fluxo uniforme não pode durar; com 22 carros seria preciso uma sensibilidade $a$ acima de 2,05 por segundo para mantê-lo.

A partir de 300 segundos, o carro 1 passa a seguir o comando $u$ do FollowerStopper com uma resposta de primeira ordem, $\dot{v} = (u - v)/\tau$. O comando é 0 quando a distância está dentro da fronteira de parada, a velocidade definida $U$ quando está além da fronteira segura, e entre elas ele se mistura linearmente rumo a $\bar{v} = \min(\max(v_\ell, 0), U)$ e depois $U$, através de três fronteiras que se alargam quando o carro está se aproximando:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### Como contribuições de relações e termos-fonte

- O próprio termo-fonte de cada carro dá $\dot{x} = v$.
- Cada relação Car $k+1$ → Car $k$ dá o $\dot{v}$ do carro $k$, lendo as posições e velocidades dos dois carros; Car 1 → Car 22 também lê o comprimento do anel. Car 2 → Car 1 contém as duas leis, escolhidas pelo tempo de simulação: a lei humana antes de `tOn`, o piloto automático depois.

**Parâmetros**: $a$ = 0,5 por segundo (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9,28 m/s (`vMax`), $\ell_{car}$ = 4,5 m (`carLength`), $d$ = 2,5 m (`spacingScale`), comprimento do anel 230 m (`ringLength`); para o piloto automático, $U$ = 6 m/s (`setSpeed`), ativação em 300 s (`tOn`), $\tau$ = 0,73 s (`tau`), $\Delta x^0$ = 4,5, 5,25, 6,0 m (`xa`, `xb`, `xc`) e $d_j$ = 1,5, 1,0, 0,5 m/s² (`da`, `db`, `dc`).

## Comportamento esperado

O fluxo uniforme é instável: a dispersão das velocidades dos carros (seu desvio-padrão) passa de 1 m/s depois de 39 segundos, e uma faixa de carros lentos e agrupados se forma e se desloca para trás ao redor do anel. Estabilizado, entre 400 e 600 segundos de uma simulação sem o piloto automático (defina `tOn` além do fim da simulação), o engarrafamento se desloca para trás a 23,4 km/h, as velocidades dos carros vão de 6,1 a 31,3 km/h e o anel escoa 1.934 carros por hora. Sugiyama et al. filmaram um engarrafamento se deslocando para trás a cerca de 20 km/h, com carros parando totalmente e chegando a cerca de 40 km/h fora dele.

O Konjugate marca o modelo com um aviso, de que ele cresce “qualquer que seja o passo”: uma amplificação de 1,00173 por passo de 0,02 s, ou 0,0865 por segundo. Essa é a própria instabilidade do tráfego, não uma instabilidade numérica. Linearizar o anel dá uma taxa de crescimento de 0,0879 por segundo, e uma simulação iniciada com uma perturbação muito menor cresce a 0,0869 por segundo. Ao longo de 600 segundos, as velocidades diferem no máximo 0,0000095 m/s de uma solução independente com o DOP853 do SciPy a uma tolerância de 1e-10.

Quando o carro 1 passa para o piloto automático aos 300 segundos, a dispersão das velocidades cai abaixo de 1 m/s 29 segundos depois e abaixo de 0,01 m/s 83 segundos depois da troca; todos os carros passam a andar a 6 m/s e o anel escoa 2.066 carros por hora. Qualquer velocidade definida até 6 m/s elimina a onda; a partir de 6,5 m/s, acima da própria velocidade estacionária do anel, a onda sobrevive. Stern et al. mediram a mesma forma no anel real deles: a dispersão das velocidades caiu de 3,31 m/s para 0,67 e 0,64 m/s com velocidades definidas de 7,0 e 7,5 m/s, e subiu de novo para 1,56 m/s com 8,0 m/s. O anel deles tinha 21 carros em 260 m, então os números não podem ser comparados um a um.

## Simplificações

- Os motoristas são idênticos e perfeitamente consistentes, sem erros aleatórios, então os carros mais lentos do modelo desaceleram até 6,1 km/h onde os reais pararam, e depois que o piloto automático suaviza o fluxo a dispersão das velocidades cai a zero, o que nunca aconteceu num anel real.
- As constantes $a$, $b$, $\ell_{car}$ e $d$ são as que Kardous et al. listam para este modelo, típicas de calibrações em experimentos com anéis. Nenhum dos artigos informa $v_{max}$: 9,28 m/s é calculado a partir das margens de estabilidade que Hayat, Piccoli e Xiang dão para ele com espaçamento de 10,4 m, uma inferência e não um valor publicado. A velocidade estacionária do modelo, 22,6 km/h, é mais lenta do que os 30 km/h que os motoristas foram instruídos a manter.
- Com as mesmas constantes, o anel de Stern et al. (21 carros em 260 m) é apenas ligeiramente instável: nenhuma onda visível se forma em dez minutos, enquanto a real se formou depois de 79 segundos.
- O acelerador e o freio do carro com piloto automático são um único atraso de primeira ordem de 0,73 s, escolhido para corresponder ao tempo de subida de 1,6 s que Stern et al. relatam para o controlador de velocidade dele.
- Um anel não tem faixas, rampas nem mudanças de faixa: ele é usado justamente porque elimina todas as outras causas de um engarrafamento.

## Fontes

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: o experimento.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: o FollowerStopper e seus resultados medidos.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035: o modelo de velocidade ótima, sua função de velocidade (eq. 24) e quando o fluxo uniforme é instável (eq. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): o modelo Bando-FtL e suas constantes.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): as margens de estabilidade a partir das quais a velocidade máxima é calculada.
