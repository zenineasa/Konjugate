<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Visão geral

A versão incompressível de Pump Suction Hydraulics, ao lado da versão compressível. O mesmo tanque, as mesmas tubulações, conexões, êmbolo pulsante e leituras de NPSH, mas sem a compressibilidade artificial e sem o amortecimento linear extra de que a versão compressível precisava para permanecer estável com Euler explícito. A pressão de cada junção, e a pressão de sucção da bomba, é encontrada a cada instante de modo que o que entra é igual ao que sai: a água não armazena nada nas junções, e as três vazões das tubulações são uma só vazão, a demanda do êmbolo. A continuidade lê apenas as vazões, que mudam por meio de suas taxas, então o Konjugate a deriva uma vez para chegar às pressões (índice 2).

## Estrutura do modelo

- **Tank:** a pressão da superfície do líquido, uma condição de contorno quase fixa, como na versão compressível.
- **Suction Line 1 / 2 / 3:** cada uma um `flowRate`, acelerado pela diferença de pressão através dela menos seu atrito de Darcy–Weisbach, como na versão compressível, mas sem o amortecimento adicionado.
- **Suction Manifold Junction / Branch Junction:** cada uma uma `pressure`, um estado algébrico: 0 = a vazão que entra menos a vazão que sai.
- **Pump:** sua `pressure` de sucção, um estado algébrico que faz Suction Line 3 entregar exatamente a demanda do êmbolo, mais as leituras `npshHead`, `pressureAveraged` e `npshDesign`, como na versão compressível. A demanda, uma senoide retificada em meia onda na frequência do eixo e aumentada em rampa durante o primeiro segundo, é aqui uma equação em vez de um programa.

A configuração de simulação é Adaptativo com tolerância relativa de $10^{-9}$, 20 s, sem subpassos.

## Equações

### Inertância do fluido (por linha de sucção)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Continuidade (por junção e na bomba)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Derivada uma vez, a continuidade diz que as taxas das vazões são iguais, o que, com as equações de inertância, dá cada pressão a cada instante. As quinas da demanda, onde a senoide desliga e onde a rampa termina, são localizadas como eventos.

## Comportamento esperado

A vazão segue a demanda desde o início: as três vazões concordam com erro de cerca de $10^{-12}$ da vazão de pico e seguem a demanda com erro de cerca de $10^{-11}$ dela. Toda vazão, pressão e leitura fica dentro de cerca de $10^{-9}$ (em relação à sua faixa) de uma solução independente do SciPy Radau, e o conjunto de benchmarks também a compara com o OpenModelica. Na janela estabilizada (16–20 s):

| Grandeza | Faixa | Média |
| --- | ---: | ---: |
| `npshHead` (m) | 4,10 – 6,60 | 5,35 |
| `npshDesign` (m, com margem de segurança de 1 m) | 3,32 – 5,10 | 4,34 |
| Pump `pressure` (kPa) | 77,6 – 128,6 | 102,0 |

A margem é cerca de 1,6 m maior que os 3,76 m da versão compressível: o amortecimento adicionado naquela versão, dimensionado por causa do Euler explícito, custa carga que o atrito real não custa. A pulsação é maior aqui, porque nada nas junções suaviza os pulsos do êmbolo.

## Simplificações

A água é incompressível e as tubulações são rígidas, então uma onda de pressão atravessa a linha instantaneamente; as pressões da versão compressível se atrasam onde as desta não. Como na versão compressível, apenas um ramal representativo é modelado, e o fator de atrito é a aproximação explícita de Colebrook.
