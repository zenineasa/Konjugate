<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## Überblick

Ein konzentriertes Wasservolumen von 100 kg wird von einem konstanten 2-kW-Elektroheizer erwärmt und gibt dabei Wärme an die Umgebungsluft ab – das einfachste thermische Beispiel dieser Reihe, ohne bidirektionale Beziehungen und ohne Ketten über mehrere Knoten, nur zwei unabhängige Beiträge, die auf demselben Zustand landen.

## Modellstruktur

- **Water tank:** die Wassertemperatur, zu Beginn 293,15 K
- **Electric heater:** ein fest vorgegebener Wärmestrom von 2 kW
- **Ambient air:** ein Rand mit fester Temperatur von 293,15 K
- **Heater input / Ambient heat loss:** zwei unabhängige thermische Beziehungen, die beide die Temperatur des Tanks schreiben

## Gleichungen

### Die Bilanzgleichungen

Eine vorgegebene Wärmezufuhr vom Heizer und das newtonsche Abkühlungsgesetz für den Wärmeverlust des Tanks an die Umgebung:

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### Als Beiträge von Beziehungen und Quelltermen

Beide Beziehungen brauchen einen Zustand des *anderen* Knotens (den Wärmestrom des Heizers bzw. die Temperatur der Umgebung), daher kann keine ein Quellterm sein – jede ist eine eigene Beziehung:

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

Die Temperatur von Water tank erhält zwei getrennte Beiträge (Heater input und Ambient heat loss), die sich addieren – dieselbe Additionsregel, auf der jedes andere Beispiel dieser Reihe beruht.

**Zustände**:

- $Q_{heater}$ (`sourceQDot`) – der eigene Zustand von Electric heater, gelesen von Heater input
- $T$ (`targetTemperature` in beiden Beziehungen) – die eigene Temperatur von Water tank, von beiden geschrieben
- $T_{ambient}$ (`sourceTemperature`) – die eigene Temperatur von Ambient air, gelesen von Ambient heat loss

**Parameter**:

- $C_{water}$ (`waterThermalCapacitance`) – Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (eine eigene `waterThermalCapacitance`, hier zahlenmäßig gleich, aber nichts hält die beiden von selbst gleich) – Ambient heat loss

## Erwartetes Verhalten

Die Wassertemperatur steigt monoton gegen den stationären Wert, den Heizleistung und Wärmeverlust bestimmen, und erreicht am Ende des einstündigen Referenzlaufs (globaler Zeitschritt 1 s) 309,31 K – sie steigt dann noch immer in Richtung des theoretischen stationären Zustands von etwa 426 K, für den diese Simulation viel zu kurz ist.

## Vereinfachungen

Der Tank ist ideal durchmischt; Wassermasse, Wärmekapazität und der Gesamt-Wärmeverlustkoeffizient bleiben konstant.
