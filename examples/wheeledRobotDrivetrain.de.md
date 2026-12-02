<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## Überblick

Ein einzelnes angetriebenes Rad setzt die Drehung eines Motors in die geradlinige Bewegung eines Fahrgestells um – die Wandlung von Rotation in Translation, die das Herz des Antriebsstrangs eines Radroboters ist. Die Bewegung ist auf eine Achse beschränkt; es gibt keinen Zustand für Fahrtrichtung oder Lenkung, denn es geht um die Wandlung selbst, nicht um eine vollständige Navigation in 2D.

## Modellstruktur

- **Drive supply:** eine feste Spannungsquelle von 24 V
- **Drive motor:** Ankerstrom und Winkelgeschwindigkeit
- **Bearing friction:** ein kleines festes Gegenmoment (0,02 N·m), stellvertretend für Lager- und Getriebeverluste
- **Chassis:** Position und Geschwindigkeit entlang einer Achse, mit dem selbstbezogenen Quellterm, der das eine zum anderen integriert
- **Traction:** wandelt den Strom des Motors über den Radradius in eine Beschleunigung des Fahrgestells um – die neue Vorlage, die dieses Beispiel einführt

Anders als Two Link Arm verwendet dieses Beispiel **Shaft dynamics** (gegen Bearing friction), nicht Rotational drive – die Winkelgeschwindigkeit des Motors wird hier also wirklich angetrieben, und die Gegen-EMK greift richtig.

## Gleichungen

### Die Bewegungsgleichungen

Die kirchhoffsche Maschenregel für den Ankerkreis:

$$V = L\dot{i} + Ri + k_e\omega$$

Das zweite newtonsche Gesetz für den Rotor:

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

Das zweite newtonsche Gesetz für das Fahrgestell – die Zugkraft (Motormoment geteilt durch den Radradius) beschleunigt seine Masse, ohne dass ihr etwas entgegenwirkt:

$$m\dot{v} = \frac{k_t i}{r}$$

Die Kinematik des Fahrgestells:

$$\dot{x} = v$$

### Als Beiträge von Beziehungen und Quelltermen

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— selbstbezogener Quellterm an Chassis (braucht nur seinen eigenen Zustand, keine Beziehung)}$$

**Zustände**:

- $V$ (`sourceVoltage`) – die eigene Spannung von Drive supply, gelesen von Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics und Shaft dynamics; `sourceCurrent` in Traction) – der eigene Strom von Drive motor, von allen drei Beziehungen gelesen, unter verschiedenen gebundenen Namen je nach der Rolle, die der Motor in ihnen spielt
- $\omega$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit von Drive motor, gelesen (für die Gegen-EMK) und geschrieben (von Shaft dynamics) – hier richtig angetrieben, anders als bei der Paarung mit Rotational drive in Two Link Arm
- $\tau_{bearing}$ (`sourceTorque`) – der eigene Zustand von Bearing friction, gelesen von Shaft dynamics
- $v$ – die eigene Geschwindigkeit von Chassis: das Ergebnis von Traction, direkt gelesen vom kinematischen Quellterm des Fahrgestells

**Parameter**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) – Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) – Shaft dynamics
- $k_t$ (eine eigene `torqueConstant`), $r$ (`wheelRadius`), $m$ (`chassisMass`) – Traction

## Erwartetes Verhalten

Strom und Winkelgeschwindigkeit steigen wie in Single Joint Actuator an und pendeln sich bei einem stationären Strom ungleich null ein, sobald das Motormoment die Lagerreibung ausgleicht. Da Traction diesen eingependelten Strom ohne jede Gegenkraft direkt in eine Beschleunigung des Fahrgestells umsetzt, rollt das Fahrgestell nicht auf eine Endgeschwindigkeit aus – sobald sich der Strom eingependelt hat, beschleunigt es unbegrenzt mit ungefähr konstanter Rate.

## Vereinfachungen

Traction liest den Strom des Motors direkt, ohne Radschlupf, Rollwiderstand oder eine Rückwirkung der Trägheit des Fahrgestells auf die Welle des Motors. Genau deshalb erreicht das Fahrgestell hier nie eine Endgeschwindigkeit – ein realer Antriebsstrang bräuchte mindestens einen geschwindigkeitsabhängigen Widerstandsterm (Luftwiderstand, Rollwiderstand), der die stationäre Zugkraft ausgleicht und so eine Endgeschwindigkeit ergibt.
