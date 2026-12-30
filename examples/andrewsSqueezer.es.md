<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Descripción general

El mecanismo de compresión de Andrews, un problema de prueba clásico para sistemas mecánicos con restricciones: siete cuerpos rígidos en un plano, un motor que mueve uno de ellos y un resorte que tira de otro, unidos en lazos cerrados. Procede del IVP Test Set de Mazzia y Magherini, con su solución de referencia, y el ejemplo la reproduce en el instante del conjunto de pruebas. Los cuerpos están escritos en sus siete ángulos, las ecuaciones de movimiento son las del propio conjunto de pruebas y los lazos se cierran en cada instante mediante seis condiciones cuyos seis multiplicadores, las fuerzas en las articulaciones, se hallan. Las condiciones solo leen los ángulos, que cambian a través de sus tasas, así que Konjugate las deriva dos veces para llegar a los multiplicadores (índice 3).

## Estructura del modelo

Un solo nodo, **Squeezer**, contiene todo el mecanismo:

- **Los ángulos** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), que empiezan en los valores consistentes del conjunto de pruebas.
- **Sus tasas** (rad/s), que empiezan en cero.
- **Sus aceleraciones**, estados algebraicos: cada una se halla mediante su fila de las ecuaciones de movimiento, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **Los multiplicadores** $\lambda_1, \dots, \lambda_6$, hallados.
- **Seis condiciones**, del lazo 1 al lazo 3, cada uno en $x$ y en $y$: el cierre $g(q) = 0$.

El par del motor, 0,033 N m, es un parámetro; las masas, inercias, longitudes y el resorte son los del conjunto de pruebas, escritos en las ecuaciones. La configuración de simulación es Adaptativo con una tolerancia relativa de $10^{-10}$ sobre el intervalo del conjunto de pruebas, 0,03 s.

## Ecuaciones

### Ecuaciones de movimiento

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

Las aceleraciones y los multiplicadores se hallan juntos, un bloque de 13, a partir de las siete filas de arriba y de los cierres derivados dos veces.

## Comportamiento esperado

El motor hace girar la manivela $\beta$ unas dos vueltas y media en 0,03 s. En $t$ = 0,03 s los siete ángulos coinciden con la referencia del conjunto de pruebas en unas 9,5 cifras significativas (la mayor diferencia relativa es de unos $3\times10^{-10}$), y los lazos permanecen cerrados dentro de unos $10^{-13}$ m en cada muestra. El conjunto de benchmarks hace la misma comparación con Adaptativo, Rígido y Runge–Kutta 4.

## Simplificaciones

Ninguna propia: el modelo es el del conjunto de pruebas, incluidas sus constantes. El mecanismo sigue acelerando bajo su motor sin nada que lo limite, lo que la verificación del modelo anota como crecimiento que el modelo pretende; el intervalo de 0,03 s del conjunto de pruebas es la comparación que importa.
