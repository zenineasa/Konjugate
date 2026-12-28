<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Descripción general

Un anillo de agua puesto en vertical, calentado en su mitad inferior y enfriado en su mitad superior, tal como lo construyeron Wang, Singer y Bau (1992): un tubo de vidrio de 3 cm de diámetro doblado en un anillo de 76 cm de diámetro. El agua caliente sube, la fría baja, y el agua circula. Con poco calor circula de forma estacionaria en un sentido; con más calor el flujo se vuelve caótico, se acelera, se frena y se invierte al azar. Un controlador que ajusta la potencia del calentador en proporción a lo lejos que está una diferencia de temperatura de su valor estacionario devuelve el flujo estacionario, con la misma potencia media. Este es el modelo del artículo para el anillo, las ecuaciones de Lorenz, con su controlador encendido a mitad de la ejecución, como el artículo lo encendió en el laboratorio 33 minutos después de empezar una ejecución.

## Estructura del modelo

- **Loop:** un nodo con los tres estados del artículo: el caudal $u$, positivo en sentido antihorario; $c$, proporcional a la diferencia de temperatura entre las posiciones de las 3 y las 9; y $s$, proporcional a la diferencia entre las posiciones de las 6 y las 12. Los tres son adimensionales, como en el artículo.
- **Heater:** un nodo con un estado Update, el calentamiento $q$, el $-\mathrm{Ra}\,W_1$ del artículo: el número de Rayleigh que produce el calentador, proporcional a su potencia. Vale $\mathrm{Ra}$ cuando el controlador no hace nada.
- **Controller** (Loop → Heater): fija el calentamiento a partir de $c$, una vez en cada paso de tiempo.
- **Heating** (Heater → Loop): la parte del calentamiento en $\dot s$.
- **Parámetros compartidos:** el número de Rayleigh `rayleigh` y la ganancia del controlador `gain` son **Live**, así que en la aplicación de escritorio se pueden cambiar durante la ejecución. La ganancia es 0 hasta las 9 unidades de tiempo y $-35$ a partir de entonces, según un calendario; quite el calendario de la ganancia en la tabla de parámetros para ejecutar con el controlador encendido desde el principio, o póngala a 0 para mantenerlo apagado.
- **Configuración de ejecución «Thirty time units»:** Runge–Kutta 4 con un paso de tiempo de 0,0001 y una muestra cada 0,01. El tiempo está en las unidades del artículo, las de sus ecuaciones (6) a (8).

## Ecuaciones

### Las ecuaciones que lo gobiernan

Las ecuaciones (6) a (9) del artículo, con $P$ el número de Prandtl del anillo, $\mathrm{Ra}$ su número de Rayleigh, $W_1$ el primer modo de Fourier de la temperatura de la pared y $K$ la ganancia del controlador:

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Sin el controlador ($K = 0$) el flujo es estacionario, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ y $s = -1$, para $1 < \mathrm{Ra} < 16$ con $P = 4$, y caótico por encima. El controlador mantiene estable el flujo estacionario antihorario para todo $\mathrm{Ra}$ por debajo de

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

que vale 16 con $K = 0$ y crece a medida que $K$ se hace más negativa (la figura 5 del artículo). Con $\mathrm{Ra} = 50$ el flujo estacionario es estable para $K < -4.857$.

### Como contribuciones de aristas y términos fuente

- Los términos fuente propios del Loop dan $P\,(c - u)$ a $\dot u$, $-u\,s - c$ a $\dot c$ y $u\,c - s$ a $\dot s$.
- El Controller fija el $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$ del Heater, que es $-\mathrm{Ra}\,W_1$ entre los límites del calentador.
- Heating da $-q$ al $\dot s$ del Loop.

**Parámetros**: el número de Prandtl del anillo `prandtl` 4 y su número de Rayleigh `rayleigh` 50, como en la figura 10 del artículo, 3,125 veces el 16 al que el flujo sin control se vuelve caótico; la ganancia del controlador `gain` $-35$ una vez encendido, también la de la figura; el límite del calentador `heaterLimit` 150, tres veces su calentamiento con el controlador inactivo (nuestro). La ejecución empieza en $u = c = 1$ y $s = 0$.

## Comportamiento esperado

Durante las primeras 9 unidades de tiempo el controlador está apagado y el flujo es caótico: $c$ oscila entre $-27.2$ y $21.3$ y el flujo se invierte 6 veces. Si se deja apagado, se invierte 76 veces en 100 unidades de tiempo, con $c$ entre $-31.3$ y $25.3$: las oscilaciones irregulares con inversiones de las figuras 3 y 10 del artículo. En 9 el controlador se enciende con $K = -35$. Las oscilaciones crecen primero, $c$ llega a $-53.4$ y $37.4$, mientras el calentador pasa 2,5 unidades de tiempo en su límite y 1,9 en cero, la última vez en 14,4; después el flujo se asienta en su estado estacionario antihorario, con $c$ a menos de 0,1 de $\bar c = 7$ desde 18,7. En 30 el anillo está en $u = 7.000$, $c = 7.000$, $s = -1.000$, y el calentamiento ha vuelto a 50,00, el propio $\mathrm{Ra}$: el anillo controlado funciona con la potencia del anillo sin control, con otro flujo, como dice el artículo de su figura 10.

Lo que tarda depende de dónde está el caos cuando se enciende el controlador. Encendido en cada media unidad de tiempo de 4 a 16, atrapó el flujo todas las veces, entre 3,2 y 17,3 unidades de tiempo después. Sin el límite del calentador, dejando que su potencia suba sin cota, solo lo atrapó 12 veces de esas 25; las demás ejecuciones oscilan cada vez más. El artículo dice lo mismo de sus experimentos: el controlador contrarresta solo oscilaciones pequeñas, así que puede hacer falta esperar a encenderlo hasta que el flujo se acerque al estado que debe mantener.

Cerca del estado estacionario el anillo oscila como dice el análisis lineal del artículo (su ecuación 10 y su figura 11). Con $K = -35$, $c$ oscila con un periodo de 0,367 y su amplitud disminuye a un ritmo de 0,68 por unidad de tiempo; la ecuación (10) da 0,367 y 0,66. Partiendo a 0,05 del estado estacionario, la amplitud de $c$ disminuye a un ritmo de 0,035 por unidad de tiempo con $K = -5.5$ y de 0,009 con $K = -5$, se mantiene con $K = -4.857$ y crece a 0,009 con $K = -4.7$; la ecuación (10) da $-0.035$, $-0.008$, 0 y $+0.009$, la ganancia marginal en $-4.857$. Con $K = -4$, partiendo a 0,5, el flujo vuelve a ser caótico.

En el laboratorio (la sección 3 del artículo) el anillo se volvía caótico por encima de unos 215 W de calentamiento con refrigerante a 20 °C. A 700 W la diferencia de temperatura entre las 3 y las 9 oscilaba hasta unos 23 °C (figura 13). Un controlador con una ganancia de $-39$ W/°C, encendido 33 minutos después de empezar una ejecución, volvió estacionario el flujo y lo mantuvo así más de 15 horas, con la potencia dentro de un 8 % de 700 W (figuras 16 y 17); la menor ganancia que lo mantenía estacionario era de unos $-27$ W/°C.

## Simplificaciones

- El modelo es el del artículo, que supone la fricción y la transferencia de calor de un flujo laminar estacionario en tubería y un número de Prandtl constante. El artículo lo considera cualitativamente correcto y demasiado simple para predicciones cuantitativas: predice una ganancia marginal que cambia con el calentamiento, mientras que los experimentos encontraron unos $-27$ W/°C con cualquier calentamiento. Su tiempo y sus temperaturas son adimensionales, así que el modelo se compara con los experimentos solo en su forma.
- Los límites del calentador, 0 y 3 Ra, son nuestros: el modelo del artículo deja que el calentamiento tome cualquier valor, también negativo.
- El calentamiento se calcula una vez en cada paso de tiempo y se mantiene durante él, como haría un controlador digital. Con el paso de tiempo de 0,0001 esto cambia las tasas de amortiguamiento anteriores en menos de 0,001; con 0,001 el anillo sería algo menos estable, con su ganancia marginal cerca de $-5.0$.
- La figura 10 del artículo muestra el flujo controlado desde $t = 0$; no da su estado inicial, y sus curvas oscilan más rápido de lo que dan la ecuación (10) y la figura 11 para las mismas constantes (el rizado controlado cada 0,06 unidades de tiempo aproximadamente, frente a 0,367), así que el modelo se compara con la ecuación (10) y la figura 11 y no con el eje de tiempo de la figura 10.
- Solo está escrito el controlador que estabiliza el flujo antihorario. El artículo también invierte el signo de la ganancia para invertir el flujo (figura 18) y usa $\mathrm{sgn}(c)$ en el controlador para volver caótico el flujo con un calentamiento en el que sería estacionario (figuras 12 y 19).

## Fuentes

- Y. Wang, J. Singer y H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498: el anillo, su modelo y su controlador, los límites de estabilidad y los valores propios del flujo controlado, y los experimentos.
- J. Singer, Y.-Z. Wang y H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125: el primer informe del experimento.
