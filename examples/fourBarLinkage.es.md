<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage

## Descripción general

Cuatro puntos en el espacio 3D, dos de ellos fijos, uno movido por una manivela de velocidad ajustable en vivo y otro cuyo movimiento es totalmente emergente: se mantiene a distancias fijas de sus dos vecinos solo mediante resortes-amortiguadores rígidos que aproximan barras rígidas. Es el ejemplo más grande y mecánicamente más complejo de la serie: muestra la técnica habitual que usan los motores de física en tiempo real sin un resolvedor de restricciones, la aproximación de barras rígidas por penalización, y reutiliza exactamente una plantilla de nodo (Free body) en tres papeles distintos solo eligiendo cómo se conecta. Four Bar Linkage Rigid, junto a él, mantiene las mismas barras de forma exacta con estados algebraicos.

## Estructura del modelo

Los cuatro nodos son la misma plantilla **Free body** (pose completa de 6 GDL más velocidad lineal), usada de forma distinta:

- **Ground pivot A, Ground pivot D:** no hay nada conectado que los mueva, así que simplemente se quedan en su posición inicial: el caso degenerado de «prescrito cinemáticamente».
- **Crank pin B:** movido cinemáticamente por **Crank drive X/Y**, un movimiento circular de velocidad ajustable en vivo en torno al pivote A (2 rad/s por defecto) que usa la identidad $\dot{x}=-\omega(y-y_0)$, $\dot{y}=\omega(x-x_0)$: no hace falta un estado de ángulo aparte, y el radio es la distancia inicial entre A y B, no un parámetro fijado.
- **Coupler-rocker pin C:** movido por **Rod X/Y** aplicado dos veces, una para mantenerlo a 3 m de B (la biela) y otra para mantenerlo a 2,5 m de D (el balancín): una geometría de manivela-balancín de Grashof estándar, con la barra fija A–D = 3 m y la manivela A–B = 1 m.

Cada barra tira solo del extremo que de verdad puede moverse: como el movimiento de B ya lo determina por completo el accionamiento de la manivela y D nunca se mueve, los dos pares de barras se aplican en un solo sentido (corrigiendo solo C), no como el par simétrico que se usaría entre dos cuerpos igual de libres.

## Ecuaciones

### Las ecuaciones de balance

Una barra rígida mantiene dos puntos a una distancia fija: la restricción que un verdadero resolvedor de restricciones impondría directamente, y lo que Rod X/Rod Y solo *aproximan*:

$$|P_t - P_s| = L_0$$

Aproximada en cambio como un resorte-amortiguador rígido a lo largo del eje de la barra: la ley de Hooke más un amortiguamiento lineal, combinados mediante la segunda ley de Newton:

$$m\dot{\vec{v}} = k(L_0-d)\hat{u} - c(\vec{v}_t-\vec{v}_s), \qquad d = |P_t-P_s|, \quad \hat{u} = \frac{P_t-P_s}{d}$$

El movimiento circular uniforme en torno a un centro fijo, en la forma paramétrica habitual:

$$x(t) = x_A + r\cos(\omega t+\phi), \qquad y(t) = y_A + r\sin(\omega t+\phi)$$

### Como contribuciones de relaciones y términos fuente

Derivar directamente las ecuaciones del movimiento circular da la forma de tasas de Crank drive, sin necesidad de un estado de ángulo aparte, ya que $r\cos(\omega t+\phi)=x-x_A$ y $r\sin(\omega t+\phi)=y-y_A$ se sustituyen de vuelta directamente:

$$\dot{x}_B=-\omega(y_B-y_A) \quad\text{— \textbf{Crank drive X}, Ground pivot A → Crank pin B}$$

$$\dot{y}_B=\omega(x_B-x_A) \quad\text{— \textbf{Crank drive Y}, Ground pivot A → Crank pin B}$$

Tomar la componente X de la ecuación de resorte-amortiguador de la barra (Rod Y es idéntica con X e Y intercambiadas) da la forma de tasas que calcula cada relación Rod:

$$\dot{v}_x=\frac{k(L_0-d)(x_t-x_s)}{dm}-\frac{c(v_{x,t}-v_{x,s})}{m} \quad\text{— \textbf{Rod X}, applied twice: Crank pin B → Coupler-rocker pin C (coupler), Ground pivot D → Coupler-rocker pin C (rocker)}$$

Los propios estados de posición y velocidad los integran los términos fuente autorreferentes de cada Free body ($\dot{x}=v_x$, $\dot{y}=v_y$, $\dot{z}=v_z$), no relaciones, ya que solo necesitan los propios estados del nodo.

**Estados**: cada relación Rod necesita la posición completa (y, para el amortiguamiento, la velocidad) de sus dos extremos; cada relación Crank drive necesita las posiciones de los dos puntos de pivote:

- $x,y,z$ en los dos extremos de una relación Rod (`sourceX/Y/Z`, `targetX/Y/Z`): se usan juntos para calcular la distancia $d$ y la dirección $\hat{u}$
- $v_x$ (o $v_y$, en Rod Y) en los dos extremos (`sourceVx`/`targetVx`): se usa para el término de amortiguamiento; la velocidad del *otro* eje no se lee, ya que aquí el amortiguamiento es por eje y no estrictamente a lo largo de la barra (véase la descripción de la propia plantilla Rod X)
- $x,y$ en el pivote y en el pasador de la manivela (`sourceX/Y`, `targetX/Y`): Crank drive lee ambos para calcular la posición del pasador respecto al pivote, y escribe en la propia $x$ o $y$ del pasador

**Parámetros**:

- $L_0$ (`restLength`), $k$ (`stiffness`), $c$ (`damping`), $m$ (`mass`): cada relación Rod X/Rod Y (aquí, cuatro instancias separadas: biela X, biela Y, balancín X, balancín Y)
- $\omega$ (`angularVelocity`, en vivo): cada relación Crank drive (dos instancias separadas, X e Y, sincronizadas a mano: esta aplicación no tiene parámetros compartidos ni enlazados entre relaciones)

## Comportamiento esperado

El pasador B describe un círculo de 1 m de radio en torno a A a la velocidad angular indicada. El pasador C sigue la clásica curva de biela del cuadrilátero articulado, oscilando adelante y atrás mientras B gira continuamente: el comportamiento que define un mecanismo de manivela-balancín, en el que una manivela que gira por completo mueve una salida que oscila (sin girar por completo). Con la rigidez y el amortiguamiento de barra incluidos, las dos longitudes de barra se mantienen dentro de aproximadamente un 2–3 % de sus 3 m y 2,5 m nominales durante una vuelta completa de la manivela: un error de seguimiento real y visible de la aproximación por penalización, no nulo, pero acotado y periódico en lugar de derivar o divergir.

## Simplificaciones

La distancia la mantiene un resorte-amortiguador rígido, no una restricción exacta; véase «Comportamiento esperado» para la tolerancia resultante, y Four Bar Linkage Rigid para la versión exacta. El amortiguamiento se aplica por eje en lugar de estrictamente a lo largo de la dirección instantánea de cada barra, lo que no cambia la forma final, solo lo directamente que se amortigua. Los estados de orientación (alabeo, cabeceo, guiñada) existen en todos los nodos pero aquí nunca se accionan, ya que una barra restringe la distancia, no la orientación relativa; una barra que también resistiera la rotación (una soldadura rígida en lugar de un puntal con rótulas) necesitaría un auténtico acoplamiento de par entre los dos cuerpos, un paso bastante mayor que el que da este ejemplo. Por ahora no hay ningún visualizador que muestre estas posiciones moviéndose en 3D: el panel de estados muestra cómo evolucionan los números, lo que basta para confirmar que el mecanismo hace lo correcto, pero verlo moverse es una herramienta natural para construir a continuación.

Las barras rígidas de este ejemplo limitan el paso de tiempo: su propia configuración de simulación usa 0,002 s, y las longitudes de barra se mantienen dentro de un 3 % del valor nominal hasta unos 0,012 s, que es aproximadamente el mayor paso seguro. A 0,014 s las barras ya se desvían cerca de un tercio, y a 0,02 s y más divergen en lugar de asentarse, así que, si copia sus relaciones en un modelo con un paso de tiempo mayor, cuente con ello. El pasador de la manivela se integra con Euler semiimplícito (su pestaña Numérico): un accionamiento circular integrado con Euler explícito deriva hacia fuera, con un radio un 4 % demasiado grande tras 10 s, mientras que Euler semiimplícito lo mantiene a menos de un 0,1 % de 1 m.
