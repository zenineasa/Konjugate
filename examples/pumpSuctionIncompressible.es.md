<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Descripción general

La versión incompresible de Pump Suction Hydraulics, junto a la compresible. El mismo tanque, las mismas tuberías y accesorios, el mismo émbolo pulsante y las mismas lecturas de NPSH, pero sin la compresibilidad artificial y sin el amortiguamiento lineal adicional que la versión compresible necesitaba para mantenerse estable con Euler explícito. La presión de cada unión, y la presión de aspiración de la bomba, se hallan en cada instante de modo que lo que entra sea igual a lo que sale: el agua no acumula nada en las uniones y los tres caudales de las tuberías son un solo caudal, la demanda del émbolo. La continuidad solo lee los caudales, que cambian a través de sus tasas, así que Konjugate la deriva una vez para llegar a las presiones (índice 2).

## Estructura del modelo

- **Tank:** la presión en la superficie del líquido, una condición de contorno casi fija como en la versión compresible.
- **Suction Line 1 / 2 / 3:** cada una una `flowRate`, acelerada por la diferencia de presión a través de ella menos su fricción de Darcy-Weisbach, como en la versión compresible pero sin su amortiguamiento añadido.
- **Suction Manifold Junction / Branch Junction:** cada una una `pressure`, un estado algebraico: 0 = el caudal de entrada menos el caudal de salida.
- **Pump:** su `pressure` de aspiración, un estado algebraico que hace que Suction Line 3 entregue exactamente la demanda del émbolo, más las lecturas `npshHead`, `pressureAveraged` y `npshDesign` como en la versión compresible. La demanda, una senoide rectificada de media onda a la frecuencia del eje, que sube progresivamente durante el primer segundo, es aquí una ecuación en lugar de un programa.

La configuración de simulación es Adaptativo con una tolerancia relativa de $10^{-9}$, 20 s, sin subpasos.

## Ecuaciones

### Inertancia del fluido (por línea de aspiración)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Continuidad (por unión y en la bomba)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Derivada una vez, la continuidad dice que las tasas de los caudales son iguales, lo que junto con las ecuaciones de inertancia da cada presión en cada instante. Los quiebres de la demanda, donde la senoide se anula y donde termina la rampa, se localizan como eventos.

## Comportamiento esperado

El caudal sigue a la demanda desde el principio: los tres caudales coinciden dentro de unos $10^{-12}$ del caudal máximo y siguen a la demanda dentro de unos $10^{-11}$ de este. Cada caudal, presión y lectura está a menos de unos $10^{-9}$ (en relación con su rango) de una solución independiente con SciPy Radau, y el conjunto de benchmarks lo compara además con OpenModelica. En la ventana ya asentada (16–20 s):

| Magnitud | Rango | Media |
| --- | ---: | ---: |
| `npshHead` (m) | 4,10 – 6,60 | 5,35 |
| `npshDesign` (m, con margen de seguridad de 1 m) | 3,32 – 5,10 | 4,34 |
| Pump `pressure` (kPa) | 77,6 – 128,6 | 102,0 |

El margen es unos 1,6 m mayor que los 3,76 m de la versión compresible: el amortiguamiento añadido de aquella, dimensionado por causa de Euler explícito, cuesta una altura que la fricción real no cuesta. Aquí la pulsación es mayor, porque nada en las uniones suaviza los pulsos del émbolo.

## Simplificaciones

El agua es incompresible y las tuberías rígidas, así que una onda de presión cruza la línea al instante; las presiones de la versión compresible van retrasadas donde las de esta no. Como en la versión compresible, solo se modela un ramal representativo, y el factor de fricción es la aproximación explícita de Colebrook.
