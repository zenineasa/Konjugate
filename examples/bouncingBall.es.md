<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Descripción general

Una pelota que se deja caer desde 1 m rebota con 0,8 veces su velocidad cada vez que llega al suelo. El rebote es un reinicio: en el instante en que la altura de la pelota baja de 0, su velocidad recibe un nuevo valor, −e veces lo que era. Nada más salta en el modelo, y no hace falta un suelo rígido: el coeficiente de restitución e es un número que usted indica, ajusta y mueve en vivo.

## Estructura del modelo

- **Ball:** un nodo con dos tasas de cambio, su altura (empieza en 1 m) y su velocidad (empieza en reposo)
- **Sus partes propias:** la altura cambia con la velocidad; la gravedad actúa sobre la velocidad mientras la pelota está sobre el suelo o subiendo, y nada actúa mientras reposa
- **Un reinicio de Velocity:** cuando Height baja de 0, Velocity pasa a ser −e veces lo que era, o 0 una vez que eso es más lento que la velocidad de reposo
- **Configuración de simulación:** cinco segundos con Runge–Kutta 4, que localiza cada rebote en su instante exacto

## Ecuaciones

### Entre rebotes

La pelota cae libremente, y la gravedad se detiene cuando reposa en el suelo:

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### En un rebote

El reinicio se escribe bajo la ecuación de Velocity, en la notación que Konjugate usa para una actualización: $v^{+}$ es la velocidad justo después del instante, y el lado derecho lee los valores justo antes:

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

En la pestaña Ecuaciones del nodo es la línea marcada con ↯ bajo Velocity, con la línea en palabras debajo: «cuando Height baja de 0, Velocity pasa a ser −e·Velocity si −e·Velocity > restSpeed; si no, 0». **+ Añadir un reinicio** bajo un estado añade otro; su condición empieza siendo la del primer reinicio del nodo, así que una condición se escribe una sola vez.

**Estados**:

- $h$ (`height`) — la altura de la pelota sobre el suelo, en m
- $v$ (`velocity`) — su velocidad, positiva hacia arriba, en m/s, fijada por el reinicio en cada rebote

**Parámetros**:

- $g$ (`gravity`), 9,81 m/s² — la parte propia de Velocity
- $e$ (`restitution`), 0,8, en vivo — el reinicio: arrastre su control deslizante mientras el modelo corre y el siguiente rebote toma el nuevo valor
- $v_{\text{rest}}$ (`restSpeed`), 0,1 m/s — el reinicio: un rebote más lento que esto termina con la pelota en reposo

## Comportamiento esperado

La pelota llega al suelo en $t_1 = \sqrt{2h_0/g} = 0{,}4515$ s a 4,43 m/s y sale a 3,54 m/s; cada vuelo posterior dura $e$ veces el anterior, y cada cima es $e^2$ veces la anterior, 0,64 m tras el primer rebote. Con Runge–Kutta 4 cada rebote se localiza en su instante exacto, con una precisión de unos $10^{-14}$ s. Tras 17 rebotes el siguiente sería más lento que la velocidad de reposo, así que en 3,962 s la velocidad pasa a 0 y la pelota reposa en el suelo el resto de la simulación. Su gráfica dibuja cada rebote como un salto vertical de la velocidad en su instante, con una marca tenue en el eje del tiempo.

El instante se localiza donde la condición ya se cumple, así que en cada rebote la pelota queda un redondeo por debajo del suelo, unos $10^{-12}$ m o menos, y reposa ahí; ninguna gráfica lo muestra. Si quiere que repose exactamente en 0, añada un segundo reinicio bajo Height con la misma condición: cuando $h < 0$: $h^{+} = 0$.

Con Euler, nodo por nodo, el método con el que empieza el diálogo Ejecutar, un reinicio se aplica al final del subpaso en que su condición se volvió verdadera, con hasta un subpaso de retraso. El resumen de la simulación lo dice, y el diálogo Ejecutar ofrece **Usar Runge–Kutta 4** a un clic.

## Sin la velocidad de reposo

Con el reinicio escrito de forma simple, $v^{+} = -e\,v$, y la gravedad siempre activa, el modelo pide infinitos rebotes antes de $t_\infty = t_1\,(1+e)/(1-e) = 4{,}0637$ s. La simulación rebota correctamente hasta que los rebotes se acumulan, y entonces se detiene y lo dice: cuántos rebotes, la razón entre ellos, el instante en que se acumulan y cómo dar a la pelota una forma de quedar en reposo, como hace este ejemplo.

## Simplificaciones

La pelota es un punto que se mueve en una dimensión, el suelo es rígido, y cada rebote es instantáneo y pierde una fracción fija de la velocidad, sea cual sea la velocidad.
