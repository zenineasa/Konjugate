<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Descripción general

La marcha libre de 15 centavos de KRUSTY, el reactor de uranio que la NASA y Los Álamos probaron en Nevada en 2018, tal como la describen Poston, Gibson, McClure y Sanchez (2020). El operador subió el reflector hasta que el reactor quedó 15,7 centavos supercrítico y luego lo dejó solo. La potencia subió desde una centésima de vatio con un período de 51 s, calentó los 32 kg de combustible, y el combustible, al calentarse, se dilató y devolvió el reactor: la potencia alcanzó su máximo de 3,77 kW a los 12 minutos y medio, aproximadamente, y luego cayó, y el combustible se asentó cerca de 218 °C sin que nadie hiciera nada. El modelo tiene cinco partes: cinética puntual con seis grupos de neutrones retardados, una temperatura concentrada para el combustible, otra para la estructura que calienta (sus abrazaderas y las paredes de los tubos de calor), el único termopar que estaba bien unido al combustible y un modelo Monte Carlo del núcleo en OpenMC, que da la k efectiva del reactor a la temperatura del combustible. Konjugate ejecutó ese modelo de OpenMC a ocho temperaturas del combustible y ajustó una ecuación a lo que dio; el ejemplo usa la ecuación, así que funciona en cualquier sitio, también en la edición web, con o sin OpenMC, y con ella el modelo alcanza un máximo un 5 % por encima de la potencia medida y 2 °C por encima de la temperatura medida. Un número viene de la propia medida: lo deprisa que la estructura toma calor del combustible.

## Estructura del modelo

- **Core neutronics:** un nodo con siete estados: la potencia de fisión `power`, en vatios, y seis grupos de precursores `c1` a `c6`, cada uno escrito como la potencia que darán sus neutrones retardados, también en vatios. La potencia empieza en 0,0098 W, los precursores al paso de ella en el período de 51 s, como en un reactor supercrítico desde hace tiempo.
- **Fuel:** un nodo con un estado, la temperatura del combustible `temperature`, que empieza en 292,15 K (19 °C), con su propia pequeña pérdida de calor hacia la sala.
- **Structure:** un nodo con un estado, la temperatura `temperature` de las abrazaderas y las paredes de los tubos de calor que el combustible calienta, que empieza en 292,15 K; solo toma calor del combustible.
- **Thermocouple:** un nodo con un estado, la lectura `reading` del termopar bien unido, que sigue al combustible con un retardo de 60 s.
- **OpenMC:** un nodo que ejecuta el programa de nodo de la suite OpenMC, que lee la temperatura del combustible como `fuelTemperature` y fija dos estados: `keff`, la k efectiva del reactor, y `keffStdDev`, su desviación estándar Monte Carlo. Para cada cálculo, el programa vuelve a construir el núcleo con el `build.py` de su carpeta de modelo, con el combustible dilatado como está a esa temperatura. El nodo está en uso con su versión ajustada: una ecuación de `fuelTemperature` ajustada a ocho ejecuciones del programa, que el nodo guarda junto con la ecuación. Se usa la ecuación, y OpenMC ni se carga ni hace falta.
- **Cinco relaciones:** Temperature feedback (la k efectiva de OpenMC fija la reactividad del núcleo), Fission heating (la potencia calienta el combustible), Thermocouple contact (el combustible calienta el termopar), y Heat into the structure y Heat out of the fuel (el combustible y la estructura se pasan calor por una conductancia, una relación para cada extremo).
- **Parámetros compartidos:** cada constante en un solo lugar, en la tabla de parámetros. `Reactivity inserted (dollars)` es **Live**, de 0 a 0,6, así que en la aplicación de escritorio se puede cambiar mientras corre la simulación.
- **Configuración de la simulación «Free run, 34 minutes»:** Rígido (Rosenbrock, quinto orden; Rodas5P) con una tolerancia relativa de 1e-8 y una muestra por segundo, durante 2040 s. Las unidades son SI en todo, con la reactividad insertada en dólares.

## Ecuaciones

### Las ecuaciones de balance

Cinética puntual, con $\rho_{in}$ la insertada, en dólares, y $\rho_{fb}$ la realimentación del combustible:

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La realimentación del combustible, a partir de la k efectiva a su temperatura $T$ y a temperatura ambiente:

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

La k efectiva, la versión ajustada del nodo OpenMC: el candidato que preseleccionó el ajuste de Konjugate, el logaritmo de k como una cuadrática en $\sqrt{T}$, con la raíz escalada para ir de −1 a 1 en las temperaturas ajustadas, de 290 a 1200 K:

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

El combustible, calentado por la fracción $f$ de la potencia de fisión que recibe, perdiendo un poco hacia la sala y el calor $G (T - T_s)$ hacia su estructura, con un calor específico que crece con la temperatura:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

La estructura, de masa $m_s$, con el calor específico del combustible:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

El termopar:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Como contribuciones de relaciones y términos fuente

- Los términos fuente propios del núcleo dan $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ a $\dot P$ y $a_i \beta P/\Lambda - \lambda_i C_i$ a cada $\dot C_i$.
- La versión ajustada del nodo OpenMC fija $k$ en $k(T)$ en cada paso.
- OpenMC → Core (Temperature feedback) da $(1/k_{room} - 1/k)\,P/\Lambda$ a $\dot P$.
- Core → Fuel (Fission heating) da $f P/(m\, c_p(T))$ a $\dot T$; el término fuente propio del combustible da $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) da $(T - T_{tc})/\tau$ a $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) da $G (T - T_s)/(m_s\, c_p(T_s))$ a $\dot T_s$, y Structure → Fuel (Heat out of the fuel) da $G (T_s - T)/(m\, c_p(T))$ a $\dot T$.

**Parámetros**: de Stolte et al. (2021), el benchmark de las configuraciones críticas de KRUSTY: `betaEff` β 0,0069 y `generationTime` Λ 5,2 µs, y los 32,2 kg del combustible. Los seis grupos de Keepin para la fisión rápida del U-235: rendimientos 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 y constantes de desintegración 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, los 15,7 centavos que da el período medido. El calor específico del U-10Mo según Burkes, Mickum y Wachs (2010), su ec. 1: 137, 0,0512 y 1,99e-5 en J/(kg K), lo que da 6,1 kJ/K para el combustible a 800 °C (el artículo de la prueba del sistema dice 6,0). `fuelFraction` 0,968: el 94 % de la energía de fisión se deposita en el combustible (artículo de la prueba del sistema), y el calor de desintegración añade alrededor de un 3 %. `lossCoefficient` 0,167 W/K, unos 30 W cerca de 200 °C (artículo de los experimentos críticos en caliente), `surroundings` 292,15 K y `timeConstant` 60 s para el termopar. Nuestros: `structureMass` 6,118 kg (el 19 % de los 32,2 kg del combustible) y `conductance` 1,935 W/K (la estructura sigue al combustible en 450 s a 100 °C), ambos explicados abajo; $c_0$ −0,037594, $c_1$ −0,0068242 y $c_2$ −0,0023408 de la versión ajustada; y `keffRoom` 0,9674165, la k efectiva ajustada a 292,15 K, para que la realimentación sea cero al empezar.

## Comportamiento esperado

La potencia sube con un período de 51,4 s (51,1 s medido) desde 0,0098 W y pasa de 1 kW a los 10 minutos, con el combustible todavía a 31 °C. La potencia alcanza su máximo de 3,97 kW a los 12,45 min (3,77 kW medidos, en el mismo momento), cuando el combustible, cerca de 111 °C, ha recuperado 12,2 de los 15,7 centavos, y cae a 100 W hacia los 21 minutos y a una fracción de vatio al final. El combustible llega a su máximo de 220,3 °C a los 19 minutos, el termopar 0,8 °C por debajo un minuto y medio después, frente a los 218 °C medidos a los 24 minutos (el texto del artículo dice 220 °C); después ambos se enfrían despacio, el combustible hasta 207 °C al final (212 °C medidos), mientras la estructura, que sigue calentándose, toma su calor y la sala 30 W. El combustible y el termopar están tan cerca en el máximo porque para entonces la temperatura del combustible cambia despacio, mucho más despacio que el retardo de 60 s del termopar.

La potencia máxima la fijan la realimentación y lo deprisa que se calienta el propio combustible; la temperatura después, también la estructura. Si la estructura se calienta como un solo bloque con el combustible, el modelo llega a 4,60 kW y 233 °C; sin ella, a 3,87 kW y 233 °C. La masa de la estructura fija la temperatura, y que tome su calor despacio deja que la potencia suba casi como si no estuviera. Con la realimentación del combustible del propio artículo, digitalizada de la figura 14 del artículo de la prueba del sistema y ajustada como una cuadrática en dólares ($a_1$ −0,0013714 por K, $a_2$ −3,046e-7 por K²), el modelo llega a 3,63 kW y 220,5 °C, más cerca de la potencia medida que con la nuestra; el modelo de Los Álamos, que trata por separado las abrazaderas y los tubos de calor, quedó a 1 °C de la medida.

Suba `Reactivity inserted (dollars)` para ver un pulso mayor: las marchas de 30 y 60 centavos del artículo de los experimentos críticos en caliente llegaron a potencias mayores y, en la de 60 centavos, a 467 °C, donde la vasija de vacío y el reflector, que este modelo deja fuera, también se calientan y compensan durante horas. La versión ajustada cubre el combustible de 290 a 1200 K, y una simulación que lo calienta más allá lo avisa.

## Ejecutar OpenMC en vivo

El nodo OpenMC puede ejecutar el propio OpenMC en lugar de su versión ajustada, en la aplicación de escritorio:

1. Instale la suite OpenMC desde Extensiones y dé a Konjugate un Python con OpenMC y sus datos nucleares (Configuración › Proveedores), o indique el `cross_sections.xml` de los datos en el ajuste Cross sections del nodo.
2. Guarde el ejemplo como proyecto y ponga a su lado la carpeta de ejemplo `krusty` de la suite (`samples/krusty` en la suite, con `build.py`), con el nombre `krusty`; o elija esa carpeta como Model folder del nodo.
3. En la tarjeta del nodo OpenMC, elija En vivo.

En el escritorio, el tutorial «Ejecutar OpenMC dentro de un modelo», en Tutoriales sobre este ejemplo al final de esta guía, le lleva por estos pasos con cálculos más rápidos, una simulación en vivo corta y Comparar en vivo y ajustada.

Con la precisión con la que se hizo el ajuste (300 000 neutrones en cada uno de 100 lotes activos), un cálculo tarda unos 11 minutos con 8 hilos, y el nodo calcula una vez por minuto de tiempo simulado, así que la marcha libre tarda unas 6 horas. Menos partículas la hacen más rápida y cada k efectiva más ruidosa: 15,7 centavos son solo unos 108 pcm, así que con mucho ruido la simulación sigue al ruido. Volver a ajustar… en la tarjeta vuelve a ejecutar el nodo en un intervalo de temperaturas y lo ajusta de nuevo, y Comparar en vivo y ajustada… muestra qué cambia la versión ajustada.

## Simplificaciones

- **La realimentación es nuestra.** Construimos un modelo sencillo del núcleo en OpenMC 0.16 con datos de ENDF/B-VIII.0, el `build.py` de la suite: el anillo de combustible, los tapones de BeO por encima y por debajo, el reflector radial de BeO y el blindaje de acero, con las dimensiones y masas de Stolte et al., y sin vasija de vacío, abrazaderas, tubos de calor ni aire. Para cada temperatura, el combustible se dilata según la dilatación térmica de Burkes, Mickum y Wachs (su ec. 2, el coeficiente medio desde la temperatura ambiente), hacia arriba desde su base, y sus secciones eficaces se ensanchan. Crear versión ajustada… de Konjugate lo ejecutó a ocho temperaturas que eligió entre 290 y 1200 K, con 300 000 neutrones en cada uno de 100 lotes activos en cada una, unos ±16 pcm, y ajustó ecuaciones ponderadas por ese ruido; cada ejecución queda a menos de 1,4 desviaciones estándar de la ecuación elegida. Da −0,11 centavos por K a 300 K, que suben a −0,25 centavos por K a 800 K, y 1,70 dólares desde la temperatura ambiente hasta 800 °C (el artículo de la prueba del sistema da 0,2 centavos por °C a 800 °C y 1,42 dólares). La dilatación es casi todo: a 600 K, la dilatación sola da −0,43 dólares y el ensanchamiento Doppler solo +0,02 dólares, nada dentro del ruido, como se espera de un reactor rápido.
- **Qué ecuación importa.** La simulación empieza solo 15,7 centavos, unos 108 pcm, por encima de crítico, y el valor de la ecuación a temperatura ambiente fija dónde empieza la realimentación, así que ecuaciones que siguen todas a las ocho ejecuciones dentro de su ruido dan simulaciones distintas: las que el ajuste de Konjugate considera casi tan buenas como la mejor llegan a máximos de 3,28 a 3,97 kW y de 199 a 220 °C, y una cuadrática en $T$ que probamos primero, que sigue peor a las ejecuciones, a 3,19 kW y 194 °C. Nos quedamos con la que preseleccionó Konjugate. Más ejecuciones cerca de la temperatura ambiente reducirían la dispersión.
- **Cómo se dilata el combustible importa tanto como cualquier otra cosa.** Dejamos que el combustible crezca hacia arriba desde su base. Si en cambio crece hacia abajo desde su parte superior, la realimentación es un 18–31 % más débil y el modelo llega a 272 °C; si se sube el reflector radial 2 cm, a ras de la parte superior del combustible, la realimentación es un 17 % más fuerte y el modelo llega a 196 °C. El combustible real está sujeto por abrazaderas y apoyado en un soporte, y ninguna de las dos opciones es exactamente él; los 218 °C medidos quedan dentro de este intervalo y nuestra elección cae 2 °C por encima, y el intervalo, de unos 75 °C, es la medida honesta de lo que puede decir un modelo tan sencillo.
- **La estructura viene de la medida.** La potencia medida, integrada sobre el pulso, aporta unos 1090 kJ al núcleo, que calentarían el combustible desnudo a unos 250 °C y no a 218 °C, así que alrededor de un 19 % más de masa que la del combustible (sus abrazaderas y las paredes de los tubos de calor) se calienta con él. Le damos el calor específico del combustible y dejamos que tome calor del combustible por una conductancia, ajustada para que lo siga en 450 s. Ese tiempo está elegido, no calculado: lo elegimos frente a la potencia medida y al termopar con un cálculo anterior de la realimentación, y con este, de 300 a 600 s dan máximos de 3,95 a 4,02 kW y de 219 a 222 °C, así que la elección dentro de ese intervalo importa poco. Calentada como un solo bloque con el combustible, la estructura frena el calentamiento del combustible durante el pulso, la realimentación llega tarde y el modelo alcanza un máximo un 22 % por encima de la potencia medida.
- **Una sola temperatura para el combustible.** El combustible es un bloque; su centro y su borde, su parte superior y su parte inferior, están a una misma temperatura. El termopar es un retardo sobre ella, no un modelo de dónde está.
- **Solo el combustible realimenta.** La vasija de vacío y el reflector radial también cambian la reactividad al calentarse, pero tardan horas en calentarse (artículo de la prueba del sistema, figura 14), y la simulación dura 34 minutos.
- **El punto de partida.** La figura 6 del artículo muestra la potencia desde 0,0098 W en −3,88 min de su eje; nuestra simulación empieza ahí, en 0 s, así que los tiempos del artículo son los nuestros menos 3,88 min. Los precursores empiezan al paso de la potencia en el período, como da la ecuación inhour para 15,7 centavos.

## Fuentes

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88: la marcha libre de 15 centavos, su potencia medida (figuras 6 y 7) y sus temperaturas de termopar, su período y la pérdida de calor.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117: la parte de la energía de fisión que se queda en el combustible, su masa térmica y la reactividad frente a la temperatura del combustible, la vasija de vacío y el reflector (figura 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology: β, Λ, y la geometría y las masas de nuestro modelo de OpenMC.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory: el calor específico y la dilatación térmica del combustible.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley: los seis grupos de neutrones retardados para la fisión rápida del U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97: el código de nuestro cálculo de la realimentación.
