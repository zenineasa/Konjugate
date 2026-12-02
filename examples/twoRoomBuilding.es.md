<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## Descripción general

Dos zonas térmicas, cada una perdiendo calor a través de su propia envolvente hacia el aire exterior frío, intercambian calor entre sí a través de un tabique interior: el único ejemplo de esta serie con más de dos nodos térmicos, y una muestra de cómo un tabique puede modelarse como dos relaciones dirigidas corrientes en lugar de una relación bidireccional.

## Estructura del modelo

- **Living room:** la temperatura del aire, que empieza en 295,15 K
- **Bedroom:** la temperatura del aire, que empieza en 290,15 K
- **Outdoor air:** un contorno de temperatura fija de 278,15 K
- **Living room envelope loss / Bedroom envelope loss:** relaciones independientes del exterior a cada zona, cada una con su propia conductancia de envolvente y su propia capacidad térmica
- **Heat transfer to living room / Heat transfer to bedroom:** el tabique, escrito como dos relaciones dirigidas separadas en lugar de una relación bidireccional

## Ecuaciones

### Las ecuaciones de balance

Cada zona pierde calor a través de su propia envolvente hacia el aire exterior e intercambia calor con la otra zona a través del tabique compartido:

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### Como contribuciones de relaciones y términos fuente

Todas las relaciones de este modelo necesitan un estado de otro nodo, así que no hay ningún término fuente: cuatro relaciones, una por término de las ecuaciones de balance:

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

A diferencia de la única relación bidireccional Conduction de Thermal Equilibrium, aquí el tabique son dos relaciones dirigidas separadas que comparten la misma conductancia del tabique (80 W/K), pero cada una lleva la capacidad térmica de su propia zona: el mismo compromiso con el que se encuentra Ambient air en Battery Powered Joint con varias relaciones de conducción entrantes, solo que aquí escrito a mano dos veces en lugar de usar una vez la función bidireccional. La temperatura de cada zona recibe dos contribuciones separadas (su propia pérdida por la envolvente y su lado de la transferencia por el tabique) que se suman.

**Estados**:

- $T_o$ (`sourceTemperature` en ambas relaciones de pérdida por la envolvente): la propia temperatura de Outdoor air
- $T_{living}$ (`targetTemperature` en Living room envelope loss y Heat transfer to living room; `sourceTemperature` en Heat transfer to bedroom): la propia temperatura de Living room
- $T_{bed}$ (`targetTemperature` en Bedroom envelope loss y Heat transfer to bedroom; `sourceTemperature` en Heat transfer to living room): la propia temperatura de Bedroom

**Parámetros**:

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`): Living room envelope loss
- $U_{env,bed}$ (una instancia aparte de `envelopeConductance`), $C_{bed}$ (una instancia aparte de `zoneThermalCapacitance`): Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (una instancia aparte, con el mismo valor que la de Living room envelope loss): Heat transfer to living room
- $U_p$ (una instancia aparte, numéricamente igual), $C_{bed}$ (una instancia aparte, con el mismo valor que la de Bedroom envelope loss): Heat transfer to bedroom

## Comportamiento esperado

Las dos habitaciones se enfrían hacia la temperatura del aire exterior mientras se acercan entre sí a través del tabique. La sala de estar empieza más caliente (295,15 K frente a 290,15 K) y sigue más caliente durante toda la simulación de referencia de una hora, con 287,52 K al final frente a los 286,51 K del dormitorio.

## Simplificaciones

Cada zona es una única masa térmica. Se omiten las ganancias solares, la ocupación, las infiltraciones y los equipos de climatización.
