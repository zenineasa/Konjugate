<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Descripción general

Un péndulo escrito como se dibuja un mecanismo, no como lo resuelve un libro de texto: la lenteja es una masa puntual con una $x$, una $y$ y dos velocidades, la varilla es una condición que se cumple en cada instante, $x^2+y^2=L^2$, y la fuerza de la varilla es un estado hallado. En las ecuaciones de la lenteja no aparece ningún ángulo. La condición solo lee la posición de la lenteja, que cambia a través de sus tasas, así que Konjugate la deriva hasta llegar a la fuerza de la varilla (dos veces hasta la velocidad a lo largo de la varilla, una vez más hasta la fuerza: índice 3), integra el modelo reducido y, después de cada paso aceptado, devuelve la lenteja a la circunferencia y su velocidad a la tangente. A su lado, el mismo péndulo escrito en su ángulo muestra dónde debería estar la lenteja.

## Estructura del modelo

- **Bob:** $x$ e $y$ (m), las velocidades $v_x$ y $v_y$ (m/s) y la **Tension** de la varilla (N), un estado hallado. Sus propias partes son la gravedad y la fuerza de la varilla a lo largo de ella; su condición **rod** mantiene la longitud de la varilla. La salida es desde el reposo, a 2 rad del punto más bajo, por encima de la horizontal. Las velocidades están marcadas como **Empieza cerca**: un valor inicial cuya velocidad tiene una parte a lo largo de la varilla se mueve la menor distancia hasta la tangente de la circunferencia, y el resumen de la simulación indica cuánto.
- **Pendulum in its angle:** $\theta$ y $\omega$, el mismo péndulo en una sola ecuación, $\ddot\theta = -\frac{g}{L}\sin\theta$, que empieza en el mismo ángulo.

La configuración de simulación es Adaptativo (Dormand–Prince 5(4)) con una tolerancia relativa de $10^{-9}$, 10 s. La lista **Condiciones** de la barra superior muestra la varilla reducida: una ecuación, índice 3.

## Ecuaciones

### La lenteja

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### La varilla y lo que implica

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

La última línea es la primera que lee $T$: da la fuerza de la varilla en cada instante, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. Las dos primeras se cumplen en cada paso aceptado porque la simulación devuelve $x$, $y$, $v_x$ y $v_y$ a ellas.

## Comportamiento esperado

La lenteja cae desde encima de la horizontal y oscila entre $\pm 2$ rad con un periodo de unos 2,67 s. Durante la simulación de 10 s, la varilla se mantiene dentro de unos $10^{-11}$ m de 1 m y la velocidad a lo largo de ella dentro de unos $4\times10^{-11}$ m/s; la lenteja está a menos de unos $2\times10^{-8}$ m de la del péndulo angular y del movimiento exacto (elíptico). La fuerza de la varilla es $m g\,(3\cos\theta - 2\cos\theta_0)$ con un margen de unos $4\times10^{-8}$ N: empuja con 4,08 N en la salida, donde la lenteja está por encima de la horizontal, y tira con 37,6 N en el punto más bajo. Al apretar la tolerancia, el error disminuye con ella.

## Simplificaciones

La varilla no tiene masa y es rígida, y el pivote no tiene fricción; no hay resistencia del aire, así que la oscilación ni crece ni decae. El movimiento es en el plano. La lenteja soltada empieza donde un péndulo es inestable, lo que la verificación del modelo anota como crecimiento que el modelo pretende.
