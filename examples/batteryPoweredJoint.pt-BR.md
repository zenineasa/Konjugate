<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## Visão geral

Um atuador de junta única, mas alimentado por uma bateria que se esgota em vez de uma alimentação fixa, com dois caminhos separados de aquecimento resistivo (as perdas no próprio enrolamento do motor e a própria resistência interna da bateria), cada um conduzindo calor para a mesma fronteira ambiente. O comportamento térmico, elétrico e mecânico está acoplado por uma cadeia contínua: este é o exemplo interdisciplinar principal do conjunto, reunindo modelos dos três domínios em vez de demonstrá-los separadamente.

## Estrutura do modelo

- **Battery:** tensão, estado de carga e a própria temperatura; abrange o elétrico e o térmico, já que o comportamento elétrico e térmico de uma bateria real está acoplado
- **Motor** e **Load torque:** o mesmo par de atuadores do Single Joint Actuator
- **Motor housing:** uma massa térmica que representa a carcaça do motor, começando na temperatura ambiente
- **Ambient air:** uma fronteira de temperatura fixa
- **Resistive heating:** perdas I²R da corrente do motor, injetadas na carcaça
- **Internal resistance heating:** o mesmo modelo Resistive heating, aplicado uma segunda vez, da corrente do motor para a própria temperatura da bateria; ele só precisa de uma origem com corrente e de um destino com temperatura, o que descreve a própria resistência interna de uma bateria tão bem quanto o enrolamento de um motor, com uma resistência muito menor e uma massa térmica maior refletindo as próprias características de um pacote de baterias
- **Discharge:** esgota o estado de carga da bateria em proporção à corrente puxada
- **Housing conduction, Battery conduction:** duas relações Conduction *bidirecionais* para o mesmo nó Ambient air; o calor que sai de qualquer dos corpos é exatamente igual ao que entra no ambiente, não só aproximadamente equilibrado

## Equações

### As equações de movimento

A lei das tensões de Kirchhoff para o circuito de armadura, e a segunda lei de Newton para o rotor: o mesmo par do Single Joint Actuator, só com uma bateria no lugar de uma alimentação fixa:

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

Descarga da bateria, proporcional à corrente puxada:

$$\dot{Q}_{batt} = -\alpha i$$

Aquecimento I²R (ôhmico): a mesma lei vale para qualquer resistência que conduz corrente, seja um enrolamento ou a própria resistência interna de uma célula:

$$C\dot{T} = Ri^2$$

A lei de resfriamento de Newton para a condução entre dois corpos térmicos:

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### Como contribuições de relações e termos-fonte

Toda relação neste modelo liga dois nós: os estados de nenhum destes cinco nós podem ser calculados só a partir dos próprios estados, então não há termo-fonte em parte alguma aqui:

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

As temperaturas de Motor housing e de Battery recebem cada uma *duas* contribuições separadas (o próprio aquecimento mais a própria relação de condução), e a de Ambient air recebe contribuições das *duas* relações de condução; elas se somam, pela regra do Konjugate de que várias relações que têm como destino o mesmo estado contribuem de forma aditiva.

**Estados**:

- $V$ (`sourceVoltage`): a própria tensão de Battery, lida por Armature dynamics
- $i$ (`targetCurrent` em Armature dynamics e Shaft dynamics; `sourceCurrent` em Resistive heating, Internal resistance heating e Discharge): a própria corrente de Motor, lida pelas cinco relações que consomem corrente
- $\omega$ (`targetAngularVelocity`): a própria velocidade angular de Motor, lida para a força contraeletromotriz e escrita por Shaft dynamics
- $\tau_{load}$ (`sourceTorque`): o próprio estado de Load torque, lido por Shaft dynamics
- $T_{housing}$ (`targetTemperature` em Resistive heating; `sourceTemperature`/`targetTemperature` em Housing conduction, conforme o papel): a própria temperatura de Motor housing
- $T_{batt}$ (`targetTemperature` em Internal resistance heating; `sourceTemperature` em Battery conduction): a própria temperatura de Battery
- $Q_{batt}$ (`targetStateOfCharge`): o próprio estado de carga de Battery, escrito por Discharge
- $T_{ambient}$ (o lado complementar das duas relações de condução bidirecionais): a própria temperatura de Ambient air

**Parâmetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`): Resistive heating
- $R_{internal}$ (uma instância separada de `resistance`), $C_{batt}$ (uma instância separada de `thermalCapacitance`): Internal resistance heating
- $\alpha$ (`dischargeCoefficient`): Discharge
- $k_1$ (`conductance`), $C_{housing}$ (igual ao valor próprio de Resistive heating): Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (igual ao valor próprio de Internal resistance heating): Battery conduction

## Comportamento esperado

A corrente e a velocidade angular sobem e se estabilizam exatamente como no Single Joint Actuator, com a corrente se estabilizando em torno de 9,8 A. A carcaça e a bateria aquecem pelas próprias perdas I²R, mas em ritmos muito diferentes: a resistência de enrolamento maior da carcaça (2 Ω) contra uma massa térmica menor (50 J/K) aquece rápido (293,15 K → 424 K em 60 s numa simulação de referência), enquanto a resistência interna muito menor da bateria (0,2 Ω) contra uma massa térmica maior (100 J/K) aquece bem mais devagar (→ 328 K nos mesmos 60 s); o contraste é em si um bom ponto didático sobre por que as perdas no enrolamento costumam dominar o balanço total de calor de um atuador pequeno. O estado de carga da bateria diminui de forma constante e linear enquanto o motor continuar puxando sua corrente estabilizada.

Ambient air não é um espectador passivo aqui: ele recebe calor real das *duas* relações de condução ao mesmo tempo e não tem caminho de saída próprio, então sua temperatura também sobe (→ 368 K nos mesmos 60 s naquela simulação de referência), mais rápido do que a da própria bateria, já que acumula contribuições de duas fontes ao mesmo tempo.

## Simplificações

A tensão da bateria fica fixa qualquer que seja o estado de carga (uma bateria real cai à medida que se esgota), e o coeficiente de descarga é uma escala linear simples em vez da curva de capacidade não linear de uma célula real. As resistências de enrolamento e interna do aquecimento resistivo são valores simplificados e ilustrativos, não derivados de um modelo físico comum nem da folha de dados de um componente real.

A temperatura de Ambient air é uma ilustração mais aguda de uma simplificação já presente nas relações bidirecionais ao estilo do Thermal Equilibrium: cada relação Conduction trata o lado *oposto* como se tivesse o *seu próprio* parâmetro de capacidade térmica, já que a equação só leva um valor assim. Com uma única relação chegando, é uma aproximação modesta; aqui, com duas relações chegando com capacidades diferentes (50 J/K da carcaça, 100 J/K da bateria), Ambient air não tem nenhuma massa térmica efetiva consistente: são na verdade duas aproximações separadas chegando ao mesmo estado e se somando. Uma fronteira realmente infinita, ou um nó que de fato recebe vários caminhos de calor com uma contabilidade dimensionalmente consistente, precisaria de uma capacidade que pertencesse ao próprio nó receptor em vez de a cada relação: uma melhoria real de modelagem, além do que uma relação bidirecional com parâmetros compartilhados consegue expressar, não algo a disfarçar aqui.
