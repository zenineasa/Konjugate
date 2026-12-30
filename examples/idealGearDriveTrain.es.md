<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Descripción general

El ejemplo de tren de transmisión de la Modelica Standard Library (Modelica.Mechanics.Rotational.Examples.First), con su engranaje ideal rígido. El rotor de un motor, movido por un par sinusoidal, hace girar inertia2 a través de un engranaje de relación 10, e inertia2 hace girar una carga a través de un resorte rígido. El engranaje mantiene la relación entre las dos velocidades en cada instante, una condición listada bajo **Se cumple en cada instante**, y su par es un estado hallado: nada se refleja a mano a través del engranaje. La condición solo lee las velocidades, que cambian a través de sus tasas, así que Konjugate la deriva una vez para llegar al par (índice 2).

## Estructura del modelo

- **Motor inertia:** $\varphi$ y $\omega$, $J$ = 0,1 kg m², movida por **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m; la amplitud es un control en vivo.
- **Ideal gear:** ningún estado salvo su **Torque** (N m), hallado. **Gear torque on the motor** quita $\tau/i$ al motor; **Gear torque on inertia 2** pasa $\tau$ a inertia2.
- **Ideal gear ratio:** una relación del motor a inertia2 que no añade nada y mantiene $\omega_1 = i\,\omega_2$ con $i$ = 10.
- **Inertia 2:** $J$ = 2 kg m², con un amortiguador de cojinete de 10 N m s/rad.
- **Load inertia:** $J$ = 2 kg m², unida a inertia2 por un resorte de $10^4$ N m/rad.

La configuración de simulación es Adaptativo con una tolerancia relativa de $10^{-9}$, 1 s, como en el ejemplo de Modelica.

## Ecuaciones

### Las inercias

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### El engranaje

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

La segunda forma lee $\tau$, así que da el par del engranaje en cada instante. La restricción es lineal, de modo que el integrador la mantiene salvo redondeo y no hace falta ninguna proyección.

## Comportamiento esperado

La oscilación del motor mueve inertia2 y la carga, cuyo resorte vibra a su propia frecuencia por encima de la excitación. Durante la simulación de 1 s, cada ángulo y velocidad de inertia2 y de la carga está a menos de unos $10^{-8}$ (en relación con su rango) de la solución exacta, y dentro de la propia precisión del resultado de referencia publicado de Modelica, unos $3\times10^{-4}$, respecto a este. El motor gira diez veces más rápido que inertia2 con un margen de $10^{-14}$ rad/s, y su ángulo se mantiene en diez veces el de inertia2. El par del engranaje alcanza unos 37,7 N m. El conjunto de benchmarks compara este ejemplo con el mismo tren de transmisión con el engranaje eliminado a mano.

## Simplificaciones

El engranaje es ideal: sin holgura, sin fricción y sin inercia propia. El amortiguador de cojinete es la única pérdida. La brida de inertia2 apunta en sentido contrario a la de la carga en el modelo de Modelica, por lo que los benchmarks leen inertia2 con el signo cambiado.
