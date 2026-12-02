<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## Descripción general

Un actuador de una sola articulación, pero alimentado por una batería que se descarga en lugar de por una fuente fija, con dos caminos de calentamiento resistivo separados (las propias pérdidas del bobinado del motor y la propia resistencia interna de la batería), cada uno conduciendo hacia el mismo contorno ambiente. El comportamiento térmico, eléctrico y mecánico se acopla a través de una única cadena continua: es el ejemplo interdisciplinar insignia de la serie, que une plantillas de los tres dominios en lugar de mostrarlas por separado.

## Estructura del modelo

- **Battery:** la tensión, el estado de carga y su propia temperatura; abarca lo eléctrico y lo térmico, ya que el comportamiento eléctrico y el térmico de una batería real están acoplados
- **Motor** y **Load torque:** la misma pareja de actuador que en Single Joint Actuator
- **Motor housing:** una masa térmica que representa la carcasa del motor, que empieza a temperatura ambiente
- **Ambient air:** un contorno de temperatura fija
- **Resistive heating:** las pérdidas I²R de la corriente del motor, aportadas a la carcasa
- **Internal resistance heating:** la misma plantilla Resistive heating, aplicada una segunda vez, de la corriente del motor a la propia temperatura de la batería; solo necesita un origen con corriente y un destino con temperatura, lo que describe la propia resistencia interna de una batería tan bien como el bobinado de un motor, con una resistencia mucho menor y una masa térmica mayor que reflejan las características propias de un paquete de baterías
- **Discharge:** descarga el estado de carga de la batería en proporción a la corriente consumida
- **Housing conduction, Battery conduction:** dos relaciones Conduction *bidireccionales* hacia el mismo nodo Ambient air: el calor que sale de cualquiera de los dos cuerpos es exactamente igual al que entra en el ambiente, no solo aproximadamente

## Ecuaciones

### Las ecuaciones de balance

La ley de tensiones de Kirchhoff para el circuito del inducido y la segunda ley de Newton para el rotor, la misma pareja que en Single Joint Actuator, solo que con una batería en lugar de una fuente fija:

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

La descarga de la batería, proporcional a la corriente consumida:

$$\dot{Q}_{batt} = -\alpha i$$

El calentamiento I²R (óhmico): la misma ley vale para cualquier resistencia por la que pase corriente, sea un bobinado o la propia resistencia interna de una celda:

$$C\dot{T} = Ri^2$$

La ley de enfriamiento de Newton para la conducción entre dos cuerpos térmicos:

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### Como contribuciones de relaciones y términos fuente

Todas las relaciones de este modelo son relaciones entre nodos: ningún estado de estos cinco nodos puede calcularse solo a partir de sus propios estados, así que aquí no hay ningún término fuente:

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Las temperaturas de Motor housing y de Battery reciben cada una *dos* contribuciones separadas (su propio calentamiento más su propia relación de conducción), y la de Ambient air recibe contribuciones de *las dos* relaciones de conducción; se suman, según la regla de Konjugate de que varias relaciones que apuntan al mismo estado contribuyen de forma aditiva.

**Estados**:

- $V$ (`sourceVoltage`): la propia tensión de Battery, leída por Armature dynamics
- $i$ (`targetCurrent` en Armature dynamics y Shaft dynamics; `sourceCurrent` en Resistive heating, Internal resistance heating y Discharge): la propia corriente de Motor, leída por las cinco relaciones que consumen corriente
- $\omega$ (`targetAngularVelocity`): la propia velocidad angular de Motor, leída para la fuerza contraelectromotriz y escrita por Shaft dynamics
- $\tau_{load}$ (`sourceTorque`): el propio estado de Load torque, leído por Shaft dynamics
- $T_{housing}$ (`targetTemperature` en Resistive heating; `sourceTemperature`/`targetTemperature` en Housing conduction, según el papel): la propia temperatura de Motor housing
- $T_{batt}$ (`targetTemperature` en Internal resistance heating; `sourceTemperature` en Battery conduction): la propia temperatura de Battery
- $Q_{batt}$ (`targetStateOfCharge`): el propio estado de carga de Battery, escrito por Discharge
- $T_{ambient}$ (el lado complementario de las dos relaciones de conducción bidireccionales): la propia temperatura de Ambient air

**Parámetros**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`): Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`): Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`): Resistive heating
- $R_{internal}$ (una instancia aparte de `resistance`), $C_{batt}$ (una instancia aparte de `thermalCapacitance`): Internal resistance heating
- $\alpha$ (`dischargeCoefficient`): Discharge
- $k_1$ (`conductance`), $C_{housing}$ (con el mismo valor que el de Resistive heating): Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (con el mismo valor que el de Internal resistance heating): Battery conduction

## Comportamiento esperado

La corriente y la velocidad angular suben y se estabilizan exactamente como en Single Joint Actuator, con la corriente en torno a 9,8 A. Tanto la carcasa como la batería se calientan por sus propias pérdidas I²R, pero a ritmos muy distintos: la mayor resistencia del bobinado de la carcasa (2 Ω) frente a una masa térmica menor (50 J/K) se calienta deprisa (293,15 K → 424 K en 60 s en una simulación de referencia), mientras que la resistencia interna mucho menor de la batería (0,2 Ω) frente a una masa térmica mayor (100 J/K) se calienta mucho más despacio (→ 328 K en esos mismos 60 s); el contraste es en sí una buena lección sobre por qué las pérdidas del bobinado suelen dominar el balance térmico total de un actuador pequeño. El estado de carga de la batería baja de forma constante y lineal mientras el motor siga consumiendo su corriente estabilizada.

Ambient air no es aquí un espectador pasivo: recibe calor real de *las dos* relaciones de conducción a la vez y no tiene ningún camino de salida propio, así que su temperatura también sube (→ 368 K en esos mismos 60 s en esa simulación de referencia), más deprisa que la de la propia batería, ya que acumula contribuciones de dos fuentes a la vez.

## Simplificaciones

La tensión de la batería se mantiene fija sea cual sea el estado de carga (una batería real cae a medida que se descarga), y el coeficiente de descarga es un escalado lineal plano en lugar de la curva de capacidad no lineal de una celda real. Las resistencias del bobinado e interna de Resistive heating son valores simplificados e ilustrativos, no derivados de un modelo físico común ni de la hoja de datos de un componente real.

La temperatura de Ambient air es una ilustración más clara de una simplificación que ya existe en las relaciones bidireccionales al estilo de Thermal Equilibrium: cada relación Conduction trata el lado *lejano* como si compartiera *su propio* parámetro de capacidad térmica, ya que la ecuación solo lleva uno de esos valores. Con una sola relación entrante es una aproximación modesta; aquí, con dos relaciones entrantes que usan capacidades distintas (50 J/K de la carcasa, 100 J/K de la batería), Ambient air no tiene en absoluto una masa térmica efectiva coherente: en realidad son dos aproximaciones separadas que llegan al mismo estado y se suman. Un verdadero contorno infinito, o un nodo que de verdad reciba varios caminos de calor con una contabilidad dimensionalmente coherente, necesitaría una capacidad que pertenezca al propio nodo receptor y no a cada relación: una mejora real del modelado, más allá de lo que puede expresar una relación bidireccional con parámetro compartido, y no algo que deba disimularse aquí.
