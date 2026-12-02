<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## Visão geral

Um módulo de bateria gera calor por perdas elétricas e troca calor por convecção com um volume finito de ar confinado.

## Estrutura do modelo

- **Battery module:** temperatura e estado de carga
- **Enclosed air:** temperatura do ar
- **Electrical losses:** fluxo de calor prescrito
- **Air convection gain / Battery convection loss:** relações complementares de transferência de energia

## Equações

### As equações de balanço

A lei de resfriamento de Newton para a transferência de calor por convecção entre a bateria e o ar confinado:

$$Q_{conv} = hA(T_b-T_a)$$

O balanço de energia de cada corpo: calor que entra menos calor que sai, dividido pela capacidade térmica:

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### Como contribuições de relações e termos-fonte

Este exemplo é anterior ao recurso de relação *bidirecional* da biblioteca de componentes (usado em outros exemplos deste conjunto, como a Conduction do Battery Powered Joint), então a mesma lei de convecção é escrita duas vezes à mão: uma por sentido, cada uma livre para usar a própria capacidade térmica em vez de ser obrigada a compartilhar uma:

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

A temperatura de Battery module recebe duas contribuições separadas (Battery convection loss e Heat source) que se somam, a mesma regra aditiva em que se apoiam todos os outros exemplos deste conjunto.

**Estados**:

- $T_b$ (`sourceTemperature` em Air convection gain; `targetTemperature` em Battery convection loss e Heat source): a própria temperatura de Battery module
- $T_a$ (`targetTemperature` em Air convection gain; `sourceTemperature` em Battery convection loss): a própria temperatura de Enclosed air
- $Q_{loss}$ (`sourceQDot`): o próprio estado de Electrical losses, lido por Heat source

**Parâmetros**:

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`): Air convection gain
- $h$, $A$ (instâncias separadas, numericamente iguais aqui, mas não vinculadas), $C_b$ (`batteryThermalCapacitance`): Battery convection loss
- $C_b$ (`heatCapacity`, uma instância de parâmetro separada da própria de Battery convection loss, numericamente igual aqui, mas nada as mantém sincronizadas automaticamente): Heat source

## Comportamento esperado

A bateria, inicialmente quente, esfria, o ar confinado aquece e a energia combinada dos dois só aumenta pela entrada das perdas elétricas. A simulação numérica de regressão dura 1 s com um passo de tempo global de 0,01 s.

## Simplificações

As temperaturas são espacialmente uniformes, as propriedades dos materiais são constantes, e a radiação e a condução pelos suportes estruturais são omitidas.
