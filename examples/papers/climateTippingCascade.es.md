<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Descripción general

Cuatro partes del clima que pueden pasar bruscamente a otro estado, las capas de hielo de Groenlandia y de la Antártida Occidental, la circulación de vuelco del Atlántico (AMOC) y la selva amazónica, tiran unas de otras a medida que cambian. Este ejemplo reconstruye la red conceptual de Wunderling et al. (2021) con los parámetros de su ejemplo publicado: con 1,6 °C de calentamiento, Groenlandia cruza su punto de inflexión, y su agua de deshielo y la subida del nivel del mar arrastran tras ella a la Antártida Occidental.

## Estructura del modelo

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** un nodo por elemento de inflexión, cada uno con un estado $x$: −1 es el estado actual (cubierto de hielo, una circulación fuerte, selva), +1 el estado tras la inflexión (casi sin hielo, colapsada, sabana). Todos los elementos empiezan en −1.
- **Siete relaciones:** una por interacción que modela el artículo, cada una empujando al elemento al que apunta en una cantidad que crece a medida que cambia el elemento del que parte. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland y AMOC → West Antarctica desestabilizan; AMOC → Greenland estabiliza; AMOC → Amazon y West Antarctica → AMOC, cuyo signo no está claro, valen 0, como en el ejemplo del artículo.
- **Parámetros compartidos:** el calentamiento global y la intensidad de interacción $d$, ambos **En vivo**, de modo que en la aplicación de escritorio pueden cambiarse mientras avanza la simulación, y la temperatura crítica y la escala de tiempo de cada elemento y la intensidad de cada enlace, cada uno fijado en un solo lugar de la tabla de Parámetros.
- **Configuración de la simulación «150,000 years»:** Adaptativo (Dormand–Prince) con una tolerancia relativa de 1e-8 y una muestra cada 100 años. Konjugate cuenta el tiempo en segundos: aquí cada segundo representa un año. Simúlelo durante 150.000 segundos.

## Ecuaciones

### Las ecuaciones de balance

Cada elemento sigue una cúspide, un pliegue que tiene dos estados estables entre sus dos umbrales, impulsado por el calentamiento $\Delta T$ y empujado por los demás elementos (ec. 3 del artículo):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

Por sí solo, un elemento abandona su estado inferior cuando $\Delta T$ supera su temperatura crítica $T_{limit,i}$. Un acoplamiento vale cero mientras el elemento del que parte está en su estado inicial, $x_j = -1$, y crece a medida que ese elemento cruza su punto de inflexión.

### Como contribuciones de relaciones y términos fuente

- El propio término fuente de cada elemento da $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Cada relación $j \to i$ aporta $d\,s_{ij}\,(x_j + 1)/\tau_i$ al elemento al que apunta.

**Parámetros**: calentamiento global $\Delta T$ = 1,6 K sobre el nivel preindustrial (`warming`), intensidad de interacción $d$ = 0,16 (`d`). Temperaturas críticas (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1,55, 5,0, 5,5 y 3,8 K. Escalas de tiempo (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1865,5, 913,7, 114,2 y 19,0 años, en la proporción del artículo de 4900 : 2400 : 300 : 50 años, escaladas de modo que Groenlandia por sí sola, con una temperatura crítica de 1,8 °C, pase de −1 a +1 en 4900 años con 4 °C de calentamiento. Intensidades de los enlaces $s_{ij}$ (`sGreenlandAmoc`, etc.): Greenland → AMOC 0,64, AMOC → Greenland −0,57, Greenland → West Antarctica 0,77, West Antarctica → Greenland 0,13, AMOC → West Antarctica 0,12, los dos enlaces de signo incierto 0.

## Comportamiento esperado

Con 1,6 °C y $d$ = 0,16, Groenlandia pasa por el centro de su pliegue ($x$ = 0) a los 51.700 años y la Antártida Occidental, arrastrada por ella, a los 75.200 años; ambas se asientan cerca de +1,16. La AMOC se debilita hasta −0,74 sin cruzar su punto de inflexión, y la Amazonia se queda en −0,91. Un elemento cuenta como tras la inflexión cuando se asienta por encima de $1/\sqrt{3}$, como en el artículo.

Simulado con 1,4, 1,5, 1,6 y 1,7 °C y con intensidades de interacción de 0,08, 0,16 y 0,24, el modelo reproduce todos los paneles de la fig. 3 del artículo: con 1,4 o 1,5 °C ningún elemento cruza su punto de inflexión; con 1,6 y 1,7 °C, Groenlandia lo cruza sola con 0,08, arrastra consigo a la Antártida Occidental con 0,16, y a la Antártida Occidental y la AMOC con 0,24. Con la interacción más fuerte, Groenlandia cruza su punto de inflexión más tarde, a los 95.300 años en lugar de a los 51.700 con 1,6 °C, porque la AMOC debilitada la enfría más, pero luego arrastra consigo a dos elementos. En todas estas simulaciones, los estados difieren como mucho en 0,000027 de una solución independiente con DOP853 de SciPy a una tolerancia de 1e-10.

## Simplificaciones

- Es un modelo conceptual, no una proyección: cada elemento es un único número con dos estados, y el propio artículo advierte que los tiempos absolutos no deben tomarse al pie de la letra; solo tiene sentido compararlos entre sí.
- La temperatura crítica de Groenlandia es 1,55 °C. El material suplementario del artículo la da como 1,6 °C, pero con un calentamiento de exactamente 1,6 °C Groenlandia queda entonces en el borde de su pliegue y no cruza su punto de inflexión, mientras que la fig. 3 muestra que sí lo cruza. Cualquier valor de 1,49 a 1,555 °C reproduce toda la fig. 3; 1,55 es el de ellos que se redondea al 1,6 publicado.
- Los parámetros son una muestra del conjunto del artículo, no las mejores estimaciones: el artículo muestrea millones de veces cada temperatura crítica dentro de un rango publicado (Groenlandia de 0,8 a 3,2 °C, Antártida Occidental de 0,8 a 5,5 °C, AMOC de 3,5 a 6,0 °C, Amazonia de 3,5 a 4,5 °C) y cada intensidad de enlace a partir de una consulta a expertos.
- El calentamiento se mantiene constante durante una simulación, como en los experimentos de equilibrio del artículo. Lo que ha cruzado su punto de inflexión sigue así: partiendo del final de la simulación anterior con el calentamiento devuelto a 0 °C, Groenlandia y la Antártida Occidental se asientan en +1,02 y +1,11, todavía tras la inflexión, porque el estado superior de un pliegue se mantiene mientras el calentamiento esté por encima de cero.
- Los dos enlaces de signo incierto se dejan en cero, así que la Amazonia no puede seguir a la AMOC. Si se da a AMOC → Amazon su mayor valor, 0,4 (`sAmocAmazon`), la Amazonia cruza su punto de inflexión con 2,0 °C y $d$ = 0,24, después de la AMOC, aunque su propia temperatura crítica es de 3,8 °C.

## Fuentes

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: el modelo, sus rangos de parámetros y la tabla S1 de su material suplementario.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: el software con el que se calcularon los resultados del artículo.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: la consulta a expertos de la que proceden las intensidades de los enlaces.
