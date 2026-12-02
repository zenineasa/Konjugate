<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## Descripción general

Una masa desplazada 0,1 m de su equilibrio está unida a un soporte fijo mediante relaciones de resorte y amortiguador en paralelo: el oscilador mecánico canónico, y el único ejemplo de esta serie en el que un término fuente y varias relaciones cooperan sobre el mismo nodo. La cinemática propia de la masa no necesita nada del exterior, pero las dos fuerzas que actúan sobre ella sí.

## Estructura del modelo

- **Suspended mass:** el desplazamiento y la velocidad, que empiezan con 0,1 m de desplazamiento y en reposo
- **Fixed support:** un contorno de desplazamiento nulo y velocidad nula
- **Spring force:** la fuerza recuperadora, a partir del propio desplazamiento (fijo) del soporte
- **Damper force:** la fuerza disipativa viscosa, a partir de la propia velocidad (fija) del soporte
- **Kinematic source term:** la tasa de desplazamiento propia de la masa, calculada a partir de su propia velocidad

## Ecuaciones

### Las ecuaciones de balance

La segunda ley de Newton para la masa (las fuerzas del resorte y del amortiguador, referidas al soporte fijo, la aceleran), junto con la relación cinemática habitual entre velocidad y desplazamiento:

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### Como contribuciones de relaciones y términos fuente

La tasa del desplazamiento depende solo de la velocidad, un estado que ya está en el mismo nodo, así que es un término fuente. Las dos fuerzas necesitan además el desplazamiento o la velocidad propios del soporte, así que cada una debe ser una relación:

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

La velocidad de Suspended mass recibe dos contribuciones separadas (Spring force y Damper force) que se suman, la misma regla aditiva en la que se basan todos los demás ejemplos de esta serie; el desplazamiento, en cambio, solo lo escribe el término fuente, así que ahí no hay suma.

**Estados**:

- $x$ (`displacement`, leído directamente: un término fuente no lleva prefijo source/target, ya que solo lee su propio nodo): el propio desplazamiento de Suspended mass, escrito por Kinematic source term
- $v$ (`velocity`, leído directamente por el término fuente; `targetVelocity` en ambas relaciones): la propia velocidad de Suspended mass, escrita por Spring force y Damper force
- $x_s$ (`sourceDisplacement`): el propio desplazamiento (fijo) de Fixed support, leído por Spring force
- $v_s$ (`sourceVelocity`): la propia velocidad (fija) de Fixed support, leída por Damper force

**Parámetros**:

- $k$ (`stiffness`), $m$ (`mass`): Spring force
- $c$ (`dampingCoefficient`), $m$ (una instancia aparte de `mass`, numéricamente igual aquí, pero nada las mantiene sincronizadas de forma automática): Damper force

## Comportamiento esperado

La masa oscila en torno al soporte fijo mientras el amortiguador disipa energía mecánica: la energía cinética más la potencial del resorte disminuye estrictamente a lo largo de la simulación. Se usan cuatro subpasos locales por paso de tiempo global. El desplazamiento decae desde sus 0,1 m iniciales, pasando por -0,034 m a los 5 s, hasta 0,008 m a los 10 s en la simulación de referencia: sigue oscilando y reduciéndose hacia cero.

## Simplificaciones

El resorte es lineal, el amortiguamiento es viscoso y el movimiento se limita a una dimensión.
