<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## Überblick

Zwei isolierte thermische Massen mit unterschiedlicher Temperatur, verbunden durch eine einzige bidirektionale Wärmeleitungsbeziehung – die einfachste Vorführung von Konjugates bidirektionalen Beziehungen: Eine Gleichung, einmal ausgewertet, liefert beiden verbundenen Knoten gleich große, entgegengesetzte Beiträge. Battery Powered Joint nutzt dasselbe gleich zweimal, jeweils neben weiteren Beiträgen zu seinem Knoten; dieses Modell ist das erste, das man prüft, wenn das Wärmeleitungsgesetz selbst in Frage steht.

## Modellstruktur

- **Hot body:** die Temperatur, zu Beginn 350 K
- **Cold body:** die Temperatur, zu Beginn 290 K
- **Conduction:** die einzige bidirektionale Beziehung zwischen ihnen – der einzige Wärmepfad in diesem Modell

## Gleichungen

### Die Bilanzgleichungen

Das newtonsche Abkühlungsgesetz für die Wärmeleitung zwischen den beiden Körpern, mit gleich großen, entgegengesetzten Wirkungen auf jeden:

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### Als Beiträge von Beziehungen und Quelltermen

Dies ist die einzige Beziehung im Modell, und sie ist zwangsläufig eine Beziehung zwischen zwei Knoten – eine bidirektionale, die also einmal geschrieben und einmal ausgewertet wird statt als zwei unabhängige gerichtete Beziehungen:

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirektional), Hot body ↔ Cold body}$$

Keine der beiden Temperaturen erhält von anderswo einen zweiten Beitrag – die sauberste Veranschaulichung der bidirektionalen Beziehung, ohne etwas, mit dem sie addiert würde.

**Zustände**:

- $T_{hot}$ (`sourceTemperature`) – die eigene Temperatur von Hot body
- $T_{cold}$ (`targetTemperature`) – die eigene Temperatur von Cold body

**Parameter**:

- $k$ (`conductance`), $C$ (`thermalCapacitance`) – Conduction, ein gemeinsamer Parametersatz für beide Richtungen, da eine bidirektionale Beziehung nur eine Gleichung hat statt zwei

## Erwartetes Verhalten

Die Temperaturdifferenz klingt exponentiell gegen null ab, während die Summe der beiden Temperaturen konstant bleibt, da beide Körper dieselbe Wärmekapazität haben: Die vom heißen Körper abgegebene Wärme ist genau die vom kalten aufgenommene. Am Ende des 60-s-Referenzlaufs (globaler Zeitschritt 0,01 s) liegen beide Temperaturen nur Bruchteile eines Kelvins neben ihrem gemeinsamen Gleichgewichtswert – 320,07 K und 319,93 K, beiderseits von 320 K, dem Mittel der beiden Anfangstemperaturen.

## Vereinfachungen

Beide Körper haben dieselbe Wärmekapazität, sodass die Gleichgewichtstemperatur ein einfacher Mittelwert ist; die Wärmeleitung wirkt unmittelbar und linear in der Temperaturdifferenz, und andere Wärmepfade (Strahlung, Umgebung) werden nicht modelliert.
