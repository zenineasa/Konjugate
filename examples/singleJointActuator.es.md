<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## Descripción general

Un motor de CC que acciona una única articulación de revolución contra una carga externa fija: el bloque electromecánico fundamental con el que se montan todos los demás ejemplos de robótica de esta serie. Está construido por completo con tres plantillas de la biblioteca de componentes (Voltage source, Motor, Torque load) unidas por otras dos (Armature dynamics, Shaft dynamics), así que sirve también como la demostración más sencilla posible de la biblioteca: aquí no se escribió nada a mano aparte de elegir los valores.

## Estructura del modelo

- **DC supply:** una fuente de tensión fija de 24 V
- **Motor:** los estados de corriente de inducido y velocidad angular, que empiezan en reposo
- **Load torque:** un par resistente externo fijo de 0,1 N·m (rozamiento de cojinetes, una carga sostenida, la gravedad sobre un brazo: lo que requiera la aplicación)
- **Armature dynamics:** la relación eléctrica, de la fuente al motor
- **Shaft dynamics:** la relación mecánica, de la carga al propio rotor del motor

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff para el circuito del inducido: la tensión de la fuente se reparte entre la caída resistiva, la fuerza contraelectromotriz y la inductancia:

$$V = L\dot{i} + Ri + k_e\omega$$

La segunda ley de Newton para el rotor: el par neto (par del motor menos rozamiento viscoso menos la carga) acelera su inercia:

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### Como contribuciones de relaciones y términos fuente

Despejar en cada una su propia derivada da exactamente las dos relaciones que usa este modelo: una relación por ecuación, ya que cada una necesita un estado del *otro* nodo (la tensión o el par de carga) además de los propios del motor. Ninguna es un término fuente: un término fuente solo puede referirse a estados que ya están en su propio nodo, y ambas necesitan uno que está en otro sitio.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**Estados**: leídos de un nodo conectado y enlazados automáticamente por nombre (`sourceX`/`targetX`):

- $V$ (`sourceVoltage`): la propia tensión de DC supply, leída por Armature dynamics
- $i$ (`targetCurrent`): la propia corriente de Motor, leída por ambas relaciones
- $\omega$ (`targetAngularVelocity`): la propia velocidad angular de Motor, leída por ambas relaciones
- $\tau_{load}$ (`sourceTorque`): el propio estado de Load torque, leído por Shaft dynamics

**Parámetros**: constantes fijadas directamente en la relación, no leídas de ningún nodo:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics

## Comportamiento esperado

La corriente sube rápidamente hacia su límite eléctrico estacionario mientras la velocidad angular aumenta más despacio contra la propia inercia del rotor, y se estabiliza cuando el par del motor equilibra exactamente el rozamiento viscoso más el par de carga. Los dos estados están acoplados en ambos sentidos: la fuerza contraelectromotriz (el término $k_e\omega$) realimenta la ecuación de la corriente, de modo que la propia velocidad del motor limita cuánta corriente consume al acelerar.

## Simplificaciones

El par de carga es fijo en lugar de depender del propio movimiento de la articulación (sin dependencia de tipo gravitatorio $\sin(\theta)$), no hay relación de reducción entre motor y articulación, y las constantes de tiempo eléctrica y mecánica del motor son valores simplificados, típicos de libro de texto, en lugar de las cifras de la hoja de datos de un motor real concreto.
