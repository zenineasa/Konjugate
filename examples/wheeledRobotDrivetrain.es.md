<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## Descripción general

Una única rueda motriz que convierte la rotación de un motor en el movimiento rectilíneo de un chasis: la conversión de rotación en traslación que está en el corazón de la transmisión de un robot con ruedas. El movimiento se limita a un eje; no hay estado de rumbo ni de dirección, porque lo que importa es la propia conversión, no la navegación completa en 2D.

## Estructura del modelo

- **Drive supply:** una fuente de tensión fija de 24 V
- **Drive motor:** la corriente de inducido y la velocidad angular
- **Bearing friction:** un pequeño par resistente fijo (0,02 N·m) que representa las pérdidas de cojinetes y reductora
- **Chassis:** la posición y la velocidad a lo largo de un solo eje, con el término fuente autorreferente que integra una en la otra
- **Traction:** convierte la corriente del motor en aceleración del chasis a través del radio de la rueda; es la plantilla nueva que introduce este ejemplo

A diferencia de Two Link Arm, este usa **Shaft dynamics** (contra Bearing friction), no Rotational drive, así que aquí la propia velocidad angular del motor se acciona de verdad y la fuerza contraelectromotriz actúa como corresponde.

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff para el circuito del inducido:

$$V = L\dot{i} + Ri + k_e\omega$$

La segunda ley de Newton para el rotor:

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

La segunda ley de Newton para el chasis: la fuerza de tracción (par del motor dividido por el radio de la rueda) acelera su masa, sin nada que se le oponga:

$$m\dot{v} = \frac{k_t i}{r}$$

La relación cinemática propia del chasis:

$$\dot{x} = v$$

### Como contribuciones de relaciones y términos fuente

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**Estados**:

- $V$ (`sourceVoltage`): la propia tensión de Drive supply, leída por Armature dynamics
- $i$ (`targetCurrent` en Armature dynamics y Shaft dynamics; `sourceCurrent` en Traction): la propia corriente de Drive motor, leída por las tres relaciones con distintos nombres enlazados según el papel que tenga el motor en cada una
- $\omega$ (`targetAngularVelocity`): la propia velocidad angular de Drive motor, leída (para la fuerza contraelectromotriz) y escrita (por Shaft dynamics); aquí se acciona de verdad, a diferencia del emparejamiento con Rotational drive de Two Link Arm
- $\tau_{bearing}$ (`sourceTorque`): el propio estado de Bearing friction, leído por Shaft dynamics
- $v$: la propia velocidad de Chassis: la salida de Traction, leída directamente por el propio término fuente cinemático del chasis

**Parámetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics
- $k_t$ (una instancia aparte de `torqueConstant`), $r$ (`wheelRadius`), $m$ (`chassisMass`): Traction

## Comportamiento esperado

La corriente y la velocidad angular suben igual que en Single Joint Actuator y se estabilizan en una corriente estacionaria no nula cuando el par del motor equilibra el rozamiento de los cojinetes. Como Traction lleva esa corriente estabilizada directamente a la aceleración del chasis sin nada que se oponga, el chasis no llega a una velocidad límite: una vez estabilizada la corriente, acelera indefinidamente a un ritmo más o menos constante.

## Simplificaciones

Traction lee directamente la corriente del motor, sin deslizamiento de la rueda, resistencia a la rodadura ni reacción de la inercia del chasis sobre el propio eje del motor. Esa ausencia es precisamente la razón por la que aquí el chasis nunca alcanza una velocidad límite: una transmisión real necesitaría al menos un término de resistencia dependiente de la velocidad (resistencia aerodinámica, resistencia a la rodadura) que equilibrase la fuerza de tracción estacionaria y produjera una.
