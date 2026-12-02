<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tank Calibration

## Descripción general

Un tanque de 50 kg de agua se calienta con un calentador eléctrico de 1 kW y pierde calor hacia la habitación, pero los dos números que deciden cómo se comporta (cuánto calor hace falta para calentar el tanque y a qué ritmo lo pierde) no se conocen bien. Este ejemplo sirve para probar el Ajuste de parámetros: el modelo empieza con estimaciones erróneas de ambos y se dan ocho horas de temperaturas del agua medidas para que el ajuste recupere los valores correctos.

## Estructura del modelo

- **Water tank:** la temperatura del agua, que empieza en los 293,15 K de la habitación
- **Electric heater:** un flujo de calor fijo de 1 kW
- **Ambient air:** un contorno de temperatura fija de 293,15 K
- **Heater input / Ambient heat loss:** las dos relaciones térmicas, que cambian ambas la temperatura del tanque
- **Water thermal capacitance:** un *parámetro compartido*, usado por las dos relaciones, de modo que ajustarlo cambia las dos a la vez
- **Heat loss coefficient:** un parámetro de la relación Ambient heat loss

Las dos incógnitas ya están marcadas como **Ajustable**, con el rango que puede tomar cada una: la capacidad térmica entre 100.000 y 600.000 J/K y el coeficiente de pérdida de calor entre 2 y 60 W/K. El modelo empieza con estimaciones de 300.000 J/K y 10 W/K.

## Ecuaciones

El tanque se calienta con el calentador e intercambia calor con la habitación:

$$C\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

Como las dos relaciones, cada una sumándose a la temperatura del tanque:

$$\dot{T} = \frac{Q_{heater}}{C} \quad\text{— \textbf{Heater input}}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C} \quad\text{— \textbf{Ambient heat loss}}$$

Al principio el tanque se calienta a $Q/C$, sea cual sea la pérdida, y se estabiliza en $T_{ambient} + Q/UA$. Así, la parte inicial de las mediciones dice cuánto vale $C$ y la parte final cuánto vale $UA$, y por eso las dos pueden obtenerse de una sola simulación.

## Calibrarlo

1. **Guarde las mediciones.** Copie la tabla de abajo en un archivo de texto y guárdelo como `tank.csv`. Cada fila es una medición cada 10 minutos durante ocho horas.
2. **Abra Ajuste de parámetros** desde la barra de herramientas y elija `tank.csv`. La columna `tankTemperature` se empareja por nombre con *Water temperature* del tanque, y las dos incógnitas aparecen como parámetros ajustables con sus rangos.
3. **Ajustar.** Antes de empezar, la tarjeta cronometra una simulación y dice cuánto debería tardar todo el ajuste. Mientras se ejecuta, el gráfico muestra la pérdida de cada simulación probada y la mejor hasta el momento, con los mejores valores encontrados al lado. Este modelo es pequeño, así que el optimizador predeterminado termina en una fracción de segundo.
4. **Revise.** Los valores ajustados deberían estar cerca de **209.000 J/K** y **20 W/K**, que son los valores con los que se generaron las mediciones; el gráfico compara las temperaturas medidas con las del modelo. Pulse **Aplicar los valores ajustados** para ponerlos en el modelo y simúlelo para ver cómo sigue los datos.
5. **Para ver una búsqueda más larga,** elija el optimizador global (ISRES) y permita 20.000 simulaciones. El gráfico se va llenando mientras busca y los números de al lado no dejan de cambiar. Pulse **Detener y usar lo mejor hasta ahora** cuando quiera: los mejores valores encontrados se conservan y pueden aplicarse, aunque la búsqueda se haya interrumpido.

```csv
time,tankTemperature
0,292.99
600,296.12
1200,298.58
1800,301.30
2400,303.96
3000,306.03
3600,308.22
4200,310.14
4800,311.93
5400,313.77
6000,315.47
6600,317.18
7200,318.41
7800,320.03
8400,321.32
9000,322.45
9600,323.76
10200,324.87
10800,325.97
11400,326.92
12000,327.88
12600,328.69
13200,329.57
13800,330.36
14400,330.98
15000,331.67
15600,332.31
16200,332.99
16800,333.68
17400,334.23
18000,334.51
18600,335.34
19200,335.71
19800,336.24
20400,336.61
21000,336.91
21600,337.06
22200,337.65
22800,337.88
23400,338.14
24000,338.79
24600,338.79
25200,339.00
25800,339.36
26400,339.47
27000,339.52
27600,339.97
28200,339.94
28800,340.30
```

## Comportamiento esperado

Con las estimaciones iniciales, el modelo se calienta demasiado despacio y se estabiliza demasiado alto, bastante lejos de las mediciones. Tras el ajuste pasa por ellas dentro del ruido de las mediciones, de unos 0,15 K, y se calienta de 293 K a unos 340 K al final de las ocho horas, todavía subiendo lentamente hacia 343 K.

## Probar con un objetivo

La misma tarjeta puede ajustar hacia una meta en lugar de hacia unos datos. Elija **Optimizar un objetivo**, ponga la meta en **Maximizar** y escriba el objetivo en el editor, que funciona como la ecuación de una relación: haga clic en **final** en Resúmenes y luego en Water tank · Water temperature en Estados, de modo que se lea como el valor final de la temperatura del agua. Configure cada simulación para que dure 28800 s con un paso de 600 s y ejecútelo: la búsqueda lleva los dos parámetros a sus límites inferiores, ya que una masa térmica menor se calienta más rápido y un coeficiente de pérdida menor pierde menos calor, y el gráfico de progreso muestra la temperatura final subiendo en lugar de una pérdida bajando. Añada un límite con el signo más junto a Límites, por ejemplo que el máximo de la temperatura del agua se quede en 340 como mucho, y vuelva a ejecutarlo para ver cómo la búsqueda se asienta justo por debajo. Aplique un resultado solo si quiere conservarlo; el modelo calibrado es el que hay que conservar.

## Escribir el objetivo como un programa

Algunas metas no son una fórmula: cuánto tarda el agua en asentarse cerca de una temperatura, o cuánto la sobrepasa. En **Optimizar un objetivo**, elija **Programa Python** (o **Programa C++**) y parta de una de las plantillas. **Error cuadrático frente a datos medidos** es de nuevo la calibración, escrita como un programa: añada los datos medidos, mantenga sus dos claves enlazadas a Water tank · Water temperature y a la columna medida, y ejecútelo: encuentra los mismos 209000 J/K y 20 W/K. **Tiempo de establecimiento hasta un objetivo** lee una clave, la respuesta, y devuelve cuánto tiempo después del inicio se mantiene dentro del 2 % del objetivo; fije el objetivo en el programa, enlace la clave a la temperatura del agua, elija **Minimizar** y ejecútelo para ver qué tanque se asienta antes. El programa se ejecuta en un proceso propio, que se inicia una sola vez para todo el ajuste, así que un error en él hace fallar una prueba, mostrando su mensaje, y nunca la aplicación.

## Simplificaciones

El agua está perfectamente mezclada, la temperatura de la habitación y la potencia del calentador se mantienen fijas, y las mediciones son sintéticas: la salida del propio modelo con los valores verdaderos, más un poco de ruido aleatorio.
