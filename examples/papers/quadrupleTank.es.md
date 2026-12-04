<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Descripción general

Cuatro depósitos de agua y dos bombas: una instalación de laboratorio construida por Karl Henrik Johansson (2000) para enseñar control multivariable. Cada bomba llena directamente un depósito inferior y, a través de su válvula, el depósito superior del otro lado, que se vacía en el otro depósito inferior. Dos controladores PI mantienen los dos niveles inferiores. Con las válvulas en una posición, la instalación es fácil de controlar; con ellas en la otra, la misma instalación tiene un cero en el semiplano derecho: si se aumenta una bomba, el nivel que alimenta primero sube y luego baja, y un controlador ajustado para la posición fácil se da por vencido.

## Estructura del modelo

- **Tank 1, Tank 2 (inferiores), Tank 3, Tank 4 (superiores):** un nodo por depósito, cada uno con un estado, su nivel $h$ en cm. Cada uno se vacía por el orificio de su fondo.
- **Pump 1, Pump 2:** un nodo por bomba con su controlador PI. Cada uno guarda dos estados: el nivel que lee su controlador ($m$, a través de un sensor de nivel con un retardo de 1 s) y la integral de su error (`integral`).
- **Ocho relaciones:** cada bomba hacia su depósito inferior (la parte $\gamma$ de su caudal que da la válvula) y hacia el depósito superior del otro lado (el resto, $1-\gamma$); Tank 3 vaciándose en Tank 1 y Tank 4 en Tank 2; y cada sensor de nivel, Tank 1 → Pump 1 y Tank 2 → Pump 2.
- **Parámetros compartidos:** todas las constantes en un solo lugar de la tabla de Parámetros. Las dos válvulas, las tensiones manuales de las dos bombas, las dos consignas y los interruptores de activación de los dos controladores son **En vivo**, así que en la aplicación de escritorio pueden cambiarse mientras avanza la simulación. La consigna de Tank 1 sube 2 cm a los 100 s. A los 300 s las dos válvulas pasan de 0,70 y 0,60 a 0,43 y 0,34, también según una programación; quite las programaciones de las válvulas en la tabla de Parámetros para mantener la instalación en P−, o para ponerla en P+ desde el principio.
- **Configuración de la simulación «2000 seconds»:** Adaptativo (Dormand–Prince) con una tolerancia relativa de 1e-8 y una muestra cada segundo. Simúlelo durante 2000 s. Las unidades son cm, s y V, como en el artículo.

## Ecuaciones

### Las ecuaciones de balance

Las ecuaciones de la instalación, tal como las escribe Johansson (2000, ec. 1), con $q_i = a_i\sqrt{2 g h_i}$ el caudal de salida del depósito $i$ y $v_1$, $v_2$ las tensiones de las bombas:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

La tensión de cada bomba es su valor manual más un controlador PI sobre el nivel de su depósito inferior, medido en voltios por un sensor de ganancia $k_c$:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Linealizada en torno a un punto de funcionamiento, los dos ceros finitos de la matriz de transferencia de la instalación son las raíces de

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

con $T_i = (A_i/a_i)\sqrt{2h_i/g}$. Uno de ellos está en el semiplano derecho, y la instalación es de fase no mínima, cuando $\gamma_1 + \gamma_2 < 1$ (sección III del artículo).

### Como contribuciones de relaciones y términos fuente

- El propio término fuente de cada depósito da $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pump $i$ → su depósito inferior da $\gamma_i k_i v_i / A$, y → el depósito superior del otro lado $(1-\gamma_i) k_i v_i / A$, con $v_i$ calculada a partir de los propios estados de la bomba como arriba.
- Tank 3 → Tank 1 y Tank 4 → Tank 2 dan $a\sqrt{2 g \max(h, 0)}/A$ del depósito de arriba al depósito de abajo.
- Cada sensor da $(h - m)/\tau_s$ al nivel medido de su bomba, y el propio término fuente de cada bomba integra $r - m$ mientras su controlador está activado.

**Parámetros**: áreas de los depósitos (`area1` a `area4`) 28, 32, 28 y 32 cm²; áreas de salida (`a1` a `a4`) 0,071, 0,057, 0,071 y 0,057 cm²; `g` 981 cm/s²; ganancia del sensor `kc` 0,5 V/cm, retardo del sensor `tauS` 1 s. En el punto de funcionamiento de fase mínima P−: ganancias de las bombas `k1`, `k2` 3,33 y 3,35 cm³/(V s), válvulas `gamma1`, `gamma2` 0,70 y 0,60, tensiones de las bombas `v1`, `v2` 3,00 V, controladores `kp1` 3,0 con `ti1` 30 s y `kp2` 2,7 con `ti2` 40 s. En el punto de fase no mínima P+, los ajustes del artículo son `k1`, `k2` 3,14 y 3,29, `gamma1`, `gamma2` 0,43 y 0,34, `v1`, `v2` 3,15 V, y `kp1` 1,5 con `ti1` 110 s y `kp2` −0,12 con `ti2` 220 s.

## Comportamiento esperado

El ejemplo empieza en P− con los dos controladores activados: con 3,00 V en las dos bombas, los niveles reposan en 12,26, 12,78, 1,63 y 1,41 cm (el punto de funcionamiento del artículo: 12,4, 12,7, 1,8 y 1,4 cm). A los 100 s, la consigna de Tank 1 sube 2 cm, 1 V en el sensor. Tank 1 la sigue con una pequeña sobreoscilación, con un pico de 7,19 V, y los dos niveles quedan a menos de 0,05 V de sus consignas 46 s después del escalón y a menos de 0,02 V a los 70 s; Tank 2 se mueve como mucho 0,15 cm. La bomba 1 salta de 3,00 a 6,00 V y se asienta en 3,52 V, y la bomba 2 baja a 2,74 V. La figura 10 del artículo muestra el mismo escalón en su propia simulación de la instalación: Tank 2 sube unos 0,08 V y vuelve, la bomba 1 pasa de 3 a 6 V y vuelve a unos 3,5 V, y la bomba 2 baja a unos 2,7 V.

En P+, con los ajustes P+ del artículo, el mismo escalón tarda unos 2400 s en asentarse a menos de 0,05 V, y Tank 2 oscila 3 cm por el camino. Son 1,50 V en el sensor, con el máximo 265 s después del escalón; la bomba 1 salta de 3,15 a 4,65 V y baja despacio hasta 2,75 V, y la bomba 2 sube a 3,79 V. La figura 11 del artículo muestra Tank 2 subiendo unos 1,5 V y tardando la mayor parte de los 4000 s representados en volver, la bomba 1 de unos 3,1 a 4,5 V y bajando a unos 2,65 V, y la bomba 2 subiendo a unos 3,8 V; el artículo dice que el tiempo de asentamiento es unas diez veces el de P−. Sin los controladores, en P+, subir la bomba 1 en 0,5 V y bajar la bomba 2 en 0,5 V hace que Tank 1 suba 0,27 cm en los primeros 27 s, luego baje por debajo de donde empezó a los 70 s y se asiente 0,90 cm más abajo: el cero en el semiplano derecho en $s = +0.013$ s⁻¹. En P−, el mismo cambio sube Tank 1 de forma constante en 1,13 cm.

A los 300 s las programaciones ponen Valve 1 en 0,43 y Valve 2 en 0,34 mientras funcionan los controladores de P−, y estos se dan por vencidos: unos tres minutos después, la bomba 2 está en 0 V y se queda ahí, Tank 3 está vacío, y Tank 2, alimentado a través de Tank 4 por la bomba 1, sube por encima de 20 cm y se asienta en 38,9 cm, mientras Tank 1 mantiene su consigna. Con los controladores puestos en los ajustes P+ del artículo en el mismo momento, los dos niveles se mantienen, con Tank 2 oscilando 3,9 cm, y se asientan a menos de 0,05 V tras unos 2500 s. Linealizado en los niveles del artículo, las constantes de tiempo del modelo son 62,7, 90,3, 23,9 y 30,0 s en P− y 63,2, 91,4, 39,0 y 56,1 s en P+ (el artículo: 62, 90, 23, 30 y 63, 91, 39, 56 s), sus ganancias estáticas 2,6, 1,5, 1,4 y 2,8 en P− y 1,5, 2,5, 2,6 y 1,6 en P+ (el artículo: 2,6, 1,5, 1,4, 2,8 y 1,5, 2,5, 2,5, 1,6), sus ceros −0,058 y −0,017 s⁻¹ en P− y −0,056 y +0,013 s⁻¹ en P+ (el artículo: −0,060, −0,018 y −0,057, 0,013) y su ganancia relativa 1,40 en P− y −0,64 en P+ (el artículo: 1,40 y −0,64).

## Simplificaciones

- Las constantes son las de la propia instalación del artículo. Los niveles en los que reposa el modelo, calculados a partir de ellas, difieren de los puntos de funcionamiento del artículo hasta en 0,17 cm.
- Una bomba no puede funcionar al revés y un depósito no puede contener menos que nada, pero nada impide que un depósito se llene de más: los depósitos del artículo miden 20 cm de alto, así que rebosarían mucho antes de 38,9 cm.
- Los controladores no tienen protección contra la saturación del integrador (windup), así que uno saturado sigue acumulando su integral.
- El retardo de 1 s de los sensores de nivel es nuestro; el artículo no da ninguno.
- Las figuras 10 y 11 del artículo se leen a ojo, con una precisión de unos 0,05 V; el modelo se compara con la propia simulación del artículo en ellas (a trazos), no con su modelo lineal identificado ni con la instalación medida.

## Fuentes

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: la instalación, su modelo, sus constantes y puntos de operación, sus constantes de tiempo, matrices de transferencia, ceros y ganancias relativas, sus controladores PI y sus respuestas al escalón.
