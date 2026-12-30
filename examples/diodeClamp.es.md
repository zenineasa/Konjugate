<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Descripción general

El modelo más pequeño que necesita una condición que se cumpla en cada instante. Una fuente sinusoidal de 5 V y 50 Hz alimenta un punto de unión a través de una resistencia R1; un diodo va de la unión a tierra, y una segunda resistencia R2 de la unión a un condensador. La unión no almacena carga, así que su tensión no es algo que cambie a una cierta tasa: es el valor que hace que las corrientes que llegan a ella sumen cero, en cada instante. La corriente exponencial del diodo impide escribir ese valor como «tensión = …», así que la tensión de la unión es un balance (escrito **0 =** en su tarjeta, «la suma de lo que le llega es cero») que Konjugate halla por el método de Newton en cada paso. Se abre listo para simular.

## Estructura del modelo

- **Junction** (dibujado como un punto): un estado, su tensión $V$, marcado **0 =**. Su parte propia es la corriente de la rama de la fuente a través de R1 menos la corriente del diodo.
- **Capacitor**: un estado, su carga $q$ en culombios; su tensión es $q/C$.
- **Resistor** (R2): una relación bidireccional de la unión al condensador, la corriente $(V - q/C)/R_2$. Al actuar en ambos sentidos, se suma a la carga del condensador y se resta del balance de la unión, que es la ley de corrientes de Kirchhoff en la unión.

La configuración de simulación es Rígido (Rodas5P) durante cinco ciclos (0,1 s), con una tolerancia absoluta propia para la carga porque es del orden de $10^{-5}$ C. **Amplitude** es un parámetro en vivo, así que puede cambiar la fuente mientras se simula.

## Ecuaciones

### Las ecuaciones de gobierno

La ley de corrientes de Kirchhoff en la unión, con la ecuación del diodo de Shockley para la corriente del diodo:

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

El condensador se carga con la corriente que pasa por R2:

$$\dot{q} = \frac{V - q/C}{R_2}$$

### Como contribuciones de relaciones y términos fuente

La parte propia de la unión son los dos primeros términos (rama de la fuente menos diodo), y la parte de la relación Resistor, $(V - q/C)/R_2$, se le resta en la unión y se suma a la carga del condensador. Konjugate suma estas partes en la ecuación de la unión y la resuelve para $V$ en cada evaluación; la carga del condensador se integra como cualquier estado de tasa.

## Comportamiento esperado

En cada semiciclo positivo el diodo conduce y mantiene la unión cerca de 0,69 V, por mucho que la fuente suba por encima; en cada semiciclo negativo el diodo está bloqueado y la unión sigue a la fuente, a través del divisor formado por R1 y R2 con el condensador, hasta unos −2,9 V. El condensador se carga negativamente durante los primeros ciclos, hasta unos −1,4 V, de modo que la salida del circuito fijador se estabiliza más abajo de donde empieza. La ecuación de la unión se cumple con un error de unos $10^{-11}$ A en cada muestra, y la simulación coincide con una referencia independiente (Runge–Kutta 4 con un paso de un microsegundo y Newton en cada etapa) con un error de unos $10^{-8}$ V. Suba **Amplitude** mientras se simula y los picos positivos apenas se mueven, mientras que los negativos la siguen.

## Simplificaciones

El diodo es la ecuación ideal de Shockley con una tensión térmica fija: sin resistencia serie, sin capacidad de unión, sin ruptura y sin dependencia de la temperatura. La fuente es ideal y las resistencias son lineales. El tutorial «Una condición que se cumple en cada instante» parte de este modelo con la tensión de la unión dejada como estado de tasa y le guía para elegir **0 =**.
