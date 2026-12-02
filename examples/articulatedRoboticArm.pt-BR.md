<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## Visão geral

Três juntas acionadas de forma independente (Shoulder, Elbow, Wrist) encadeadas do mesmo jeito que o Two Link Arm encadeia duas, cada uma montada com o mesmo padrão de modelos Motor/Rotational link/Armature dynamics/Rotational drive. Se o objetivo do Two Link Arm era mostrar que o padrão se combina, o deste exemplo é o que acontece quando ele é combinado três vezes com um afunilamento fisicamente sensato: a tensão cai ao longo da cadeia (24 V, 18 V, 12 V), do jeito que as juntas externas de um braço real costumam ter atuadores menos potentes, e o momento de inércia cai ainda mais rápido (0,02, 0,01, 0,005 kg·m²), do jeito que os elos externos de um braço real são mais leves do que o que os carrega. Os dois afunilamentos não se anulam: o Wrist, mais leve e menos potente, acaba acelerando *mais rápido* dos três, não mais devagar.

## Estrutura do modelo

- **Shoulder supply → Shoulder motor → Shoulder link:** 24 V, momento de inércia 0,02 kg·m²
- **Elbow supply → Elbow motor → Elbow link:** 18 V, momento de inércia 0,01 kg·m²
- **Wrist supply → Wrist motor → Wrist link:** 12 V, momento de inércia 0,005 kg·m²

As três juntas têm a mesma resistência de armadura, indutância, constante de força contraeletromotriz e constante de torque; só a tensão de alimentação e o momento de inércia variam, então o afunilamento descrito acima é a única coisa que distingue o comportamento de uma junta do de outra. Como no Two Link Arm, cada elo é um **Rotational link** (o próprio ângulo e a própria velocidade angular, com o termo-fonte autorreferente que integra um no outro) acionado por **Rotational drive**, não uma Torque load fixa: o objetivo é o próprio ângulo em movimento de cada junta, não uma perturbação conhecida.

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff para o circuito de armadura de cada junta:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

A segunda lei de Newton para cada elo, acionado diretamente, sem termo separado de atrito ou carga:

$$J\dot{\omega}_{link} = k_t i$$

A própria relação cinemática de cada elo: o ângulo é a integral da própria velocidade angular:

$$\dot{\theta} = \omega_{link}$$

### Como contribuições de relações e termos-fonte

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Estados** (por junta):

- $V$ (`sourceVoltage`): a própria tensão de Joint supply, lida por Armature dynamics
- $i$ (`targetCurrent` em Armature dynamics, `sourceCurrent` em Rotational drive): a própria corrente de Motor, lida pelas *duas* relações com nomes ligados diferentes, já que Motor é o destino de uma e a origem da outra
- $\omega_{motor}$ (`targetAngularVelocity`): a própria velocidade angular de Motor, lida por Armature dynamics para a força contraeletromotriz; mas, como o Comportamento esperado abaixo explica, nada neste modelo jamais escreve nela
- $\omega_{link}$: a própria velocidade angular de Joint link: a saída de Rotational drive, lida diretamente (sem prefixo de papel, já que é um termo-fonte) pelo próprio termo-fonte cinemático do elo

**Parâmetros** (comuns às três juntas):

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0,5 H, $k_e$ (`backEmfConstant`) = 0,1 V·s/rad: Armature dynamics
- $k_t$ (`torqueConstant`) = 0,1 N·m/A: Rotational drive; $J$ (`momentOfInertia`) varia por junta (veja Estrutura do modelo)

## Comportamento esperado

Exatamente como no Two Link Arm, Rotational drive escreve a velocidade angular no *elo*, nunca no próprio estado `angularVelocity` do motor; então o termo de força contraeletromotriz em Armature dynamics fica em zero durante toda a simulação, e a corrente de cada junta se estabiliza limpa em $V/R$ em vez de um valor limitado pela força contraeletromotriz: **12 A** (Shoulder), **9 A** (Elbow), **6 A** (Wrist), confirmado executando o modelo. Com a corrente estabilizada e nada se opondo, cada elo sofre uma aceleração angular constante $k_t i/J$ indefinidamente, também confirmado executando o modelo e lendo a inclinação da velocidade angular depois que a corrente se estabiliza: **60 rad/s²** (Shoulder), **90 rad/s²** (Elbow), **120 rad/s²** (Wrist).

Essa ordem é a razão de este exemplo existir. A tensão e a corrente caem monotonamente ao longo da cadeia (o Wrist puxa a menor corrente das três, exatamente metade da do Shoulder), então o Wrist também produz o menor torque ($k_t i$: de 1,2 N·m no Shoulder a 0,6 N·m no Wrist, de novo exatamente a metade). Se o momento de inércia fosse comum às juntas como todos os outros parâmetros, o torque sozinho decidiria a ordem e o Wrist aceleraria mais devagar. Isso não acontece porque o momento de inércia cai *mais rápido* do que o torque (um quarto do do Shoulder no Wrist, contra apenas a metade para o torque), então o denominador menor vence e o Wrist acaba com a maior aceleração angular das três. A mesma estrutura de dois afunilamentos valeria para qualquer braço real de juntas em cascata: o que cair mais rápido ao longo da cadeia, a força de acionamento ou a massa carregada, decide qual ponta se move mais rápido, e nem sempre é a ponta que você adivinharia só pela tensão.

## Simplificações

Exatamente como no Two Link Arm: as três juntas estão totalmente desacopladas (isto modela três atuadores independentes, não a dinâmica acoplada de um braço real, em que o próprio peso e a orientação de um elo externo carregariam todas as juntas antes dele; montar esse acoplamento exigiria dinâmica de múltiplos corpos de verdade, além do que um padrão de modelos consegue expressar), e cada junta mantém o próprio `angularVelocity` do motor e o `angularVelocity` do elo como dois estados separados e desconectados, então a força contraeletromotriz nunca se opõe de fato ao movimento aqui. Agrupar os três nós de cada junta em um subsistema é um jeito razoável de manter as três organizadas visualmente enquanto você constrói sobre isto, ainda mais do que com duas, já que sem isso a cascata não se lê tão imediatamente como “um braço”.
