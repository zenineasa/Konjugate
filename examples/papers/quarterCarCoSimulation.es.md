<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Descripción general

Un cuarto de coche, la carrocería sobre su suspensión y la rueda sobre su neumático, pasando por un escalón de 10 cm en la carretera y dividido en dos simuladores que solo intercambian valores en cada macropaso: el problema de referencia de co-simulación de Sadjina, Kyllingstad, Skjong y Pedersen (2017). Cada simulador avanza por su cuenta entre intercambios, así que los dos nunca coinciden exactamente en la energía que pasa entre ellos, y el acoplamiento añade energía que ninguna parte del coche guarda. El ejemplo mide esa energía mientras se ejecuta, a partir de los cuatro valores que intercambian los dos simuladores y nada más.

## Estructura del modelo

- **Chassis (S1):** solo la masa de la carrocería, con su posición y su velocidad. Su entrada es la fuerza de la suspensión, mantenida durante cada macropaso; su salida es su velocidad.
- **Suspension and wheel (S2):** el muelle y el amortiguador de la suspensión, la rueda y el neumático sobre la carretera, con la posición de la carrocería que integra él mismo, la posición y la velocidad de la rueda, la velocidad de la carrocería que recibió y la fuerza de la suspensión que comunica. Avanza en 10 subpasos por macropaso, como el Euler explícito del artículo con un micropaso de una décima del macropaso.
- **Coupling energy:** la energía que ha añadido el acoplamiento, con los dos valores de acoplamiento del paso anterior.
- **Cuatro relaciones:** la fuerza de la suspensión hacia la carrocería, la velocidad de la carrocería hacia S2 y los valores de acoplamiento hacia la comprobación de energía.
- **Parámetros compartidos:** cada constante en un solo lugar de la tabla de parámetros. La altura de la carretera está **En vivo**: en la aplicación de escritorio se puede cambiar durante la simulación, y cada cambio de altura es un nuevo escalón en el que el acoplamiento puede equivocarse.
- **Configuración de simulación «Macro step 1 ms»:** Euler, node by node, con un paso global de 1 ms, el macropaso, y una muestra en cada macropaso. Ejecútela durante 4 s. Cada nodo lee a los demás tal como estaban al inicio del paso global, que es exactamente una co-simulación con sus entradas constantes durante cada macropaso; cambie el paso global para cambiar el macropaso.

## Ecuaciones

### Las ecuaciones de balance

El cuarto de coche (la ec. 18 del artículo), con $z_c$ y $z_w$ las alturas de la carrocería y de la rueda y $z$ la de la carretera:

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 recibe $F_c$ y devuelve $\dot{z}_c$; S2 recibe $\dot{z}_c$ y devuelve $F_c$ (ec. 20). Cada uno mantiene lo que recibió de $t_i$ a $t_{i+1}$. La energía que añade el acoplamiento durante el macropaso es

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

la energía residual del artículo (su ec. 10) con el signo de la energía añadida: cero cuando el acoplamiento transmite exactamente lo que recibe.

### Como contribuciones de relaciones y términos fuente

- El término fuente propio de la carrocería da $\dot{z}_c = v_c$; la relación desde S2 da $\dot{v}_c = -F_c/m_c$, con $F_c$ tal como S2 lo comunicó al inicio del paso.
- Los términos fuente propios de S2 dan $\dot{z}_c = u$, $\dot{z}_w = v_w$ y $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, con $F$ la fuerza del muelle y el amortiguador a partir de sus propios estados y la velocidad recibida $u$, y fijan la fuerza comunicada con la misma fórmula al final de cada paso.
- La relación desde la carrocería fija $u$, la velocidad que S2 mantiene durante el paso siguiente.
- La comprobación de energía guarda $u$ y $F$ del paso anterior y suma $u_{\text{before}}\,F - F_{\text{before}}\,u$ como su tasa, de modo que acumula la energía con un macropaso de retraso.

**Parámetros**: `mc` 400 kg, `mw` 40 kg, `kc` 15 000 N/m, `kw` 150 000 N/m, `dc` 1000 N s/m, `nd` 0,5 (amortiguación lineal) y la altura de la carretera `road` 0,1 m, la tabla II del artículo. Todo empieza en reposo a altura 0, así que el muelle del neumático guarda 750 J al inicio.

## Comportamiento esperado

La carrocería sube hasta 16,2 cm a los 0,48 s y vuelve a estar a menos de 1 mm de los 10 cm del escalón a los 3,94 s. En esos 4 s con un macropaso de 1 ms, la energía del acoplamiento llega a 6,35 J, frente a los 750 J guardados en el neumático al inicio. El artículo da 6,4 J. De ellos, 5,48 J se añaden en el primer medio segundo, mientras más energía pasa entre los dos simuladores.

Comparada con el mismo cuarto de coche como un solo modelo, ejecutado con Adaptive a una tolerancia relativa de 1e-12, la potencia que la carrocería pasa a la suspensión, $\dot{z}_c F_c$, se equivoca en 1,23 W de media durante los 4 s, y vale 0,39 W de media donde el modelo único no da ninguna. El artículo da 1,3 W y 0,4 W. La mitad de la potencia por paso de la comprobación de energía, que el artículo usa para estimar el primer error solo a partir de los valores de acoplamiento, vale 1,15 W de media. Con el amortiguador no lineal del artículo ($d_c$ = 900, $n_d$ = 1,5), ejecutado durante 2 s, los tres valores son 0,60 W, 3,6 W y 4,8 J; el artículo da 1, 4 y 5 con una cifra.

El error crece al mismo ritmo que el macropaso: a 0,1 ms la potencia se equivoca en 0,121 W de media, a 1 ms en 1,23 W y a 10 ms en 14,5 W, como muestra la figura 4 del artículo. Ejecutada el tiempo suficiente, la co-simulación se amortigua con un macropaso de 53,0 ms y crece sin fin con 53,5 ms. El artículo dice que se vuelve inestable hacia 58,5 ms; dentro de una simulación de 4 s, la mayor fuerza del último segundo supera por primera vez a la mayor del primer segundo entre 58,5 y 59 ms.

## Simplificaciones

- La carretera es un único escalón al inicio, como en el artículo; el coche no avanza por ella.
- La salida de S1, la velocidad de la carrocería bajo una fuerza mantenida, es exacta: el Euler explícito integra exactamente una aceleración constante. Solo S2 comete un error propio, con sus 10 subpasos de Euler.
- La comprobación de energía usa la regla del rectángulo del artículo, un valor por macropaso, y lo suma con un macropaso de retraso.
- La ec. 10 del artículo tomada literalmente, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ con la entrada $-F_c$ de S1, da los mismos 6,35 J con el signo contrario; la energía que el artículo da como añadida es esta.
- El artículo no dice cuánto dura el caso lineal; 4 s, la duración de su figura 6, dan sus números.
- El macropaso adaptativo del artículo, el método que propone, no forma parte de este ejemplo: aquí todos los macropasos son iguales.

## Fuentes

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([preprint](https://arxiv.org/abs/1602.06434)): el problema de referencia, su división en dos simuladores, sus parámetros, la energía residual y sus resultados con un macropaso constante.
