<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Descripción general

Ocho máquinas en una pequeña red eléctrica, cuatro generadores y cuatro consumidores unidos por diez líneas de transmisión: la red con la que Dirk Witthaut y Marc Timme (2012) mostraron la paradoja de Braess en una red eléctrica. Cada máquina gira con los 50 Hz de la red, y la red funciona mientras todas siguen sincronizadas, cada una con su propia fase fija. Si cada línea puede llevar 1,03 veces la potencia que produce una máquina, lo consiguen. Construya una segunda línea junto a una de ellas, más capacidad sin quitar nada, y la red ya no puede seguir sincronizada: se parte en dos mitades que giran a velocidades distintas, un apagón en una red real.

## Estructura del modelo

- **Generator 2, 3, 4, 7 y Consumer 1, 5, 6, 8:** un nodo por máquina, numerado como en el artículo, cada uno con dos estados: su fase $\varphi$ en rad, medida respecto a los 50 Hz de la red, y su desviación de frecuencia $\omega$ en rad/s, nula mientras gira sincronizada. Un generador inyecta la potencia $P$ en la red, un consumidor la extrae, y cada máquina está amortiguada por $\alpha$.
- **Diez líneas de transmisión, veinte relaciones:** las líneas 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 y 6–1, cada una como dos relaciones, una hacia la máquina de cada extremo. Una línea transporta potencia según el seno de la diferencia de fase entre sus extremos, como mucho su capacidad $K$.
- **Parámetros compartidos:** cada constante en un solo lugar en la tabla de parámetros. La capacidad de las líneas y la ampliación de la línea 3–4 son **En vivo**, así que en la aplicación de escritorio se pueden cambiar durante la simulación. La ampliación sigue una programación: 0, la red tal como la empieza el artículo, hasta los 100 s, y después 1,03, una segunda línea junto a la línea 3–4. Quite la programación en la tabla de parámetros para mantener la red como la empieza el artículo.
- **Configuración de simulación «200 seconds»:** Adaptive (Dormand–Prince) con una tolerancia relativa de 1e-8, un paso global de 0,01 s y una muestra cada 0,1 s, durante 200 s. Las potencias y capacidades están en las unidades del artículo, con $P = 1$. Una simulación sin cambios muestra cómo la red se sincroniza, recibe la ampliación a los 100 s y se rompe.

## Ecuaciones

### Las ecuaciones de balance

El modelo de red eléctrica del artículo (Witthaut y Timme 2012, ec. 1): la fase de cada máquina $j$ respecto a la referencia de la red es impulsada por su potencia, amortiguada y atraída por cada línea que llega a ella,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

con $P_j = +P$ para un generador y $-P$ para un consumidor, $K_{ij} = K$ para cada línea y $K_{34} = K + \Delta K$ para la línea 3–4. La red gira sincronizada cuando cada $\dot{\varphi}_j = 0$: cada línea lleva entonces una potencia fija $K_{ij}\sin(\varphi_i - \varphi_j)$ y las potencias se equilibran en cada máquina. Una línea lleva como mucho $K_{ij}$, y alrededor de cada ciclo de líneas las diferencias de fase deben sumar un número entero de vueltas, ya que cada máquina tiene una sola fase. En esta red, con $\Delta K = 0$, ese estado solo existe cuando

$$K \geq K_c = P$$

(la ec. 2 del artículo). Para una ampliación pequeña el artículo calcula cuánto sube la capacidad crítica (ec. 8): con $K_c = (1 + \delta) P$ y $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### Como contribuciones de relaciones y términos fuente

- Los términos fuente propios de cada máquina dan $\dot{\varphi} = \omega$ y $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ para un generador y $-P$ para un consumidor.
- Cada línea $i$–$j$ aporta $K \sin(\varphi_i - \varphi_j)$ a $\omega_j$ y $K \sin(\varphi_j - \varphi_i)$ a $\omega_i$; la línea 3–4 aporta $(K + \Delta K)$ veces el seno.

**Parámetros**: `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1,03 s⁻² y `upgrade` $\Delta K$ 0 s⁻², programado a 1,03 s⁻² desde los 100 s: la figura 1 del artículo, $K = 1{,}03\,P$ y $\alpha = P$, con cada máquina empezando en $\varphi = \omega = 0$.

## Comportamiento esperado

Desde el reposo la red se sincroniza: tras 7,9 s cada desviación de frecuencia está a menos de 0,01 rad/s de cero. Seis líneas llevan entonces 1,0 cada una, el 97 % de su capacidad: de los generadores 2 y 7 al consumidor 1 y de ahí al consumidor 6, y del generador 3 a través del generador 4 a los consumidores 5 y 8. Las líneas 2–3, 7–3, 5–6 y 8–6 no llevan nada. Las cinco máquinas de la izquierda, el consumidor 1 y los generadores 2, 3, 4 y 7, producen 3 más de lo que consumen, y los consumidores 5, 6 y 8 de la derecha lo reciben por las líneas 1–6, 4–5 y 4–8, que juntas pueden llevar 3,09.

Con la ampliación de la línea 3–4 en 1,03, como si se construyera una segunda línea a su lado, ya no existe un estado sincronizado: la capacidad crítica sube de $K_c = P$ a $1{,}045\,P$, por encima del 1,03 de la red. Cuando la programación hace ese cambio a los 100 s en la red en marcha, las máquinas empiezan a derivar en una fracción de segundo y las desviaciones de frecuencia superan 1 rad/s a los 106,6 s. La red se parte en dos: las cinco máquinas de la izquierda van 0,223 rad/s más rápido, los consumidores 5, 6 y 8 van 0,371 rad/s más lento, y las dos mitades se desfasan una vuelta entera cada 10,6 s, con desviaciones de hasta 1,5 rad/s. Continúe la simulación con la ampliación de nuevo en 0 y la red se sincroniza de nuevo: retirada a los 200 s, cada desviación vuelve a estar por debajo de 0,01 rad/s 20,7 s después.

Calculada a partir del estado sincronizado del modelo, $K_c$ vale 1,00045, 1,0042, 1,0144 y 1,0443 para una ampliación $\Delta K$ de 0,005, 0,05, 0,2 y 1, frente a 1,00045, 1,0043, 1,0166 y 1,0742 según la ec. 8 del artículo, válida solo para una ampliación pequeña.

## Simplificaciones

- Todas las máquinas son iguales: una inercia, un amortiguamiento y una potencia. Un consumidor también es una máquina que gira, como un motor.
- Nada controla la red: ningún generador cambia su potencia cuando la frecuencia baja, así que una red desincronizada sigue así hasta que se deshace el cambio de la línea. Las protecciones de una red real desconectarían líneas y máquinas, y eso es el apagón.
- Las líneas no pierden nada por el camino, como en el artículo.
- La figura 1 del artículo también añade una línea nueva en otro lugar de la red; este ejemplo construye el otro cambio que muestra, la línea 3–4 con el doble de capacidad.
- La capacidad crítica con la ampliación, la deriva y las velocidades de las dos mitades se calculan a partir de las ecuaciones del artículo, no se citan de él.

## Fuentes

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036: el modelo, la red, sus parámetros, la capacidad crítica y cómo sube con una ampliación.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268: la paradoja tal como se descubrió, en una red de carreteras.
