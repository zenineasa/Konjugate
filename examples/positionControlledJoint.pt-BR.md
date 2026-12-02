<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## Visão geral

Uma junta que acompanha um ângulo-alvo ao vivo e ajustável: um controlador lê o próprio ângulo e a própria velocidade angular da junta e comanda a tensão da fonte que alimenta seu motor, fechando a malha inteiramente pela cadeia de acionamento elétrico em vez de comandar a junta diretamente. Abra o editor da relação Position control (ou só observe a simulação) e mova o controle deslizante da referência: a junta se acomoda visivelmente onde você a colocar, suavemente e sem ultrapassar.

## Estrutura do modelo

- **Voltage source:** começa em 0 V em vez de uma alimentação fixa, já que Position control a comanda diretamente
- **Motor** e **Joint link:** o mesmo par atuador/elo do Two Link Arm, usando Rotational drive, com um acréscimo: Joint link tem um termo-fonte extra, próprio deste exemplo, para o atrito viscoso da junta ($\dot{\omega}_{link} = -10\,\omega_{link}$), necessário pelo motivo explicado em Comportamento esperado
- **Position control:** lê o próprio ângulo *e* a própria velocidade angular do elo, compara o ângulo com um parâmetro em tempo real `setpointAngle` (começando em 1,2 rad) e alimenta a fonte de tensão com o erro acumulado e com um termo de amortecimento

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff, a segunda lei de Newton para o elo (acionado diretamente, como no Two Link Arm) e a própria relação cinemática do elo:

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

Uma lei de controle integral, o jeito padrão de escrever “acumular o erro ao longo do tempo”:

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### Como contribuições de relações e termos-fonte

Derivar a lei de controle integral leva exatamente à forma de taxa do Konjugate: toda relação calcula uma derivada, e $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ não precisa de nenhum mecanismo extra para caber nela:

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

A própria equação de taxa de Position control na verdade tem um segundo termo além da lei integral pura acima; veja em Comportamento esperado por quê:

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**Estados**:

- $\theta$ (`sourceAngle`) e $\omega_{link}$ (`sourceAngularVelocity`): os próprios estados de Joint link, ambos lidos por Position control
- $i$ (`sourceCurrent` em Rotational drive; `targetCurrent` em Armature dynamics): a própria corrente de Motor
- $\omega_{motor}$ (`targetAngularVelocity`): a própria velocidade angular de Motor, lida por Armature dynamics para a força contraeletromotriz, mas nunca acionada neste modelo (a mesma lacuna que o Two Link Arm documenta)
- $V$ (`targetVoltage`): o próprio estado de Voltage source: a saída de Position control, e a entrada que Armature dynamics lê

**Parâmetros**:

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, em tempo real): Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`): Rotational drive
- $k_d$, o próprio coeficiente do termo-fonte de atrito da junta (10), é um número literal no seu LaTeX em vez de um parâmetro nomeado: termos-fonte só podem ligar os próprios estados de um nó, sem mecanismo de parâmetros próprio (ao contrário das relações)

## Comportamento esperado

A lei integral pura, sozinha, é instável aqui: não é que “precise de um ganho maior ou menor”, e sim estruturalmente instável para *qualquer* ganho positivo. Encadear a tensão (um integrador do erro de ângulo) na corrente (um atraso de primeira ordem amortecido), na velocidade angular (um integrador puro da corrente) e no ângulo (um integrador puro da velocidade angular) forma uma malha de quarta ordem com um só termo amortecido. Escrever seu polinômio característico dá $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$: os coeficientes de $\lambda^2$ e $\lambda^1$ são exatamente zero, o que viola de saída a condição necessária de Routh-Hurwitz para a estabilidade. Isso foi confirmado diretamente, não só deduzido: o ângulo da malha sem correção cresce para centenas de radianos em 20 segundos, e executar o mesmo modelo com um passo de tempo 20× menor reproduz quase exatamente a mesma divergência, prova de que é uma instabilidade real em tempo contínuo, não um artefato numérico que um passo mais fino pudesse corrigir.

Dois termos de amortecimento fecham a lacuna: o atrito da junta (o termo-fonte extra em Joint link) e a realimentação de velocidade (o termo `rateGain` de Position control, que lê a própria velocidade angular do elo). Nenhum basta sozinho: a mesma análise do polinômio característico mostra que só o atrito deixa o coeficiente de $\lambda^1$ em zero, e só a realimentação de velocidade deixa o de $\lambda^2$ em zero; mas juntos eles tornam todos os coeficientes positivos, e os valores usados aqui (coeficiente de atrito 10, ganho de velocidade 10) ficam com folga dentro da faixa estável que a mesma análise prevê. Com os dois no lugar, a tensão sobe suavemente a partir de zero, a corrente e a velocidade angular acompanham, e o ângulo sobe sem ultrapassar até se acomodar exatamente na referência (1,2 rad por padrão), com a velocidade angular decaindo a zero junto. Mover o controle deslizante da referência durante uma simulação reabre o erro, e a junta se acomoda suavemente no novo alvo.

## Simplificações

A realimentação de velocidade é uma técnica real e padrão (o mesmo papel que um termo derivativo tem em um controlador PID), mas vale ser honesto ao incluí-la numa história que seria de “integral pura”: este não é mais um controlador integral puro, é um integral mais velocidade, porque a forma pura não funciona de fato para uma planta desta ordem. O valor do atrito da junta e o ganho de velocidade foram sintonizados verificando que ficam dentro da faixa estável deduzida analiticamente, não contra o amortecimento medido de uma junta real: o atrito de uma junta de robô real seria medido, não suposto.
