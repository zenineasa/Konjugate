<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## Überblick

Eine Masse, 0,1 m aus der Gleichgewichtslage ausgelenkt, hängt über parallele Feder- und Dämpferbeziehungen an einer festen Aufhängung – der klassische mechanische Schwinger und das einzige Beispiel dieser Reihe, in dem ein Quellterm und Beziehungen am selben Knoten zusammenwirken: Die Kinematik der Masse braucht nichts von außen, die Kräfte, die an ihr angreifen, dagegen schon.

## Modellstruktur

- **Suspended mass:** Auslenkung und Geschwindigkeit, zu Beginn um 0,1 m ausgelenkt und in Ruhe
- **Fixed support:** ein Rand mit Auslenkung null und Geschwindigkeit null
- **Spring force:** die Rückstellkraft, aus der eigenen (festen) Auslenkung der Aufhängung
- **Damper force:** die viskose, dissipative Kraft, aus der eigenen (festen) Geschwindigkeit der Aufhängung
- **Kinematic source term:** die Änderungsrate der Auslenkung der Masse, aus ihrer eigenen Geschwindigkeit berechnet

## Gleichungen

### Die Bewegungsgleichungen

Das zweite newtonsche Gesetz für die Masse – Feder- und Dämpferkraft, auf die feste Aufhängung bezogen, beschleunigen sie – neben dem gewöhnlichen kinematischen Zusammenhang zwischen Geschwindigkeit und Auslenkung:

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### Als Beiträge von Beziehungen und Quelltermen

Die Änderungsrate der Auslenkung hängt nur von der Geschwindigkeit ab, einem Zustand desselben Knotens; das ist also ein Quellterm. Beide Kräfte brauchen zusätzlich die Auslenkung bzw. Geschwindigkeit der Aufhängung, also muss jede eine Beziehung sein:

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, eigene Geschwindigkeit von Suspended mass}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

Die Geschwindigkeit von Suspended mass erhält zwei getrennte Beiträge (Spring force und Damper force), die sich addieren – dieselbe Additionsregel, auf der jedes andere Beispiel dieser Reihe beruht. Die Auslenkung dagegen schreibt nur der Quellterm, dort wird also nichts addiert.

**Zustände**:

- $x$ (`displacement`, direkt gelesen – ein Quellterm hat kein source/target-Präfix, da er immer nur seinen eigenen Knoten liest) – die eigene Auslenkung von Suspended mass, geschrieben von Kinematic source term
- $v$ (`velocity`, vom Quellterm direkt gelesen; `targetVelocity` in beiden Beziehungen) – die eigene Geschwindigkeit von Suspended mass, geschrieben von Spring force und Damper force
- $x_s$ (`sourceDisplacement`) – die eigene (feste) Auslenkung von Fixed support, gelesen von Spring force
- $v_s$ (`sourceVelocity`) – die eigene (feste) Geschwindigkeit von Fixed support, gelesen von Damper force

**Parameter**:

- $k$ (`stiffness`), $m$ (`mass`) – Spring force
- $c$ (`dampingCoefficient`), $m$ (eine eigene `mass`, hier zahlenmäßig gleich, aber nichts hält die beiden von selbst gleich) – Damper force

## Erwartetes Verhalten

Die Masse schwingt um die feste Aufhängung, während der Dämpfer mechanische Energie abführt – kinetische plus potenzielle Federenergie nimmt über die Simulation streng ab. Pro globalem Zeitschritt werden vier lokale Teilschritte verwendet. Die Auslenkung klingt im Referenzlauf von anfangs 0,1 m über −0,034 m bei 5 s auf 0,008 m bei 10 s ab – sie schwingt noch und wird dabei immer kleiner.

## Vereinfachungen

Die Feder ist linear, die Dämpfung viskos, und die Bewegung ist auf eine Dimension beschränkt.
