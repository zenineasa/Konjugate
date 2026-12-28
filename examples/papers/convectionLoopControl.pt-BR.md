<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Visão geral

Um anel de água em pé, aquecido na metade de baixo e resfriado na metade de cima, como Wang, Singer e Bau o construíram (1992): um tubo de vidro de 3 cm de diâmetro curvado em um anel de 76 cm de diâmetro. A água quente sobe, a fria desce, e a água circula. Com pouco aquecimento ela circula de forma estacionária em um sentido; com mais aquecimento o escoamento fica caótico, acelera, desacelera e se inverte ao acaso. Um controlador que ajusta a potência do aquecedor em proporção ao quanto uma diferença de temperatura está longe do seu valor estacionário traz de volta o escoamento estacionário, com a mesma potência média. Este é o modelo do anel dado pelo artigo, as equações de Lorenz, com o seu controlador ligado no meio da simulação, como o artigo o ligou no laboratório 33 minutos depois do início de um ensaio.

## Estrutura do modelo

- **Loop:** um nó com os três estados do artigo: a vazão $u$, positiva no sentido anti-horário; $c$, proporcional à diferença de temperatura entre as posições de 3 e 9 horas; e $s$, proporcional à diferença entre as posições de 6 e 12 horas. Os três são adimensionais, como no artigo.
- **Heater:** um nó com um estado Update, o aquecimento $q$, o $-\mathrm{Ra}\,W_1$ do artigo: o número de Rayleigh que o aquecedor produz, proporcional à sua potência. Ele vale $\mathrm{Ra}$ quando o controlador não faz nada.
- **Controller** (Loop → Heater): define o aquecimento a partir de $c$, uma vez a cada passo de tempo.
- **Heating** (Heater → Loop): a parte do aquecimento em $\dot s$.
- **Parâmetros compartilhados:** o número de Rayleigh `rayleigh` e o ganho do controlador `gain` são **Live**, então no aplicativo para desktop eles podem ser mudados durante a simulação. O ganho é 0 até 9 unidades de tempo e $-35$ daí em diante, segundo um cronograma; remova o cronograma do ganho na tabela de parâmetros para simular com o controlador ligado desde o início, ou coloque-o em 0 para mantê-lo desligado.
- **Configuração de simulação "Thirty time units":** Runge–Kutta 4 com um passo de tempo de 0,0001 e uma amostra a cada 0,01. O tempo está nas unidades do artigo, as das suas equações (6) a (8).

## Equações

### As equações que o governam

As equações (6) a (9) do artigo, com $P$ o número de Prandtl do anel, $\mathrm{Ra}$ o seu número de Rayleigh, $W_1$ o primeiro modo de Fourier da temperatura da parede e $K$ o ganho do controlador:

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Sem o controlador ($K = 0$) o escoamento é estacionário, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ e $s = -1$, para $1 < \mathrm{Ra} < 16$ com $P = 4$, e caótico acima disso. O controlador mantém estável o escoamento estacionário anti-horário para todo $\mathrm{Ra}$ abaixo de

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

que vale 16 com $K = 0$ e cresce à medida que $K$ fica mais negativo (a figura 5 do artigo). Com $\mathrm{Ra} = 50$ o escoamento estacionário é estável para $K < -4.857$.

### Como contribuições de arestas e termos-fonte

- Os termos-fonte próprios do Loop dão $P\,(c - u)$ a $\dot u$, $-u\,s - c$ a $\dot c$ e $u\,c - s$ a $\dot s$.
- O Controller define o $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$ do Heater, que é $-\mathrm{Ra}\,W_1$ entre os limites do aquecedor.
- Heating dá $-q$ ao $\dot s$ do Loop.

**Parâmetros**: o número de Prandtl do anel `prandtl` 4 e o seu número de Rayleigh `rayleigh` 50, como na figura 10 do artigo, 3,125 vezes o 16 em que o escoamento sem controle fica caótico; o ganho do controlador `gain` $-35$ depois de ligado, também o da figura; o limite do aquecedor `heaterLimit` 150, três vezes o seu aquecimento com o controlador inativo (escolha nossa). A simulação começa em $u = c = 1$ e $s = 0$.

## Comportamento esperado

Nas primeiras 9 unidades de tempo o controlador está desligado e o escoamento é caótico: $c$ oscila entre $-27.2$ e $21.3$ e o escoamento se inverte 6 vezes. Deixado desligado, ele se inverte 76 vezes em 100 unidades de tempo, com $c$ entre $-31.3$ e $25.3$: as oscilações irregulares com inversões das figuras 3 e 10 do artigo. Em 9 o controlador liga com $K = -35$. As oscilações primeiro crescem, com $c$ chegando a $-53.4$ e $37.4$, enquanto o aquecedor passa 2,5 unidades de tempo no seu limite e 1,9 em zero, a última vez em 14,4; depois o escoamento se acomoda no seu estado estacionário anti-horário, com $c$ a menos de 0,1 de $\bar c = 7$ a partir de 18,7. Em 30 o anel está em $u = 7.000$, $c = 7.000$, $s = -1.000$, e o aquecimento voltou a 50,00, o próprio $\mathrm{Ra}$: o anel controlado funciona com a potência do anel sem controle, com outro escoamento, como o artigo diz da sua figura 10.

O tempo que isso leva depende de onde o caos está quando o controlador liga. Ligado a cada meia unidade de tempo de 4 a 16, ele capturou o escoamento todas as vezes, de 3,2 a 17,3 unidades de tempo depois. Sem o limite do aquecedor, deixando a sua potência subir sem limite, ele o capturou só 12 vezes dessas 25; as outras simulações oscilam cada vez mais. O artigo diz o mesmo dos seus experimentos: o controlador compensa só oscilações pequenas, então pode ser preciso esperar para ligá-lo até que o escoamento chegue perto do estado que ele deve manter.

Perto do estado estacionário o anel oscila como diz a análise linear do artigo (a sua equação 10 e a sua figura 11). Com $K = -35$, $c$ oscila com um período de 0,367 e a sua amplitude diminui a uma taxa de 0,68 por unidade de tempo; a equação (10) dá 0,367 e 0,66. Partindo a 0,05 do estado estacionário, a amplitude de $c$ diminui a uma taxa de 0,035 por unidade de tempo com $K = -5.5$ e de 0,009 com $K = -5$, se mantém com $K = -4.857$ e cresce a 0,009 com $K = -4.7$; a equação (10) dá $-0.035$, $-0.008$, 0 e $+0.009$, o ganho marginal em $-4.857$. Com $K = -4$, partindo a 0,5, o escoamento volta a ficar caótico.

No laboratório (a seção 3 do artigo) o anel ficava caótico acima de cerca de 215 W de aquecimento com fluido de resfriamento a 20 °C. A 700 W a diferença de temperatura entre 3 e 9 horas oscilava até cerca de 23 °C (figura 13). Um controlador com ganho de $-39$ W/°C, ligado 33 minutos depois do início de um ensaio, tornou o escoamento estacionário e o manteve assim por mais de 15 horas, com a potência dentro de 8 % de 700 W (figuras 16 e 17); o menor ganho que o mantinha estacionário era de cerca de $-27$ W/°C.

## Simplificações

- O modelo é o do artigo, que supõe o atrito e a transferência de calor de um escoamento laminar estacionário em tubo e um número de Prandtl constante. O artigo o considera qualitativamente correto e simples demais para previsões quantitativas: ele prevê um ganho marginal que muda com o aquecimento, enquanto os experimentos encontraram cerca de $-27$ W/°C com qualquer aquecimento. O seu tempo e as suas temperaturas são adimensionais, então o modelo é comparado com os experimentos só no comportamento.
- Os limites do aquecedor, 0 e 3 Ra, são nossos: o modelo do artigo deixa o aquecimento assumir qualquer valor, inclusive negativo.
- O aquecimento é calculado uma vez a cada passo de tempo e mantido durante ele, como faria um controlador digital. Com o passo de tempo de 0,0001 isso muda as taxas de amortecimento acima em menos de 0,001; com 0,001 o anel seria um pouco menos estável, com o ganho marginal perto de $-5.0$.
- A figura 10 do artigo mostra o escoamento controlado desde $t = 0$; ela não dá o seu estado inicial, e as suas curvas oscilam mais rápido do que a equação (10) e a figura 11 dão para as mesmas constantes (a ondulação controlada a cada 0,06 unidade de tempo, aproximadamente, contra 0,367), então o modelo é comparado com a equação (10) e a figura 11 e não com o eixo de tempo da figura 10.
- Só está escrito o controlador que estabiliza o escoamento anti-horário. O artigo também inverte o sinal do ganho para inverter o escoamento (figura 18) e usa $\mathrm{sgn}(c)$ no controlador para tornar o escoamento caótico com um aquecimento em que ele seria estacionário (figuras 12 e 19).

## Fontes

- Y. Wang, J. Singer e H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498: o anel, o seu modelo e o seu controlador, os limites de estabilidade e os autovalores do escoamento controlado, e os experimentos.
- J. Singer, Y.-Z. Wang e H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125: o primeiro relato do experimento.
