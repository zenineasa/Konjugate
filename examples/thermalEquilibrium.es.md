<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## Descripción general

Dos masas térmicas aisladas a temperaturas distintas, unidas por una única relación conductiva bidireccional: la demostración más sencilla posible de las relaciones bidireccionales de Konjugate, en la que una ecuación, evaluada una vez, aplica contribuciones iguales y opuestas a los dos nodos conectados. Battery Powered Joint usa esta misma función dos veces, cada una junto a otras contribuciones a su nodo; este es el modelo que conviene revisar primero cuando lo que está en duda es la propia ley de conducción.

## Estructura del modelo

- **Hot body:** la temperatura, que empieza en 350 K
- **Cold body:** la temperatura, que empieza en 290 K
- **Conduction:** la única relación bidireccional que los une, y el único camino de calor del modelo

## Ecuaciones

### Las ecuaciones de balance

La ley de enfriamiento de Newton para la conducción entre los dos cuerpos, con efectos iguales y opuestos sobre cada uno:

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### Como contribuciones de relaciones y términos fuente

Esta es la única relación del modelo y, por fuerza, es una relación entre nodos; bidireccional, así que se escribe y se evalúa una sola vez en lugar de como dos relaciones dirigidas independientes:

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirectional), Hot body ↔ Cold body}$$

La temperatura de ninguno de los dos cuerpos recibe una segunda contribución de ninguna otra parte: la ilustración más limpia posible de la relación bidireccional, sin nada más con lo que sumarse.

**Estados**:

- $T_{hot}$ (`sourceTemperature`): la propia temperatura de Hot body
- $T_{cold}$ (`targetTemperature`): la propia temperatura de Cold body

**Parámetros**:

- $k$ (`conductance`), $C$ (`thermalCapacitance`): Conduction, un único conjunto de parámetros compartido por ambos sentidos, ya que una relación bidireccional tiene una sola ecuación y no dos

## Comportamiento esperado

La diferencia de temperatura decae exponencialmente hacia cero mientras la temperatura combinada de los dos cuerpos se mantiene constante, porque comparten la misma capacidad térmica: el calor que pierde el cuerpo caliente es exactamente el que gana el frío. Al final de la simulación de referencia de 60 s (paso de tiempo global de 0,01 s), las dos temperaturas quedan a una fracción de kelvin de su valor de equilibrio común: 320,07 K y 319,93 K, a ambos lados de 320 K, la media de las dos temperaturas iniciales.

## Simplificaciones

Ambos cuerpos comparten la misma capacidad térmica, de modo que la temperatura de equilibrio es una media simple; la conducción es instantánea y lineal en la diferencia de temperatura, y no se modelan otros caminos de calor (radiación, entorno).
