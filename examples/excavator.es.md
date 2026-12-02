<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Excavator

## Descripción general

Las cuatro funciones de una excavadora pequeña, hechas para manejarse a mano con dos joysticks como lo hace un operador: el giro de la cabina, la pluma, el balancín y el cazo. Cada una es una articulación cuya velocidad sigue una orden en vivo de −1 a 1 a través del retardo de su hidráulica, así que un joystick mantenido inclinado mueve su articulación de forma constante y un joystick suelto la detiene. La posición de la punta del cazo, su altura sobre el suelo y su alcance desde el eje de giro, se calcula exactamente en cada paso a partir de los cuatro ángulos. Asigne un eje de joystick a cada orden (Configuración › Controladores, o Asignar… en los controles en vivo durante una simulación en línea) y excave. Con el complemento Pose Visualizer (1.0.7 o posterior), pulse Pose en la barra izquierda durante la simulación para ver la máquina en 3D mientras la maneja.

## Estructura del modelo

- **Cab:** el ángulo de giro y su velocidad, que sigue a *Swing command*
- **Boom:** el ángulo de la pluma sobre la horizontal y su velocidad, que sigue a *Boom command*
- **Stick:** el ángulo de la articulación del balancín (respecto a la pluma) y su velocidad, que sigue a *Stick command*, y su ángulo absoluto
- **Bucket:** el ángulo de la articulación del cazo (respecto al balancín) y su velocidad, que sigue a *Bucket command*, y su ángulo absoluto
- **Stick on boom / Bucket on stick:** relaciones que fijan el ángulo absoluto de cada pieza: el ángulo de su articulación más el ángulo absoluto de la pieza de la que cuelga
- **Boom reach / Stick reach / Bucket reach:** relaciones que fijan la altura y el alcance de la punta del cazo, cada una sumando la parte de su pieza
- **Bucket tip:** su altura (m, 0 es el suelo) y su alcance (m)
- **Machine pose:** dónde están en el espacio la cabina, la pluma, el balancín y el cazo, seis estados cada uno (`boomX`, `boomY`, `boomZ`, `boomRoll`, `boomPitch`, `boomYaw`, etc.), y una caja para cada uno a su tamaño real, para que la dibuje el complemento Pose Visualizer
- **Cab pose / Boom pose / Stick pose / Bucket pose:** relaciones que fijan la pose de cada pieza: la cabina girada por el giro, la pluma apoyada en la cabina en su pivote, el balancín en el extremo de la pluma y el cazo en el del balancín

La disposición habitual de un operador es: joystick izquierdo, a izquierda y derecha para el giro, adelante y atrás para el balancín; joystick derecho, adelante y atrás para la pluma, a izquierda y derecha para el cazo.

## Ecuaciones

La velocidad $\omega$ de cada articulación sigue a su orden $u$ (de −1 a 1) hacia su velocidad máxima $\omega_{max}$, con el retardo $\tau$ de la hidráulica de 0,3 s, y mueve su ángulo $\theta$:

$$\dot{\omega} = \frac{\omega_{max}\,u - \omega}{\tau} \qquad \dot{\theta} = \omega$$

Las velocidades máximas son 0,5 rad/s para el giro, 0,3 para la pluma, 0,4 para el balancín y 0,6 para el cazo. El ángulo absoluto de cada pieza se fija, no se integra:

$$\phi_{boom} = \theta_{boom} \qquad \phi_{stick} = \phi_{boom} + \theta_{stick} \qquad \phi_{bucket} = \phi_{stick} + \theta_{bucket}$$

Y la altura $h$ y el alcance $r$ de la punta, con el pivote de la pluma a 1,8 m de altura y 0,8 m hacia fuera, una pluma de 5,7 m, un balancín de 2,9 m y un cazo de 1,5 m, son la suma de las partes de las tres piezas, cada una fijada por su propia relación:

$$h = 1.8 + 5.7\sin\phi_{boom} + 2.9\sin\phi_{stick} + 1.5\sin\phi_{bucket}$$

$$r = 0.8 + 5.7\cos\phi_{boom} + 2.9\cos\phi_{stick} + 1.5\cos\phi_{bucket}$$

En 3D (x e y el suelo, z hacia arriba), cada pieza se sostiene en el extremo de la anterior y la gira el giro $s$; su cabeceo es menos su ángulo absoluto, ya que Pose Visualizer gira un cuerpo según su guiñada y luego según su cabeceo:

$$\mathbf{p}_{boom} = (0.8\cos s,\; 0.8\sin s,\; 1.8) \qquad \mathbf{p}_{stick} = \mathbf{p}_{boom} + 5.7\,(\cos\phi_{boom}\cos s,\; \cos\phi_{boom}\sin s,\; \sin\phi_{boom})$$

y la del cazo, igual a partir de la del balancín. El extremo del cazo es la punta.

## Comportamiento esperado

Con todas las órdenes centradas no se mueve nada: la punta espera a 0,93 m sobre el suelo y 5,52 m hacia fuera. Con la orden a fondo hacia abajo, la pluma baja a 0,3 rad/s, alcanza la velocidad máxima en cerca de un segundo, y la punta toca el suelo aproximadamente un segundo después, todavía avanzando hacia fuera. Cada pieza mantiene su ángulo respecto a la pieza de la que cuelga, así que al bajar la pluma bajan con ella el balancín y el cazo.

## Simplificaciones

Las articulaciones no tienen topes, así que una función mantenida el tiempo suficiente gira más allá de donde la detendrían los cilindros de una máquina real, y el suelo no ofrece resistencia: una punta por debajo de 0 m se ha hundido en él. La velocidad de cada función depende solo de su propia orden, como si la bomba tuviera caudal de sobra para las cuatro a la vez; una máquina real se ralentiza cuando varias funciones comparten su bomba. El giro gira todo el brazo, pero la altura y el alcance no dependen de él. Las cajas que dibuja la vista 3D solo sirven para mostrar dónde está cada pieza: no chocan entre sí ni con el suelo.
