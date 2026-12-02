<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## Descripción general

Dos articulaciones accionadas de forma independiente, cada una un motor que mueve su propio eslabón giratorio, construidas aplicando dos veces las mismas plantillas Motor/Rotational link/Armature dynamics/Rotational drive. Lo que importa no es una física nueva, sino demostrar que esas plantillas se componen: el mismo patrón de cuatro plantillas que construye una articulación construye una segunda con la misma facilidad, sin escribir nada más que elegir los valores.

## Estructura del modelo

- **Joint 1 supply → Joint 1 motor → Joint 1 link:** una fuente de 24 V que acciona la primera articulación
- **Joint 2 supply → Joint 2 motor → Joint 2 link:** una fuente de 12 V que acciona la segunda, con la mitad de tensión para que las dos articulaciones giren a ritmos visiblemente distintos
- A diferencia de Single Joint Actuator, aquí cada eslabón es un **Rotational link** (con su propio ángulo y su propia velocidad angular, y el término fuente autorreferente que integra una en el otro), no un Torque load fijo, porque lo que interesa es seguir el ángulo en movimiento de cada articulación, no luchar contra una perturbación conocida. Para eso sirve **Rotational drive**: conecta un motor directamente a la inercia de un eslabón, en lugar de **Shaft dynamics**, que es lo que usa el ejemplo Single Joint Actuator.

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff para el circuito del inducido:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La segunda ley de Newton para el eslabón, accionado directamente sin términos separados de rozamiento ni de carga:

$$J\dot{\omega}_{link} = k_t i$$

La relación cinemática propia del eslabón: el ángulo es la integral de su propia velocidad angular:

$$\dot{\theta} = \omega_{link}$$

### Como contribuciones de relaciones y términos fuente

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Estados**:

- $V$ (`sourceVoltage`): la propia tensión de Joint supply, leída por Armature dynamics
- $i$ (`targetCurrent` en Armature dynamics, `sourceCurrent` en Rotational drive): la propia corriente de Motor, leída por *ambas* relaciones con distintos nombres enlazados, ya que Motor es el destino de una y el origen de la otra
- $\omega_{motor}$ (`targetAngularVelocity`): la propia velocidad angular de Motor, leída por Armature dynamics para la fuerza contraelectromotriz; pero, como explica el Comportamiento esperado más abajo, nada en este modelo escribe nunca en ella
- $\omega_{link}$: la propia velocidad angular de Joint link: la salida de Rotational drive, leída directamente (sin prefijo de papel, ya que es un término fuente) por el propio término fuente cinemático del eslabón

**Parámetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`): Rotational drive

## Comportamiento esperado

La corriente sube rápidamente y se estabiliza en $V/R$ (12 A para Joint 1 y 6 A para Joint 2) en lugar de en un valor limitado por la fuerza contraelectromotriz. Se debe a que Rotational drive escribe la velocidad angular en el *eslabón*, no en el propio estado `angularVelocity` del motor, así que el término de fuerza contraelectromotriz de Armature dynamics (que lee la propia velocidad angular del motor) nunca ve ningún movimiento: se queda exactamente en cero durante toda la simulación. Con la corriente estabilizada y nada que se le oponga, el eslabón tampoco converge a una velocidad angular estacionaria: sufre indefinidamente una aceleración angular constante ($k_t i/J$: 120 rad/s² para Joint 1, 60 rad/s² para Joint 2), así que su ángulo crece sin límite. Los dos efectos tienen la misma causa: Rotational drive es deliberadamente una relación motor → eslabón sin camino de vuelta al estado de velocidad propio del motor.

## Simplificaciones

Las dos articulaciones están completamente desacopladas: esto modela dos actuadores independientes, no la dinámica acoplada de un brazo real de dos eslabones, en el que la propia inercia y la orientación del segundo eslabón cargarían el motor de la primera articulación. Construir ese acoplamiento requeriría una auténtica dinámica multicuerpo (términos de inercia compartidos, carga dependiente de la gravedad), más allá de lo que puede expresar un par de plantillas; agrupar los tres nodos de cada articulación en un subsistema es una forma razonable de mantener las dos visualmente ordenadas a medida que se construye sobre esto.

La separación de estados entre motor y eslabón descrita arriba es en sí una simplificación que merece nombrarse directamente: una articulación real de accionamiento directo tiene una sola masa giratoria física, pero este modelo mantiene el `angularVelocity` propio del motor y el `angularVelocity` del eslabón como dos estados separados sin ninguna ecuación que los una. Aquí no importa, ya que nada en este ejemplo necesita la velocidad propia del motor, pero es exactamente el tipo de hueco que Position Controlled Joint tuvo que corregir (con un término explícito de realimentación de velocidad) cuando un lazo cerrado hizo que ese acoplamiento ausente importara para la estabilidad, no solo para la precisión.
