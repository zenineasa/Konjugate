<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Hydraulics

## Descripción general

Un gemelo digital transitorio de una línea de aspiración de bomba que modela la NPSHa (altura neta positiva de aspiración disponible) y el margen frente a la cavitación de una bomba dosificadora real de volumen controlado según API 675. En lugar de calcular la NPSHa con una fórmula estática, este modelo simula la hidráulica transitoria real (inercia del fluido, fricción en la tubería y una demanda de aspiración de la bomba realmente pulsante) y deja que el margen frente a la cavitación surja de dejar funcionar el sistema, igual que tendría que hacerlo una validación experimental real. El caudal de aspiración pulsante de una bomba alternativa suele aproximarse con un término de corrección empírico; aquí esa pulsación es real, calculada directamente a partir del tiempo simulado, no aproximada.

## Estructura del modelo

La presión y el caudal se modelan mediante la analogía hidráulico-eléctrica habitual (presión↔tensión, caudal↔corriente, fricción en la tubería↔resistencia no lineal, inercia del fluido↔inductancia, compresibilidad↔capacidad), el mismo enfoque de parámetros concentrados que este motor ya usa para los dominios térmico y eléctrico, aplicado aquí a uno nuevo.

- **Tank**: un estado `pressure` que representa la presión absoluta en la superficie del líquido del tanque, con una capacidad deliberadamente enorme para que actúe como una condición de contorno casi fija: un depósito grande apenas cambia en los pocos segundos que tarda este modelo en asentarse.
- **Suction Line 1 / 2 / 3**: cada una un estado `flowRate`, uno por tramo de tubería (salida del tanque hasta la primera reducción, tramo común de aspiración, ramal individual de la bomba). Se rigen por la cantidad de movimiento con inertancia del fluido (literalmente la segunda ley de Newton para la columna de fluido) más un término fuente autorreferente de fricción.
- **Suction Manifold Junction / Branch Junction**: cada una un estado `pressure` en el límite de un tramo, regido por la capacidad (el desequilibrio neto de caudal la carga o la descarga). Branch Junction está en la única transición real de diámetro de este modelo (de 2" a 1/2"), por lo que solo ella (y no Suction Manifold Junction, cuyos tramos vecinos tienen el mismo tamaño nominal) usa la forma de reducción concéntrica.
- **Pump**: el estado de presión del lado de aspiración, más tres estados adicionales solo para obtener un resultado legible: `npshHead` (un seguidor rápido de primer orden del margen NPSH real), `pressureAveraged` (un seguidor lento que filtra la propia pulsación de la bomba) y `npshDesign` (`npshHead` menos un margen de seguridad de diseño ajustable, 1 m por defecto, una convención de margen de diseño habitual para este tipo de comprobación de dimensionado). Los tres se asientan en la misma respuesta estacionaria que `pressure`, solo que sin el rizado, así que el margen asentado (con o sin margen de seguridad) se lee directamente en el gráfico. `npshDesign` es solo una lectura para la fase de comparación: el margen de seguridad que resta es una decisión de criterio, no una pérdida física, así que deliberadamente nunca se conecta a las ecuaciones de cantidad de movimiento ni de capacidad de arriba; no puede realimentar ni cambiar la hidráulica simulada real.

Solo se modela un ramal de aspiración representativo (una simplificación del peor caso: el ramal con menos margen), no el segundo ramal de bomba en paralelo que también tendría un skid real de varios cabezales.

## Ecuaciones

### Inertancia del fluido (por línea de aspiración)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

Los dos términos de presión llegan como relaciones corrientes desde los nodos vecinos de unión o tanque (aditivas, como cualquier otro acoplamiento de este motor). $\Delta P_{friction}(Q)$ es un término fuente autorreferente que usa la ecuación de Darcy-Weisbach con una aproximación explícita de Colebrook para el factor de fricción (válida directamente, sin iterar hasta la convergencia como necesitaría la ecuación implícita de Colebrook-White). El término fuente de Suction Line 1 lleva además la ganancia de altura estática (de la superficie del tanque a la cota de la bomba), aplicada una sola vez en lugar de localizarla en un tramo concreto.

Se añade una pequeña cantidad de amortiguamiento lineal adicional encima de la fricción cuadrática real de arriba: la fricción real es, por sí sola, demasiado débil para contrarrestar la inestabilidad inherente de Euler explícito en la resonancia de este tramo, que de otro modo está poco amortiguada (un modo puramente oscilatorio nunca es estable con Euler explícito, para ningún paso de tiempo). Se dimensiona en relación con la resistencia de amortiguamiento crítico de cada tramo.

### Capacidad (por unión, tanque y el propio estado de aspiración de la bomba)

$$\frac{dP}{dt}=\frac{Q_{in}-Q_{out}}{C}$$

Aquí $C$ es una compliancia artificial y ajustable, no el módulo de compresibilidad real (casi incompresible) del líquido, que sería numéricamente brutal para un integrador explícito. Es el método de compresibilidad artificial de Chorin: una técnica consolidada para convertir un problema incompresible, de otro modo rígido, en uno pseudotransitorio numéricamente tratable.

### Extracción de la bomba (término fuente programable en Python, nodo Pump)

$$Q_{pump}(t)=\mathrm{ramp}(t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

El único lugar de este modelo que lee directamente el tiempo simulado, mediante un proveedor programable (`context.simulation_time`) en lugar de una ecuación: una demanda de aspiración realmente pulsante, un pulso por vuelta del eje ($f=$ rpm de la bomba / 60), en lugar de un término de corrección estático. La forma de onda es una senoide rectificada de media onda, no un rizado suave: un émbolo símplex de simple efecto solo aspira durante la mitad de su carrera y no aporta nada el resto del ciclo, con un pico de $\pi\times$ el caudal medio en lugar de oscilar suavemente en torno a él, en coherencia con el factor de altura de aceleración $2/\pi$ habitual para bombas símplex en el dimensionado al estilo API 675. `ramp(t)` sube la demanda de forma suave durante el primer segundo en lugar de pasar de golpe a la extracción completa, igual que una bomba real no alcanza su velocidad al instante.

### Estados y parámetros

La inertancia, los coeficientes del factor de fricción y la longitud equivalente de cada tramo de tubería proceden de datos reales de geometría de tubería y accesorios (diámetro interior, rugosidad, viscosidad, densidad y una suma de Le/D por tramo que cubre codos, tes, válvulas y reducciones), convertidos al SI.

## Comportamiento esperado

Partiendo del reposo (todos los caudales en cero, todas las presiones en el valor de reposo del propio tanque), el caudal de aspiración aumenta durante aproximadamente los primeros 1-2 segundos mientras la inercia del fluido acelera, y luego se asienta en un patrón pulsante estable sobre una media convergida. En una simulación de referencia hasta 20 s (`globalTimeStep` 0,01 s, 120 subpasos por nodo: la dinámica rápida de presión y caudal de este sistema necesita una resolución mucho más fina que el valor predeterminado habitual de los ejemplos térmicos), muestreada en la ventana ya asentada (16-20 s):

| Magnitud | Rango | Media |
| --- | ---: | ---: |
| `npshHead` (m) | 3,58 – 3,95 | 3,76 |
| `npshDesign` (m, con margen de seguridad de 1 m) | 2,61 – 2,93 | 2,76 |

`pressure` en el nodo Pump pulsa visiblemente a la propia frecuencia del eje de la bomba, de unos 1,65 Hz, una vez desarrollado el caudal, y `pressureAveraged` y `npshHead` se asientan en valores estables en unos 10-15 s.

**Sobre el propio ajuste numérico del modelo**: los términos de estabilización numérica de este modelo (la nota de amortiguamiento en Inertancia del fluido y la capacidad artificial en Capacidad) se investigaron directamente en lugar de dejarse sin examinar:

- Cambiar la forma de onda de la bomba de un rizado suave a la senoide rectificada de media onda, físicamente correcta (arriba), multiplicó la amplitud de la pulsación por unas 3 veces, pero dejó el margen *medio* prácticamente igual.
- Estimar a mano la contribución propia del amortiguamiento lineal añadido a los caudales de funcionamiento la sitúa en torno a 2 m de pérdida de carga, casi 10 veces la fricción real de Darcy-Weisbach (0,159 m en total). La mayor parte de la pérdida de carga de este modelo más allá de la fricción real es sobrecoste de estabilización numérica, no física.
- Se probó directamente a reducir ese amortiguamiento a la mitad: el margen medio asentado *subió* (a ~4,5 m) en lugar de bajar, lo que confirma que el término de amortiguamiento de verdad reduce el margen, en lugar de ocultar una respuesta distinta por debajo.
- Se intentó reducir la capacidad artificial (lo que dejaría que la presión respondiera con más fuerza a los desequilibrios de caudal, una palanca físicamente más directa), pero se topó con un límite práctico: una capacidad lo bastante pequeña para cambiar la respuesta de forma significativa necesita proporcionalmente más subpasos para seguir siendo numéricamente estable, y cada subpaso hace un viaje de ida y vuelta al proceso del proveedor de Python; una reducción de 10 veces la capacidad con subpasos suficientes para seguir siendo estable hizo que una simulación de prueba de 3 s tardase más de un minuto, lo que hace impracticable seguir ajustando.

Reducir más esa diferencia numérica requeriría un proveedor de extracción de la bomba en C++ (en lugar de Python) que hiciera práctica una resolución numérica más fina, o un esquema de integración fundamentalmente distinto; ambas cosas quedan fuera del alcance de este ejemplo y se señalan como una limitación real en lugar de disimularse.

## Simplificaciones

Solo se modela un ramal de aspiración (una simplificación del peor caso), no los ramales de bomba en paralelo adicionales de un skid real de varios cabezales. Cada valor de capacidad es una elección artificial de estabilidad numérica (el método de Chorin), ajustada para obtener un tiempo de asentamiento limpio y fácil de observar en lugar de derivarse de la compliancia real del fluido y la tubería; y, según la investigación de arriba, ajustada a una resolución más gruesa de la que haría falta para separar por completo el amortiguamiento numérico de la física inercial real. El término de amortiguamiento lineal añadido existe para que el integrador explícito se comporte bien encima de la fricción de Darcy-Weisbach real (y mucho más débil), y se confirmó (no solo se supuso) que es la fuente dominante de la pérdida de carga de este modelo más allá de la fricción real; deliberadamente no se presenta como un efecto físico, y la guía de arriba indica su tamaño estimado en lugar de ocultarlo.
