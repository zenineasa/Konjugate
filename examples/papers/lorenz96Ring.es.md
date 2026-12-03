<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Descripción general

Cuarenta valores alrededor de un anillo, cada uno empujado por un forzamiento constante, amortiguado y arrastrado por sus vecinos: la pequeña «atmósfera» que Edward Lorenz escribió en 1995 para estudiar con qué rapidez pierden calidad los pronósticos del tiempo. Con un forzamiento de 8 es caótica, un error pequeño se duplica en unas 0,42 unidades de tiempo (Sakov y Oke; 2,1 días con los 5 días por unidad de Lorenz), y se ha convertido en la prueba estándar de los métodos con que los centros meteorológicos mantienen un pronóstico al paso de las observaciones. Ejecútela tal cual para ver crecer ondas en un anillo en reposo; siga una grabación de lecturas con ruido con el estimador del gemelo en vivo para ver un pronóstico mantenido en su rumbo, incluidos los puntos que nadie lee.

## Estructura del modelo

- **Site 1 a Site 40:** un nodo por punto del anillo, cada uno con su valor $x$ y una copia del valor de su vecino izquierdo (`left`).
- **Tres relaciones hacia cada punto:** desde el vecino derecho, $x_{k+1}$ por la copia que el punto guarda de $x_{k-1}$; desde el vecino izquierdo, menos $x_{k-1}$ por la copia propia de ese vecino, $x_{k-2}$; y una que fija la copia del punto al valor de su vecino izquierdo. 120 en total.
- **Término propio de cada punto:** el forzamiento menos su valor, $F - x_k$.
- **Parámetro compartido:** el forzamiento `forcing`, 8, **Live**, de modo que en la aplicación de escritorio se puede cambiar mientras avanza la ejecución (de 0 a 16).
- **Configuración de ejecución «30 time units»:** Adaptativo (Dormand–Prince) con una tolerancia relativa de 1e-8, un paso global de 0,001 y una muestra cada 0,01. Ejecútela durante 30. Los valores no tienen unidad; una unidad de tiempo son los 5 días que le dio Lorenz, escrita como un segundo.
- **Estado inicial:** cada punto en 8, el estado estacionario del anillo, y Site 1 (rojo) en 8,01.
- **Configuración del gemelo en vivo:** guardada con el ejemplo para la grabación `lorenz96Readings.csv` (abajo): la lectura de cada punto, de `site1` a `site40`, asignada a su valor y estimada, de modo que **Gemelo en vivo** se abre con ella lista.

## Ecuaciones

### Las ecuaciones de balance

El modelo de Lorenz, para $k = 1, \dots, 40$ alrededor del anillo ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$):

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

Los términos cuadráticos llevan los valores alrededor del anillo, como una advección, y conservan la energía total $\tfrac{1}{2}\sum x_k^2$; el término lineal la amortigua y el forzamiento la alimenta.

### Como contribuciones de relaciones y términos fuente

Una relación en Konjugate une dos nodos, y el término cuadrático multiplica valores de tres puntos distintos del propio $k$. Por eso cada punto guarda una copia del valor de su vecino izquierdo, $\ell_k = x_{k-1}$, y el término se reparte entre los dos vecinos:

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{desde el punto } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{desde el punto } k-1} \; \underbrace{-\,x_k + F}_{\text{término propio}}$$

La copia es una Update: se fija al final de cada paso global, así que dentro de un paso conserva el valor del inicio del paso, y un vecino se lee hasta un paso tarde. Con el paso global de 0,001 esto aparta el anillo del Lorenz-96 exacto en 0,002 (media cuadrática sobre los puntos) tras 0,05, el tiempo entre lecturas en el gemelo de abajo, y en 0,09 tras una unidad de tiempo; una ejecución exacta que empieza a 0,002 se ha apartado 0,035 tras una unidad de tiempo. Un paso global mayor hace la diferencia mayor en proporción. Cada punto deja asentarse sus Updates, de modo que un valor puesto desde fuera (el estimador del gemelo moviendo sus copias) vuelve a fijar su copia de inmediato.

## Comportamiento esperado

Desde el reposo en 8 con Site 1 empujado, el empujón crece alrededor del anillo: en $t = 1$ los valores están entre 4,4 y 10,9 y en $t = 2$ entre −7,8 y 10,2, y desde entonces es caótico. Después de $t = 10$ los valores promedian 2,46 con una desviación estándar de 3,69 (Sakov y Oke: 2,34 y 3,66, en una ejecución mucho más larga). Baje el forzamiento durante la ejecución para ver lo que describe Lorenz: con forzamientos muy pequeños cada punto decae al valor estacionario $F$, con algo mayores la mayoría de las ejecuciones se repiten, y con mayores aún el anillo es caótico.

El experimento gemelo de Sakov y Oke: una ejecución «verdadera» del anillo, desde un estado en su atractor, leída en cada punto cada 0,05 con un ruido de 1 durante 50 unidades de tiempo, es `examples/dataSources/lorenz96Readings.csv`. El ejemplo guarda para ella la configuración de un gemelo en vivo: **Estimar** en cada punto con ese ruido, 40 miembros, un paso en cada lectura, y cada punto puede derivar 0,06 por paso más allá de lo que dice el modelo (16,1 por hora, como lo escribe la vista de ingeniería). En la ventana del gemelo, **Demostraciones** › **Un anillo caótico** abre el ejemplo y le reproduce la grabación tan rápido como el gemelo puede seguir, unos tres minutos, ya que cada paso tarda más que los 0,05 de datos que cubre. Su aviso de deriva está desactivado: en un anillo caótico el modelo por sí solo se aleja de las lecturas en uno o dos segundos haga lo que haga el gemelo, así que el aviso estaría siempre encendido. Lo que dice que el gemelo funciona es lo cerca que su estimación se mantiene de la verdad, y medirlo requiere una verdad conocida; en la sala, el salto de cada punto en cada paso se mantiene dentro de la dispersión de sus lecturas. Aun así, un punto aparece de vez en cuando inclinado por encima o por debajo de sus lecturas, por la misma razón, y luego vuelve; la estimación se mantiene al paso. Promediada sobre los pasos posteriores a 20 unidades de tiempo, la estimación del gemelo está a 0,30 de la verdad (media cuadrática sobre los puntos), un tercio del error propio de las lecturas, 1,0; una estimación con la media a largo plazo estaría a 3,6. Un filtro de Kalman por conjuntos independiente en NumPy, con la misma deriva, da 0,290 ± 0,017 en cinco ejecuciones sobre las mismas lecturas. El filtro de Sakov y Oke, que multiplica la dispersión de los miembros por 1,06 tras cada paso en lugar de la deriva, da 0,22 (0,217 sobre estas lecturas). Con una deriva de 0,03 la ejecución del gemelo mantuvo el rumbo (0,34), pero una de las cinco ejecuciones de NumPy lo perdió; con más deriva el error del gemelo crece (0,33 con 0,1, 0,44 con 0,25). Con 28 miembros una deriva de 0,06 pierde el rumbo y 0,1 da 0,47, frente a 0,24 con la inflación de 1,08 de Sakov y Oke. Leyendo solo un punto de cada dos, una deriva de 0,06 pierde el rumbo; con 0,1 el gemelo está a 0,43 de la verdad en los puntos que lee y a 0,51 en los que nunca lee (una inflación de 1,10 da 0,36 y 0,43).

## Simplificaciones

- Un vecino se lee hasta un paso global tarde (arriba). El ejemplo usa un paso de 0,001; un paso de 0,01 haría la diferencia diez veces mayor.
- Los valores de Lorenz son adimensionales y no representan ninguna magnitud concreta; el anillo es un banco de pruebas, no un modelo del tiempo.
- El estimador del gemelo es un filtro de Kalman por conjuntos estocástico, como en la literatura con la que se compara, pero ensancha su conjunto añadiendo deriva aleatoria a cada miembro, no multiplicando la dispersión (inflación), y no tiene localización. Sus cifras se comparan con las publicadas para el mismo número de miembros y lecturas, sin afirmar que sea el mismo método.

## Fuentes

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4–8 de septiembre de 1995, ECMWF, 1–18: el modelo y su unidad de tiempo de 5 días.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414: el anillo de 40 con un forzamiento de 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371: el experimento gemelo con cada punto leído cada 0,05, y los errores del filtro de Kalman por conjuntos en él (sus figs. 4 y 5); el tiempo de duplicación del modelo, y la media y la desviación estándar en una ejecución larga.
- P. N. Raanes y otros, [DAPPER](https://github.com/nansencenter/DAPPER) (licencia MIT): la configuración y los errores de Sakov y Oke, preparados en `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724: el filtro con observaciones perturbadas que usa el gemelo.
