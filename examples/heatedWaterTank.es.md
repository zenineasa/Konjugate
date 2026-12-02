<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## Descripción general

Un volumen concentrado de 100 kg de agua se calienta con un calentador eléctrico constante de 2 kW mientras pierde calor hacia el aire ambiente: el ejemplo térmico más sencillo de esta serie, sin relaciones bidireccionales ni cadenas de varios nodos, solo dos contribuciones independientes que llegan al mismo estado.

## Estructura del modelo

- **Water tank:** la temperatura del agua, que empieza en 293,15 K
- **Electric heater:** un flujo de calor prescrito fijo de 2 kW
- **Ambient air:** un contorno de temperatura fija de 293,15 K
- **Heater input / Ambient heat loss:** dos relaciones térmicas independientes que escriben ambas en la propia temperatura del tanque

## Ecuaciones

### Las ecuaciones de balance

Una inyección de calor prescrita desde el calentador y la ley de enfriamiento de Newton para la pérdida del tanque hacia el ambiente:

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### Como contribuciones de relaciones y términos fuente

Ambas relaciones necesitan un estado del *otro* nodo (el flujo de calor del calentador o la temperatura del ambiente), así que ninguna puede ser un término fuente: cada una es su propia relación:

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

La temperatura de Water tank recibe dos contribuciones separadas (Heater input y Ambient heat loss) que se suman: la misma regla aditiva en la que se basan todos los demás ejemplos de esta serie.

**Estados**:

- $Q_{heater}$ (`sourceQDot`): el propio estado de Electric heater, leído por Heater input
- $T$ (`targetTemperature` en ambas relaciones): la propia temperatura de Water tank, escrita por las dos
- $T_{ambient}$ (`sourceTemperature`): la propia temperatura de Ambient air, leída por Ambient heat loss

**Parámetros**:

- $C_{water}$ (`waterThermalCapacitance`): Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (una instancia aparte de `waterThermalCapacitance`, numéricamente igual aquí, pero nada las mantiene sincronizadas de forma automática): Ambient heat loss

## Comportamiento esperado

La temperatura del agua sube de forma monótona hacia el valor estacionario que fijan la potencia del calentador y la pérdida al ambiente, y alcanza 309,31 K al final de la simulación de referencia de una hora (paso de tiempo global de 1 s); aún sigue subiendo hacia el estado estacionario teórico de unos 426 K, que esta simulación, demasiado corta, no llega a alcanzar.

## Simplificaciones

El tanque está perfectamente mezclado, y la masa de agua, la capacidad calorífica y el coeficiente global de pérdida de calor se mantienen constantes.
