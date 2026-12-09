<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Descripción general

Diez luciérnagas, cada una destellando a su propio ritmo, y nadie que las guíe: cada vez que una destella, todas las demás se acercan un paso a destellar, y la que es empujada hasta su umbral se une a la que destelló y destella con ella desde entonces. Renato Mirollo y Steven Strogatz (1990) demostraron que tales osciladores, idénticos y cada uno acoplado a todos los demás, acaban destellando al unísono desde casi cualquier forma en que empiecen, como hacen las luciérnagas del sudeste asiático y las células marcapasos del corazón. La simulación arranca las diez en puntos dispersos de su ciclo; se forman grupos, se fusionan y, desde 1,71 s, dos periodos y medio después, las diez destellan juntas.

## Estructura del modelo

- **Diez luciérnagas, un nodo cada una:** cada una tiene un estado, su excitación $x$, que sube hacia un umbral de 1 según la ecuación 1.1 del artículo, el modelo de Peskin de una célula marcapasos. Sus valores iniciales se sortearon entre 0 y 1 y se ordenaron, de 0,114032 para Firefly 1 a 0,875288 para Firefly 10, como hizo la simulación del artículo.
- **Su destello, un reinicio propio:** cuando $x$ es 1 o más, $x^{+} = 0$. El ↯ junto a cada nombre en el lienzo lo enumera.
- **Pulsos, una relación entre cada par:** 45 relaciones, cada una con dos reinicios, uno por cada extremo. Cuando la $x$ de cualquiera de las dos luciérnagas sube a través de 1, la $x$ de la otra salta hacia arriba en $\varepsilon$, salvo que también esté destellando en ese instante. Los pulsos de luciérnagas que destellan juntas se suman. Una a la que un pulso lleva a 1 o más es absorbida: su propio reinicio la lleva a 0 con las que destellaron, y no envía pulso, porque saltó a 1 y no subió a través de él. Cada uno lee los valores justo antes del instante. En el lienzo las relaciones dibujan el grafo completo, cada etiqueta marcada con ↯.
- **Parámetros compartidos:** **Drive** $S_0$ = 2 y **Leak** $\gamma$ = 1, los valores de la figura 5 del artículo, usados por cada luciérnaga, y **Pulse strength** $\varepsilon$ = 0,1, usado por cada relación. La intensidad del pulso es **Live**: en la aplicación de escritorio puede cambiarse durante la simulación, entre 0 y 1.
- **Configuración de simulación «Fifteen periods»:** Adaptive con una tolerancia relativa de 1e-10, un paso global de 0,01 s y una muestra en cada uno, durante 10,4 s, quince periodos propios de una luciérnaga. Cada destello se localiza dentro de su paso y sus reinicios se aplican en ese instante.

## Ecuaciones

### Entre destellos

La excitación de cada luciérnaga sube como se carga un condensador a través de una fuga:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Desde 0 sigue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, subiendo rápido al principio y luego más despacio: creciente y cóncava, lo único que la demostración del artículo le exige. Llega a 1 tras $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, que aquí es $\ln 2$ = 0,6931 s, el periodo de una luciérnaga sola. El artículo escribe la misma curva frente a la fase $\phi = t/T$ como $x = f(\phi)$.

### Un destello

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

el primero, el reinicio propio de una luciérnaga; el segundo, el de cada relación, escrito una vez para cada sentido. $x_A \nearrow 1$ se lee «$x_A$ sube a través de 1»: es verdadero en el instante en que el flujo lleva $x_A$ hacia arriba a través de 1, y nunca cuando un reinicio la hace saltar allí. Cada pulso suma $\varepsilon$ (su reinicio está en **suma**, y la tarjeta de una luciérnaga reúne los nueve en un solo chip, «+ε de 9 relaciones»), así que un grupo de $k$ luciérnagas que destellan juntas eleva cada una de las demás en $k\varepsilon$, como hacían las simulaciones del artículo (p. 1654). La condición $x_B < 1$, leída justo antes del instante, deja fuera a una luciérnaga que destella en el mismo instante: va a 0 con las demás y sus pulsos no la elevan, de modo que un grupo que destella junto sigue junto. Juntos son la regla 1.2 del artículo, $x_j^{+} = \min(1, x_j + \varepsilon)$, con su absorción: una luciérnaga llevada al umbral «was not allowed to fire until the next time it reached threshold» (p. 1654), y desde entonces las dos «act as one» (p. 1653). Una luciérnaga a la que los pulsos llevan a 1 o más tiene $x \ge 1$ después de ellos, así que en la siguiente ronda del mismo instante su propio reinicio la lleva a 0, con el grupo; saltó a 1, así que sus pulsos no actúan. Desde entonces tiene el estado del grupo, bit a bit, y destella con él en cada instante posterior.

**Estado**: $x$ (`x`), excitación, de 0 a 1.

**Parámetros**: $S_0$ (`drive`), $\gamma$ (`leak`) y $\varepsilon$ (`epsilon`), los tres compartidos.

## Comportamiento esperado

La excitación de cada luciérnaga, en la pestaña Resultados de su tarjeta, es un diente de sierra, y las luciérnagas se fusionan en grupos: diez grupos pasan a nueve en 0,118 s, ocho en 0,143 s, siete en 0,210 s y cinco en 0,256 s, donde un destello absorbe dos a la vez. Desde ahí el destello de cada grupo eleva a los demás en $\varepsilon$ por cada uno de sus miembros, así que los grupos mayores atraen pronto al resto: cinco pasan a cuatro en 0,554 s, tres en 0,616 s, dos en 1,066 s, y en 1,705 s, 2,46 periodos después del comienzo, un destello absorbe el último grupo y las diez destellan juntas el resto de la simulación.

Los grupos repartidos por igual en el ciclo son el estado repulsor del artículo: para pulsos débiles, su punto fijo tiene los osciladores espaciados por igual en fase (p. 1658), y un inicio cercano se aleja de él, despacio al principio.

Konjugate dice en el resumen de la simulación: «2 impulsos sumados a la vez a Firefly 1 · Excitation en 0,554436 s; en total se sumaron impulsos juntos 23 veces.» Desde entonces los pulsos de los miembros de un grupo llegan a cada otra luciérnaga en un mismo instante y se suman, como los sumaban las propias simulaciones del artículo (p. 1654).

Dos luciérnagas, la sección 2 del artículo, a partir de simulaciones de Konjugate del mismo modelo con dos nodos:

- Observe el par justo después de que destelle A y lea la fase $\phi$ de B: la siguiente observación da la aplicación de retorno $R(\phi)$. Los valores de Konjugate coinciden con la fórmula del artículo, $R = h(h(\phi))$ con $h(\phi) = g(\varepsilon + f(1 - \phi))$, hasta 4e-14 en cada fase.
- Con $\varepsilon$ = 0,1, $R$ tiene un punto fijo, $\phi^*$ = 0,550996, y su pendiente allí es 1,151876: mayor que 1, así que repele, como dice la proposición 2.2 del artículo. Arrancado a una millonésima de $\phi^*$, el par se sincroniza tras 92 destellos de A.
- Con la familia de curvas 2.15 del artículo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ en lugar de la ecuación anterior, $R$ es una recta de pendiente $\lambda^2 = e^{2 b \varepsilon}$ (ecuación 2.13), y su punto fijo es la ecuación 2.17. Para b = 1, 3 y 10 con $\varepsilon$ de 0,02 a 0,9, las simulaciones de Konjugate dan el punto fijo hasta 4e-13, la figura 4 del artículo, y la pendiente hasta 2e-11 donde es menor que 1000; con b = 10 y los pulsos más fuertes la pendiente llega a 7e7 y, medida desde dos inicios cercanos, conserva solo tres cifras.
- El número de destellos hasta sincronizarse desde 0,001 del punto fijo, multiplicado por $\varepsilon b$, se mantiene entre 3,0 y 3,3 en estas simulaciones: el tiempo hasta sincronizarse es inversamente proporcional a $\varepsilon b$, la ecuación 2.16 del artículo.

Muchas luciérnagas: desde 20 inicios aleatorios para cada caso de 2, 5, 10, 20 y 30 luciérnagas e intensidades de pulso de 0,1, 0,2 y 0,3, cada una de las 300 simulaciones de Konjugate se sincroniza. Pulsos más fuertes las sincronizan antes y, como los pulsos de un grupo se suman, también más luciérnagas: con 0,1 la mediana es de 6,75 periodos para dos luciérnagas, 2,08 para diez y 0,97 para treinta.

La figura 5 del artículo es una simulación de 100 osciladores con $S_0$ = 2, $\gamma$ = 1 y $\varepsilon$ = 0,3, «synchronised by 9 periods». Simulaciones de Konjugate de esa configuración, 100 luciérnagas y 4950 relaciones, con pulsos que se suman: con $\varepsilon$ = 0,3 para cada luciérnaga, como dice el pie de figura, los diez inicios aleatorios se sincronizan dentro del primer periodo, tras entre 0,12 y 0,17 de periodo, porque el primer destello absorbe a toda luciérnaga a menos de 0,3 del umbral y un grupo de cuatro ya envía 1,2, suficiente para absorber a todas las demás. Con 0,003 para cada una, 0,3 repartido entre las cien, se van juntando como en la figura, con grupos que se fusionan a lo largo de varios periodos: tras el primer periodo quedan de 60 a 72 grupos y tras el tercero de 30 a 42, y nueve de los diez inicios aleatorios se sincronizan tras 9,3 a 11,5 periodos, el décimo tras 19,7; la mediana es de 10,4 periodos, frente a los 9 de la figura.

## Simplificaciones

- Las luciérnagas son idénticas y cada una ve a todas las demás, como en el artículo. Con ritmos distintos o viendo solo a algunos vecinos, la sincronización no está garantizada.
- Un pulso es instantáneo: no hay retardo entre el destello de una luciérnaga y la respuesta de las demás, ni tiempo tras un destello en que una luciérnaga ignore a las demás.
- Una luciérnaga absorbida por un pulso no destella en ese instante, la convención del artículo. Escrito con un nivel, $x_A > 1$, en lugar del cruce $x_A \nearrow 1$, una luciérnaga absorbida pulsaría en la siguiente ronda del mismo instante, empujando al grupo que acaba de destellar y volver a 0, y las dos saldrían de ese instante separadas. Sin la condición $x_B < 1$, los miembros de un grupo que destella junto se elevarían unos a otros justo después de ir a 0, mientras una luciérnaga que absorben se queda en 0, así que sería absorbida de nuevo en cada destello y nunca se uniría a ellas. Las diez luciérnagas no se sincronizan entonces: escritas con niveles siguen siendo seis grupos tras 30 periodos, y sin la condición dos grupos tras 15.
- $x$ no tiene unidad, y el tiempo está en segundos con un periodo de $\ln 2$ s, como en la figura 5 del artículo.

## Fuentes

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: el modelo y su acoplamiento por pulsos, la absorción, la aplicación de retorno de dos osciladores y su punto fijo, la familia de curvas resoluble y la demostración de que casi todo inicio acaba en sincronización.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: el modelo de integración y disparo del marcapasos del corazón en el que se basa el artículo, ecuación 1.1.
