<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## Visão geral

Duas zonas térmicas, cada uma perdendo calor pela própria envoltória para o ar externo frio, trocam calor entre si por uma divisória interna: o único exemplo deste conjunto com mais de dois nós térmicos, e uma mostra de como uma divisória pode ser modelada como duas relações direcionadas comuns em vez de uma relação bidirecional.

## Estrutura do modelo

- **Living room:** temperatura do ar, começando em 295,15 K
- **Bedroom:** temperatura do ar, começando em 290,15 K
- **Outdoor air:** uma fronteira de temperatura fixa em 278,15 K
- **Living room envelope loss / Bedroom envelope loss:** relações independentes do exterior para cada zona, cada uma com a própria condutância de envoltória e a própria capacidade térmica
- **Heat transfer to living room / Heat transfer to bedroom:** a divisória, escrita como duas relações direcionadas separadas em vez de uma relação bidirecional

## Equações

### As equações de balanço

Cada zona perde calor pela própria envoltória para o ar externo e troca calor com a outra zona pela divisória comum:

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### Como contribuições de relações e termos-fonte

Toda relação aqui precisa de um estado de outro nó, então não há termo-fonte em parte alguma deste modelo: quatro relações, uma por termo das equações de balanço:

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

Ao contrário da única relação bidirecional Conduction do Thermal Equilibrium, a divisória aqui são duas relações direcionadas separadas que compartilham a mesma condutância da divisória (80 W/K), mas cada uma leva a capacidade térmica da própria zona: a mesma troca que o Ambient air do Battery Powered Joint enfrenta com várias relações de condução chegando, só que escrita à mão duas vezes aqui em vez de usar o recurso bidirecional uma vez. A temperatura de cada zona recebe duas contribuições separadas (a perda pela própria envoltória e o seu lado da transferência pela divisória) que se somam.

**Estados**:

- $T_o$ (`sourceTemperature` nas duas relações de perda pela envoltória): a própria temperatura de Outdoor air
- $T_{living}$ (`targetTemperature` em Living room envelope loss e Heat transfer to living room; `sourceTemperature` em Heat transfer to bedroom): a própria temperatura de Living room
- $T_{bed}$ (`targetTemperature` em Bedroom envelope loss e Heat transfer to bedroom; `sourceTemperature` em Heat transfer to living room): a própria temperatura de Bedroom

**Parâmetros**:

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`): Living room envelope loss
- $U_{env,bed}$ (uma instância separada de `envelopeConductance`), $C_{bed}$ (uma instância separada de `zoneThermalCapacitance`): Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (uma instância separada, igual ao valor próprio de Living room envelope loss): Heat transfer to living room
- $U_p$ (uma instância separada, numericamente igual), $C_{bed}$ (uma instância separada, igual ao valor próprio de Bedroom envelope loss): Heat transfer to bedroom

## Comportamento esperado

Os dois cômodos esfriam rumo ao ar externo enquanto também se aproximam um do outro pela divisória. A sala começa mais quente (295,15 K contra 290,15 K) e continua mais quente durante toda a simulação de referência de uma hora, chegando ao fim a 287,52 K contra 286,51 K do quarto.

## Simplificações

Cada zona é uma única massa térmica. Ganhos solares, ocupação, infiltração e equipamentos de climatização são omitidos.
