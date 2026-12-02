<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## Visão geral

Uma massa deslocada 0,1 m do equilíbrio está presa a um suporte fixo por relações de mola e amortecedor em paralelo: o oscilador mecânico canônico, e o único exemplo deste conjunto em que um termo-fonte e relações cooperam no mesmo nó: a cinemática da própria massa não precisa de nada de fora, mas as duas forças que agem sobre ela precisam.

## Estrutura do modelo

- **Suspended mass:** deslocamento e velocidade, começando deslocada 0,1 m e em repouso
- **Fixed support:** uma fronteira com deslocamento zero e velocidade zero
- **Spring force:** a força restauradora, a partir do próprio deslocamento (fixo) do suporte
- **Damper force:** a força dissipativa viscosa, a partir da própria velocidade (fixa) do suporte
- **Kinematic source term:** a própria taxa de deslocamento da massa, calculada a partir da própria velocidade

## Equações

### As equações de movimento

A segunda lei de Newton para a massa (as forças da mola e do amortecedor, referidas ao suporte fixo, a aceleram), junto com a relação cinemática comum entre velocidade e deslocamento:

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### Como contribuições de relações e termos-fonte

A taxa do deslocamento depende só da velocidade, um estado que já está no mesmo nó, então ela é um termo-fonte. As duas forças também precisam do próprio deslocamento ou da própria velocidade do suporte, então cada uma precisa ser uma relação:

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

A velocidade de Suspended mass recebe duas contribuições separadas (Spring force e Damper force) que se somam, a mesma regra aditiva em que se apoiam todos os outros exemplos deste conjunto; o deslocamento, por outro lado, é escrito só pelo termo-fonte, então ali não há soma.

**Estados**:

- $x$ (`displacement`, lido diretamente: um termo-fonte não tem prefixo de origem/destino, já que só lê o próprio nó): o próprio deslocamento de Suspended mass, escrito por Kinematic source term
- $v$ (`velocity`, lido diretamente pelo termo-fonte; `targetVelocity` nas duas relações): a própria velocidade de Suspended mass, escrita por Spring force e Damper force
- $x_s$ (`sourceDisplacement`): o próprio deslocamento (fixo) de Fixed support, lido por Spring force
- $v_s$ (`sourceVelocity`): a própria velocidade (fixa) de Fixed support, lida por Damper force

**Parâmetros**:

- $k$ (`stiffness`), $m$ (`mass`): Spring force
- $c$ (`dampingCoefficient`), $m$ (uma instância separada de `mass`, numericamente igual aqui, mas nada as mantém sincronizadas automaticamente): Damper force

## Comportamento esperado

A massa oscila em torno do suporte fixo enquanto o amortecedor dissipa energia mecânica: a energia cinética mais a potencial da mola diminui estritamente ao longo da simulação. São usados quatro subpassos locais por passo de tempo global. O deslocamento decai do 0,1 m inicial, passando por -0,034 m em 5 s, até 0,008 m em 10 s na simulação de referência, ainda oscilando e diminuindo rumo a zero.

## Simplificações

A mola é linear, o amortecimento é viscoso e o movimento é restrito a uma dimensão.
