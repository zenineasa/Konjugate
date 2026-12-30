<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Descripción general

La versión rígida de Four Bar Linkage, junto a su versión con resortes. La misma geometría de manivela-balancín, la misma manivela de velocidad ajustable en vivo, pero las dos barras son exactas: el pasador biela-balancín C se coloca en cada instante donde se cumplen las longitudes de ambas barras, en lugar de ser arrastrado hasta allí por resortes-amortiguadores rígidos. La $x$ y la $y$ de C son dos estados hallados (escritos **hallado** en su tarjeta, «hallado por 2 condiciones»), y cada barra es una relación que no aporta nada a ninguno de los dos pasadores y solo mantiene su longitud, una condición listada bajo **Se cumple en cada instante** en su tarjeta, que Konjugate cumple por el método de Newton en cada paso. Abra ambas y compare las barras: las de la versión con resortes se desvían unos pocos por ciento; estas se mantienen dentro de la tolerancia de la resolución.

## Estructura del modelo

- **Ground pivot A, Ground pivot D:** fijos, como en la versión con resortes.
- **Crank pin B:** movido por **Crank drive X/Y** en torno a A con la velocidad angular en vivo (2 rad/s por defecto), como en la versión con resortes.
- **Coupler-rocker pin C:** su $x$ y su $y$ son estados hallados, sin ecuación ni partes propias; sus estados de velocidad siguen en la tarjeta pero no se usan.
- **Coupler rod:** de B a C, mantiene su longitud: la condición $(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2$ con $L_c$ = 3 m.
- **Rocker rod:** de D a C, mantiene su longitud: la condición $(x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$ con $L_r$ = 2,5 m.

Las dos condiciones y los dos estados hallados de C forman un grupo, dos hallados y dos cumplidas, que se resuelve en conjunto en cada evaluación; la lista **Condiciones** de la barra superior lo muestra. La configuración de simulación es la de la versión con resortes (Euler nodo por nodo, 0,002 s, el pasador de la manivela semiimplícito), así que la comparación es en igualdad de condiciones.

## Ecuaciones

### Las ecuaciones de gobierno

Una barra rígida mantiene dos puntos a una distancia fija, que es la restricción que la versión con resortes solo aproxima:

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Al cuadrado, para no necesitar ninguna raíz cuadrada:

$$(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2, \qquad (x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$$

### Como contribuciones de relaciones y términos fuente

Ninguna barra aporta a ninguna ecuación: cada relación mantiene su longitud como una condición, y las dos condiciones juntas hallan $x_C$ e $y_C$ por el método de Newton, sin que ninguna pertenezca a una de las dos coordenadas. La manivela es como en la versión con resortes:

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Comportamiento esperado

El pasador B describe su círculo en torno a A, y C sigue la clásica curva de biela, oscilando adelante y atrás, como en la versión con resortes. En una simulación de 5 s, la biela se mantiene dentro de unos $3\times10^{-10}$ y el balancín dentro de unos $1.4\times10^{-10}$ de sus longitudes (en términos relativos), y C está a unos $10^{-9}$ m de donde se cortan las circunferencias en torno a B y D, en la rama superior donde empieza. En la versión con resortes, con la misma configuración de simulación, la biela se desvía hasta un 2,66 % y el balancín hasta un 2,40 %. La versión rígida no tiene resortes rígidos, así que tampoco tiene el límite de paso que imponen.

## Simplificaciones

El mecanismo se mueve en el plano; $z$ y los estados de orientación se conservan pero no se usan, como en la versión con resortes. C no tiene masa en la versión rígida: está donde las barras lo ponen, así que el modelo es cinemático, sin fuerzas en las barras. El método de Newton sigue la rama en la que C empieza; un mecanismo forzado a pasar por una posición en la que las barras se alinean no tendría allí una respuesta única, y este nunca llega a ella. La leve deriva hacia fuera de la manivela con Euler explícito, descrita en la versión con resortes, aparece también aquí, pero las barras en sí siguen siendo exactas.
