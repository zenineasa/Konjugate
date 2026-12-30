<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Descripción general

Un mecanismo de biela-manivela movido por un par, con todas las barras rígidas y todas sus fuerzas halladas. El pasador de la manivela y el deslizador son masas puntuales escritas en $x$ e $y$; la manivela y la biela son relaciones que solo mantienen sus longitudes (la plantilla **Rigid rod**), y la guía del deslizador lo mantiene sobre el eje $x$. La fuerza de la manivela, la fuerza de la biela y la fuerza normal de la guía son estados hallados, conectados de vuelta a las masas como relaciones corrientes. A diferencia del cuadrilátero rígido, cuyo pasador no tiene masa y se coloca donde se encuentran las barras, aquí las masas se mueven bajo fuerzas, así que las longitudes son condiciones sobre posiciones que cambian a través de sus tasas: Konjugate las deriva dos veces para llegar a las fuerzas (índice 3) y devuelve las masas a las restricciones después de cada paso aceptado.

## Estructura del modelo

- **Ground pivot A:** el pivote fijo de la manivela en el origen; su posición nunca se mueve.
- **Crank pin B:** 0,5 kg, empieza en lo alto de la manivela, en reposo; la **Crank force** (N) de la manivela se halla.
- **Slider C:** 1 kg sobre su guía, frenado por un amortiguador de 5 N s/m; la **Rod force** de la biela y la **Normal force** de la guía (N) se hallan. Su $x$ empieza cerca: la simulación lo pone donde la biela encuentra la guía.
- **Crank:** una barra rígida de 0,1 m de A a B. **Connecting rod:** una barra rígida de 0,3 m de B a C.
- **Crank force, Drive torque, Rod force on B, Rod force on C:** cada una en $x$ y en $y$. El par motor de 1 N m actúa sobre el pasador como $\tau/r$ perpendicular a la manivela, y es un control en vivo.

La configuración de simulación es Adaptativo con una tolerancia relativa de $10^{-9}$, 5 s. La lista **Condiciones** muestra tres ecuaciones reducidas con índice 3.

## Ecuaciones

### Las masas

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

La fuerza de cada barra actúa a lo largo de la barra: su tensión hallada por el vector unitario entre sus extremos.

### Las condiciones

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Comportamiento esperado

La manivela se acelera bajo el par mientras el deslizador amortiguado la frena, y la velocidad tiende al punto en que el amortiguador absorbe toda la potencia del accionamiento. Tras 5 s, la manivela gira a unos 39,5 rad/s (377 rpm), después de haber dado unas 32 vueltas. Las barras mantienen sus longitudes dentro de unos $5\times10^{-12}$ m y el deslizador permanece en su guía con un margen de $10^{-14}$ m. Frente al mismo mecanismo escrito solo en su ángulo de manivela (una ecuación de movimiento), el ángulo de la manivela coincide dentro de unos $10^{-7}$ rad y el deslizador dentro de unos $6\times10^{-9}$ m durante toda la simulación, y la fuerza hallada de la biela, que alcanza unos 507 N, dentro de unos $10^{-4}$ N de lo que ese movimiento necesita.

## Simplificaciones

Las barras no tienen masa, las articulaciones no tienen fricción y la guía es lisa; el pasador y el deslizador son masas puntuales. El mecanismo se mueve en el plano. La manivela nunca está en una posición en la que la biela y la manivela se alineen con la guía de modo que la posición del deslizador quede indeterminada; con una biela tres veces más larga que la manivela, nunca puede ocurrir. Que la manivela se acelere desde el reposo es crecimiento que el modelo pretende, y la verificación del modelo lo anota como tal.
