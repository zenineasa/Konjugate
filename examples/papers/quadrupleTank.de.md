<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Überblick

Vier Wassertanks und zwei Pumpen: ein Laborversuch, den Karl Henrik Johansson (2000) für den Unterricht in Mehrgrößenregelung gebaut hat. Jede Pumpe füllt einen unteren Tank direkt und über ihr Ventil den oberen Tank auf der anderen Seite, der in den anderen unteren Tank abläuft. Zwei PI-Regler halten die beiden unteren Füllstände. Stellt man die Ventile in die eine Richtung, ist die Anlage leicht zu regeln; stellt man sie in die andere, hat dieselbe Anlage eine Nullstelle in der rechten Halbebene: Gibt man einer Pumpe mehr Spannung, steigt der Füllstand, den sie speist, zuerst und fällt dann, und ein Regler, der für die leichte Einstellung abgestimmt ist, gibt auf.

## Modellstruktur

- **Tank 1, Tank 2 (unten), Tank 3, Tank 4 (oben):** ein Knoten je Tank, jeder mit einem Zustand, seinem Füllstand $h$ in cm. Jeder läuft durch das Loch in seinem Boden ab.
- **Pump 1, Pump 2:** ein Knoten je Pumpe mit ihrem PI-Regler. Jeder hat zwei Zustände: den Füllstand, den sein Regler liest ($m$, über einen Füllstandssensor mit 1 s Verzögerung), und das Integral seiner Regelabweichung (`integral`).
- **Acht Beziehungen:** jede Pumpe in ihren unteren Tank (den Anteil $\gamma$ ihres Durchflusses, den das Ventil dorthin lenkt) und in den oberen Tank auf der anderen Seite (den Rest, $1-\gamma$); Tank 3, der in Tank 1 abläuft, und Tank 4 in Tank 2; und jeder Füllstandssensor, Tank 1 → Pump 1 und Tank 2 → Pump 2.
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. Die beiden Ventile, die Handspannungen der beiden Pumpen, die beiden Sollwerte und die Ein-Schalter der beiden Regler sind **Live**, sodass sie in der Desktop-App während des Laufs geändert werden können. Der Sollwert von Tank 1 springt nach 100 s um 2 cm nach oben. Nach 300 s werden die beiden Ventile, ebenfalls nach Zeitplan, von 0,70 und 0,60 auf 0,43 und 0,34 gestellt; entfernt man die Zeitpläne der Ventile in der Parametertabelle, bleibt die Anlage bei P− oder lässt sich von Anfang an auf P+ stellen.
- **Laufkonfiguration „2000 seconds“:** Adaptive (Dormand–Prince) mit einer relativen Toleranz von 1e-8, ein Messpunkt pro Sekunde. Lassen Sie es 2000 s laufen. Die Einheiten sind cm, s und V, wie im Paper.

## Gleichungen

### Die Bewegungsgleichungen

Die Gleichungen der Anlage, wie Johansson sie schreibt (2000, Gl. 1), mit $q_i = a_i\sqrt{2 g h_i}$ dem Abfluss von Tank $i$ und $v_1$, $v_2$ den Pumpenspannungen:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

Die Spannung jeder Pumpe ist ihr Handwert plus ein PI-Regler auf den Füllstand ihres unteren Tanks, in Volt gemessen von einem Sensor mit der Verstärkung $k_c$:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Um einen Arbeitspunkt linearisiert, sind die beiden endlichen Nullstellen der Übertragungsmatrix der Anlage die Wurzeln von

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

mit $T_i = (A_i/a_i)\sqrt{2h_i/g}$. Eine davon liegt in der rechten Halbebene, und die Anlage ist nichtminimalphasig, wenn $\gamma_1 + \gamma_2 < 1$ (Abschnitt III des Papers).

### Als Beiträge von Kanten und Quelltermen

- Der eigene Quellterm jedes Tanks liefert $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pumpe $i$ → ihr unterer Tank liefert $\gamma_i k_i v_i / A$, und → der obere Tank auf der anderen Seite $(1-\gamma_i) k_i v_i / A$, wobei $v_i$ wie oben aus den eigenen Zuständen der Pumpe berechnet wird.
- Tank 3 → Tank 1 und Tank 4 → Tank 2 liefern $a\sqrt{2 g \max(h, 0)}/A$ des oberen Tanks an den unteren.
- Jeder Sensor liefert $(h - m)/\tau_s$ an den gemessenen Füllstand seiner Pumpe, und der eigene Quellterm jeder Pumpe integriert $r - m$, solange ihr Regler eingeschaltet ist.

**Parameter**: Tankquerschnitte (`area1` bis `area4`) 28, 32, 28 und 32 cm²; Auslassquerschnitte (`a1` bis `a4`) 0,071, 0,057, 0,071 und 0,057 cm²; `g` 981 cm/s²; Sensorverstärkung `kc` 0,5 V/cm, Sensorverzögerung `tauS` 1 s. Am minimalphasigen Arbeitspunkt P−: Pumpenverstärkungen `k1`, `k2` 3,33 und 3,35 cm³/(V s), Ventile `gamma1`, `gamma2` 0,70 und 0,60, Pumpenspannungen `v1`, `v2` 3,00 V, Regler `kp1` 3,0 mit `ti1` 30 s und `kp2` 2,7 mit `ti2` 40 s. Am nichtminimalphasigen Arbeitspunkt P+ sind die Einstellungen des Papers `k1`, `k2` 3,14 und 3,29, `gamma1`, `gamma2` 0,43 und 0,34, `v1`, `v2` 3,15 V, und `kp1` 1,5 mit `ti1` 110 s und `kp2` −0,12 mit `ti2` 220 s.

## Erwartetes Verhalten

Das Beispiel beginnt bei P− mit beiden Reglern eingeschaltet: Bei 3,00 V an beiden Pumpen ruhen die Füllstände bei 12,26, 12,78, 1,63 und 1,41 cm (der Arbeitspunkt des Papers: 12,4, 12,7, 1,8 und 1,4 cm). Nach 100 s springt der Sollwert von Tank 1 um 2 cm nach oben, 1 V am Sensor. Tank 1 folgt ihm mit einem kleinen Überschwingen bis 7,19 V, und beide Füllstände liegen 46 s nach dem Sprung innerhalb von 0,05 V ihrer Sollwerte und nach 70 s innerhalb von 0,02 V; Tank 2 bewegt sich um höchstens 0,15 cm. Pumpe 1 springt von 3,00 auf 6,00 V und pendelt sich bei 3,52 V ein, Pumpe 2 sinkt auf 2,74 V. Abbildung 10 des Papers zeigt denselben Sprung in seiner eigenen Simulation der Anlage: Tank 2 etwa 0,08 V nach oben und zurück, Pumpe 1 von 3 auf 6 V und zurück auf etwa 3,5 V, Pumpe 2 hinunter auf etwa 2,7 V.

Bei P+ mit den P+-Einstellungen des Papers braucht derselbe Sprung etwa 2.400 s, um sich auf 0,05 V einzuschwingen, und Tank 2 schwankt dabei um 3 cm. Das sind 1,50 V am Sensor, am höchsten 265 s nach dem Sprung; Pumpe 1 springt von 3,15 auf 4,65 V und sinkt langsam auf 2,75 V, Pumpe 2 steigt auf 3,79 V. Abbildung 11 des Papers zeigt Tank 2 etwa 1,5 V nach oben und erst nach dem größten Teil der dargestellten 4.000 s zurück, Pumpe 1 von etwa 3,1 auf 4,5 V und hinunter auf etwa 2,65 V und Pumpe 2 steigend auf etwa 3,8 V; das Paper nennt die Einschwingzeit etwa zehnmal so lang wie bei P−. Ohne die Regler, bei P+, lässt ein Anheben von Pumpe 1 um 0,5 V und ein Absenken von Pumpe 2 um 0,5 V Tank 1 in den ersten 27 s um 0,27 cm steigen, nach 70 s unter seinen Anfangsstand fallen und 0,90 cm tiefer zur Ruhe kommen: die Nullstelle in der rechten Halbebene bei $s = +0.013$ s⁻¹. Bei P− hebt dieselbe Änderung Tank 1 gleichmäßig um 1,13 cm.

Nach 300 s stellen die Zeitpläne Ventil 1 auf 0,43 und Ventil 2 auf 0,34, während die P−-Regler laufen, und diese geben auf: Etwa drei Minuten später steht Pumpe 2 auf 0 V und bleibt dort, Tank 3 ist leer, und Tank 2, über Tank 4 von Pumpe 1 gespeist, steigt über 20 cm und kommt bei 38,9 cm zur Ruhe, während Tank 1 seinen Sollwert hält. Werden die Regler im selben Moment auf die P+-Einstellungen des Papers gesetzt, halten beide Füllstände, wobei Tank 2 um 3,9 cm ausschlägt, und schwingen sich nach etwa 2.500 s auf 0,05 V ein. An den Füllständen des Papers linearisiert, sind die Zeitkonstanten des Modells 62,7, 90,3, 23,9 und 30,0 s bei P− und 63,2, 91,4, 39,0 und 56,1 s bei P+ (das Paper: 62, 90, 23, 30 und 63, 91, 39, 56 s), seine statischen Verstärkungen 2,6, 1,5, 1,4 und 2,8 bei P− und 1,5, 2,5, 2,6 und 1,6 bei P+ (das Paper: 2,6, 1,5, 1,4, 2,8 und 1,5, 2,5, 2,5, 1,6), seine Nullstellen −0,058 und −0,017 s⁻¹ bei P− und −0,056 und +0,013 s⁻¹ bei P+ (das Paper: −0,060, −0,018 und −0,057, 0,013) und seine relative Verstärkung 1,40 bei P− und −0,64 bei P+ (das Paper: 1,40 und −0,64).

## Vereinfachungen

- Die Konstanten sind die der Anlage des Papers. Die Füllstände, bei denen das daraus berechnete Modell ruht, weichen um bis zu 0,17 cm von den Arbeitspunkten des Papers ab.
- Eine Pumpe läuft nicht rückwärts und ein Tank kann nicht weniger als nichts enthalten, aber nichts hindert einen Tank am Überlaufen: Die Tanks des Papers sind 20 cm hoch und würden lange vor 38,9 cm überlaufen.
- Die Regler haben keinen Schutz gegen das Aufintegrieren (Windup), sodass ein Regler in der Begrenzung sein Integral weiter aufintegriert.
- Die Verzögerung von 1 s der Füllstandssensoren ist unsere Wahl; das Paper nennt keine.
- Die Abbildungen 10 und 11 des Papers sind nach Augenmaß abgelesen, auf etwa 0,05 V; verglichen wird mit der eigenen Simulation des Papers darin (gestrichelt), nicht mit seinem identifizierten linearen Modell oder der gemessenen Anlage.

## Quellen

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: die Anlage, ihr Modell, ihre Konstanten und Arbeitspunkte, ihre Zeitkonstanten, Übertragungsmatrizen, Nullstellen und relativen Verstärkungen, ihre PI-Regler und deren Sprungantworten.
