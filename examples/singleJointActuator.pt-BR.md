<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## Visão geral

Um motor CC acionando uma única junta rotativa contra uma carga externa fixa: o bloco eletromecânico básico a partir do qual todos os outros exemplos de robótica deste conjunto são montados. Ele é feito inteiramente de três modelos da biblioteca de componentes (Voltage source, Motor, Torque load) ligados por mais dois (Armature dynamics, Shaft dynamics), então também serve como a demonstração mais simples possível da biblioteca: nada aqui foi escrito à mão além da escolha dos valores.

## Estrutura do modelo

- **DC supply:** uma fonte de tensão fixa de 24 V
- **Motor:** estados de corrente de armadura e velocidade angular, começando em repouso
- **Load torque:** um torque resistente externo fixo de 0,1 N·m (atrito de mancal, uma carga sustentada, a gravidade sobre um braço: o que a aplicação pedir)
- **Armature dynamics:** a relação elétrica, da fonte para o motor
- **Shaft dynamics:** a relação mecânica, da carga para o próprio rotor do motor

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff para o circuito de armadura: a tensão da fonte se divide entre a queda resistiva, a força contraeletromotriz e o indutor:

$$V = L\dot{i} + Ri + k_e\omega$$

A segunda lei de Newton para o rotor: o torque líquido (torque do motor menos atrito viscoso menos a carga) acelera sua inércia:

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### Como contribuições de relações e termos-fonte

Resolver cada uma para a própria derivada dá exatamente as duas relações que este modelo usa: uma relação por equação, já que cada uma precisa de um estado do *outro* nó (tensão, ou torque de carga) além do próprio do motor. Nenhuma é um termo-fonte: um termo-fonte só pode referir estados que já estão no próprio nó, e ambas precisam de um que fica em outro lugar.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**Estados**, lidos de um nó conectado, ligados automaticamente pelo nome (`sourceX`/`targetX`):

- $V$ (`sourceVoltage`): a própria tensão de DC supply, lida por Armature dynamics
- $i$ (`targetCurrent`): a própria corrente de Motor, lida pelas duas relações
- $\omega$ (`targetAngularVelocity`): a própria velocidade angular de Motor, lida pelas duas relações
- $\tau_{load}$ (`sourceTorque`): o próprio estado de Load torque, lido por Shaft dynamics

**Parâmetros**, constantes definidas diretamente na relação, não lidas de nenhum nó:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics

## Comportamento esperado

A corrente sobe rápido rumo ao seu limite elétrico estacionário enquanto a velocidade angular cresce mais devagar contra a própria inércia do rotor, estabilizando quando o torque do motor equilibra exatamente o atrito viscoso mais o torque de carga. Os dois estados estão acoplados nos dois sentidos: a força contraeletromotriz (o termo $k_e\omega$) realimenta a equação da corrente, então a própria velocidade do motor limita quanta corrente ele puxa enquanto acelera.

## Simplificações

O torque de carga é fixo em vez de uma função do próprio movimento da junta (sem dependência do tipo gravidade em $\sin(\theta)$), não há relação de redução entre motor e junta, e as constantes de tempo elétrica e mecânica do motor são valores simplificados, típicos de livro-texto, em vez dos números da folha de dados de um motor real.
