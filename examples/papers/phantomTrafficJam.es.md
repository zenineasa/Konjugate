<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Descripción general

Veintidós coches circulan por un anillo de 230 m sin nada en la calzada que los detenga, y aun así aparece un atasco que luego viaja hacia atrás por el anillo. Este ejemplo reconstruye el experimento de la carretera circular de Sugiyama et al. (2008) a partir de ecuaciones de seguimiento de vehículos y constantes publicadas, y a los 300 segundos pone el coche 1 bajo el piloto automático FollowerStopper de Stern et al. (2018), que disuelve el atasco.

## Estructura del modelo

- **Car 1 (autopilot) … Car 22:** un nodo por coche, con su posición $x$ (m, medida a lo largo del anillo) y su velocidad $v$ (m/s). Los coches empiezan separados 10,45 m, a la velocidad estacionaria del anillo de 6,276 m/s (22,6 km/h); el coche 1 empieza 1 m/s más lento, la pequeña perturbación de la que crece el atasco.
- **Car $k+1$ → Car $k$:** una relación de cada coche al coche que lleva detrás, que contiene la ley de conducción. La última, Car 1 → Car 22, suma la longitud del anillo a la distancia, de modo que el coche 22 sigue al coche 1 a través de la línea de salida.
- **Parámetros compartidos:** las cinco constantes de conducción (sensibilidad $a$, peso $b$ del seguimiento del líder, velocidad máxima, longitud del coche, escala de separación), la longitud del anillo y los ajustes del piloto automático, cada uno fijado en un solo lugar de la tabla de Parámetros. La velocidad fijada del piloto automático es **En vivo**: en la aplicación de escritorio puede cambiarse mientras avanza la simulación o asignarse a un mando de juego.
- **Configuración de la simulación «Ring road»:** Runge–Kutta 4 con un paso de 0,02 s y una muestra cada 0,1 s. Simúlelo durante 450 segundos para ver cómo se forma el atasco y después desaparece.

## Ecuaciones

### Las ecuaciones de balance

Todo conductor humano sigue la ley Bando-FtL, un modelo de velocidad óptima con un término de seguimiento del líder, donde $s$ es la distancia al coche de delante y $v_\ell$ su velocidad:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ es la función de velocidad óptima de Bando et al. (1995, ec. 24), $\tanh(\Delta x - 2) + \tanh 2$ en sus unidades, escalada aquí a la velocidad máxima $v_{max}$ y la escala de separación $d$; ellos miden la distancia $\Delta x$ de coche a coche y no tienen en cuenta la longitud de los coches, mientras que aquí $s$ es el hueco entre parachoques. Con $b = 0$ la ley es la suya, y muestran que el flujo uniforme es inestable cuando $V'(s) > a/2$ (su ec. 12); con el término de seguir al líder, el mismo cálculo da $V'(s) > a/2 + b/s^2$. En este anillo $V'(s)$ vale 1,64 por segundo frente a 0,81, así que el flujo uniforme no puede durar; con 22 coches haría falta una sensibilidad $a$ de más de 2,05 por segundo para mantenerlo.

A partir de los 300 segundos, el coche 1 sigue en cambio la orden $u$ del FollowerStopper con una respuesta de primer orden, $\dot{v} = (u - v)/\tau$. La orden es 0 cuando la distancia está dentro del límite de parada, la velocidad fijada $U$ cuando está más allá del límite seguro, y entre ambos pasa linealmente hacia $\bar{v} = \min(\max(v_\ell, 0), U)$ y luego hacia $U$, a través de tres límites que se ensanchan cuando el coche se está acercando:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### Como contribuciones de relaciones y términos fuente

- El propio término fuente de cada coche da $\dot{x} = v$.
- Cada relación Car $k+1$ → Car $k$ da el $\dot{v}$ del coche $k$, leyendo las posiciones y velocidades de ambos coches; Car 1 → Car 22 lee además la longitud del anillo. Car 2 → Car 1 contiene las dos leyes, elegidas según el tiempo de simulación: la ley humana antes de `tOn` y el piloto automático después.

**Parámetros**: $a$ = 0,5 por segundo (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9,28 m/s (`vMax`), $\ell_{car}$ = 4,5 m (`carLength`), $d$ = 2,5 m (`spacingScale`), longitud del anillo 230 m (`ringLength`); para el piloto automático, $U$ = 6 m/s (`setSpeed`), activación a los 300 s (`tOn`), $\tau$ = 0,73 s (`tau`), $\Delta x^0$ = 4,5, 5,25, 6,0 m (`xa`, `xb`, `xc`) y $d_j$ = 1,5, 1,0, 0,5 m/s² (`da`, `db`, `dc`).

## Comportamiento esperado

El flujo uniforme es inestable: la dispersión de las velocidades de los coches (su desviación estándar) supera 1 m/s a los 39 segundos, y se forma una banda de coches lentos y apiñados que se desplaza hacia atrás por el anillo. Una vez asentado, entre los 400 y los 600 segundos de una simulación sin piloto automático (fije `tOn` más allá del final de la simulación), el atasco retrocede a 23,4 km/h, las velocidades de los coches van de 6,1 a 31,3 km/h y por el anillo pasan 1934 coches por hora. Sugiyama et al. filmaron un atasco que retrocedía a unos 20 km/h, con coches que se detenían por completo y alcanzaban unos 40 km/h fuera de él.

Konjugate marca el modelo con una advertencia, que crece «sea cual sea el paso»: una amplificación de 1,00173 por paso de 0,02 s, o 0,0865 por segundo. Es la propia inestabilidad del tráfico, no una numérica. Linealizar el anillo da una tasa de crecimiento de 0,0879 por segundo, y una simulación iniciada con una perturbación mucho menor crece a 0,0869 por segundo. En 600 segundos, las velocidades difieren como mucho en 0,0000095 m/s de una solución independiente con DOP853 de SciPy a una tolerancia de 1e-10.

Cuando el coche 1 pasa al piloto automático a los 300 segundos, la dispersión de las velocidades cae por debajo de 1 m/s 29 segundos después y por debajo de 0,01 m/s 83 segundos después del cambio; a partir de ahí, todos los coches circulan a 6 m/s y por el anillo pasan 2066 coches por hora. Cualquier velocidad fijada de hasta 6 m/s elimina la onda; a partir de 6,5 m/s, por encima de la propia velocidad estacionaria del anillo, la onda sobrevive. Stern et al. midieron la misma forma en su anillo real: la dispersión de las velocidades bajó de 3,31 m/s a 0,67 y 0,64 m/s con velocidades fijadas de 7,0 y 7,5 m/s, y volvió a subir a 1,56 m/s con 8,0 m/s. Su anillo tenía 21 coches en 260 m, así que las cifras no pueden compararse una a una.

## Simplificaciones

- Los conductores son idénticos y perfectamente constantes, sin errores aleatorios, así que los coches más lentos del modelo bajan a 6,1 km/h donde los reales se detenían, y una vez que el piloto automático ha suavizado el flujo, la dispersión de las velocidades cae a cero, algo que nunca ocurrió en un anillo real.
- Las constantes $a$, $b$, $\ell_{car}$ y $d$ son las que Kardous et al. indican para este modelo, típicas de las calibraciones en experimentos de anillo. Ninguno de los dos artículos da $v_{max}$: 9,28 m/s se calcula a partir de los márgenes de estabilidad que Hayat, Piccoli y Xiang dan para él con una separación de 10,4 m, una inferencia y no un valor publicado. La velocidad estacionaria del modelo, 22,6 km/h, es menor que los 30 km/h que se pidió mantener a los conductores.
- Con las mismas constantes, el anillo de Stern et al. (21 coches en 260 m) es apenas inestable: no se forma ninguna onda visible en diez minutos, mientras que la real se formó a los 79 segundos.
- El acelerador y el freno del coche con piloto automático son un único retardo de primer orden de 0,73 s, elegido para coincidir con el tiempo de subida de 1,6 s que Stern et al. indican para su controlador de velocidad.
- Un anillo no tiene carriles, rampas ni cambios de carril: se usa precisamente porque elimina cualquier otra causa de atasco.

## Fuentes

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: el experimento.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: el FollowerStopper y sus resultados medidos.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035: el modelo de velocidad óptima, su función de velocidad (ec. 24) y cuándo el flujo uniforme es inestable (ec. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): el modelo Bando-FtL y sus constantes.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): los márgenes de estabilidad a partir de los que se calcula la velocidad máxima.
