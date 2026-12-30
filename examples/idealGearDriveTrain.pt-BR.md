<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Visão geral

O exemplo de trem de acionamento da Modelica Standard Library (Modelica.Mechanics.Rotational.Examples.First), com sua engrenagem ideal rígida. O rotor de um motor, acionado por um torque senoidal, gira inertia2 por meio de uma engrenagem de relação 10, e inertia2 gira uma carga por meio de uma mola rígida. A engrenagem mantém a relação entre as duas velocidades a cada instante, uma condição listada em **Vale a cada instante**, e seu torque é um estado encontrado: nada é refletido através da engrenagem à mão. A condição lê apenas as velocidades, que mudam por meio de suas taxas, então o Konjugate a deriva uma vez para chegar ao torque (índice 2).

## Estrutura do modelo

- **Motor inertia:** $\varphi$ e $\omega$, $J$ = 0,1 kg m², acionado por **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m; a amplitude é um controle ao vivo.
- **Ideal gear:** nenhum estado além de seu **Torque** (N m), encontrado. **Gear torque on the motor** retira $\tau/i$ do motor; **Gear torque on inertia 2** passa $\tau$ para inertia2.
- **Ideal gear ratio:** uma relação do motor para inertia2 que não soma nada e mantém $\omega_1 = i\,\omega_2$ com $i$ = 10.
- **Inertia 2:** $J$ = 2 kg m², com um amortecedor de mancal de 10 N m s/rad.
- **Load inertia:** $J$ = 2 kg m², ligada a inertia2 por uma mola de $10^4$ N m/rad.

A configuração de simulação é Adaptativo com tolerância relativa de $10^{-9}$, 1 s, como no exemplo Modelica.

## Equações

### As inércias

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### A engrenagem

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

A segunda forma lê $\tau$, então ela dá o torque da engrenagem a cada instante. A restrição é linear, então o integrador a mantém até o arredondamento e nenhuma projeção é necessária.

## Comportamento esperado

A oscilação do motor aciona inertia2 e a carga, cuja mola vibra em sua própria frequência por cima do acionamento. Ao longo da simulação de 1 s, todo ângulo e toda velocidade de inertia2 e da carga fica dentro de cerca de $10^{-8}$ (em relação à sua faixa) da solução exata, e dentro da própria precisão do resultado de referência publicado do Modelica, cerca de $3\times10^{-4}$, em relação a ele. O motor gira dez vezes mais rápido que inertia2 com erro de no máximo $10^{-14}$ rad/s, e seu ângulo permanece dez vezes o de inertia2. O torque da engrenagem chega a cerca de 37,7 N m. O conjunto de benchmarks compara este exemplo com o mesmo trem de acionamento com a engrenagem removida à mão.

## Simplificações

A engrenagem é ideal: sem folga, sem atrito e sem inércia própria. O amortecedor de mancal é a única perda. No modelo Modelica, o flange de inertia2 aponta no sentido oposto ao da carga, e é por isso que os benchmarks leem inertia2 com o sinal trocado.
