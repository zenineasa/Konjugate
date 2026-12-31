<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Descripción general

Una habitación de 2,44 m de lado, según la sección 4.2 de Zuo, Wetter, Tian, Li, Jin y Chen (2016): el aire entra a 22,2 °C por una rendija bajo el techo de una pared y sale por una rendija a ras del suelo de la pared opuesta, y un controlador PI añade calor al aire para mantener la habitación a 30 °C. El modelo tiene dos habitaciones una junto a otra, cada una con su propia copia del mismo controlador. La primera es la habitación perfectamente mezclada de la simulación de edificios, una sola temperatura del aire para toda la habitación, con los números de la habitación independiente del artículo. La segunda es la habitación calculada por OpenFOAM, su flujo de aire y su temperatura en 57.996 celdas, como nodo de la suite de OpenFOAM. La habitación mezclada necesita 614 W para mantenerse a 30 °C. La habitación de OpenFOAM necesita 314 W, más o menos la mitad: la caja caliente sobre su suelo, que la habitación mezclada omite como la del artículo, le da unos 100 W, su techo y sus paredes toman menos calor del que les hace tomar una sola temperatura para todo su aire, y el aire que sale a ras del suelo está más frío que la media de la habitación y se lleva menos calor. Su zona ocupada, por debajo de 1,22 m, también está más fría que su media. Konjugate ejecutó la habitación de OpenFOAM con cuatro potencias de calefacción y ajustó ecuaciones a donde se estabilizó; el ejemplo ejecuta las ecuaciones, así que funciona en cualquier sitio, también en la edición web, con o sin la suite de OpenFOAM. Con la suite y OpenFOAM en la aplicación de escritorio, el nodo de OpenFOAM ejecuta el propio OpenFOAM.

## Estructura del modelo

- **Well-mixed room:** un nodo con un estado, la temperatura del aire `temperature`, que empieza en 295,35 K (22,2 °C), la temperatura de la entrada. Su parte propia es el calor que el flujo de aire trae y se lleva y el calor que su techo, su suelo y sus paredes intercambian con él.
- **OpenFOAM room:** un nodo ejecutado por el programa de nodo de la suite de OpenFOAM, con el caso del ejemplo Ventilated room, paper's flow de la suite. Lee `heating`, el calor añadido uniformemente al aire en todas sus celdas, en vatios, y fija tres estados: `roomTemperature`, la temperatura media del aire de la habitación, `occupiedTemperature`, la media por debajo de la parte superior de la caja del suelo, a 1,22 m, y `outletTemperature`, la media sobre la salida. El nodo se usa como su versión ajustada: una ecuación de `heating` para cada salida, ajustada a cuatro ejecuciones del caso, que el nodo guarda con las ecuaciones. Se ejecutan las ecuaciones, y ni la suite ni OpenFOAM se cargan ni se necesitan.
- **Heating:** un nodo con un estado, `heating`, el calor que recibe la habitación de OpenFOAM, fijado por su controlador.
- **Dos controladores PI,** uno para cada habitación, cada uno de cuatro nodos: Error (la consigna menos la temperatura de la habitación), Integral (la integral del error), Demand (las acciones proporcional e integral sumadas) y Heater (la demanda limitada entre 0 y el límite del calefactor). El Heater de cada controlador calienta su habitación mediante una relación llamada Heating.
- **Parámetros compartidos:** cada constante en un solo lugar, en la tabla de parámetros. `Set point`, `Controller gain` e `Integral time` son **Live**, así que en la aplicación de escritorio pueden cambiarse mientras avanza la ejecución, para las dos habitaciones a la vez.
- **Configuración de la simulación «Heating, 800 s»:** un paso y una muestra cada 6 s, durante 800 s. Las unidades son SI en todo el modelo.

## Ecuaciones

### Las ecuaciones de balance

La habitación mezclada, de volumen $V$, en la que entra aire de densidad $\rho$ y calor específico $c_p$ con un caudal $F$ y a la temperatura $T_{in}$, con el calor $Q$ añadido y con su techo, su suelo y sus paredes a temperaturas fijas que intercambian calor con ella mediante un coeficiente $h$:

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

La versión ajustada de la habitación de OpenFOAM: los candidatos que preseleccionó el ajuste de Konjugate, cada uno un polinomio del calor, con el calor escalado para ir de −1 a 1 en el intervalo ajustado, de 0 a 596 W:

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Cada controlador, con el error $e$ y su integral $I$:

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

El segundo término de $dI/dt$ impide que la integral se dispare mientras el calefactor está limitado a 0 o a su límite; en otro caso vale cero.

### Como contribuciones de relaciones y términos fuente

- El término fuente propio de la habitación mezclada aporta $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ a $\dot T$.
- Heater → Well-mixed room (Heating) aporta $Q/(\rho\, c_p V)$ a $\dot T$.
- Heater → Heating (Heating) fija el calor que recibe la habitación de OpenFOAM en $Q$.
- La versión ajustada del nodo de OpenFOAM fija a partir de él $T_{room}$, $T_{occupied}$ y $T_{outlet}$ en cada paso.
- En cada controlador: habitación → Error (Error) fija $e$, Error → Integral (Integrating) aporta $e$ a $\dot I$, Demand → Integral (Anti-windup) le aporta $(Q - u_d)/K_p$, Error → Demand (Proportional) e Integral → Demand (Integral action) fijan $u_d$, y Demand → Heater (Limit) fija $Q$.

**Parámetros**: de Zuo et al. (2016): los 2,44 m de lado de la habitación, $V$ 14,53 m³; la entrada a 22,2 °C, de 0,03 m de alto a lo largo de la pared de 2,44 m, a 0,455 m/s, $F$ 0,0333 m³/s; el techo a 25,8 °C, el suelo a 26,9 °C y las paredes a 27,4 °C; $h$ 3 W/(m² K), que dan sus flujos de calor a 30 °C (más abajo); y la consigna $T_{set}$ 30 °C. $A_c$ 5,954 m², $A_f$ 4,465 m² (el suelo menos la base de la caja, de 1,22 m de lado) y $A_w$ 23,55 m² (las paredes menos las dos rendijas). $\rho$ 1,2 kg/m³ y $c_p$ 1006 J/(kg K). Nuestros: la ganancia del controlador $K_p$ 50 W/K y el tiempo integral $T_i$ 60 s, que el artículo no da, y el límite del calefactor $Q_{max}$ 4 kW, que sugiere su figura 14b; los coeficientes de la versión ajustada, de ejecuciones de la habitación de OpenFOAM, más abajo.

## Comportamiento esperado

La habitación mezclada empieza a los 22,2 °C de la entrada con su calefactor a 390 W, se calienta con una constante de tiempo de unos dos minutos, llega a 30 °C a los 312 s y alcanza su máximo de 30,39 °C a los 462 s, con su calefactor como mucho a 735 W, y se estabiliza en 30,08 °C con 614 W hacia los 800 s. Sin calefacción se estabilizaría en 25,7 °C, los 25,7 °C del artículo para su habitación independiente. A 30 °C su pared este toma 45 W del aire y su suelo 42 W, los 45 W y 42 W del artículo (su figura 14d), y el aire que sale 314 W.

La versión ajustada de la habitación de OpenFOAM es donde la habitación se estabiliza para un calor dado, así que responde dentro de una ventana, sin los minutos que tarda el aire en calentarse: con los primeros 390 W del controlador está de inmediato a 30,69 °C, el controlador reduce, y oscila por encima y por debajo de 30 °C durante medio minuto antes de que la integral la haga subir de forma regular. Está a menos de 0,1 °C de 30 °C desde los 534 s y termina en 29,98 °C con 314 W, su zona ocupada a 29,82 °C y su salida a 29,05 °C. Sin calefacción se estabiliza en 26,9 °C, frente a los 26,8 °C de la simulación acoplada del artículo.

Así, la misma habitación, mantenida a la misma temperatura por el mismo controlador, necesita más o menos la mitad del calor en cuanto no se supone mezclado su aire. De los 614 W de la habitación mezclada, el aire que sale se lleva 314 W y su techo, su suelo y sus paredes toman 300 W. En la habitación de OpenFOAM ejecutada en vivo, de 600 a 800 s, la caja aporta 100 W, el techo, el suelo y las paredes toman 141 W, y el aire sale a 29,1 °C y se lleva 278 W, mientras la habitación, que aún se enfría desde más de 30 °C, cede unos 40 W del calor que guarda su aire.

Suba `Controller gain` y las dos habitaciones responden más rápido, con oscilaciones mayores en la de OpenFOAM. Por encima de unos 105 W/K, el inverso de cuánto se calienta su versión ajustada por cada vatio, oscilaría más en cada ventana en lugar de menos; el control de la ganancia se detiene en 90 W/K. Ponga `Set point` entre 20 y 35 °C para mantener otra temperatura: por debajo de los 25,7 °C y 26,9 °C en que cada habitación se estabiliza sin calefacción, su calefactor queda apagado.

## Ejecutar OpenFOAM en vivo

La habitación de OpenFOAM puede ejecutar el propio OpenFOAM en lugar de su versión ajustada, en la aplicación de escritorio:

1. Instale OpenFOAM (la v2512 de openfoam.com es con la que se comprobó la suite) y la suite de OpenFOAM desde Extensiones.
2. Guarde el ejemplo como proyecto y ponga a su lado la carpeta del ejemplo Ventilated room, paper's flow de la suite (`samples/ventilatedRoomPaper` en la suite), con el nombre `ventilatedRoomPaper`; o elija esa carpeta como caso del nodo.
3. En la tarjeta de la habitación de OpenFOAM, elija En vivo.

Cada ventana de 6 s son 60 pasos de tiempo del caso de 0,1 s. En cuatro núcleos de un portátil de 2019 cada ventana tardó unos 36 s, así que los 800 s tardaron 82 minutos. En vivo, la habitación se calienta a lo largo de minutos, cosa que la versión ajustada no puede hacer: llega a 30 °C a los 210 s, se pasa hasta 31,2 °C a los 366 s, porque su aire aún se está calentando cuando el controlador reduce, y está a 29,98 °C a los 800 s con 280 W, su zona ocupada a 29,68 °C, aún estabilizándose, con su calor subiendo de nuevo a medida que se agota el calor de su sobreoscilación. Volver a ajustar… en la tarjeta ejecuta de nuevo la habitación con potencias que elige y la ajusta de nuevo, y Comparar en vivo y ajustada… muestra lo que cambia la versión ajustada.

## Simplificaciones

- **El control es nuestro.** Zuo et al. conectan un controlador PI al calor añadido al aire de la habitación, como aquí, pero no dan sus ganancias. Las nuestras son moderadas porque la habitación ajustada no tiene capacidad calorífica: es donde la habitación se estabiliza para un calor dado, así que una ganancia por encima de unos 105 W/K corregiría de más en cada ventana. Con 50 W/K y 60 s la habitación mezclada tarda cinco minutos en llegar a 30 °C, donde la del artículo tarda menos de uno; el calor en que se estabiliza cada habitación no depende de las ganancias.
- **La versión ajustada es donde la habitación se estabiliza.** Crear versión ajustada… de Konjugate ejecutó la habitación de OpenFOAM con 0, 56, 394 y 596 W, cada potencia mantenida durante 960 s, unas seis constantes de tiempo de la habitación, y tomó la media de cada salida en los últimos 120 s, ya que las temperaturas de una habitación calentada oscilan hasta un kelvin aun estabilizada. La temperatura de la habitación sigue una recta por las cuatro ejecuciones con un error de 0,22 °C como mucho, la de la zona ocupada una cuadrática con 0,04 °C. A 30 °C la recta queda unos 0,1 °C por debajo de las ejecuciones, así que la habitación ajustada necesita unos 10 W más de lo que necesitarían ellas. La versión ajustada omite cómo llega la habitación hasta ahí: con OpenFOAM en vivo, la habitación se calienta a lo largo de minutos y se pasa (más arriba).
- **Dos habitaciones, un artículo.** El artículo da el flujo de aire de la habitación como 0,455 m/s por la entrada, un tercio de los 1,37 m/s del experimento de Wang y Chen (2009) en que se basa. Usamos los 0,455 m/s del artículo. El ejemplo Ventilated room de la suite, a los 1,37 m/s del experimento, queda a menos de 0,4 °C y 0,05 m/s de las mediciones de Wang y Chen.
- **La habitación calentada del artículo no cuadra.** La habitación independiente del artículo, a 30 °C, pierde 45 W por su pared este y 42 W por su suelo (su figura 14d), lo que con las temperaturas de las paredes da $h$ 3 W/(m² K) y, con el flujo de aire del artículo, 614 W en total, como en nuestra habitación mezclada. Su figura 14b muestra alrededor de 1,0 kW, que necesitaría un flujo de aire de 0,074 m³/s, más del doble del del artículo. Su habitación acoplada a 30 °C necesita 1,8 kW, 3,2 °C por encima de sus 26,8 °C sin calefacción, unos 560 W por grado, donde nuestra habitación de OpenFOAM necesita unos 105 W por grado. No sabemos de dónde viene la diferencia.
- **La caja se omite en la habitación mezclada.** La habitación independiente del artículo omite la caja caliente del suelo, y la nuestra también. La habitación de OpenFOAM la tiene, a 36,7 °C, y le da unos 100 W a 30 °C.
- **Calor añadido uniformemente al aire.** El calor entra en cada celda de la habitación de OpenFOAM en proporción a su volumen, como lo añade el modelo acoplado del artículo, no desde un calefactor en un lugar.
- **Las paredes se mantienen a temperaturas fijas.** Sus temperaturas son las del experimento, y no se calientan con el aire. La turbulencia de la habitación de OpenFOAM es el modelo k-épsilon RNG con funciones de pared; la habitación acoplada del artículo se calcula con un modelo de dinámica de fluidos rápida (fast fluid dynamics), laminar, en 20 por 20 por 20 celdas.

## Fuentes

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381: la habitación, sus modelos independiente y acoplado, sus temperaturas y flujos de calor sin calefacción y a 30 °C (sección 4) y el control PI de su calor.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119: el experimento en que se basa la habitación, su flujo de aire y sus temperaturas medidos.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631: OpenFOAM, el código de nuestra habitación.
