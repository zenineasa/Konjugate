<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Visão geral

Quatro tanques de água e duas bombas, uma bancada de laboratório construída por Karl Henrik Johansson (2000) para ensinar controle multivariável. Cada bomba enche diretamente um tanque inferior e, pela sua válvula, o tanque superior do outro lado, que escoa para o outro tanque inferior. Dois controladores PI mantêm os dois níveis inferiores. Com as válvulas ajustadas de um jeito, a bancada é fácil de controlar; ajustadas do outro, a mesma bancada tem um zero no semiplano direito: aumente uma bomba e o nível que ela alimenta primeiro sobe, depois desce, e um controlador sintonizado para o ajuste fácil desiste.

## Estrutura do modelo

- **Tank 1, Tank 2 (inferiores), Tank 3, Tank 4 (superiores):** um nó por tanque, cada um com um estado, seu nível $h$ em cm. Cada um escoa pelo furo no fundo.
- **Pump 1, Pump 2:** um nó por bomba com seu controlador PI. Cada um tem dois estados: o nível que o controlador lê ($m$, por um sensor de nível com atraso de 1 s) e a integral do erro (`integral`).
- **Oito relações:** cada bomba para o seu tanque inferior (a parcela $\gamma$ da válvula na sua vazão) e para o tanque superior do outro lado (o resto, $1-\gamma$); Tank 3 escoando para Tank 1 e Tank 4 para Tank 2; e cada sensor de nível, Tank 1 → Pump 1 e Tank 2 → Pump 2.
- **Parâmetros compartilhados:** todas as constantes em um só lugar na tabela Parâmetros. As duas válvulas, as tensões manuais das duas bombas, as duas referências e os interruptores dos dois controladores são **Ao vivo**, para que no aplicativo desktop possam ser alterados durante a simulação. A referência de Tank 1 sobe 2 cm em degrau depois de 100 s. Aos 300 s as duas válvulas passam de 0,70 e 0,60 para 0,43 e 0,34, também por uma programação; remova as programações das válvulas na tabela Parâmetros para manter a bancada em P−, ou para ajustá-la em P+ desde o início.
- **Configuração de simulação “2000 seconds”:** Adaptativo (Dormand–Prince) com uma tolerância relativa de 1e-8, uma amostra a cada segundo. Execute por 2000 s. As unidades são cm, s e V, como no artigo.

## Equações

### As equações de balanço

As equações da bancada, como Johansson as escreve (2000, eq. 1), com $q_i = a_i\sqrt{2 g h_i}$ a vazão de saída do tanque $i$ e $v_1$, $v_2$ as tensões das bombas:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

A tensão de cada bomba é seu valor manual mais um controlador PI sobre o nível do seu tanque inferior, medido em volts por um sensor de ganho $k_c$:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Linearizada em torno de um ponto de operação, os dois zeros finitos da matriz de transferência da bancada são as raízes de

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

com $T_i = (A_i/a_i)\sqrt{2h_i/g}$. Um deles fica no semiplano direito, e a bancada é de fase não mínima, quando $\gamma_1 + \gamma_2 < 1$ (seção III do artigo).

### Como contribuições de relações e termos-fonte

- O próprio termo-fonte de cada tanque dá $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pump $i$ → seu tanque inferior dá $\gamma_i k_i v_i / A$, e → o tanque superior do outro lado $(1-\gamma_i) k_i v_i / A$, com $v_i$ calculado a partir dos próprios estados da bomba, como acima.
- Tank 3 → Tank 1 e Tank 4 → Tank 2 dão $a\sqrt{2 g \max(h, 0)}/A$ do tanque de cima ao tanque de baixo.
- Cada sensor dá $(h - m)/\tau_s$ ao nível medido da sua bomba, e o próprio termo-fonte de cada bomba integra $r - m$ enquanto seu controlador está ligado.

**Parâmetros**: áreas dos tanques (`area1` a `area4`) 28, 32, 28 e 32 cm²; áreas dos furos de saída (`a1` a `a4`) 0,071, 0,057, 0,071 e 0,057 cm²; `g` 981 cm/s²; ganho do sensor `kc` 0,5 V/cm, atraso do sensor `tauS` 1 s. No ponto de operação de fase mínima P−: ganhos das bombas `k1`, `k2` 3,33 e 3,35 cm³/(V s), válvulas `gamma1`, `gamma2` 0,70 e 0,60, tensões das bombas `v1`, `v2` 3,00 V, controladores `kp1` 3,0 com `ti1` 30 s e `kp2` 2,7 com `ti2` 40 s. No ponto de fase não mínima P+, os ajustes do artigo são `k1`, `k2` 3,14 e 3,29, `gamma1`, `gamma2` 0,43 e 0,34, `v1`, `v2` 3,15 V, e `kp1` 1,5 com `ti1` 110 s e `kp2` −0,12 com `ti2` 220 s.

## Comportamento esperado

O exemplo começa em P− com os dois controladores ligados: com 3,00 V nas duas bombas, os níveis repousam em 12,26, 12,78, 1,63 e 1,41 cm (o ponto de operação do artigo: 12,4, 12,7, 1,8 e 1,4 cm). Depois de 100 s, a referência de Tank 1 sobe 2 cm em degrau, 1 V no sensor. Tank 1 a acompanha com uma pequena ultrapassagem, com pico em 7,19 V, e os dois níveis ficam a menos de 0,05 V das referências 46 s depois do degrau e a menos de 0,02 V depois de 70 s; Tank 2 se move no máximo 0,15 cm. A bomba 1 salta de 3,00 para 6,00 V e se acomoda em 3,52 V, e a bomba 2 desce para 2,74 V. A figura 10 do artigo mostra o mesmo degrau na própria simulação da bancada: Tank 2 sobe cerca de 0,08 V e volta, a bomba 1 vai de 3 para 6 V e volta para cerca de 3,5 V, e a bomba 2 desce para cerca de 2,7 V.

Em P+, com os ajustes P+ do artigo, o mesmo degrau leva cerca de 2.400 s para se acomodar dentro de 0,05 V, e Tank 2 oscila 3 cm no caminho. São 1,50 V no sensor, com o pico 265 s depois do degrau; a bomba 1 salta de 3,15 para 4,65 V e desce devagar até 2,75 V, e a bomba 2 sobe para 3,79 V. A figura 11 do artigo mostra Tank 2 subindo cerca de 1,5 V e levando a maior parte dos 4.000 s do gráfico para voltar, a bomba 1 indo de cerca de 3,1 para 4,5 V e descendo para cerca de 2,65 V, e a bomba 2 subindo para cerca de 3,8 V; o artigo diz que o tempo de acomodação é cerca de dez vezes o de P−. Sem os controladores, em P+, aumentar a bomba 1 em 0,5 V e reduzir a bomba 2 em 0,5 V faz Tank 1 subir 0,27 cm nos primeiros 27 s, depois cair abaixo de onde começou depois de 70 s e se acomodar 0,90 cm mais baixo: o zero no semiplano direito em $s = +0.013$ s⁻¹. Em P−, a mesma mudança faz Tank 1 subir de forma constante 1,13 cm.

Aos 300 s as programações põem Valve 1 em 0,43 e Valve 2 em 0,34 enquanto os controladores de P− rodam, e eles desistem: cerca de três minutos depois a bomba 2 está em 0 V e fica ali, Tank 3 está vazio, e Tank 2, alimentado por Tank 4 a partir da bomba 1, sobe além de 20 cm e se acomoda em 38,9 cm, enquanto Tank 1 mantém sua referência. Com os controladores ajustados para os valores P+ do artigo no mesmo momento, os dois níveis se mantêm, com Tank 2 oscilando 3,9 cm, e se acomodam dentro de 0,05 V depois de cerca de 2.500 s. Linearizado nos níveis do artigo, as constantes de tempo do modelo são 62,7, 90,3, 23,9 e 30,0 s em P− e 63,2, 91,4, 39,0 e 56,1 s em P+ (o artigo: 62, 90, 23, 30 e 63, 91, 39, 56 s), seus ganhos estáticos 2,6, 1,5, 1,4 e 2,8 em P− e 1,5, 2,5, 2,6 e 1,6 em P+ (o artigo: 2,6, 1,5, 1,4, 2,8 e 1,5, 2,5, 2,5, 1,6), seus zeros −0,058 e −0,017 s⁻¹ em P− e −0,056 e +0,013 s⁻¹ em P+ (o artigo: −0,060, −0,018 e −0,057, 0,013) e seu ganho relativo 1,40 em P− e −0,64 em P+ (o artigo: 1,40 e −0,64).

## Simplificações

- As constantes são as da própria bancada do artigo. Os níveis em que o modelo repousa, calculados a partir delas, diferem dos pontos de operação do artigo em até 0,17 cm.
- Uma bomba não pode girar ao contrário e um tanque não pode ter menos que nada, mas nada impede um tanque de transbordar: os tanques do artigo têm 20 cm de altura e transbordariam muito antes de 38,9 cm.
- Os controladores não têm proteção contra saturação do integrador (windup), então um que esteja saturado continua acumulando sua integral.
- O atraso de 1 s dos sensores de nível é nosso; o artigo não informa nenhum.
- As figuras 10 e 11 do artigo são lidas a olho, com precisão de cerca de 0,05 V; o modelo é comparado com a própria simulação do artigo nelas (tracejada), não com o seu modelo linear identificado nem com a bancada medida.

## Fontes

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: a bancada, seu modelo, suas constantes e pontos de operação, suas constantes de tempo, matrizes de transferência, zeros e ganhos relativos, seus controladores PI e suas respostas ao degrau.
