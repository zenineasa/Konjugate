<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## Descripción general

Tres articulaciones accionadas de forma independiente (Shoulder, Elbow, Wrist) encadenadas igual que Two Link Arm encadena dos, cada una construida con el mismo patrón de plantillas Motor/Rotational link/Armature dynamics/Rotational drive. Si lo que mostraba Two Link Arm era que el patrón se compone, lo que muestra este ejemplo es qué ocurre cuando se compone con tres niveles y una disminución físicamente razonable: la tensión baja a lo largo de la cadena (24 V, 18 V, 12 V), como en un brazo real cuyas articulaciones exteriores suelen llevar actuadores menos potentes, y el momento de inercia baja aún más rápido (0,02, 0,01, 0,005 kg·m²), como en un brazo real cuyos eslabones exteriores son más ligeros que los que los sostienen. Las dos disminuciones no se compensan: Wrist, más ligera y menos potente, acaba acelerando *más rápido* de las tres, no más despacio.

## Estructura del modelo

- **Shoulder supply → Shoulder motor → Shoulder link:** 24 V, momento de inercia 0,02 kg·m²
- **Elbow supply → Elbow motor → Elbow link:** 18 V, momento de inercia 0,01 kg·m²
- **Wrist supply → Wrist motor → Wrist link:** 12 V, momento de inercia 0,005 kg·m²

Las tres articulaciones comparten la misma resistencia de inducido, inductancia, constante de fuerza contraelectromotriz y constante de par; solo varían la tensión de alimentación y el momento de inercia, así que la disminución descrita arriba es lo único que distingue el comportamiento de una articulación del de otra. Como en Two Link Arm, cada eslabón es un **Rotational link** (con su propio ángulo y su propia velocidad angular, y el término fuente autorreferente que integra una en el otro) accionado por **Rotational drive**, no un Torque load fijo: lo que interesa es el ángulo en movimiento de cada articulación, no una perturbación conocida.

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff para el circuito del inducido de cada articulación:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La segunda ley de Newton para cada eslabón, accionado directamente sin términos separados de rozamiento ni de carga:

$$J\dot{\omega}_{link} = k_t i$$

La relación cinemática propia de cada eslabón: el ángulo es la integral de su propia velocidad angular:

$$\dot{\theta} = \omega_{link}$$

### Como contribuciones de relaciones y términos fuente

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Estados** (por articulación):

- $V$ (`sourceVoltage`): la propia tensión de Joint supply, leída por Armature dynamics
- $i$ (`targetCurrent` en Armature dynamics, `sourceCurrent` en Rotational drive): la propia corriente de Motor, leída por *ambas* relaciones con distintos nombres enlazados, ya que Motor es el destino de una y el origen de la otra
- $\omega_{motor}$ (`targetAngularVelocity`): la propia velocidad angular de Motor, leída por Armature dynamics para la fuerza contraelectromotriz; pero, como explica el Comportamiento esperado más abajo, nada en este modelo escribe nunca en ella
- $\omega_{link}$: la propia velocidad angular de Joint link: la salida de Rotational drive, leída directamente (sin prefijo de papel, ya que es un término fuente) por el propio término fuente cinemático del eslabón

**Parámetros** (compartidos por las tres articulaciones):

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0,5 H, $k_e$ (`backEmfConstant`) = 0,1 V·s/rad: Armature dynamics
- $k_t$ (`torqueConstant`) = 0,1 N·m/A: Rotational drive; $J$ (`momentOfInertia`) varía según la articulación (véase Estructura del modelo)

## Comportamiento esperado

Exactamente como en Two Link Arm, Rotational drive escribe la velocidad angular en el *eslabón*, nunca en el propio estado `angularVelocity` del motor, así que el término de fuerza contraelectromotriz de Armature dynamics se queda en cero durante toda la simulación, y la corriente de cada articulación se estabiliza limpiamente en $V/R$ en lugar de en un valor limitado por la fuerza contraelectromotriz: **12 A** (Shoulder), **9 A** (Elbow), **6 A** (Wrist), confirmado simulando el modelo. Con la corriente estabilizada y nada que se le oponga, cada eslabón sufre indefinidamente una aceleración angular constante $k_t i/J$, también confirmada simulando el modelo y leyendo la pendiente de la velocidad angular una vez estabilizada la corriente: **60 rad/s²** (Shoulder), **90 rad/s²** (Elbow), **120 rad/s²** (Wrist).

Ese orden es la razón de ser de este ejemplo. La tensión y la corriente bajan de forma monótona a lo largo de la cadena (Wrist consume la menor corriente de las tres, exactamente la mitad que Shoulder), así que Wrist también produce el menor par ($k_t i$: de 1,2 N·m en Shoulder a 0,6 N·m en Wrist, de nuevo exactamente la mitad). Si el momento de inercia se compartiera entre articulaciones como todos los demás parámetros, el par por sí solo decidiría el orden y Wrist sería la que acelerase más despacio. No es así, porque el momento de inercia baja *más rápido* que el par (en Wrist es la cuarta parte que en Shoulder, frente a solo la mitad del par), de modo que gana el denominador más pequeño y Wrist acaba con la mayor aceleración angular de las tres. La misma estructura de dos disminuciones se aplicaría a cualquier brazo real de articulaciones en cascada: lo que baje más rápido a lo largo de la cadena, la fuerza de accionamiento o la masa que se lleva, decide qué extremo se mueve más deprisa, y no siempre es el que se adivinaría solo por la tensión.

## Simplificaciones

Exactamente como en Two Link Arm: las tres articulaciones están completamente desacopladas (esto modela tres actuadores independientes, no la dinámica acoplada de un brazo real, en el que el propio peso y la orientación de un eslabón exterior cargarían todas las articulaciones anteriores; construir ese acoplamiento requeriría una auténtica dinámica multicuerpo, más allá de lo que puede expresar un patrón de plantillas), y cada articulación mantiene el `angularVelocity` propio de su motor y el `angularVelocity` de su eslabón como dos estados separados y sin conexión, así que aquí la fuerza contraelectromotriz nunca se opone realmente al movimiento. Agrupar los tres nodos de cada articulación en un subsistema es una forma razonable de mantener las tres visualmente ordenadas a medida que se construye sobre esto, más aún que con dos, ya que sin ello la cascada no se lee tan inmediatamente como «un brazo».
