<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## Überblick

Zwei unabhängig angetriebene Gelenke, jedes ein Motor, der sein eigenes drehendes Glied antreibt, gebaut durch zweimaliges Anwenden derselben Vorlagen Motor, Rotational link, Armature dynamics und Rotational drive. Es geht nicht um neue Physik – es geht um den Nachweis, dass sich diese Vorlagen zusammensetzen lassen: Dasselbe Muster aus vier Vorlagen, das ein Gelenk baut, baut ebenso leicht ein zweites, ohne zusätzliche Schreibarbeit außer der Wahl der Werte.

## Modellstruktur

- **Joint 1 supply → Joint 1 motor → Joint 1 link:** eine Versorgung mit 24 V treibt das erste Gelenk an
- **Joint 2 supply → Joint 2 motor → Joint 2 link:** eine Versorgung mit 12 V treibt das zweite an, mit halber Antriebsspannung, damit die beiden Gelenke sichtbar unterschiedlich schnell schwenken
- Anders als in Single Joint Actuator ist jedes Glied hier ein **Rotational link** (mit eigenem Winkel und eigener Winkelgeschwindigkeit sowie dem selbstbezogenen Quellterm, der das eine zum anderen integriert), keine feste Torque load – denn es soll der sich bewegende Winkel jedes Gelenks verfolgt werden, nicht gegen eine bekannte Störung gearbeitet. Dafür ist **Rotational drive** da: Es verbindet einen Motor direkt mit der Trägheit eines Glieds, statt **Shaft dynamics**, das stattdessen das Beispiel Single Joint Actuator verwendet.

## Gleichungen

### Die Bewegungsgleichungen

Die kirchhoffsche Maschenregel für den Ankerkreis:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

Das zweite newtonsche Gesetz für das Glied, direkt angetrieben, ohne eigenen Reibungs- oder Lastterm:

$$J\dot{\omega}_{link} = k_t i$$

Die Kinematik des Glieds – der Winkel ist das Integral seiner Winkelgeschwindigkeit:

$$\dot{\theta} = \omega_{link}$$

### Als Beiträge von Beziehungen und Quelltermen

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— selbstbezogener Quellterm an Joint link (braucht nur den eigenen Zustand des Glieds, keine Beziehung)}$$

**Zustände**:

- $V$ (`sourceVoltage`) – die eigene Spannung von Joint supply, gelesen von Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics, `sourceCurrent` in Rotational drive) – der eigene Strom des Motors, von *beiden* Beziehungen gelesen, unter verschiedenen gebundenen Namen, da der Motor Ziel der einen und Quelle der anderen ist
- $\omega_{motor}$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit des Motors, von Armature dynamics für die Gegen-EMK gelesen – doch wie unter „Erwartetes Verhalten“ erklärt, schreibt nichts in diesem Modell sie je
- $\omega_{link}$ – die eigene Winkelgeschwindigkeit von Joint link: das Ergebnis von Rotational drive, direkt gelesen (ohne Rollenpräfix, da es ein Quellterm ist) vom kinematischen Quellterm des Glieds

**Parameter**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) – Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) – Rotational drive

## Erwartetes Verhalten

Der Strom steigt schnell an und pendelt sich bei $V/R$ ein – 12 A für Joint 1, 6 A für Joint 2 – statt bei einem durch die Gegen-EMK begrenzten Wert. Das liegt daran, dass Rotational drive die Winkelgeschwindigkeit des *Glieds* schreibt, nicht den Zustand `angularVelocity` des Motors; der Gegen-EMK-Term in Armature dynamics (der die Winkelgeschwindigkeit des Motors liest) sieht also nie eine Bewegung: Er bleibt über die ganze Simulation genau null. Da sich der Strom eingependelt hat und ihm nichts entgegenwirkt, strebt auch das Glied keiner stationären Winkelgeschwindigkeit zu – es erfährt unbegrenzt eine konstante Winkelbeschleunigung ($k_t i/J$: 120 rad/s² für Joint 1, 60 rad/s² für Joint 2), sodass sein Winkel unbeschränkt wächst. Beide Effekte haben dieselbe Ursache: Rotational drive ist bewusst eine Beziehung Motor → Glied ohne Rückweg zum Drehzahlzustand des Motors.

## Vereinfachungen

Die beiden Gelenke sind vollständig entkoppelt – modelliert werden zwei unabhängige Antriebe, nicht die gekoppelte Dynamik eines echten Arms mit zwei Gliedern, bei dem Trägheit und Lage des zweiten Glieds den Motor des ersten Gelenks belasten würden. Diese Kopplung zu bauen bräuchte echte Mehrkörperdynamik (gemeinsame Trägheitsterme, schwerkraftabhängige Last), mehr als ein Vorlagenpaar ausdrücken kann; die drei Knoten jedes Gelenks zu einem Subsystem zu gruppieren ist ein sinnvoller Weg, die beiden beim Weiterbauen übersichtlich zu halten.

Die oben beschriebene Aufteilung in Zustände von Motor und Glied ist selbst eine Vereinfachung, die man beim Namen nennen sollte: Ein echtes Direktantriebsgelenk hat eine einzige physikalische drehende Masse, dieses Modell aber hält die `angularVelocity` des Motors und die `angularVelocity` des Glieds als zwei getrennte Zustände, ohne Gleichung, die sie verbindet. Hier ist das in Ordnung, da nichts in diesem Beispiel die Drehzahl des Motors für irgendetwas braucht – aber es ist genau die Art Lücke, die Position Controlled Joint schließen musste (mit einem ausdrücklichen Term für die Geschwindigkeitsrückführung), sobald ein geschlossener Regelkreis diese fehlende Kopplung nicht nur für die Genauigkeit, sondern für die Stabilität wichtig machte.
