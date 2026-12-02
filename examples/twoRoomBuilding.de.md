<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## Überblick

Zwei thermische Zonen verlieren jede durch ihre eigene Gebäudehülle Wärme an die kalte Außenluft und tauschen über eine Innenwand Wärme miteinander aus – das einzige Beispiel dieser Reihe mit mehr als zwei thermischen Knoten und ein Blick darauf, wie sich eine Trennwand als zwei gewöhnliche gerichtete Beziehungen statt einer bidirektionalen modellieren lässt.

## Modellstruktur

- **Living room:** die Lufttemperatur, zu Beginn 295,15 K
- **Bedroom:** die Lufttemperatur, zu Beginn 290,15 K
- **Outdoor air:** ein Rand mit fester Temperatur von 278,15 K
- **Living room envelope loss / Bedroom envelope loss:** unabhängige Beziehungen von außen zur Zone, jede mit eigenem Hüllen-Leitwert und eigener Wärmekapazität
- **Heat transfer to living room / Heat transfer to bedroom:** die Trennwand, als zwei getrennte gerichtete Beziehungen geschrieben statt als eine bidirektionale

## Gleichungen

### Die Bilanzgleichungen

Jede Zone verliert durch ihre eigene Hülle Wärme an die Außenluft und tauscht über die gemeinsame Trennwand Wärme mit der anderen Zone aus:

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### Als Beiträge von Beziehungen und Quelltermen

Jede Beziehung hier braucht einen Zustand eines anderen Knotens, daher gibt es in diesem Modell nirgends einen Quellterm – vier Beziehungen, eine je Term der Bilanzgleichungen:

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

Anders als die einzelne bidirektionale Beziehung Conduction in Thermal Equilibrium ist die Trennwand hier zwei getrennte gerichtete Beziehungen mit demselben Leitwert der Trennwand (80 W/K), aber jede mit der Wärmekapazität ihrer eigenen Zone – derselbe Zielkonflikt, auf den Ambient air in Battery Powered Joint mit mehreren eingehenden Wärmeleitungsbeziehungen stößt, hier nur zweimal von Hand geschrieben, statt einmal die bidirektionale Beziehung zu nutzen. Die Temperatur jeder Zone erhält zwei getrennte Beiträge (ihren eigenen Hüllenverlust und ihre Seite des Wärmeaustauschs durch die Trennwand), die sich addieren.

**Zustände**:

- $T_o$ (`sourceTemperature` in beiden Hüllenverlust-Beziehungen) – die eigene Temperatur von Outdoor air
- $T_{living}$ (`targetTemperature` in Living room envelope loss und Heat transfer to living room; `sourceTemperature` in Heat transfer to bedroom) – die eigene Temperatur von Living room
- $T_{bed}$ (`targetTemperature` in Bedroom envelope loss und Heat transfer to bedroom; `sourceTemperature` in Heat transfer to living room) – die eigene Temperatur von Bedroom

**Parameter**:

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`) – Living room envelope loss
- $U_{env,bed}$ (eine eigene `envelopeConductance`), $C_{bed}$ (eine eigene `zoneThermalCapacitance`) – Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (eine eigene Instanz mit demselben Wert wie in Living room envelope loss) – Heat transfer to living room
- $U_p$ (eine eigene Instanz, zahlenmäßig gleich), $C_{bed}$ (eine eigene Instanz mit demselben Wert wie in Bedroom envelope loss) – Heat transfer to bedroom

## Erwartetes Verhalten

Beide Räume kühlen in Richtung der Außenluft ab und nähern sich dabei über die Trennwand einander an. Das Wohnzimmer ist anfangs wärmer (295,15 K gegenüber 290,15 K) und bleibt es über den ganzen einstündigen Referenzlauf: Am Ende hat es 287,52 K, das Schlafzimmer 286,51 K.

## Vereinfachungen

Jede Zone ist eine einzige thermische Masse. Solare Gewinne, Belegung, Infiltration und Haustechnik werden vernachlässigt.
