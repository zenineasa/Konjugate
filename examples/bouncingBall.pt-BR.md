<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Visão geral

Uma bola solta de 1 m quica de volta com 0,8 da sua velocidade toda vez que chega ao chão. O quique é uma reinicialização: no instante em que a altura da bola cai abaixo de 0, sua velocidade recebe um novo valor, −e vezes o que era. Nada mais salta no modelo, e não é preciso um chão rígido: o coeficiente de restituição e é um número que você informa, ajusta e controla ao vivo.

## Estrutura do modelo

- **Ball:** um nó com duas taxas de variação, sua altura (começando em 1 m) e sua velocidade (começando em repouso)
- **Suas partes próprias:** a altura muda com a velocidade; a gravidade age sobre a velocidade enquanto a bola está acima do chão ou subindo, e nada age enquanto ela repousa
- **Uma reinicialização de Velocity:** quando Height cai abaixo de 0, Velocity passa a ser −e vezes o que era, ou 0 quando isso é mais lento que a velocidade de repouso
- **Configuração de simulação:** cinco segundos com Runge–Kutta 4, que localiza cada quique no seu instante exato

## Equações

### Entre os quiques

A bola cai livremente, e a gravidade para quando ela repousa no chão:

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### No quique

A reinicialização é escrita sob a equação de Velocity, na notação que o Konjugate usa para uma atualização: $v^{+}$ é a velocidade logo depois do instante, e o lado direito lê os valores logo antes:

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

Na aba Equações do nó é a linha marcada com ↯ sob Velocity, com a linha em palavras embaixo: “quando Height cai abaixo de 0, Velocity passa a ser −e·Velocity se −e·Velocity > restSpeed; senão, 0”. **+ Adicionar uma reinicialização** sob um estado adiciona outra; sua condição começa como a da primeira reinicialização do nó, para que uma condição seja digitada uma só vez.

**Estados**:

- $h$ (`height`) — a altura da bola acima do chão, em m
- $v$ (`velocity`) — sua velocidade, positiva para cima, em m/s, definida pela reinicialização a cada quique

**Parâmetros**:

- $g$ (`gravity`), 9,81 m/s² — a parte própria de Velocity
- $e$ (`restitution`), 0,8, ao vivo — a reinicialização: arraste o controle deslizante enquanto o modelo roda, e o próximo quique usa o novo valor
- $v_{\text{rest}}$ (`restSpeed`), 0,1 m/s — a reinicialização: um quique mais lento que isso termina com a bola em repouso

## Comportamento esperado

A bola chega ao chão em $t_1 = \sqrt{2h_0/g} = 0{,}4515$ s a 4,43 m/s e sai a 3,54 m/s; cada voo seguinte dura $e$ vezes o anterior, e cada pico é $e^2$ vezes o anterior, 0,64 m depois do primeiro quique. Com Runge–Kutta 4, cada quique é localizado no seu instante exato, com precisão de cerca de $10^{-14}$ s. Depois de 17 quiques, o próximo seria mais lento que a velocidade de repouso, então em 3,962 s a velocidade passa a 0 e a bola repousa no chão pelo resto da simulação. Seu gráfico desenha cada quique como um salto vertical da velocidade no seu instante, com uma marca fraca no eixo do tempo.

O instante é localizado onde a condição já vale, então a cada quique a bola fica um arredondamento abaixo do chão, cerca de $10^{-12}$ m ou menos, e repousa ali; nenhum gráfico mostra isso. Se você quiser que ela repouse exatamente em 0, adicione sob Height uma segunda reinicialização com a mesma condição: quando $h < 0$: $h^{+} = 0$.

Com Euler, nó a nó, o método com que o diálogo Executar começa, uma reinicialização é aplicada no fim do subpasso em que sua condição se tornou verdadeira, com até um subpasso de atraso. O resumo da simulação diz isso, e o diálogo Executar oferece **Usar Runge–Kutta 4** a um clique.

## Sem a velocidade de repouso

Com a reinicialização escrita de forma simples, $v^{+} = -e\,v$, e a gravidade sempre ligada, o modelo pede infinitos quiques antes de $t_\infty = t_1\,(1+e)/(1-e) = 4{,}0637$ s. A simulação quica corretamente até que os quiques se acumulem, então para e diz isso: quantos quiques, a razão entre eles, o instante em que se acumulam e como dar à bola um modo de entrar em repouso, como este exemplo faz.

## Simplificações

A bola é um ponto que se move em uma dimensão, o chão é rígido, e cada quique é instantâneo e perde uma fração fixa da velocidade, qualquer que seja ela.
