<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## Descripción general

Una articulación que sigue un ángulo objetivo en vivo y ajustable: un controlador lee el propio ángulo y la propia velocidad angular de la articulación y gobierna la tensión de la fuente que alimenta su motor, cerrando el lazo por completo a través de la cadena de accionamiento eléctrico en lugar de mandar directamente sobre la articulación. Abra el editor de la relación Position control (o simplemente obsérvela funcionar) y mueva el deslizador de la consigna: la articulación se asienta visiblemente donde la ponga, con suavidad y sin sobreoscilación.

## Estructura del modelo

- **Voltage source:** empieza en 0 V en lugar de ser una fuente fija, ya que Position control la gobierna directamente
- **Motor** y **Joint link:** la misma pareja actuador/eslabón que en Two Link Arm, con Rotational drive, más un añadido: Joint link lleva un término fuente adicional, propio de este ejemplo, para el rozamiento viscoso de la articulación ($\dot{\omega}_{link} = -10\,\omega_{link}$), necesario por la razón que se explica en Comportamiento esperado
- **Position control:** lee el propio ángulo *y* la propia velocidad angular del eslabón, compara el ángulo con un parámetro en vivo `setpointAngle` (que empieza en 1,2 rad) y lleva a la fuente de tensión tanto el error acumulado como un término de amortiguamiento

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff, la segunda ley de Newton para el eslabón (accionado directamente, como en Two Link Arm) y la relación cinemática propia del eslabón:

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

Una ley de control integral, la forma habitual de escribir «acumular el error a lo largo del tiempo»:

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### Como contribuciones de relaciones y términos fuente

Derivar la ley de control integral lleva exactamente a la forma de tasas de Konjugate: cada relación calcula una derivada, y $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ encaja sin ningún mecanismo adicional:

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

La ecuación de tasa de Position control lleva en realidad un segundo término además de la ley integral pura de arriba; en Comportamiento esperado se explica por qué:

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**Estados**:

- $\theta$ (`sourceAngle`) y $\omega_{link}$ (`sourceAngularVelocity`): los propios estados de Joint link, leídos ambos por Position control
- $i$ (`sourceCurrent` en Rotational drive; `targetCurrent` en Armature dynamics): la propia corriente de Motor
- $\omega_{motor}$ (`targetAngularVelocity`): la propia velocidad angular de Motor, leída por Armature dynamics para la fuerza contraelectromotriz pero nunca accionada en este modelo (el mismo hueco que documenta Two Link Arm)
- $V$ (`targetVoltage`): el propio estado de Voltage source: la salida de Position control y la entrada que lee Armature dynamics

**Parámetros**:

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, en vivo): Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`): Rotational drive
- $k_d$, el coeficiente propio del término fuente de rozamiento de la articulación (10), es un literal numérico en su LaTeX y no un parámetro con nombre: los términos fuente solo pueden enlazar los propios estados de un nodo y no tienen mecanismo de parámetros propio (a diferencia de las relaciones)

## Comportamiento esperado

La ley integral pura por sí sola es inestable aquí; no es que «necesite una ganancia mayor o menor», sino que es estructuralmente inestable para *cualquier* ganancia positiva. Encadenar la tensión (un integrador del error de ángulo) con la corriente (un retardo de primer orden amortiguado), la velocidad angular (un integrador puro de la corriente) y el ángulo (un integrador puro de la velocidad angular) forma un lazo de cuarto orden con un solo término amortiguado. Escribir su polinomio característico da $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$: los coeficientes de $\lambda^2$ y $\lambda^1$ son exactamente cero, lo que incumple de entrada la condición necesaria de estabilidad de Routh-Hurwitz. Esto se confirmó directamente, no solo se dedujo: el ángulo del lazo sin corregir crece hasta cientos de radianes en 20 segundos, y simular el mismo modelo con un paso de tiempo 20 veces menor reproduce casi exactamente la misma divergencia, prueba de que es una auténtica inestabilidad en tiempo continuo y no un artefacto numérico que un paso más fino pudiera arreglar.

Dos términos de amortiguamiento cierran el hueco: el rozamiento de la articulación (el término fuente adicional de Joint link) y la realimentación de velocidad (el término `rateGain` de Position control, que lee la propia velocidad angular del eslabón). Ninguno basta por sí solo (el mismo análisis del polinomio característico muestra que el rozamiento solo deja el coeficiente de $\lambda^1$ en cero, y la realimentación de velocidad sola deja el de $\lambda^2$ en cero), pero juntos hacen positivos todos los coeficientes, y los valores concretos que se incluyen aquí (coeficiente de rozamiento 10, ganancia de velocidad 10) quedan holgadamente dentro del rango estable que predice ese mismo análisis. Con ambos, la tensión sube suavemente desde cero, la corriente y la velocidad angular la siguen, y el ángulo sube sin sobreoscilación hasta asentarse exactamente en la consigna (1,2 rad por defecto) mientras la velocidad angular decae a cero. Mover el deslizador de la consigna durante una simulación vuelve a abrir el error y la articulación se asienta suavemente en el nuevo objetivo.

## Simplificaciones

La realimentación de velocidad es una técnica real y habitual (el mismo papel que cumple el término derivativo en un controlador PID), pero conviene ser honestos al presentarla dentro de una historia de control «integral puro»: ya no es un controlador integral puro, sino integral más velocidad, porque la forma pura no funciona para una planta de este orden. El valor del rozamiento de la articulación y la ganancia de velocidad se ajustaron comprobando que caen dentro del rango estable obtenido analíticamente, no contra el amortiguamiento medido de una articulación real: el rozamiento de la articulación de un robot real se mediría, no se supondría.
