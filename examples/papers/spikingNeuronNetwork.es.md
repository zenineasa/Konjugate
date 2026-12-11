<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Descripción general

Mil neuronas modelo, cuyos disparos llegan a todas las demás con un peso propio, y un poco de ruido del tálamo: la red del modelo simple de neuronas con disparos de Eugene Izhikevich (2003), su figura 3, construida exactamente como la construye el programa impreso en el artículo. Cuatro de cada cinco neuronas son excitadoras, desde disparo regular hasta chattering; las demás son inhibidoras, desde disparo rápido hasta umbral bajo; cada una sortea sus cuatro números al azar, y cada una de las 999.000 conexiones su propio peso, como los sortea el programa del artículo. Nada en el cableado es rítmico y ninguna neurona es un marcapasos, y aun así la red dispara en ráfagas: casi todas las neuronas a la vez al principio, luego una y otra vez, unas nueve veces por segundo, el ritmo alfa, y en pares rápidos separados unos 20 a 35 ms, el ritmo gamma, como hace la corteza de una persona despierta. Cada neurona dispara entre 7 y 8 veces en el segundo que cubre la ejecución. Ejecutado junto al propio programa del artículo con las mismas neuronas, pesos y ruido, el modelo da cada disparo en el mismo milisegundo y, con las sumas hechas en el mismo orden, cada potencial de membrana hasta el último bit.

## Estructura del modelo

- **Mil neuronas, un nodo cada una:** Neuron 1 a Neuron 800 son excitadoras y Neuron 801 a Neuron 1000 inhibidoras, numeradas como en el ráster del artículo y dispuestas en una cuadrícula, 40 por fila, las inhibidoras en las filas superiores. Cada una tiene las ecuaciones del artículo con sus propios a, b, c y d, y cuatro estados: el potencial de membrana v en mV, la variable de recuperación u, la cuenta de sus disparos n y su entrada sináptica s, lo que los disparos del último milisegundo añaden a su corriente. El tiempo está en milisegundos, un milisegundo escrito como un segundo.
- **Synapses, un arreglo de relaciones:** una relación escrita una vez para cada par ordenado de neuronas, 999.000 miembros, cada uno con su propio peso $S_{ij}$, una columna de valores del arreglo (docs/relationshipArrays.md). Cuando la neurona j dispara, el s de la neurona i gana $S_{ij}$. Su tarjeta muestra la definición una vez y enumera los miembros, y **Buscar un miembro** encuentra uno por sus dos neuronas («17 42»).
- **Thalamus, un nodo con un programa:** cada milisegundo sortea la corriente de cada neurona de una distribución normal, con una dispersión de 5 para una neurona excitadora y 2 para una inhibidora, y la mantiene hasta el siguiente. Su programa está en Python, con un flujo aleatorio con semilla, así que cada ejecución, en cada ordenador, sortea los mismos números. «Thalamic input to neuron k» suma la corriente al v de la neurona.
- **Network y Spike count:** el único estado de Network, **All spikes** N, cuenta todos los disparos de todas las neuronas desde el inicio, a través de un segundo arreglo pequeño, Spike count, un miembro por neurona. Lee las neuronas y no cambia nada de ellas: está para graficarlo.
- **Parámetros compartidos, Live:** **Excitatory input spread** $\sigma_E$ = 5 e **Inhibitory input spread** $\sigma_I$ = 2, el ruido talámico. En la aplicación de escritorio cada uno se puede cambiar mientras avanza la ejecución.
- **Configuración de ejecución «One second, as in figure 3»:** Euler, node by node, con un paso global de 1 ms, el milisegundo del artículo, cada neurona en dos subpasos de 0,5 ms, los medios pasos del artículo, con una muestra cada milisegundo, durante 1000 ms. La ejecución tarda unos dos minutos, en la aplicación de escritorio como en un navegador; el resultado ocupa unos 110 MB.

## Ecuaciones

### Cada neurona

Las ecuaciones (1) y (2) del artículo, su reinicio (3), su entrada talámica $I$ y su entrada sináptica $s$:

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ se cumple en el milisegundo y no a la mitad de él, así que estos reinicios se leen una vez por milisegundo, al final del segundo subpaso de una neurona, donde el programa del artículo hace su trabajo de una vez por milisegundo. El límite de 100.000 mV nunca actúa con el paso del artículo, con el que los dos medios pasos llevan v a lo sumo a unos 1650 mV; con un paso más fino, $0.04\,v^2$ llevaría v más allá de 30 hasta el infinito dentro del milisegundo, y el límite lo convierte en un disparo inmediato. u no tiene tasa: se mueve una vez por milisegundo, en $a\,(b\,v - u)$ a partir del v que alcanzaron los dos medios pasos, como en el programa del artículo, y un disparo le suma d. El propio disparo de una neurona le da su propio peso $S_{ii}$, ya que la S del artículo tiene diagonal: un arreglo no tiene miembros de un nodo a sí mismo, así que este es un reinicio propio de la neurona. Cuando un ajuste y un impulso (kick) de un mismo estado se disparan en el mismo instante, el impulso se suma al valor ajustado, así que $u^{+} = u + a\,(b\,v - u) + d$ en un disparo y $s^{+} = 0 + S_{ii}$.

El programa del artículo sortea un $r$ al azar entre 0 y 1 para cada neurona. Una neurona excitadora tiene $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ y $d = 8 - 6\,r^2$: $r = 0$ es disparo regular y $r = 1$ chattering, y $r^2$ hace que la mayoría sean de disparo regular. Una neurona inhibidora tiene $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ y $d = 2$: desde umbral bajo en $r = 0$ hasta disparo rápido en $r = 1$. Cada neurona empieza en $v = -65$ y $u = b\,v$, como en el artículo. La tarjeta de una neurona indica su $r$.

### Un disparo que llega a cada neurona

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

para cada miembro de Synapses, de la neurona j a la neurona i. Los pesos son la $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$ del artículo: entre 0 y 0,5 desde una neurona excitadora, entre −1 y 0 desde una inhibidora, sorteados columna por columna después de los $r$ de las neuronas, de un único flujo con semilla, con cuatro cifras significativas. Con Euler, node by node, los reinicios de una relación se leen al final de cada paso global, después de los de las propias neuronas: el cruce compara v al empezar el paso con v tal como lo dejó el segundo subpaso de la neurona, antes de su propio reinicio, así que ve cada disparo una vez, y cada disparo de un milisegundo suma su peso al s de todas las demás neuronas después de que s haya vuelto a 0. Luego s se mantiene durante el milisegundo siguiente, como el programa del artículo mantiene su corriente I.

## El programa del artículo, línea por línea

El programa MATLAB del artículo hace, cada milisegundo:

| El programa del artículo | En el modelo |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, su corriente mantenida durante el milisegundo |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | los reinicios de cada neurona en el milisegundo |
| `I = I+sum(S(:,fired),2);` | Synapses y el $S_{ii}$ propio de la neurona, en s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` dos veces | la ecuación de v, Euler explícito, dos subpasos de 0,5 ms |
| `u = u+a.*(b.*v-u);` | el reinicio de u en el milisegundo |

Escrito en JavaScript y alimentado con las neuronas y los pesos del modelo y las corrientes que sorteó su Thalamus, el programa del artículo da los mismos disparos que el modelo, las mismas neuronas en los mismos milisegundos, 7555 antes del último milisegundo, y el mismo potencial de membrana para cada neurona en cada milisegundo, hasta el último bit, en cuanto su suma de la entrada sináptica se hace en el orden en que la suma el modelo (primero el peso propio de la neurona, luego los demás en el orden del arreglo). Sumados en el orden propio del programa, los potenciales difieren por redondeo y los disparos siguen siendo los mismos. `tests/engine/spikingNeuronNetwork.mjs` lo comprueba con 72 neuronas en cada compilación del motor.

## Comportamiento esperado

La figura 3 del artículo muestra los disparos de las mil neuronas durante un segundo y una «dinámica asíncrona similar a la cortical»: cada neurona dispara de forma irregular, unas 8 veces por segundo, y las líneas verticales oscuras de disparo sincronizado van y vienen, a unos 10 Hz (alfa) y 40 Hz (gamma). La ejecución:

- **La primera ráfaga.** Todas las neuronas empiezan a la vez en −65 mV, así que el ruido talámico las lleva juntas por encima del umbral: 948 neuronas disparan en los primeros 60 ms, 237 disparos en los 5 ms en torno a 35 ms, una banda oscura a la izquierda del ráster, como en la figura.
- **Alfa.** A partir de ahí las ráfagas vuelven a 149, 292, 385, 501, 719 y 906 ms, separadas de 93 a 218 ms, las mayores a 149 y 292 ms.
- **Gamma.** Las ráfagas llegan en pares separados de 19 a 36 ms: a 149 y 168 ms, 385 y 415 ms, 501 y 534 ms, 719 y 754 ms, y 906 y 942 ms.
- **El espectro de potencia** del número de disparos en cada milisegundo, a partir de 100 ms, tiene sus picos en 8,9 Hz y 36,7 Hz, 157 y 68 veces su nivel entre 60 y 200 Hz.
- **Tasas.** 7567 disparos, 7,57 por segundo para cada neurona: 7,66 para las excitadoras y 7,18 para las inhibidoras. Las neuronas disparan de 0 a 17 veces, 7 la mediana; 3 no disparan nunca.

Para verlo, grafica **All spikes** en Network: cada ráfaga es un escalón, el primero el más alto. **Spikes** n de una neurona sube un escalón en cada uno de sus disparos. El potencial de membrana de cualquier neurona, como dibuja la figura del artículo el de Neuron 1, muestra el ruido y cada subida; se toma una muestra cada milisegundo, después de los reinicios, así que el pico de un disparo a 30 mV nunca se muestrea, mientras que la figura dibuja cada disparo hasta 30 mV. El resumen de la ejecución dice cuántas veces se sumaron a la vez los pesos de varios disparos al s de una neurona.

**Solo Euler, node by node, es el programa del artículo.** Sus dos medios pasos y sus reinicios una vez por milisegundo son lo que dice la configuración de ejecución. Otro método mueve v y u de otra forma y encuentra un reinicio en su propio instante, y un paso global distinto de 1 ms cambia los subpasos: con 0,5 ms los reinicios siguen actuando una vez por milisegundo, pero cada subpaso dura 0,25 ms, y una neurona que pasa de 100.000 mV dispara de inmediato, donde el programa del artículo esperaría al milisegundo. El paso de Euler de primer orden es la elección del artículo; los disparos que da son los de la red del artículo.

## Simplificaciones

- **El ruido y los pesos son los del artículo, no sus números.** Las corrientes talámicas salen del generador con semilla propio de Konjugate, no del randn de MATLAB, y los $r$ de las neuronas y los pesos de un generador con semilla propio del ejemplo, no del rand de MATLAB, así que el ráster es la red del artículo, no los disparos de la propia figura; solo sus estadísticas pueden compararse con la figura. El propio programa del artículo no fija ninguna semilla: cada ejecución sortea de nuevo los pesos, los parámetros de las neuronas y el ruido de cada milisegundo, así que nadie puede reconstruir la red y los disparos de la propia figura. Lo exacto es que el modelo, con los mismos sorteos, da los disparos y los potenciales de ese programa hasta el último bit (Comportamiento esperado). El programa del artículo, con otros sorteos de la red, dispara de 7,2 a 7,7 veces por segundo por neurona, con picos en 8 y 32 a 33 Hz.
- **Pesos con cuatro cifras significativas.** Un millón de pesos con precisión completa harían el archivo la mitad más grande; una diferencia del 0,01 % de un peso está muy por debajo de todo lo que muestra la red, y la comparación de arriba usa los mismos valores.
- **v por v.** La ecuación se escribe $0.04\,(v \cdot v)$ en lugar de $0.04\,v^2$: el `v.^2` del artículo eleva al cuadrado de forma exacta, y Konjugate calcula una potencia con el `pow` del sistema, que puede diferir de ella en el último bit.
- **El último milisegundo.** Una neurona que llega a 30 a los 1000 ms se reinicia ahí; el programa del artículo la encontraría en un milisegundo 1001 que no ejecuta. Los 12 disparos que el modelo tiene de más respecto al programa son esos.
- **Sin retardos, sin plasticidad.** Como en el artículo: las conexiones son aleatorias y fijas, y nada de ellas se aprende.

## Fuentes

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: el modelo, la red de 1000 neuronas, su programa y la figura 3.
- El programa del artículo, tal como también lo publica el autor: [net.m](https://www.izhikevich.org/publications/net.m).
- El ejemplo Spiking Neuron Gallery: el mismo modelo, una neurona de cada tipo del artículo, su figura 2.
