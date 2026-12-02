<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## Überblick

Ein Gelenk, das einem live verschiebbaren Sollwinkel folgt: Ein Regler liest Winkel und Winkelgeschwindigkeit des Gelenks und steuert die Versorgungsspannung, die seinen Motor speist; der Regelkreis schließt sich also ganz über die elektrische Antriebskette, statt das Gelenk direkt zu kommandieren. Öffnen Sie den Editor der Beziehung Position control (oder sehen Sie einfach der Simulation zu) und verschieben Sie den Schieberegler des Sollwerts – das Gelenk pendelt sich sichtbar dort ein, wo Sie ihn hinstellen, sanft und ohne Überschwingen.

## Modellstruktur

- **Voltage source:** beginnt bei 0 V statt als feste Versorgung, da Position control sie direkt steuert
- **Motor** und **Joint link:** dasselbe Paar aus Antrieb und Glied wie in Two Link Arm, mit Rotational drive – plus eine Ergänzung: Joint link hat einen zusätzlichen, nur in diesem Beispiel verwendeten Quellterm für viskose Gelenkreibung ($\dot{\omega}_{link} = -10\,\omega_{link}$), nötig aus dem unter „Erwartetes Verhalten“ erklärten Grund
- **Position control:** liest Winkel *und* Winkelgeschwindigkeit des Glieds, vergleicht den Winkel mit einem Live-Parameter `setpointAngle` (anfangs 1,2 rad) und gibt sowohl den aufsummierten Fehler als auch einen Dämpfungsterm auf die Spannungsquelle

## Gleichungen

### Die Bewegungsgleichungen

Die kirchhoffsche Maschenregel, das zweite newtonsche Gesetz für das Glied (direkt angetrieben, wie in Two Link Arm) und die Kinematik des Glieds:

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

Ein integrales Regelgesetz, die übliche Art, „den Fehler über die Zeit aufzusummieren“ zu schreiben:

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### Als Beiträge von Beziehungen und Quelltermen

Leitet man das integrale Regelgesetz ab, landet man genau bei Konjugates Ratenform – jede Beziehung berechnet eine Ableitung, und $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ braucht nichts weiter, um hineinzupassen:

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— selbstbezogener Quellterm an Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— ein zweiter selbstbezogener Quellterm an Joint link (siehe Erwartetes Verhalten)}$$

Die Ratengleichung von Position control enthält tatsächlich einen zweiten Term über das reine Integralgesetz oben hinaus – warum, steht unter „Erwartetes Verhalten“:

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**Zustände**:

- $\theta$ (`sourceAngle`) und $\omega_{link}$ (`sourceAngularVelocity`) – die eigenen Zustände von Joint link, beide gelesen von Position control
- $i$ (`sourceCurrent` in Rotational drive; `targetCurrent` in Armature dynamics) – der eigene Strom von Motor
- $\omega_{motor}$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit von Motor, von Armature dynamics für die Gegen-EMK gelesen, in diesem Modell aber nie angetrieben (dieselbe Lücke, die Two Link Arm beschreibt)
- $V$ (`targetVoltage`) – der eigene Zustand von Voltage source: das Ergebnis von Position control und der Eingang, den Armature dynamics liest

**Parameter**:

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, live) – Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) – Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) – Rotational drive
- $k_d$, der Koeffizient des Quellterms für die Gelenkreibung (10), steht als einfache Zahl in seinem LaTeX statt als benannter Parameter – Quellterme können nur die eigenen Zustände eines Knotens binden und haben (anders als Beziehungen) keine eigenen Parameter

## Erwartetes Verhalten

Das reine Integralgesetz allein ist hier instabil – nicht nur „braucht eine größere oder kleinere Verstärkung“, sondern strukturell instabil für *jede* positive Verstärkung. Die Kette aus Spannung (einem Integrator des Winkelfehlers), Strom (einem gedämpften Verzögerungsglied erster Ordnung), Winkelgeschwindigkeit (einem reinen Integrator des Stroms) und Winkel (einem reinen Integrator der Winkelgeschwindigkeit) bildet einen Kreis vierter Ordnung mit nur einem gedämpften Term. Sein charakteristisches Polynom lautet $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$ – die Koeffizienten von $\lambda^2$ und $\lambda^1$ sind genau null, womit schon die notwendige Bedingung des Routh-Hurwitz-Kriteriums für Stabilität verletzt ist. Das wurde direkt bestätigt, nicht nur hergeleitet: Der Winkel des unveränderten Kreises wächst innerhalb von 20 Sekunden auf Hunderte von Radiant, und dasselbe Modell mit einem 20-mal kleineren Zeitschritt zeigt fast genau dieselbe Divergenz – der Beweis, dass es eine echte zeitkontinuierliche Instabilität ist und kein numerisches Artefakt, das ein feinerer Zeitschritt beheben könnte.

Zwei Dämpfungsterme schließen die Lücke: die Gelenkreibung (der zusätzliche Quellterm an Joint link) und die Geschwindigkeitsrückführung (der Term `rateGain` von Position control, der die Winkelgeschwindigkeit des Glieds liest). Keiner genügt allein – dieselbe Analyse des charakteristischen Polynoms zeigt, dass Reibung allein den Koeffizienten von $\lambda^1$ bei null lässt und Geschwindigkeitsrückführung allein den von $\lambda^2$ –, zusammen aber machen sie jeden Koeffizienten positiv, und die hier ausgelieferten Werte (Reibungskoeffizient 10, Verstärkung der Rückführung 10) liegen bequem im stabilen Bereich, den dieselbe Analyse vorhersagt. Mit beiden steigt die Spannung sanft von null an, Strom und Winkelgeschwindigkeit folgen, und der Winkel steigt ohne Überschwingen und pendelt sich genau beim Sollwert ein (standardmäßig 1,2 rad), während die Winkelgeschwindigkeit dabei auf null abklingt. Wird der Schieberegler des Sollwerts während einer Simulation verschoben, öffnet sich der Fehler erneut, und das Gelenk pendelt sich sanft auf das neue Ziel ein.

## Vereinfachungen

Geschwindigkeitsrückführung ist eine echte, übliche Technik (dieselbe Rolle spielt der D-Anteil eines PID-Reglers), doch man sollte ehrlich sagen, dass sie Teil einer sonst „rein integralen“ Geschichte ist: Dies ist kein reiner I-Regler mehr, sondern einer mit Integral- und Geschwindigkeitsanteil, weil die reine Form für eine Strecke dieser Ordnung tatsächlich nicht funktioniert. Reibungswert und Rückführverstärkung wurden so abgestimmt, dass sie im analytisch hergeleiteten stabilen Bereich liegen, nicht anhand der gemessenen Dämpfung eines realen Gelenks – die Reibung eines echten Robotergelenks würde gemessen, nicht angenommen.
