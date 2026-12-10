<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Descripción general

Dos piernas rectas unidas por una bisagra en la cadera, con toda la masa en la cadera y una pizca de masa en cada pie, bajan una pendiente sin motor y sin control: el modelo de marcha más simple de Garcia, Chatterjee, Ruina y Coleman (1998). La gravedad balancea la pierna libre hacia delante, y cada apoyo del talón intercambia las piernas y quita algo de velocidad. En una pendiente suave, el caminante encuentra un paso regular. Más empinada, cojea, luego cae en un ritmo de cuatro pasos, luego se tambalea sin repetirse nunca, y más empinada aún se cae. La simulación hace que el caminante empiece tambaleándose en una pendiente de 0,0189 rad y suaviza la pendiente hasta 0,009 rad, de modo que pasa por cada uno de esos andares por turno.

## Estructura del modelo

- **Walker:** un nodo con cinco estados de tasa: el ángulo de la pierna de apoyo respecto a la normal a la pendiente, el ángulo entre las piernas, sus dos tasas y el ángulo de paso, que registra el ángulo de apoyo justo después de cada apoyo del talón.
- **Sus partes propias:** la pierna de apoyo es un péndulo invertido, y la pierna libre un péndulo que cuelga de la cadera en movimiento (las ecuaciones 1 y 2 del artículo).
- **Apoyo del talón, cinco reinicios:** uno bajo cada estado, todos con una sola condición: el pie libre baja hasta la pendiente mientras la pierna de apoyo ha pasado la vertical. Cuatro intercambian las piernas y fijan las tasas justo después del apoyo a partir de las tasas justo antes (ecuación 4); el quinto registra el ángulo de paso.
- **Parámetro compartido Slope:** la pendiente $\gamma$, el único parámetro del modelo. Lleva un calendario: 0,0189 rad durante las primeras 20 unidades de tiempo, bajando en línea recta hasta 0,009 rad en 900 y con ese valor hasta el final. También es **Live**: en la aplicación de escritorio, un valor fijado a mano durante la simulación sustituye al calendario.
- **Configuración de simulación «Easing slope»:** Adaptive con una tolerancia relativa de 1e-8, un paso global de 0,1 y una muestra en cada uno, durante 1000 unidades de tiempo, unos 256 pasos.

## Ecuaciones

### Entre apoyos del talón

Con la masa del pie tendiendo a cero y el tiempo en unidades de $\sqrt{l/g}$ (0,32 s para una pierna de 1 m), el ángulo de apoyo $\theta$ y el ángulo entre las piernas $\phi$ siguen

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

las ecuaciones 1 y 2 del artículo, la segunda despejada para $\ddot{\phi}$. En el nodo son cuatro partes de primer orden: $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ y $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### En el apoyo del talón

El pie libre toca la pendiente cuando $\phi - 2\theta = 0$ (ecuación 3). El apoyo del talón es ese momento, con el pie bajando y la pierna de apoyo pasada la vertical:

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

cada lado derecho lee los valores justo antes del apoyo, como hacen los reinicios de Konjugate. La antigua pierna libre pasa a ser la de apoyo, así que el nuevo ángulo de apoyo es el anterior con el signo cambiado, y las tasas saltan por la conservación del momento angular durante el choque (ecuación 4). En la pestaña Ecuaciones del nodo, cada uno es la línea marcada con ↯ bajo su estado.

El artículo deja que la pierna libre, recta, atraviese la pendiente a mitad del paso, donde rozaría, y solo pide que la pierna de apoyo haya pasado «suficientemente la vertical». Aquí lo hace el sentido: donde el pie atraviesa la pendiente, $\phi - 2\theta$ baja a través de 0, y solo sube a través de 0 en un apoyo del talón.

**Estados**:

- $\theta$ (`theta`), ángulo de apoyo, rad: el ángulo de la pierna de apoyo respecto a la normal a la pendiente, positivo justo después de un apoyo del talón, mientras la cadera sigue detrás del pie de apoyo, y negativo una vez que la cadera ha pasado por encima de él
- $\omega$ (`omega`), tasa de apoyo, rad por unidad de tiempo
- $\phi$ (`phi`), ángulo de las piernas, rad: el ángulo entre la pierna de apoyo y la pierna libre
- $\nu$ (`nu`), tasa de las piernas, rad por unidad de tiempo
- $s$ (`s`), ángulo de paso, rad: el ángulo de apoyo justo después del último apoyo del talón, el valor que representan las figuras 3, 6 y 7 del artículo

**Parámetro**: $\gamma$ (`gamma`), la pendiente, rad, compartida por ambas ecuaciones, con calendario y en vivo.

El caminante empieza justo después de un apoyo del talón, en $\theta$ = 0,2433, $\omega$ = −0,2387, $\phi = 2\theta$ y $\nu = \omega\,(1 - \cos 2\theta)$, un estado que una simulación de Konjugate alcanzó tras 300 pasos en una pendiente de 0,0189.

## Comportamiento esperado

Represente el ángulo de paso y la simulación es la figura 6 del artículo, leída de derecha a izquierda. Hasta una pendiente de unos 0,0184 el ángulo de paso nunca se repite: el caminante se tambalea, cada paso entre 0,239 y 0,265 rad. De unos 0,0183 a 0,0174 se repite cada cuatro pasos, luego cada dos, una cojera, con pasos de unos 0,238 y 0,255 en 0,0171, que se acercan a medida que la pendiente se suaviza, hasta que por debajo de unos 0,0142 todos los pasos son iguales. Durante las últimas 100 unidades de tiempo la pendiente es 0,009 y cada ángulo de paso es 0,200311, el andar de periodo uno del artículo en esa pendiente (su figura 2), con un paso que dura 3,8825.

Suavizar la pendiente deja que cada andar se reduzca al más simple que tiene debajo en cuanto este se vuelve estable, así que el caminante sigue la cascada. La cojera se cierra un poco por debajo de 0,0151, donde debe, porque cerca de una duplicación un andar atrae solo débilmente y la pendiente sigue cambiando mientras se asienta. En una pendiente que en cambio se volviera más empinada, el caminante mantendría su paso regular mucho más allá de 0,0151: en ese andar toda perturbación se ha apagado hasta un error de redondeo, y tarda más de cien pasos en volver a crecer.

Encontrado por el método de Newton sobre la aplicación de un paso al siguiente, cada evaluación una simulación de Konjugate de un paso con una tolerancia relativa de 1e-12:

- En una pendiente de 0,009 el andar de periodo uno empieza en $\theta^*$ = 0,2003109005, $\omega^*$ = −0,1998324730, y sus valores propios son −0,1901 ± 0,5576i, dentro del círculo unidad con un módulo de 0,589: una perturbación se reduce a 0,59 veces ella misma en cada paso, así que el andar es estable. El andar de periodo corto en la misma pendiente, $\theta^*$ = 0,193937 con un paso de 3,0961, tiene un valor propio de 4,004 y es inestable.
- El ángulo de apoyo crece como la raíz cúbica de la pendiente: de una pendiente de 10⁻⁶ a 10⁻⁵, $\theta^*$ crece como $\gamma^{0.33330}$, y $\theta^*/\gamma^{1/3}$ tiende a 0,97094, frente al 0,970956 del artículo.
- El paso regular es estable en pendientes de hasta 0,015088, donde su valor propio pasa por −1 y se convierte en una cojera. El artículo da 0,0151.
- Los dos valores propios se juntan y se convierten en un par complejo en una pendiente de 0,0001455, donde la figura 4 del artículo los muestra separarse hacia 0,00014, y vuelven a ser reales a partir de 0,013801.

La cascada, encontrada del mismo modo, cada duplicación donde un valor propio del andar pasa por −1: la cojera se convierte en un ritmo de cuatro pasos en una pendiente de 0,017669, este en ocho pasos en 0,018160, dieciséis en 0,018265 y treinta y dos en 0,018287. Las distancias entre ellas se reducen 5,26, 4,69 y 4,66 veces de una a la siguiente, donde el artículo da 5,9, 5,2 y 4,6 y la constante de Feigenbaum, 4,669, es el límite, así que las duplicaciones se acumulan hacia 0,01829 y la marcha se vuelve caótica. Seguido pendiente arriba desde su marcha caótica, el caminante aún camina en 0,01909, cae en 0,01906 tras 152 pasos y cae en todas las pendientes desde 0,01912; el artículo no encontró marcha por encima de 0,019.

El crecimiento del modelo está marcado como intencionado, así que se abre como válido: su pierna de apoyo, un péndulo invertido, crece a un ritmo de 0,987 por segundo en $\theta$ hasta que cada apoyo del talón la frena, y «Problemas del modelo» lo muestra como una nota con el motivo, no como una advertencia.

Si empieza en un estado desde el que no puede caminar, el caminante se atasca: sus pasos se reducen a nada, y la simulación se detiene indicando que el reinicio de Stance angle se disparó más rápido de lo que podían localizarse sus instantes. La cuenca de atracción del caminante es pequeña, y el calendario de la pendiente es lo que lo mantiene caminando de un andar al siguiente: si lo guía a mano, mueva la pendiente unos 0,0002, con unos diez pasos de separación.

## Simplificaciones

- La masa del pie es cero ($\beta = 0$ en el artículo): la pierna libre no mueve la cadera, y la pierna de apoyo se mueve sola como un péndulo invertido.
- La pierna libre atraviesa la pendiente a mitad del paso, como permite el artículo: un caminante de piernas rectas, si no, rozaría con el pie.
- El apoyo del talón es instantáneo y plástico: el pie no resbala ni rebota, y el pie trasero deja el suelo enseguida.
- El tiempo está en unidades de $\sqrt{l/g}$ y las tasas en radianes por esa unidad, como en el artículo; los ejes de Konjugate llaman s a esa unidad de tiempo.

## Fuentes

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288: el modelo, sus ecuaciones de movimiento y el apoyo del talón, sus andares, su estabilidad y sus leyes de escala, y la duplicación de periodo hasta el caos.
