<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Überblick

Ein aus 1 m fallen gelassener Ball springt jedes Mal, wenn er den Boden erreicht, mit dem 0,8-Fachen seiner Geschwindigkeit zurück. Der Aufprall ist eine Rücksetzung: In dem Zeitpunkt, in dem die Höhe des Balls unter 0 fällt, erhält seine Geschwindigkeit einen neuen Wert, das −e-Fache des vorigen. Sonst springt nichts im Modell, und es braucht keinen steifen Boden: Die Stoßzahl e ist eine Zahl, die Sie angeben, anpassen und während der Simulation verstellen.

## Modellstruktur

- **Ball:** ein Knoten mit zwei Änderungsraten, seiner Höhe (Start bei 1 m) und seiner Geschwindigkeit (Start in Ruhe)
- **Seine eigenen Anteile:** Die Höhe ändert sich mit der Geschwindigkeit; die Schwerkraft wirkt auf die Geschwindigkeit, solange der Ball über dem Boden ist oder steigt, und nichts wirkt, solange er ruht
- **Eine Rücksetzung von Velocity:** Wenn Height unter 0 fällt, wird Velocity das −e-Fache des vorigen Werts, oder 0, sobald das langsamer ist als die Ruhegeschwindigkeit
- **Simulationskonfiguration:** fünf Sekunden mit Runge–Kutta 4, das jeden Aufprall genau zu seinem Zeitpunkt bestimmt

## Gleichungen

### Zwischen den Aufprallen

Der Ball fällt frei, und die Schwerkraft hört auf, sobald er auf dem Boden ruht:

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### Beim Aufprall

Die Rücksetzung steht unter der Gleichung von Velocity, in der Schreibweise, die Konjugate für eine Aktualisierung verwendet: $v^{+}$ ist die Geschwindigkeit unmittelbar nach dem Zeitpunkt, und die rechte Seite liest die Werte unmittelbar davor:

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

Auf der Registerkarte Gleichungen des Knotens ist sie die mit ↯ markierte Zeile unter Velocity, darunter die Zeile in Worten: „wenn Height unter 0 fällt, wird Velocity zu −e·Velocity falls −e·Velocity > restSpeed, sonst 0“. **+ Rücksetzung hinzufügen** unter einem Zustand fügt eine weitere hinzu; ihre Bedingung beginnt mit der der ersten Rücksetzung des Knotens, sodass eine Bedingung nur einmal eingegeben wird.

**Zustände**:

- $h$ (`height`) — die Höhe des Balls über dem Boden, in m
- $v$ (`velocity`) — seine Geschwindigkeit, aufwärts positiv, in m/s, bei jedem Aufprall von der Rücksetzung gesetzt

**Parameter**:

- $g$ (`gravity`), 9,81 m/s² — der eigene Anteil von Velocity
- $e$ (`restitution`), 0,8, live — die Rücksetzung: Ziehen Sie seinen Schieberegler, während das Modell läuft, und der nächste Aufprall nimmt den neuen Wert
- $v_{\text{rest}}$ (`restSpeed`), 0,1 m/s — die Rücksetzung: Ein Aufprall, der langsamer ist, endet damit, dass der Ball ruht

## Erwartetes Verhalten

Der Ball erreicht den Boden bei $t_1 = \sqrt{2h_0/g} = 0{,}4515$ s mit 4,43 m/s und verlässt ihn mit 3,54 m/s; jeder Flug danach dauert das $e$-Fache des vorigen, und jede Spitze ist das $e^2$-Fache der vorigen, 0,64 m nach dem ersten Aufprall. Mit Runge–Kutta 4 wird jeder Aufprall genau zu seinem Zeitpunkt bestimmt, auf etwa $10^{-14}$ s. Nach 17 Aufprallen wäre der nächste langsamer als die Ruhegeschwindigkeit, also wird die Geschwindigkeit bei 3,962 s zu 0, und der Ball ruht für den Rest der Simulation auf dem Boden. Sein Diagramm zeichnet jeden Aufprall als senkrechten Sprung der Geschwindigkeit zu seinem Zeitpunkt, mit einem schwachen Strich auf der Zeitachse.

Der Zeitpunkt wird dort bestimmt, wo die Bedingung bereits gilt, daher liegt der Ball bei jedem Aufprall eine Rundung unter dem Boden, etwa $10^{-12}$ m oder weniger, und ruht dort; kein Diagramm zeigt das. Wenn er genau bei 0 ruhen soll, fügen Sie unter Height eine zweite Rücksetzung mit derselben Bedingung hinzu: wenn $h < 0$: $h^{+} = 0$.

Mit Euler, Knoten für Knoten, der Methode, mit der der Simulationsdialog beginnt, wird eine Rücksetzung am Ende des Teilschritts angewendet, in dem ihre Bedingung wahr wurde, bis zu einem Teilschritt zu spät. Die Zusammenfassung der Simulation sagt das, und der Simulationsdialog bietet **Runge–Kutta 4 verwenden** mit einem Klick an.

## Ohne Ruhegeschwindigkeit

Ist die Rücksetzung schlicht geschrieben, $v^{+} = -e\,v$, und wirkt die Schwerkraft immer, verlangt das Modell unendlich viele Aufpralle vor $t_\infty = t_1\,(1+e)/(1-e) = 4{,}0637$ s. Die Simulation springt richtig, bis sich die Aufpralle häufen, hält dann an und sagt es: wie viele Aufpralle, das Verhältnis zwischen ihnen, den Zeitpunkt, an dem sie sich häufen, und wie man dem Ball eine Möglichkeit gibt, zur Ruhe zu kommen, wie es dieses Beispiel tut.

## Vereinfachungen

Der Ball ist ein Punkt, der sich in einer Dimension bewegt, der Boden ist starr, und jeder Aufprall geschieht augenblicklich und kostet einen festen Anteil der Geschwindigkeit, ganz gleich wie schnell der Ball ist.
