<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## Überblick

Ein Gleichstrommotor treibt ein einzelnes Drehgelenk gegen eine feste äußere Last an – der elektromechanische Grundbaustein, aus dem jedes andere Robotikbeispiel dieser Reihe zusammengesetzt ist. Es besteht ganz aus drei Vorlagen der Komponentenbibliothek (Voltage source, Motor, Torque load), verbunden durch zwei weitere (Armature dynamics, Shaft dynamics), und ist damit zugleich die einfachste Vorführung der Bibliothek: Hier wurde nichts von Hand geschrieben, nur Werte gewählt.

## Modellstruktur

- **DC supply:** eine feste Spannungsquelle von 24 V
- **Motor:** die Zustände Ankerstrom und Winkelgeschwindigkeit, zu Beginn in Ruhe
- **Load torque:** ein festes äußeres Gegenmoment von 0,1 N·m (Lagerreibung, eine gehaltene Last, die Schwerkraft an einem Arm – was immer die Anwendung verlangt)
- **Armature dynamics:** die elektrische Beziehung, von der Versorgung zum Motor
- **Shaft dynamics:** die mechanische Beziehung, von der Last zum Rotor des Motors

## Gleichungen

### Die Bewegungsgleichungen

Die kirchhoffsche Maschenregel für den Ankerkreis – die Versorgungsspannung fällt am Widerstand, an der Gegen-EMK und an der Induktivität ab:

$$V = L\dot{i} + Ri + k_e\omega$$

Das zweite newtonsche Gesetz für den Rotor – das resultierende Moment (Motormoment minus viskose Reibung minus Last) beschleunigt seine Trägheit:

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### Als Beiträge von Beziehungen und Quelltermen

Löst man jede Gleichung nach ihrer eigenen Ableitung auf, erhält man genau die zwei Beziehungen dieses Modells – eine je Gleichung, da jede außer den Zuständen des Motors auch einen Zustand des *anderen* Knotens braucht (die Spannung bzw. das Lastmoment). Keine ist ein Quellterm: Ein Quellterm kann nur Zustände seines eigenen Knotens verwenden, und beide brauchen einen, der anderswo liegt.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**Zustände** – von einem verbundenen Knoten gelesen, automatisch über den Namen gebunden (`sourceX`/`targetX`):

- $V$ (`sourceVoltage`) – die eigene Spannung von DC supply, gelesen von Armature dynamics
- $i$ (`targetCurrent`) – der eigene Strom von Motor, gelesen von beiden Beziehungen
- $\omega$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit von Motor, gelesen von beiden Beziehungen
- $\tau_{load}$ (`sourceTorque`) – der eigene Zustand von Load torque, gelesen von Shaft dynamics

**Parameter** – Konstanten, direkt an der Beziehung gesetzt, von keinem Knoten gelesen:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) – Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) – Shaft dynamics

## Erwartetes Verhalten

Der Strom steigt schnell gegen seine stationäre elektrische Grenze, während die Winkelgeschwindigkeit gegen die Trägheit des Rotors langsamer hochläuft und sich einpendelt, sobald das Motormoment genau viskose Reibung plus Lastmoment ausgleicht. Die beiden Zustände sind in beide Richtungen gekoppelt – die Gegen-EMK (der Term $k_e\omega$) wirkt auf die Stromgleichung zurück, sodass die Drehzahl des Motors begrenzt, wie viel Strom er beim Hochlaufen aufnimmt.

## Vereinfachungen

Das Lastmoment ist fest und keine Funktion der Bewegung des Gelenks (keine schwerkraftartige $\sin(\theta)$-Abhängigkeit), zwischen Motor und Gelenk gibt es kein Getriebe, und die elektrischen und mechanischen Zeitkonstanten des Motors sind vereinfachte, lehrbuchtypische Werte statt der Datenblattwerte eines bestimmten realen Motors.
