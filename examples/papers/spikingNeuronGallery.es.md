<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Descripción general

Ocho neuronas modelo una junto a otra, cada una con las mismas dos ecuaciones y sus propios cuatro números: el modelo simple de neuronas que disparan de Eugene Izhikevich (2003), dispuesto como la galería de su figura 2. Están de dos en dos, en el orden de la figura: neuronas de la corteza de disparo regular y de ráfagas intrínsecas, de parloteo (chattering) y de disparo rápido, una neurona talamocortical dos veces, y luego un resonador y una neurona de umbral bajo. A los 10 ms cada una recibe un escalón de corriente, y cada una responde con su propio patrón: disparos que se espacian, una ráfaga y luego disparos sueltos, ráfagas una y otra vez, un tren rápido y regular, una ráfaga de rebote, un tren de disparos que un pulso breve desencadena y que luego continúa. Un disparo es un reinicio: cuando el potencial de membrana llega a 30 mV, vuelve a c y la variable de recuperación sube d en el mismo instante, ambas a partir de los valores justo anteriores.

## Estructura del modelo

- **Ocho neuronas, un nodo cada una:** con el nombre de su tipo, en el orden de la figura. Cada una tiene las ecuaciones del artículo con sus propios a, b, c y d, y tres estados: el potencial de membrana v en mV, la variable de recuperación u y el número de sus disparos n. El tiempo está en milisegundos, un milisegundo escrito como un segundo.
- **Tres reinicios en cada neurona, todos con una condición:** cuando v ≥ 30, v⁺ = c, u⁺ = u + d y n⁺ = n + 1. Cada uno lee los valores justo antes del instante, de modo que u sube desde el valor que tenía cuando v llegó a 30, como dice el «v ← c, u ← u + d» del artículo. El ↯ junto a cada nombre en el lienzo los enumera.
- **La corriente de entrada:** cada neurona empieza en reposo bajo su **Holding current** $I_0$ y recibe su **Input current** $I$ desde el **Step time** $t_{\mathrm{on}}$ = 10 ms. La corriente de entrada es **Live** en cada neurona: en la aplicación de escritorio puede cambiarse mientras avanza la simulación, una neurona cada vez. El resonador tiene además un **Pulse current**, 5 durante 5 ms desde los 122 ms.
- **Integración:** cada neurona es semiimplícita: en cada paso se mueve primero v y luego u a partir del nuevo v. Con Runge–Kutta 4 esta elección no se usa.
- **Configuración de simulación «As drawn in figure 2»:** Euler, node by node, con un paso de 0,25 ms y una muestra en cada paso, durante 220 ms. Cada reinicio se aplica al final del paso en el que v llegó a 30. Así se dibujó la figura, y es la configuración con la que se abre el ejemplo.
- **Tiempos de disparo exactos:** en el diálogo Ejecutar, elija Runge–Kutta 4 como método, con un paso global de 0,1 y una muestra cada 0,1. El instante en que v llega a 30 se localiza entonces dentro de cada paso, y los tres reinicios se aplican allí.

## Ecuaciones

### El modelo

Las ecuaciones (1) y (2) del artículo, con su reinicio (3):

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a es la tasa a la que se recupera u, b cuánto sigue u a v por debajo del umbral, c el potencial al que se reinicia v y d el salto de u en cada disparo. El potencial de reposo bajo una corriente constante es la raíz menor de $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, con $u = b\,v$: −70 mV para b = 0,2 con I = 0.

### Las neuronas

| Neurona | a | b | c | d | $I_0$ | $I$ desde 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0,02 | 0,2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0,02 | 0,2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0,02 | 0,2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0,1 | 0,2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | 0,49 | 1,1 |
| Thalamo-cortical, from −87 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | −29,51 | 0 |
| Resonator (RZ) | 0,1 | 0,26 | −65 | 2 | 0 | 0,2 y un pulso de 5 |
| Low-threshold spiking (LTS) | 0,02 | 0,25 | −65 | 2 | 0 | 10 |

Los valores de a, b, c y d son los del artículo, de su figura 2 y su texto. $I = 10$ es el de su pie de figura. Cada neurona empieza en reposo bajo $I_0$: v en su potencial de reposo y $u = b\,v$.

### Como términos fuente y reinicios

- Los términos fuente propios del nodo dan $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, con $I(t) = I_0$ antes de $t_{\mathrm{on}}$ e $I$ después (más el pulso en el resonador), y $\dot u = a\,(b\,v - u)$. El número de disparos n no tiene tasa: solo cambia en su reinicio.
- Los tres reinicios comparten la condición $v \ge 30$, así que se disparan en el mismo instante.

## Comportamiento esperado

**As drawn in figure 2.** Cada neurona da el patrón que muestra la figura, con el mismo número de disparos en el tiempo que cubre cada recuadro. Los tiempos siguientes cuentan desde el escalón a los 10 ms. La neurona de disparo regular dispara a 4,0, 23,5, 69,5, 115,8 y 161,8 ms, frente a 4,0, 23,4, 69,1, 115,1 y 160,7 ms medidos en la figura; su intervalo crece de 19,5 a unos 46 ms estables. La neurona de ráfagas intrínsecas dispara una ráfaga de tres disparos y luego uno cada 32,25 ms, 8 disparos como en la figura, cada uno a menos de 1,2 ms. La neurona de parloteo dispara ráfagas de 7, 4, 4 y 4 disparos cada 55,5 ms, como la figura, cada disparo a menos de 2,0 ms. La neurona de disparo rápido dispara 22 veces en 192 ms, una vez asentada cada 9,25 ms aproximadamente, cada disparo a menos de 1,4 ms de los 22 de la figura. La neurona talamocortical mantenida en −63 mV dispara a 11,8, 46,0, 96,5 y 147,5 ms (13,1, 44,0, 99,7 y 152,6 ms en la figura). Liberada desde −87 mV, dispara una ráfaga de rebote de 6 disparos en los primeros 53 ms y luego reposa cerca de −64 mV; la figura muestra 5. El resonador responde al escalón con oscilaciones que se extinguen, separadas unos 47 ms, y se queda en reposo; el pulso, 112 ms después del escalón, lo hace disparar a 115,8, 161,5 y 206,5 ms (119,7, 161,1 y 202,9 ms en la figura), y sigue disparando cuando el pulso ha terminado. La neurona de umbral bajo dispara un tren rápido que se frena hasta un disparo cada 14,8 ms aproximadamente: 16 disparos en los 200 ms del recuadro, donde la figura tiene 17.

**Tiempos de disparo exactos.** Las propias ecuaciones dan los mismos patrones, pero no los números de la figura. La neurona de disparo regular dispara a 3,5, 20,6, 65,5, 110,3 y 155,1 ms, y su intervalo se estabiliza en 44,8 ms. Las ráfagas de la neurona de parloteo tienen 8, 5, 5 y 5 disparos, cada 59,3 ms. La neurona de disparo rápido dispara cada 7,34 ms, 28 disparos en 196 ms frente a los 22 de la figura. La neurona talamocortical dispara 5 veces desde −63 mV y una ráfaga de rebote de 8 desde −87 mV. Cada disparo alcanza su pico en 30 mV, como lo dibuja la figura; en la simulación tal como se dibujó, cada disparo llega al valor que tenía v al final de su paso, entre 35 y 116 mV, antes de reiniciarse.

**Qué método reproduce la figura.** La figura es la imagen de un método numérico, no de la solución exacta de las ecuaciones. Euler, node by node, semiimplícito, a 0,25 ms la reproduce, como arriba. Es el método del código MATLAB que el autor publicó con su artículo de 2004: pasos de 0,25 ms, primero se mueve v, luego u a partir del nuevo v, luego el reinicio. Euler explícito con el mismo paso, que mueve u a partir del v anterior, no la reproduce: las ráfagas de la neurona de parloteo se desvían hasta 41 ms de las de la figura y la neurona de disparo rápido dispara 3 veces de más. Tampoco Euler semiimplícito a 0,1 ms, la resolución temporal que da el pie de figura: 2 disparos de más en la neurona de parloteo y 4 en la de disparo rápido. A 0,5 ms, el paso del programa de red del artículo, Euler semiimplícito pierde disparos en todas las neuronas, 9 de los 29 de la neurona de disparo rápido.

**Localizar el instante.** Runge–Kutta 4 a 0,1 ms, con el instante de cada disparo localizado, da cada tiempo de disparo a menos de 0,05 ms del de Adaptativo (Dormand–Prince) con una tolerancia relativa de 1e-10 en los 220 ms, y cada recuento igual. A 0,05 ms ambos coinciden a menos de 0,005 ms. La localización importa: el mismo Runge–Kutta 4 a 0,1 ms con cada reinicio aplicado al final del paso en el que v llegó a 30, como lo aplica un programa de paso fijo, desplaza los disparos de la neurona de disparo rápido hasta 4,4 ms en 200 ms. A 0,5 ms Runge–Kutta 4 es demasiado grueso para la subida de un disparo, localizado o no: la neurona de parloteo pierde 4 de sus 23 disparos y la de disparo rápido 8 de sus 29.

**Hallazgos de estabilidad.** Los hallazgos de estabilidad numérica de la simulación marcan todas las neuronas: en la subida hacia cada disparo, v crece más rápido en cada paso, que es lo que el monitor busca en un modelo que se desboca. Aquí ese desbocarse es el propio disparo, y el reinicio lo termina, así que estos hallazgos no señalan ningún error.

## Simplificaciones

- El artículo da la corriente solo como «un escalón de corriente continua I = 10». La neurona talamocortical y el resonador no admiten ese escalón: un escalón de 10 hace que la neurona talamocortical dispare cada 3 ms aproximadamente, y el resonador no tiene estado de reposo por encima de una corriente de 0,42. Sus corrientes se eligen aquí para dar los niveles que la figura rotula y los patrones que dibuja: la neurona talamocortical mantenida en −63 mV con 0,49 y llevada a 1,1, mantenida en −87 mV con −29,51 y liberada a 0, y el resonador llevado a 0,2 con un pulso de 5 durante 5 ms. Las curvas de corriente de la figura no están dibujadas a una sola escala, así que no se pueden leer en ellas estos valores. Con I = 0 la neurona talamocortical reposa en −64,4 mV, no en los −63 mV que rotula la figura.
- La neurona talamocortical liberada desde −87 mV dispara 6 veces en la simulación tal como se dibujó y 8 en la exacta, donde la figura muestra 5. Su rebote depende de cuánto se había asentado u mientras estaba mantenida, lo que el artículo no dice: aquí empieza totalmente asentada.
- Los tiempos de disparo se midieron en la figura publicada, a 3,5 píxeles por milisegundo según su barra de escala de 40 ms, con una precisión de unos 0,3 ms, y se cuentan desde el escalón de cada recuadro, que llega en un punto distinto de cada recuadro. Aquí el escalón de cada neurona llega a los 10 ms, y las simulaciones cubren 210 ms después, algo más que el recuadro más largo.
- La red de 1000 neuronas del artículo, en la que el disparo de una neurona cambia en ese instante el potencial de las neuronas con las que está conectada, no forma parte de este ejemplo.

## Fuentes

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: el modelo, su reinicio, los valores de a, b, c y d de cada tipo de neurona y la figura 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([su código MATLAB](https://www.izhikevich.org/publications/figure1.m)): el Euler semiimplícito a 0,25 ms con el que el autor dibuja los patrones de disparo del modelo.
