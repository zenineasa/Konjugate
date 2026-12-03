<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Überblick

Zweiundzwanzig Autos fahren auf einem Ring von 230 m, ohne dass etwas auf der Straße sie aufhält, und trotzdem entsteht ein Stau, der dann rückwärts um den Ring wandert. Dieses Beispiel baut das Ringstraßen-Experiment von Sugiyama et al. (2008) aus veröffentlichten Fahrzeugfolgegleichungen und Konstanten nach und setzt Auto 1 nach 300 Sekunden auf den FollowerStopper-Autopiloten von Stern et al. (2018), der den Stau auflöst.

## Modellstruktur

- **Car 1 (autopilot) … Car 22:** ein Knoten je Auto, mit seiner Position $x$ (m, entlang des Rings gemessen) und seiner Geschwindigkeit $v$ (m/s). Die Autos beginnen im Abstand von 10,45 m mit der stationären Geschwindigkeit des Rings von 6,276 m/s (22,6 km/h); Auto 1 beginnt 1 m/s langsamer, die kleine Störung, aus der der Stau wächst.
- **Car $k+1$ → Car $k$:** eine Beziehung von jedem Auto zum Auto dahinter, die das Fahrgesetz trägt. Die letzte, Car 1 → Car 22, addiert die Länge des Rings zum Abstand, sodass Auto 22 Auto 1 über die Startlinie hinweg folgt.
- **Gemeinsame Parameter:** die fünf Fahrkonstanten (Empfindlichkeit $a$, Gewicht $b$ des Folgens, Höchstgeschwindigkeit, Autolänge, Abstandsmaß), die Länge des Rings und die Einstellungen des Autopiloten, jede an einer Stelle in der Parametertabelle gesetzt. Die Sollgeschwindigkeit des Autopiloten ist **Live**: In der Desktop-App lässt sie sich während der Simulation ändern oder an einen Gamecontroller binden.
- **Simulationseinstellungen „Ring road“:** Runge-Kutta 4 mit einem Schritt von 0,02 s, ein Messwert alle 0,1 s. Simulieren Sie 450 Sekunden, um den Stau entstehen und dann verschwinden zu sehen.

## Gleichungen

### Die Bewegungsgleichungen

Jeder menschliche Fahrer folgt dem Bando-FtL-Gesetz, einem Optimal-Velocity-Modell mit einem Follow-the-Leader-Term, wobei $s$ die Lücke zum vorausfahrenden Auto ist und $v_\ell$ dessen Geschwindigkeit:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ ist die Optimalgeschwindigkeitsfunktion von Bando et al. (1995, Gl. 24), in ihren Einheiten $\tanh(\Delta x - 2) + \tanh 2$, hier auf die Höchstgeschwindigkeit $v_{max}$ und die Abstandsskala $d$ skaliert; sie messen den Abstand $\Delta x$ von Auto zu Auto und lassen die Länge der Autos weg, während $s$ hier die Lücke zwischen den Stoßstangen ist. Mit $b = 0$ ist das Gesetz ihres, und sie zeigen, dass der gleichmäßige Fluss instabil ist, wenn $V'(s) > a/2$ (ihre Gl. 12); mit dem Follow-the-Leader-Term ergibt dieselbe Rechnung $V'(s) > a/2 + b/s^2$. Auf diesem Ring ist $V'(s)$ 1,64 pro Sekunde gegenüber 0,81, also kann der gleichmäßige Fluss nicht bestehen; bei 22 Autos bräuchte es eine Empfindlichkeit $a$ über 2,05 pro Sekunde, um ihn zu halten.

Ab 300 Sekunden folgt Auto 1 stattdessen dem FollowerStopper-Befehl $u$ mit einer Antwort erster Ordnung, $\dot{v} = (u - v)/\tau$. Der Befehl ist 0, wenn die Lücke innerhalb der Haltegrenze liegt, die Sollgeschwindigkeit $U$, wenn sie jenseits der sicheren Grenze liegt, und dazwischen geht er linear zu $\bar{v} = \min(\max(v_\ell, 0), U)$ und dann zu $U$ über, über drei Grenzen, die sich weiten, wenn das Auto aufschließt:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### Als Beiträge von Beziehungen und Quelltermen

- Der eigene Quellterm jedes Autos liefert $\dot{x} = v$.
- Jede Beziehung Car $k+1$ → Car $k$ liefert das $\dot{v}$ von Auto $k$ und liest dazu Positionen und Geschwindigkeiten beider Autos; Car 1 → Car 22 liest auch die Länge des Rings. Car 2 → Car 1 enthält beide Gesetze, nach der Simulationszeit gewählt: das menschliche vor `tOn`, danach den Autopiloten.

**Parameter**: $a$ = 0,5 pro Sekunde (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9,28 m/s (`vMax`), $\ell_{car}$ = 4,5 m (`carLength`), $d$ = 2,5 m (`spacingScale`), Länge des Rings 230 m (`ringLength`); für den Autopiloten $U$ = 6 m/s (`setSpeed`), Einschalten bei 300 s (`tOn`), $\tau$ = 0,73 s (`tau`), $\Delta x^0$ = 4,5, 5,25, 6,0 m (`xa`, `xb`, `xc`) und $d_j$ = 1,5, 1,0, 0,5 m/s² (`da`, `db`, `dc`).

## Erwartetes Verhalten

Der gleichmäßige Fluss ist instabil: Die Streuung der Geschwindigkeiten der Autos (ihre Standardabweichung) überschreitet nach 39 Sekunden 1 m/s, und ein Band langsamer, dicht gedrängter Autos bildet sich und wandert rückwärts um den Ring. Eingeschwungen, zwischen 400 und 600 Sekunden einer Simulation ohne Autopiloten (setzen Sie `tOn` hinter das Ende der Simulation), wandert der Stau mit 23,4 km/h rückwärts, die Geschwindigkeiten der Autos reichen von 6,1 bis 31,3 km/h, und der Ring bewältigt 1.934 Autos pro Stunde. Sugiyama et al. filmten einen Stau, der mit etwa 20 km/h rückwärts wanderte, wobei Autos ganz anhielten und außerhalb etwa 40 km/h erreichten.

Konjugate versieht das Modell mit einer Warnung, dass es „unabhängig von der Schrittweite“ wächst: eine Verstärkung von 1,00173 je Schritt von 0,02 s, also 0,0865 pro Sekunde. Das ist die Verkehrsinstabilität selbst, keine numerische. Die Linearisierung des Rings ergibt eine Wachstumsrate von 0,0879 pro Sekunde, und eine Simulation, die von einer viel kleineren Störung ausgeht, wächst mit 0,0869 pro Sekunde. Über 600 Sekunden weichen die Geschwindigkeiten um höchstens 0,0000095 m/s von einer unabhängigen Lösung mit DOP853 aus SciPy bei einer Toleranz von 1e-10 ab.

Schaltet Auto 1 nach 300 Sekunden auf den Autopiloten, fällt die Streuung der Geschwindigkeiten 29 Sekunden danach unter 1 m/s und 83 Sekunden nach dem Umschalten unter 0,01 m/s; jedes Auto fährt dann 6 m/s, und der Ring bewältigt 2.066 Autos pro Stunde. Jede Sollgeschwindigkeit bis 6 m/s beseitigt die Welle; ab 6,5 m/s, über der stationären Geschwindigkeit des Rings, bleibt die Welle bestehen. Stern et al. maßen dieselbe Form auf ihrem echten Ring: Die Streuung der Geschwindigkeiten fiel von 3,31 m/s auf 0,67 und 0,64 m/s bei Sollgeschwindigkeiten von 7,0 und 7,5 m/s und stieg bei 8,0 m/s wieder auf 1,56 m/s. Ihr Ring hatte 21 Autos auf 260 m, die Zahlen lassen sich also nicht eins zu eins vergleichen.

## Vereinfachungen

- Die Fahrer sind identisch und vollkommen gleichmäßig, ohne zufällige Fehler; die langsamsten Autos des Modells bremsen daher auf 6,1 km/h ab, wo die echten anhielten, und sobald der Autopilot den Fluss geglättet hat, fällt die Streuung der Geschwindigkeiten auf null, was sie auf einem echten Ring nie tat.
- Die Konstanten $a$, $b$, $\ell_{car}$ und $d$ sind die, die Kardous et al. für dieses Modell angeben, typisch für Kalibrierungen an Ringexperimenten. Keines der beiden Papers nennt $v_{max}$: 9,28 m/s ist aus den Stabilitätsgrenzen berechnet, die Hayat, Piccoli und Xiang dafür bei einem Abstand von 10,4 m angeben, ein Schluss und kein veröffentlichter Wert. Die stationäre Geschwindigkeit des Modells, 22,6 km/h, ist langsamer als die 30 km/h, die die Fahrer halten sollten.
- Mit denselben Konstanten ist der Ring von Stern et al. (21 Autos auf 260 m) nur knapp instabil: Innerhalb von zehn Minuten bildet sich keine sichtbare Welle, wo sich die echte nach 79 Sekunden bildete.
- Gaspedal und Bremse des Autopiloten-Autos sind ein Verzögerungsglied erster Ordnung von 0,73 s, gewählt passend zur Anstiegszeit von 1,6 s, die Stern et al. für seinen Geschwindigkeitsregler angeben.
- Ein Ring hat keine Fahrstreifen, Auffahrten oder Spurwechsel: Er wird verwendet, weil er jede andere Ursache eines Staus ausschließt.

## Quellen

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: das Experiment.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: der FollowerStopper und seine gemessenen Ergebnisse.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035: das Optimalgeschwindigkeitsmodell, seine Geschwindigkeitsfunktion (Gl. 24) und wann der gleichmäßige Fluss instabil ist (Gl. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): das Bando-FtL-Modell und seine Konstanten.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): die Stabilitätsgrenzen, aus denen die Höchstgeschwindigkeit berechnet ist.
