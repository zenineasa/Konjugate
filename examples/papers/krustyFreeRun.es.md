<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Descripción general

La marcha libre de 15 centavos de KRUSTY, el reactor de uranio que la NASA y Los Álamos probaron en Nevada en 2018, tal como la describen Poston, Gibson, McClure y Sanchez (2020). El operador subió el reflector hasta que el reactor quedó 15,7 centavos supercrítico y luego lo dejó solo. La potencia subió desde una centésima de vatio con un período de 51 s, calentó los 32 kg de combustible, y el combustible, al calentarse, se dilató y devolvió el reactor: la potencia alcanzó su máximo de 3,77 kW a los 12 minutos y medio, aproximadamente, y luego cayó, y el combustible se asentó cerca de 218 °C sin que nadie hiciera nada. El modelo tiene cuatro partes: cinética puntual con seis grupos de neutrones retardados, una temperatura concentrada para el combustible, otra para la estructura que calienta (sus abrazaderas y las paredes de los tubos de calor) y el único termopar que estaba bien unido al combustible. La realimentación que devuelve el reactor, cuánta reactividad pierde el combustible al calentarse, viene de nuestro propio cálculo Monte Carlo con OpenMC y no del artículo, y con ella el modelo alcanza la potencia máxima medida con un error del 2 % y la temperatura medida con uno de 5 °C. Un número viene de la propia medida: lo deprisa que la estructura toma calor del combustible.

## Estructura del modelo

- **Core neutronics:** un nodo con siete estados: la potencia de fisión `power`, en vatios, y seis grupos de precursores `c1` a `c6`, cada uno escrito como la potencia que darán sus neutrones retardados, también en vatios. La potencia empieza en 0,0098 W, los precursores al paso de ella en el período de 51 s, como en un reactor supercrítico desde hace tiempo.
- **Fuel:** un nodo con un estado, la temperatura del combustible `temperature`, que empieza en 292,15 K (19 °C), con su propia pequeña pérdida de calor hacia la sala.
- **Structure:** un nodo con un estado, la temperatura `temperature` de las abrazaderas y las paredes de los tubos de calor que el combustible calienta, que empieza en 292,15 K; solo toma calor del combustible.
- **Thermocouple:** un nodo con un estado, la lectura `reading` del termopar bien unido, que sigue al combustible con un retardo de 60 s.
- **Cinco relaciones:** Temperature feedback (la temperatura del combustible le quita reactividad al núcleo), Fission heating (la potencia calienta el combustible), Thermocouple contact (el combustible calienta el termopar), y Heat into the structure y Heat out of the fuel (el combustible y la estructura se pasan calor por una conductancia, una relación para cada extremo).
- **Parámetros compartidos:** cada constante en un solo lugar, en la tabla de parámetros. `Reactivity inserted (dollars)` es **Live**, de 0 a 0,6, así que en la aplicación de escritorio se puede cambiar mientras corre la simulación.
- **Configuración de la simulación «Free run, 34 minutes»:** Rígido (Rosenbrock, quinto orden; Rodas5P) con una tolerancia relativa de 1e-8 y una muestra por segundo, durante 2040 s. Las unidades son SI en todo, con la reactividad en dólares.

## Ecuaciones

### Las ecuaciones de balance

Cinética puntual, con la reactividad en dólares, $\rho_{in}$ la insertada y $\rho_{fb}(T)$ la realimentación del combustible:

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La realimentación del combustible, cuadrática en su temperatura:

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

El combustible, calentado por la fracción $f$ de la potencia de fisión que recibe, perdiendo un poco hacia la sala y el calor $G (T - T_s)$ hacia su estructura, con un calor específico que crece con la temperatura:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

La estructura, de masa $m_s$, con el calor específico del combustible:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

El termopar:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Como contribuciones de relaciones y términos fuente

- Los términos fuente propios del núcleo dan $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ a $\dot P$ y $a_i \beta P/\Lambda - \lambda_i C_i$ a cada $\dot C_i$.
- Fuel → Core (Temperature feedback) da $\rho_{fb}(T)\,\beta P/\Lambda$ a $\dot P$.
- Core → Fuel (Fission heating) da $f P/(m\, c_p(T))$ a $\dot T$; el término fuente propio del combustible da $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) da $(T - T_{tc})/\tau$ a $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) da $G (T - T_s)/(m_s\, c_p(T_s))$ a $\dot T_s$, y Structure → Fuel (Heat out of the fuel) da $G (T_s - T)/(m\, c_p(T))$ a $\dot T$.

**Parámetros**: de Stolte et al. (2021), el benchmark de las configuraciones críticas de KRUSTY: `betaEff` β 0,0069 y `generationTime` Λ 5,2 µs, y los 32,2 kg del combustible. Los seis grupos de Keepin para la fisión rápida del U-235: rendimientos 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 y constantes de desintegración 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, los 15,7 centavos que da el período medido. El calor específico del U-10Mo según Burkes, Mickum y Wachs (2010), su ec. 1: 137, 0,0512 y 1,99e-5 en J/(kg K), lo que da 6,1 kJ/K para el combustible a 800 °C (el artículo de la prueba del sistema dice 6,0). `fuelFraction` 0,968: el 94 % de la energía de fisión se deposita en el combustible (artículo de la prueba del sistema), y el calor de desintegración añade alrededor de un 3 %. `lossCoefficient` 0,167 W/K, unos 30 W cerca de 200 °C (artículo de los experimentos críticos en caliente), `surroundings` 292,15 K y `timeConstant` 60 s para el termopar. Nuestros: `structureMass` 6,118 kg (el 19 % de los 32,2 kg del combustible) y `conductance` 1,935 W/K (la estructura sigue al combustible en 450 s a 100 °C), y `feedbackLinear` −0,00123636 y `feedbackQuadratic` −1,0915e-6 (en dólares por K y por K²) a partir de `referenceTemperature` 292,15 K, ambos explicados abajo.

## Comportamiento esperado

La potencia sube con un período de 51,5 s (51,1 s medido) desde 0,0098 W y pasa de 1 kW a los 10 minutos, con el combustible todavía a 31 °C. La potencia alcanza su máximo de 3,82 kW a los 12,53 min (3,77 kW medidos, 0,1 min antes), cuando el combustible, cerca de 110 °C, ha recuperado 12,4 de los 15,7 centavos, y cae a 100 W hacia los 21 minutos y a una fracción de vatio al final. El combustible llega a su máximo de 223,1 °C a los 20 minutos, el termopar 0,6 °C por debajo un minuto y medio después, frente a los 218 °C medidos a los 23 minutos (el texto del artículo dice 220 °C); después ambos se enfrían despacio, el combustible hasta 211 °C al final (212 °C medidos), mientras la estructura, que aún se calienta, toma su calor y la sala 30 W. Combustible y termopar están tan cerca en el máximo porque para entonces la temperatura del combustible cambia despacio, mucho más despacio que el retardo de 60 s del termopar.

La potencia máxima la fijan la realimentación y lo deprisa que se calienta el propio combustible; la temperatura después, también la estructura. Si la estructura se calienta como un solo bloque con el combustible, el modelo llega a 4,43 kW y 237 °C; sin ella, a 3,72 kW y 236 °C. La masa de la estructura fija la temperatura, y que tome su calor despacio deja que la potencia suba casi como si no estuviera. Con la realimentación del combustible del propio artículo, digitalizada de la figura 14 del artículo de la prueba del sistema y ajustada de la misma manera ($a_1$ −0,0013714, $a_2$ −3,046e-7), el modelo llega a 3,61 kW y 220 °C, más cerca de la medida que con la nuestra; el modelo de Los Álamos, que trata aparte las abrazaderas y los tubos de calor, quedó a 1 °C.

Suba `Reactivity inserted (dollars)` para ver un pulso mayor: las marchas de 30 y 60 centavos del artículo de los experimentos críticos en caliente llegaron a potencias mayores y, en la de 60 centavos, a 467 °C, donde la vasija de vacío y el reflector, que este modelo deja fuera, también se calientan y compensan durante horas.

## Simplificaciones

- **La realimentación es nuestra.** Construimos un modelo sencillo del núcleo en OpenMC 0.16 con datos de ENDF/B-VIII.0: el anillo de combustible, los tapones de BeO por encima y por debajo, el reflector radial de BeO y el blindaje de acero, con las dimensiones y masas de Stolte et al., y sin vasija de vacío, abrazaderas, tubos de calor ni aire. Calentamos el combustible a 293, 400, 500, 600, 800, 1000 y 1200 K, dejándolo dilatarse según la dilatación térmica de Burkes, Mickum y Wachs (su ec. 2, el coeficiente medio desde la temperatura ambiente) y ensanchando sus secciones eficaces, y simulamos 300 000 neutrones en cada uno de 100 lotes activos a cada temperatura, unos ±15 pcm. Una cuadrática que vale cero a temperatura ambiente, ajustada a los siete puntos por el propio ajustador de Konjugate y ponderada por su ruido, da `feedbackLinear` y `feedbackQuadratic`: −0,13 centavos por K a 300 K, que suben a −0,23 centavos por K a 800 K, y 1,63 dólares desde la temperatura ambiente hasta 800 °C (el artículo de la prueba del sistema da 0,2 centavos por °C a 800 °C y 1,42 dólares). La cuadrática no sigue de cerca los puntos: la realimentación de OpenMC cambia poco de 293 a 400 K y luego cae más deprisa, y la cuadrática es 0,05 dólares demasiado fuerte a 400 y 500 K, más del doble del ruido, y algo demasiado débil a 800 y 1000 K. La dilatación es casi todo: a 600 K, la dilatación sola da −0,43 dólares y el ensanchamiento Doppler solo +0,02 dólares, nada fuera del ruido, como se espera de un reactor rápido.
- **Cómo se dilata el combustible importa tanto como cualquier otra cosa.** Dejamos que el combustible crezca hacia arriba desde su base. Si en cambio crece hacia abajo desde su parte superior, la realimentación es un 18–31 % más débil y el modelo llega a 280 °C; si se sube el reflector radial 2 cm, a ras de la parte superior del combustible, la realimentación es un 17 % más fuerte y el modelo llega a 197 °C. El combustible real está sujeto por abrazaderas y apoyado en un soporte, y ninguna de las dos opciones es exactamente él; los 218 °C medidos quedan dentro de este intervalo y nuestra elección cae 5 °C por encima, y el intervalo, de unos 80 °C, es la medida honesta de lo que puede decir un modelo tan sencillo.
- **La estructura viene de la medida.** La potencia medida, integrada sobre el pulso, aporta unos 1090 kJ al núcleo, que calentarían el combustible desnudo a unos 250 °C y no a 218 °C, así que alrededor de un 19 % más de masa que la del combustible (sus abrazaderas y las paredes de los tubos de calor) se calienta con él. Le damos el calor específico del combustible y dejamos que tome calor del combustible por una conductancia, ajustada para que lo siga en 450 s. Ese tiempo está elegido, no calculado: de 300 a 600 s el modelo queda, en media cuadrática, a 0,08–0,10 kW de la potencia medida durante el pulso y a 7–8 °C del termopar en toda la marcha, y 450 s es el centro. Calentada como un solo bloque con el combustible, la estructura frena su calentamiento durante el pulso, la realimentación llega tarde y el modelo supera en un 17 % la potencia máxima medida.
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
