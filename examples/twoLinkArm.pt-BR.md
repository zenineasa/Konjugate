<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## Visão geral

Duas juntas acionadas de forma independente, cada uma um motor girando o próprio elo, montadas aplicando duas vezes os mesmos modelos Motor/Rotational link/Armature dynamics/Rotational drive. O objetivo não é física nova, e sim provar que esses modelos se combinam: exatamente o mesmo padrão de quatro modelos que monta uma junta monta uma segunda com a mesma facilidade, sem nada a escrever além da escolha dos valores.

## Estrutura do modelo

- **Joint 1 supply → Joint 1 motor → Joint 1 link:** uma fonte de 24 V acionando a primeira junta
- **Joint 2 supply → Joint 2 motor → Joint 2 link:** uma fonte de 12 V acionando a segunda, com metade da tensão para que as duas juntas girem visivelmente em ritmos diferentes
- Ao contrário do Single Joint Actuator, cada elo aqui é um **Rotational link** (o próprio ângulo e a própria velocidade angular, com o termo-fonte autorreferente que integra um no outro), não uma Torque load fixa: porque o objetivo é acompanhar o próprio ângulo em movimento de cada junta, não enfrentar uma perturbação conhecida. É para isso que serve **Rotational drive**: ligar um motor diretamente à inércia de um elo, em vez de **Shaft dynamics**, que o exemplo Single Joint Actuator usa.

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff para o circuito de armadura:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

A segunda lei de Newton para o elo, acionado diretamente, sem termo separado de atrito ou carga:

$$J\dot{\omega}_{link} = k_t i$$

A própria relação cinemática do elo: o ângulo é a integral da própria velocidade angular:

$$\dot{\theta} = \omega_{link}$$

### Como contribuições de relações e termos-fonte

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Estados**:

- $V$ (`sourceVoltage`): a própria tensão de Joint supply, lida por Armature dynamics
- $i$ (`targetCurrent` em Armature dynamics, `sourceCurrent` em Rotational drive): a própria corrente de Motor, lida pelas *duas* relações com nomes ligados diferentes, já que Motor é o destino de uma e a origem da outra
- $\omega_{motor}$ (`targetAngularVelocity`): a própria velocidade angular de Motor, lida por Armature dynamics para a força contraeletromotriz; mas, como o Comportamento esperado abaixo explica, nada neste modelo jamais escreve nela
- $\omega_{link}$: a própria velocidade angular de Joint link: a saída de Rotational drive, lida diretamente (sem prefixo de papel, já que é um termo-fonte) pelo próprio termo-fonte cinemático do elo

**Parâmetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`): Rotational drive

## Comportamento esperado

A corrente sobe rápido e se estabiliza em $V/R$ (12 A para Joint 1, 6 A para Joint 2), em vez de um valor limitado pela força contraeletromotriz. Isso porque Rotational drive escreve a velocidade angular no *elo*, não no próprio estado `angularVelocity` do motor, então o termo de força contraeletromotriz em Armature dynamics (que lê a própria velocidade angular do motor) nunca vê movimento algum: ele fica exatamente em zero durante toda a simulação. Com a corrente estabilizada e nada se opondo, o elo também não converge para uma velocidade angular constante: ele sofre uma aceleração angular constante ($k_t i/J$: 120 rad/s² para Joint 1, 60 rad/s² para Joint 2) indefinidamente, então seu ângulo cresce sem limite. Os dois efeitos têm a mesma causa: Rotational drive é, de propósito, uma relação motor → elo sem caminho de volta para o próprio estado de velocidade do motor.

## Simplificações

As duas juntas estão totalmente desacopladas: isto modela dois atuadores independentes, não a dinâmica acoplada de um braço real de dois elos, em que a inércia e a orientação do segundo elo carregariam o motor da primeira junta. Montar esse acoplamento exigiria dinâmica de múltiplos corpos de verdade (termos de inércia compartilhados, carga dependente da gravidade), além do que um par de modelos consegue expressar; agrupar os três nós de cada junta em um subsistema é um jeito razoável de manter os dois organizados visualmente enquanto você constrói sobre isto.

A divisão de estados entre motor e elo descrita acima é em si uma simplificação que vale nomear diretamente: uma junta real de acionamento direto tem uma só massa girante física, mas este modelo mantém o próprio `angularVelocity` do motor e o `angularVelocity` do elo como dois estados separados, sem equação que os ligue. Isso não é problema aqui, já que nada neste exemplo precisa da própria velocidade do motor; mas é exatamente o tipo de lacuna que o Position Controlled Joint teve de corrigir (com um termo explícito de realimentação de velocidade) quando uma malha fechada fez esse acoplamento ausente importar para a estabilidade, não só para a precisão.
