<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## Überblick

Ein Batteriemodul erzeugt durch elektrische Verluste Wärme und tauscht durch Konvektion Wärme mit einem begrenzten, eingeschlossenen Luftvolumen aus.

## Modellstruktur

- **Battery module:** Temperatur und Ladezustand
- **Enclosed air:** die Lufttemperatur
- **Electrical losses:** ein vorgegebener Wärmestrom
- **Air convection gain / Battery convection loss:** einander ergänzende Beziehungen für den Energieaustausch

## Gleichungen

### Die Bilanzgleichungen

Das newtonsche Abkühlungsgesetz für den konvektiven Wärmeübergang zwischen der Batterie und der eingeschlossenen Luft:

$$Q_{conv} = hA(T_b-T_a)$$

Die Energiebilanz jedes Körpers – zugeführte minus abgeführte Wärme, geteilt durch die Wärmekapazität:

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### Als Beiträge von Beziehungen und Quelltermen

Dieses Beispiel ist älter als die *bidirektionalen* Beziehungen der Komponentenbibliothek (die anderswo in dieser Reihe vorkommen, etwa in der Conduction von Battery Powered Joint); dasselbe Konvektionsgesetz ist hier deshalb zweimal von Hand geschrieben – einmal je Richtung, jede frei, ihre eigene Wärmekapazität zu verwenden, statt eine gemeinsame teilen zu müssen:

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

Die Temperatur von Battery module erhält zwei getrennte Beiträge (Battery convection loss und Heat source), die sich addieren – dieselbe Additionsregel, auf der jedes andere Beispiel dieser Reihe beruht.

**Zustände**:

- $T_b$ (`sourceTemperature` in Air convection gain; `targetTemperature` in Battery convection loss und Heat source) – die eigene Temperatur von Battery module
- $T_a$ (`targetTemperature` in Air convection gain; `sourceTemperature` in Battery convection loss) – die eigene Temperatur von Enclosed air
- $Q_{loss}$ (`sourceQDot`) – der eigene Zustand von Electrical losses, gelesen von Heat source

**Parameter**:

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`) – Air convection gain
- $h$, $A$ (eigene Instanzen, hier zahlenmäßig gleich, aber nicht verknüpft), $C_b$ (`batteryThermalCapacitance`) – Battery convection loss
- $C_b$ (`heatCapacity`, ein anderer Parameter als der von Battery convection loss – hier zahlenmäßig gleich, aber nichts hält die beiden von selbst gleich) – Heat source

## Erwartetes Verhalten

Die anfangs heiße Batterie kühlt ab, die eingeschlossene Luft erwärmt sich, und ihre gemeinsame Energie nimmt nur um die zugeführten elektrischen Verluste zu. Die numerische Regressionsprüfung simuliert 1 s mit einem globalen Zeitschritt von 0,01 s.

## Vereinfachungen

Die Temperaturen sind räumlich gleichförmig, die Stoffeigenschaften konstant; Strahlung und Wärmeleitung über tragende Bauteile werden vernachlässigt.
