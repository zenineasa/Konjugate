<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## Visão geral

Uma única roda motriz convertendo a rotação de um motor no movimento retilíneo de um chassi: a conversão de rotação em translação no coração do trem de acionamento de um robô com rodas. O movimento fica restrito a um eixo; não há estado de direção ou rumo, já que o objetivo é a própria conversão, não a navegação 2D completa.

## Estrutura do modelo

- **Drive supply:** uma fonte de tensão fixa de 24 V
- **Drive motor:** corrente de armadura e velocidade angular
- **Bearing friction:** um pequeno torque resistente fixo (0,02 N·m), representando as perdas de mancal e de caixa de redução
- **Chassis:** posição e velocidade ao longo de um único eixo, com o termo-fonte autorreferente que integra uma na outra
- **Traction:** converte a corrente do motor em aceleração do chassi pelo raio da roda, o novo modelo que este exemplo introduz

Ao contrário do Two Link Arm, este usa **Shaft dynamics** (contra Bearing friction), não Rotational drive: então a própria velocidade angular do motor é de fato acionada aqui, e a força contraeletromotriz atua corretamente.

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff para o circuito de armadura:

$$V = L\dot{i} + Ri + k_e\omega$$

A segunda lei de Newton para o rotor:

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

A segunda lei de Newton para o chassi: a força de tração (torque do motor dividido pelo raio da roda) acelera sua massa, sem nada se opondo:

$$m\dot{v} = \frac{k_t i}{r}$$

A própria relação cinemática do chassi:

$$\dot{x} = v$$

### Como contribuições de relações e termos-fonte

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**Estados**:

- $V$ (`sourceVoltage`): a própria tensão de Drive supply, lida por Armature dynamics
- $i$ (`targetCurrent` em Armature dynamics e Shaft dynamics; `sourceCurrent` em Traction): a própria corrente de Drive motor, lida pelas três relações com nomes ligados diferentes conforme o papel que o motor tem em cada uma
- $\omega$ (`targetAngularVelocity`): a própria velocidade angular de Drive motor, lida (para a força contraeletromotriz) e escrita (por Shaft dynamics), de fato acionada aqui, ao contrário do par Rotational drive do Two Link Arm
- $\tau_{bearing}$ (`sourceTorque`): o próprio estado de Bearing friction, lido por Shaft dynamics
- $v$: a própria velocidade de Chassis: a saída de Traction, lida diretamente pelo próprio termo-fonte cinemático do chassi

**Parâmetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics
- $k_t$ (uma instância separada de `torqueConstant`), $r$ (`wheelRadius`), $m$ (`chassisMass`): Traction

## Comportamento esperado

A corrente e a velocidade angular sobem do mesmo jeito que no Single Joint Actuator, estabilizando em uma corrente constante diferente de zero quando o torque do motor equilibra o atrito do mancal. Como Traction leva essa corrente estabilizada direto para a aceleração do chassi, sem nada se opondo, o chassi não chega a uma velocidade terminal: ele acelera a uma taxa aproximadamente constante indefinidamente, depois que a corrente se estabiliza.

## Simplificações

Traction lê a corrente do motor diretamente, sem deslizamento da roda, resistência ao rolamento ou reação da inércia do chassi de volta no próprio eixo do motor. Essa ausência é exatamente o motivo de o chassi nunca chegar a uma velocidade terminal aqui: um trem de acionamento real precisaria de pelo menos um termo de resistência dependente da velocidade (arrasto aerodinâmico, resistência ao rolamento) para equilibrar a força de tração constante e produzir uma.
