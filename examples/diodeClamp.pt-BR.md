<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Visão geral

O menor modelo que precisa de uma condição válida a cada instante. Uma fonte senoidal de 5 V e 50 Hz alimenta um ponto de junção através de um resistor R1; um diodo vai da junção ao terra, e um segundo resistor R2 da junção a um capacitor. A junção não armazena carga, então sua tensão não é algo que muda a uma certa taxa: é o valor que faz as correntes que chegam a ela somarem zero, a cada instante. A corrente exponencial do diodo impede escrever esse valor como “tensão = …”, então a tensão da junção é um equilíbrio (escrito **0 =** no cartão dele, “a soma do que chega a ele é zero”) que o Konjugate encontra pelo método de Newton a cada passo. Ele abre pronto para simular.

## Estrutura do modelo

- **Junction** (desenhado como um ponto): um estado, a tensão $V$, marcado **0 =**. A parte própria dele é a corrente do ramo da fonte através de R1 menos a corrente do diodo.
- **Capacitor**: um estado, a carga $q$ em coulombs; a tensão dele é $q/C$.
- **Resistor** (R2): uma relação bidirecional da junção ao capacitor, a corrente $(V - q/C)/R_2$. Agindo nos dois sentidos, ela é somada à carga do capacitor e subtraída do balanço da junção, que é a lei das correntes de Kirchhoff na junção.

A configuração de simulação é Rígido (Rodas5P) por cinco ciclos (0,1 s), com uma tolerância absoluta própria para a carga, porque ela é da ordem de $10^{-5}$ C. **Amplitude** é um parâmetro em tempo real, então você pode mudar a fonte enquanto a simulação roda.

## Equações

### As equações governantes

A lei das correntes de Kirchhoff na junção, com a equação do diodo de Shockley para a corrente do diodo:

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

O capacitor se carrega com a corrente que passa por R2:

$$\dot{q} = \frac{V - q/C}{R_2}$$

### Como contribuições de relações e termos-fonte

A parte própria da junção são os dois primeiros termos (ramo da fonte menos diodo), e a parte da relação Resistor, $(V - q/C)/R_2$, é subtraída dela na junção e somada à carga do capacitor. O Konjugate soma essas partes na equação da junção e a resolve para $V$ a cada avaliação; a carga do capacitor é integrada como qualquer estado de taxa.

## Comportamento esperado

A cada semiciclo positivo o diodo conduz e mantém a junção perto de 0,69 V, por mais que a fonte suba acima disso; a cada semiciclo negativo o diodo está bloqueado e a junção segue a fonte, através do divisor formado por R1 e R2 com o capacitor, até cerca de −2,9 V. O capacitor se carrega negativamente nos primeiros ciclos, até cerca de −1,4 V, de modo que a saída do circuito grampeador se acomoda mais abaixo do que começa. A equação da junção vale dentro de cerca de $10^{-11}$ A em todas as amostras, e a simulação concorda com uma referência independente (Runge–Kutta 4 com passo de um microssegundo e Newton em cada estágio) dentro de cerca de $10^{-8}$ V. Aumente **Amplitude** enquanto a simulação roda e os picos positivos quase não se movem, enquanto os negativos a acompanham.

## Simplificações

O diodo é a equação ideal de Shockley com tensão térmica fixa: sem resistência série, sem capacitância de junção, sem ruptura e sem dependência de temperatura. A fonte é ideal e os resistores são lineares. O tutorial “Uma condição válida a cada instante” começa deste modelo com a tensão da junção deixada como estado de taxa e conduz você pela escolha de **0 =**.
