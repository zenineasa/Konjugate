<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## Visão geral

Um volume concentrado de 100 kg de água é aquecido por um aquecedor elétrico constante de 2 kW enquanto perde calor para o ar ambiente: o exemplo térmico mais simples deste conjunto, sem relações bidirecionais nem cadeias de vários nós, só duas contribuições independentes chegando ao mesmo estado.

## Estrutura do modelo

- **Water tank:** a temperatura da água, começando em 293,15 K
- **Electric heater:** um fluxo de calor prescrito fixo de 2 kW
- **Ambient air:** uma fronteira de temperatura fixa em 293,15 K
- **Heater input / Ambient heat loss:** duas relações térmicas independentes, ambas escrevendo na própria temperatura do tanque

## Equações

### As equações de balanço

Uma injeção de calor prescrita pelo aquecedor, e a lei de resfriamento de Newton para a perda do próprio tanque para o ambiente:

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### Como contribuições de relações e termos-fonte

As duas relações precisam de um estado do *outro* nó (o fluxo de calor do aquecedor, ou a temperatura do ambiente), então nenhuma pode ser um termo-fonte: cada uma é sua própria relação:

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

A temperatura de Water tank recebe duas contribuições separadas (Heater input e Ambient heat loss) que se somam, a mesma regra aditiva em que se apoiam todos os outros exemplos deste conjunto.

**Estados**:

- $Q_{heater}$ (`sourceQDot`): o próprio estado de Electric heater, lido por Heater input
- $T$ (`targetTemperature` nas duas relações): a própria temperatura de Water tank, escrita pelas duas
- $T_{ambient}$ (`sourceTemperature`): a própria temperatura de Ambient air, lida por Ambient heat loss

**Parâmetros**:

- $C_{water}$ (`waterThermalCapacitance`): Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (uma instância separada de `waterThermalCapacitance`, numericamente igual aqui, mas nada as mantém sincronizadas automaticamente): Ambient heat loss

## Comportamento esperado

A temperatura da água sobe monotonamente rumo ao valor estacionário definido pela potência do aquecedor e pela perda para o ambiente, chegando a 309,31 K no fim da simulação de referência de uma hora (passo de tempo global de 1 s), ainda subindo rumo ao estado estacionário teórico de cerca de 426 K, que esta simulação é curta demais para alcançar.

## Simplificações

O tanque é perfeitamente misturado, e a massa de água, a capacidade térmica e o coeficiente global de perda de calor permanecem constantes.
