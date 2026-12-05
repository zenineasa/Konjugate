<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Descripción general

Diez luciérnagas, cada una destellando a su propio ritmo, y nadie que las guíe: cada vez que una destella, todas las demás se acercan un paso a destellar, y la que es empujada hasta su umbral se une a la que destelló y destella con ella desde entonces. Renato Mirollo y Steven Strogatz (1990) demostraron que tales osciladores, idénticos y cada uno acoplado a todos los demás, acaban destellando al unísono desde casi cualquier forma en que empiecen, como hacen las luciérnagas del sudeste asiático y las células marcapasos del corazón. La simulación arranca las diez en puntos dispersos de su ciclo; se forman grupos, se fusionan y, desde 6,24 s, nueve periodos después, las diez destellan juntas.

## Estructura del modelo

- **Diez luciérnagas, un nodo cada una:** cada una tiene un estado, su excitación $x$, que sube hacia un umbral de 1 según la ecuación 1.1 del artículo, el modelo de Peskin de una célula marcapasos. Sus valores iniciales se sortearon entre 0 y 1 y se ordenaron, de 0,114032 para Firefly 1 a 0,875288 para Firefly 10, como hizo la simulación del artículo.
- **Su destello, un reinicio propio:** cuando $x$ pasa de 1, $x^{+} = 0$. El ↯ junto a cada nombre en el lienzo lo enumera.
- **Pulsos, una relación entre cada par:** 45 relaciones, cada una con dos reinicios, uno por cada extremo. Cuando cualquiera de las dos luciérnagas destella, la $x$ de la otra salta $\varepsilon$ hacia arriba o, si eso la llevara a 1 o más, queda absorbida: pasa a 0 junto con la que destelló. Cada uno lee los valores justo antes del instante. En el lienzo, las relaciones dibujan el grafo completo, cada etiqueta marcada con ↯.
- **Parámetros compartidos:** **Drive** $S_0$ = 2 y **Leak** $\gamma$ = 1, los valores de la figura 5 del artículo, usados por cada luciérnaga, y **Pulse strength** $\varepsilon$ = 0,1, usado por cada relación. La intensidad del pulso es **Live**: en la aplicación de escritorio puede cambiarse durante la simulación, entre 0 y 1.
- **Configuración de simulación «Fifteen periods»:** Adaptive con una tolerancia relativa de 1e-10, un paso global de 0,01 s y una muestra en cada uno, durante 10,4 s, quince periodos propios de una luciérnaga. Cada destello se localiza dentro de su paso y sus reinicios se aplican en ese instante.

## Ecuaciones

### Entre destellos

La excitación de cada luciérnaga sube como se carga un condensador a través de una fuga:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Desde 0 sigue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, subiendo rápido al principio y luego más despacio: creciente y cóncava, lo único que la demostración del artículo le exige. Llega a 1 tras $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, que aquí es $\ln 2$ = 0,6931 s, el periodo de una luciérnaga sola. El artículo escribe la misma curva frente a la fase $\phi = t/T$ como $x = f(\phi)$.

### Un destello

$$\text{when } x > 1: \qquad x^{+} = 0$$

$$\text{when } x_A > 1: \qquad x_B^{+} = \begin{cases} x_B + \varepsilon & x_B + \varepsilon < 1 \\ 0 & \text{otherwise} \end{cases}$$

el primero el reinicio propio de una luciérnaga, el segundo el de cada relación, escrito una vez para cada sentido. Son la regla 1.2 del artículo, $x_j^{+} = \min(1, x_j + \varepsilon)$, con su absorción: una luciérnaga llevada al umbral «no podía disparar hasta la siguiente vez que alcanzara el umbral» (p. 1654), y desde entonces las dos «actúan como una» (p. 1653). Konjugate la pone a 0 en el mismo instante que la que destelló, de modo que ambas tienen el mismo estado, bit a bit, y destellan juntas en cada instante posterior. Cada lado derecho lee los valores justo antes del instante, como hacen los reinicios de Konjugate.

**Estado**: $x$ (`x`), excitación, de 0 a 1.

**Parámetros**: $S_0$ (`drive`), $\gamma$ (`leak`) y $\varepsilon$ (`epsilon`), los tres compartidos.

## Comportamiento esperado

La excitación de cada luciérnaga, en la pestaña de resultados de su tarjeta, es un diente de sierra, y las luciérnagas se fusionan en grupos: diez grupos pasan a nueve a 0,118 s, ocho a 0,143 s, siete a 0,210 s y cinco a 0,256 s, donde un destello absorbe dos a la vez. Cinco pasan a cuatro a 0,554 s y a tres a 1,204 s: Firefly 1 sola, Firefly 2 a 6 y Firefly 7 a 10, al principio separadas por un tercio de periodo. Mantienen la distancia durante seis periodos, pero el espaciado se vuelve menos uniforme de un ciclo a otro, Firefly 1 acercándose al grupo que va delante, hasta que un destello de Firefly 2 a 6 la absorbe a 5,603 s. A 6,2354 s, 8,996 periodos después del inicio y tras 103 destellos, un destello de Firefly 7 a 10 absorbe a las otras seis, y las diez destellan juntas el resto de la simulación.

Los grupos repartidos por igual en el ciclo son el estado repulsor del artículo: para pulsos débiles, su punto fijo tiene los osciladores espaciados por igual en fase (p. 1658), y un inicio cercano se aleja de él, despacio al principio, como los tres grupos aquí.

Konjugate avisa una vez: «Excitation tuvo dos reinicios en 0.554436311 s; se tomó el primero de la lista.» Desde ese instante, un grupo de luciérnagas destella junto, y los pulsos de todos sus miembros llegan a cada otra luciérnaga en un mismo instante. Konjugate toma uno, así que el destello de un grupo eleva a las demás en $\varepsilon$, sea cual sea su tamaño. Las simulaciones del propio artículo los sumaban (p. 1654), y demuestra la sincronización en ambos casos: «parece improbable que 10 luciérnagas destellando a la vez tuvieran 10 veces el efecto de una» (p. 1655).

Dos luciérnagas, la sección 2 del artículo, a partir de simulaciones de Konjugate del mismo modelo con dos nodos:

- Observe el par justo después de que destelle A y lea la fase $\phi$ de B: la siguiente observación da la aplicación de retorno $R(\phi)$. Los valores de Konjugate coinciden con la fórmula del artículo, $R = h(h(\phi))$ con $h(\phi) = g(\varepsilon + f(1 - \phi))$, hasta 4e-14 en cada fase.
- Con $\varepsilon$ = 0,1, $R$ tiene un punto fijo, $\phi^*$ = 0,550996, y su pendiente allí es 1,151876: mayor que 1, así que repele, como dice la proposición 2.2 del artículo. Arrancado a una millonésima de $\phi^*$, el par se sincroniza tras 83 destellos de A.
- Con la familia de curvas 2.15 del artículo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ en lugar de la ecuación anterior, $R$ es una recta de pendiente $\lambda^2 = e^{2 b \varepsilon}$ (ecuación 2.13), y su punto fijo es la ecuación 2.17. Para b = 1, 3 y 10 con $\varepsilon$ de 0,02 a 0,9, las simulaciones de Konjugate dan el punto fijo hasta 4e-13, la figura 4 del artículo, y la pendiente hasta 2e-11 donde es menor que 1000; con b = 10 y los pulsos más fuertes la pendiente llega a 7e7 y, medida desde dos inicios cercanos, conserva solo tres cifras.
- El número de destellos hasta sincronizarse desde 0,001 del punto fijo, multiplicado por $\varepsilon b$, se mantiene entre 3,0 y 3,3 en estas simulaciones: el tiempo hasta sincronizarse es inversamente proporcional a $\varepsilon b$, la ecuación 2.16 del artículo.

Muchas luciérnagas: desde 20 inicios aleatorios para cada caso de 2, 5, 10, 20 y 30 luciérnagas e intensidades de pulso de 0,1, 0,2 y 0,3, las 300 simulaciones de Konjugate se sincronizan. Duplicar la intensidad del pulso reduce el tiempo aproximadamente a la mitad, y más luciérnagas tardan solo un poco más: con 0,1 la mediana es de 10,4 periodos para diez luciérnagas y 11,5 para treinta.

La figura 5 del artículo es una simulación de 100 osciladores con $S_0$ = 2, $\gamma$ = 1 y $\varepsilon$ = 0,3, sincronizados a los 9 periodos. Las simulaciones de Konjugate de esa configuración, 100 luciérnagas y 4950 relaciones, se sincronizan tras entre 1,28 y 10,39 periodos desde diez inicios aleatorios, mediana 5,17. Llegan de otra manera: como cada destello eleva a las demás en 0,3, cualquier luciérnaga a menos de 0,3 de su umbral queda absorbida, así que cada simulación se reduce a dos grandes grupos al final del primer periodo, 58 y 42 luciérnagas en el primer inicio. Como el destello de un grupo cuenta una vez, dos grupos son las dos luciérnagas de arriba, con $\varepsilon$ = 0,3, hasta que uno absorbe al otro. La construcción gradual de la figura tampoco se deduce de su pie: con 0,3 por oscilador y pulsos sumados, el primer destello ya absorbería los treinta o así osciladores a menos de 0,3 del umbral, y cualquier grupo de cuatro que destelle junto envía un pulso de 1,2, suficiente para absorber a todos los demás, de modo que los cien destellarían juntos dentro del primer periodo. Su lenta construcción parece de pulsos sumados de 0,003 por oscilador, 0,3 repartido entre los cien. Konjugate no puede sumar pulsos que llegan en un mismo instante, así que la figura en sí no se reproduce aquí.

## Simplificaciones

- Las luciérnagas son idénticas y cada una ve a todas las demás, como en el artículo. Con ritmos distintos o viendo solo a algunos vecinos, la sincronización no está garantizada.
- Un pulso es instantáneo: no hay retardo entre el destello de una luciérnaga y la respuesta de las demás, ni tiempo tras un destello en que una luciérnaga ignore a las demás.
- El destello de un grupo cuenta una vez: los pulsos de luciérnagas que destellan en un mismo instante no se suman (véase Comportamiento esperado).
- Una luciérnaga absorbida por un pulso no destella en ese instante, la convención del artículo. Escrito como el salto simple $x_B^{+} = x_B + \varepsilon$, una luciérnaga absorbida pasaría de 1 y destellaría en la siguiente ronda del mismo instante, y sus pulsos llegarían también a la luciérnaga que acaba de destellar y ha vuelto a 0, así que las dos saldrían de ese instante separadas por $\varepsilon$. Las diez luciérnagas nunca se sincronizan entonces: tras 30 periodos siguen siendo tres grupos.
- $x$ no tiene unidad, y el tiempo está en segundos con un periodo de $\ln 2$ s, como en la figura 5 del artículo.

## Fuentes

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: el modelo y su acoplamiento por pulsos, la absorción, la aplicación de retorno de dos osciladores y su punto fijo, la familia de curvas resoluble y la demostración de que casi todo inicio acaba en sincronización.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: el modelo de integración y disparo del marcapasos del corazón en el que se basa el artículo, ecuación 1.1.
