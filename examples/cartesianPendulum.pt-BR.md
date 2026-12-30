<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Visão geral

Um pêndulo escrito do jeito que um mecanismo é desenhado, não do jeito que um livro-texto o resolve: o peso é uma massa pontual com um $x$, um $y$ e duas velocidades, a haste é uma condição que vale a cada instante, $x^2+y^2=L^2$, e a força da haste é um estado encontrado. Nenhum ângulo aparece nas equações do peso. A condição lê apenas a posição do peso, que muda por meio de suas taxas, então o Konjugate a deriva até chegar à força da haste (duas vezes até a velocidade ao longo da haste, mais uma vez até a força: índice 3), integra o modelo reduzido e, depois de cada passo aceito, move o peso de volta para o círculo e a velocidade dele de volta para a tangente. Ao lado, o mesmo pêndulo escrito em seu ângulo mostra onde o peso deveria estar.

## Estrutura do modelo

- **Bob:** $x$ e $y$ (m), as velocidades $v_x$ e $v_y$ (m/s) e a **Tension** (N) da haste, um estado encontrado. Suas próprias partes são a gravidade e a força da haste ao longo da haste; sua condição **rod** mantém o comprimento da haste. O início é solto a 2 rad do ponto mais baixo, acima da horizontal, em repouso. As velocidades são marcadas como **Começa perto de**: um valor inicial cuja velocidade tem uma parte ao longo da haste é movido pela menor distância até a tangente do círculo, e o resumo da simulação diz em quanto.
- **Pendulum in its angle:** $\theta$ e $\omega$, o mesmo pêndulo em uma única equação, $\ddot\theta = -\frac{g}{L}\sin\theta$, iniciado no mesmo ângulo.

A configuração de simulação é Adaptativo (Dormand–Prince 5(4)) com tolerância relativa de $10^{-9}$, 10 s. A lista **Condições** da barra superior mostra a haste reduzida: uma equação, índice 3.

## Equações

### O peso

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### A haste e o que ela implica

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

A última linha é a primeira que lê $T$: ela dá a força da haste a cada instante, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. As duas primeiras valem em cada passo aceito porque a simulação move $x$, $y$, $v_x$ e $v_y$ de volta sobre elas.

## Comportamento esperado

O peso cai de acima da horizontal e oscila entre $\pm 2$ rad com um período de cerca de 2,67 s. Ao longo da simulação de 10 s, a haste fica dentro de cerca de $10^{-11}$ m de 1 m e a velocidade ao longo dela dentro de cerca de $4\times10^{-11}$ m/s; o peso fica a cerca de $2\times10^{-8}$ m do peso do pêndulo em ângulo e do movimento exato (elíptico). A força da haste é $m g\,(3\cos\theta - 2\cos\theta_0)$ com erro de cerca de $4\times10^{-8}$ N: ela empurra com 4,08 N na soltura, onde o peso está acima da horizontal, e puxa com 37,6 N no ponto mais baixo. Apertar a tolerância reduz o erro junto.

## Simplificações

A haste não tem massa e é rígida, e o pivô não tem atrito; não há arrasto do ar, então a oscilação não cresce nem decai. O movimento é no plano. O peso solto começa onde um pêndulo é instável, o que a validação registra como um crescimento que o modelo pretende.
