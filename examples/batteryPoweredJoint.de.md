<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## Überblick

Ein einzelner Gelenkantrieb, aber von einer sich entladenden Batterie gespeist statt von einer festen Versorgung, mit zwei getrennten Pfaden der Widerstandserwärmung – den Wicklungsverlusten des Motors und dem Innenwiderstand der Batterie –, die beide ihre Wärme an denselben Umgebungsrand ableiten. Thermisches, elektrisches und mechanisches Verhalten sind über eine durchgehende Kette gekoppelt – das fachübergreifende Aushängeschild der Reihe, das Vorlagen aus allen drei Bereichen verbindet, statt sie einzeln vorzuführen.

## Modellstruktur

- **Battery:** Spannung, Ladezustand und ihre eigene Temperatur – sie umfasst Elektrik und Thermik, da elektrisches und thermisches Verhalten einer echten Batterie gekoppelt sind
- **Motor** und **Load torque:** dasselbe Antriebspaar wie in Single Joint Actuator
- **Motor housing:** eine thermische Masse für das Gehäuse des Motors, zu Beginn auf Umgebungstemperatur
- **Ambient air:** ein Rand mit fester Temperatur
- **Resistive heating:** I²R-Verluste aus dem Strom des Motors, in das Gehäuse eingebracht
- **Internal resistance heating:** dieselbe Vorlage Resistive heating, ein zweites Mal angewendet, vom Strom des Motors in die Temperatur der Batterie – sie braucht nur eine Quelle mit Strom und ein Ziel mit Temperatur, was den Innenwiderstand einer Batterie ebenso gut beschreibt wie die Wicklung eines Motors, mit einem viel kleineren Widerstand und einer größeren thermischen Masse, die den Eigenschaften eines Batteriepacks entsprechen
- **Discharge:** verringert den Ladezustand der Batterie proportional zum aufgenommenen Strom
- **Housing conduction, Battery conduction:** zwei *bidirektionale* Conduction-Beziehungen zum selben Knoten Ambient air – die Wärme, die einen der Körper verlässt, ist genau die, die in die Umgebung geht, nicht nur ungefähr ausgeglichen

## Gleichungen

### Die Bilanzgleichungen

Die kirchhoffsche Maschenregel für den Ankerkreis und das zweite newtonsche Gesetz für den Rotor – dasselbe Paar wie in Single Joint Actuator, nur mit einer Batterie statt einer festen Versorgung:

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

Die Entladung der Batterie, proportional zum aufgenommenen Strom:

$$\dot{Q}_{batt} = -\alpha i$$

Die I²R-Erwärmung (ohmsche Erwärmung) – dasselbe Gesetz gilt für jeden stromdurchflossenen Widerstand, ob Wicklung oder Innenwiderstand einer Zelle:

$$C\dot{T} = Ri^2$$

Das newtonsche Abkühlungsgesetz für die Wärmeleitung zwischen zwei thermischen Körpern:

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### Als Beiträge von Beziehungen und Quelltermen

Jeder Zusammenhang in diesem Modell ist eine Beziehung – keiner der Zustände dieser fünf Knoten lässt sich allein aus ihren eigenen Zuständen berechnen, daher gibt es hier nirgends einen Quellterm:

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirektional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirektional), Battery ↔ Ambient air}$$

Die Temperaturen von Motor housing und Battery erhalten jede *zwei* getrennte Beiträge (ihre eigene Erwärmung plus ihre eigene Wärmeleitungsbeziehung), die von Ambient air Beiträge von *beiden* Wärmeleitungsbeziehungen – diese addieren sich, nach Konjugates Regel, dass mehrere Beziehungen mit demselben Zielzustand additiv beitragen.

**Zustände**:

- $V$ (`sourceVoltage`) – die eigene Spannung von Battery, gelesen von Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics und Shaft dynamics; `sourceCurrent` in Resistive heating, Internal resistance heating und Discharge) – der eigene Strom von Motor, von allen fünf Beziehungen gelesen, die Strom verbrauchen
- $\omega$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit von Motor, für die Gegen-EMK gelesen und von Shaft dynamics geschrieben
- $\tau_{load}$ (`sourceTorque`) – der eigene Zustand von Load torque, gelesen von Shaft dynamics
- $T_{housing}$ (`targetTemperature` in Resistive heating; `sourceTemperature`/`targetTemperature` in Housing conduction, je nach Rolle) – die eigene Temperatur von Motor housing
- $T_{batt}$ (`targetTemperature` in Internal resistance heating; `sourceTemperature` in Battery conduction) – die eigene Temperatur von Battery
- $Q_{batt}$ (`targetStateOfCharge`) – der eigene Ladezustand von Battery, geschrieben von Discharge
- $T_{ambient}$ (die Gegenseite beider bidirektionaler Wärmeleitungsbeziehungen) – die eigene Temperatur von Ambient air

**Parameter**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) – Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) – Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`) – Resistive heating
- $R_{internal}$ (ein eigener `resistance`), $C_{batt}$ (eine eigene `thermalCapacitance`) – Internal resistance heating
- $\alpha$ (`dischargeCoefficient`) – Discharge
- $k_1$ (`conductance`), $C_{housing}$ (mit demselben Wert wie in Resistive heating) – Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (mit demselben Wert wie in Internal resistance heating) – Battery conduction

## Erwartetes Verhalten

Strom und Winkelgeschwindigkeit steigen und pendeln sich genau wie in Single Joint Actuator ein, der Strom bei etwa 9,8 A. Gehäuse und Batterie erwärmen sich beide durch ihre eigenen I²R-Verluste, aber sehr unterschiedlich schnell: Das Gehäuse mit seinem größeren Wicklungswiderstand (2 Ω) und einer kleineren thermischen Masse (50 J/K) heizt sich schnell auf (293,15 K → 424 K in 60 s in einem Referenzlauf), die Batterie mit ihrem viel kleineren Innenwiderstand (0,2 Ω) und einer größeren thermischen Masse (100 J/K) erwärmt sich weit langsamer (→ 328 K in denselben 60 s) – der Gegensatz ist selbst ein guter Lehrpunkt dafür, warum bei einem kleinen Antrieb meist die Wicklungsverluste die gesamte Wärmebilanz bestimmen. Der Ladezustand der Batterie nimmt gleichmäßig und linear ab, solange der Motor seinen eingependelten Strom aufnimmt.

Ambient air ist hier kein passiver Zuschauer: Es erhält von *beiden* Wärmeleitungsbeziehungen zugleich echte Wärme und hat keinen eigenen abführenden Pfad, also steigt auch seine Temperatur (→ 368 K in denselben 60 s jenes Referenzlaufs) – schneller als die der Batterie, da es Beiträge aus zwei Quellen zugleich sammelt.

## Vereinfachungen

Die Batteriespannung bleibt unabhängig vom Ladezustand fest (eine echte Batterie sackt beim Entladen ab), und der Entladekoeffizient ist eine einfache lineare Skalierung statt der nichtlinearen Kapazitätskennlinie einer echten Zelle. Wicklungs- und Innenwiderstand für die Widerstandserwärmung sind vereinfachte, veranschaulichende Werte, nicht aus einem gemeinsamen physikalischen Modell oder dem Datenblatt eines echten Bauteils abgeleitet.

Die Temperatur von Ambient air veranschaulicht eine Vereinfachung, die schon in bidirektionalen Beziehungen nach Art von Thermal Equilibrium steckt, noch deutlicher: Jede Conduction-Beziehung behandelt die *ferne* Seite so, als teilte sie *ihren eigenen* Wärmekapazitätsparameter, da die Gleichung nur einen solchen Wert trägt. Mit einer einzigen eingehenden Beziehung ist das eine maßvolle Näherung; hier, mit zwei eingehenden Beziehungen mit unterschiedlichen Kapazitäten (50 J/K vom Gehäuse, 100 J/K von der Batterie), hat Ambient air überhaupt keine einheitliche wirksame thermische Masse – es sind in Wahrheit zwei getrennte Näherungen, die auf demselben Zustand landen und sich addieren. Ein echter unendlicher Rand oder ein Knoten, der wirklich mehrere Wärmepfade mit dimensionsrichtiger Buchführung aufnimmt, bräuchte eine Kapazität, die dem aufnehmenden Knoten selbst gehört statt jeder Beziehung – eine echte Verbesserung der Modellierung über das hinaus, was eine bidirektionale Beziehung mit gemeinsamen Parametern ausdrücken kann, nichts, was man hier überdecken sollte.
