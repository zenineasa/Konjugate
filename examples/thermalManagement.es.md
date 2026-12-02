<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## Descripción general

Un módulo de batería genera calor por pérdidas eléctricas e intercambia calor por convección con un volumen finito de aire encerrado.

## Estructura del modelo

- **Battery module:** la temperatura y el estado de carga
- **Enclosed air:** la temperatura del aire
- **Electrical losses:** un flujo de calor prescrito
- **Air convection gain / Battery convection loss:** relaciones complementarias de transferencia de energía

## Ecuaciones

### Las ecuaciones de balance

La ley de enfriamiento de Newton para la transferencia de calor por convección entre la batería y el aire encerrado:

$$Q_{conv} = hA(T_b-T_a)$$

El balance de energía de cada cuerpo: el calor que entra menos el que sale, dividido por la capacidad térmica:

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### Como contribuciones de relaciones y términos fuente

Este ejemplo es anterior a las relaciones *bidireccionales* de la biblioteca de componentes (usadas en otros ejemplos de esta serie, p. ej. en Conduction de Battery Powered Joint), así que la misma ley de convección se escribe a mano dos veces, una por sentido, y cada una puede usar su propia capacidad térmica en lugar de verse obligada a compartir una:

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

La temperatura de Battery module recibe dos contribuciones separadas (Battery convection loss y Heat source) que se suman: la misma regla aditiva en la que se basan todos los demás ejemplos de esta serie.

**Estados**:

- $T_b$ (`sourceTemperature` en Air convection gain; `targetTemperature` en Battery convection loss y Heat source): la propia temperatura de Battery module
- $T_a$ (`targetTemperature` en Air convection gain; `sourceTemperature` en Battery convection loss): la propia temperatura de Enclosed air
- $Q_{loss}$ (`sourceQDot`): el propio estado de Electrical losses, leído por Heat source

**Parámetros**:

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`): Air convection gain
- $h$, $A$ (instancias aparte, numéricamente iguales aquí pero no enlazadas), $C_b$ (`batteryThermalCapacitance`): Battery convection loss
- $C_b$ (`heatCapacity`, una instancia de parámetro distinta de la de Battery convection loss: numéricamente igual aquí, pero nada las mantiene sincronizadas de forma automática): Heat source

## Comportamiento esperado

La batería, caliente al principio, se enfría, el aire encerrado se calienta y su energía combinada solo aumenta con el aporte de las pérdidas eléctricas. La regresión numérica dura 1 s con un paso de tiempo global de 0,01 s.

## Simplificaciones

Las temperaturas son espacialmente uniformes, las propiedades de los materiales son constantes y se omiten la radiación y la conducción a través de los soportes estructurales.
