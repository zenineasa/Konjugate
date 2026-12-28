<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Überblick

Ein aufrecht stehender Ring voller Wasser, über die untere Hälfte beheizt und über die obere gekühlt, wie ihn Wang, Singer und Bau (1992) gebaut haben: ein Glasrohr von 3 cm Durchmesser, zu einem Ring von 76 cm Durchmesser gebogen. Warmes Wasser steigt, kaltes sinkt, und das Wasser zirkuliert. Sanft beheizt zirkuliert es gleichmäßig in eine Richtung; stärker beheizt wird die Strömung chaotisch, sie wird schneller, langsamer und kehrt sich zufällig um. Ein Regler, der die Heizleistung im Verhältnis dazu verstellt, wie weit eine Temperaturdifferenz von ihrem stationären Wert entfernt ist, bringt die gleichmäßige Strömung zurück, bei derselben mittleren Leistung. Dies ist das Modell des Papers für den Ring, die Lorenz-Gleichungen, mit seinem Regler, der mitten im Lauf eingeschaltet wird, so wie das Paper ihn im Labor 33 Minuten nach Beginn eines Laufs eingeschaltet hat.

## Modellstruktur

- **Loop:** ein Knoten mit den drei Zuständen des Papers: dem Durchfluss $u$, positiv gegen den Uhrzeigersinn; $c$, proportional zur Temperaturdifferenz zwischen den Positionen 3 und 9 Uhr; und $s$, proportional zur Differenz zwischen den Positionen 6 und 12 Uhr. Alle drei sind ohne Einheit, wie im Paper.
- **Heater:** ein Knoten mit einem Update-Zustand, der Heizung $q$, dem $-\mathrm{Ra}\,W_1$ des Papers: die Rayleigh-Zahl, die die Heizung erzeugt, proportional zu ihrer Leistung. Sie ist $\mathrm{Ra}$, wenn der Regler nichts tut.
- **Controller** (Loop → Heater): setzt die Heizung aus $c$, einmal pro Zeitschritt.
- **Heating** (Heater → Loop): der Anteil der Heizung an $\dot s$.
- **Gemeinsame Parameter:** die Rayleigh-Zahl `rayleigh` und die Verstärkung des Reglers `gain` sind **Live**, sodass sie in der Desktop-App während des Laufs geändert werden können. Die Verstärkung ist bis 9 Zeiteinheiten 0 und danach $-35$, nach Zeitplan; entfernen Sie den Zeitplan der Verstärkung in der Parametertabelle, um mit dem Regler von Anfang an zu rechnen, oder setzen Sie sie auf 0, um ihn ausgeschaltet zu lassen.
- **Laufkonfiguration „Thirty time units“:** Runge–Kutta 4 mit einem Zeitschritt von 0,0001, ein Messpunkt alle 0,01. Die Zeit ist in den Einheiten des Papers, denen seiner Gleichungen (6) bis (8).

## Gleichungen

### Die Bewegungsgleichungen

Die Gleichungen (6) bis (9) des Papers, mit $P$ der Prandtl-Zahl des Rings, $\mathrm{Ra}$ seiner Rayleigh-Zahl, $W_1$ der ersten Fourier-Mode der Wandtemperatur und $K$ der Verstärkung des Reglers:

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Ohne den Regler ($K = 0$) ist die Strömung stationär, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ und $s = -1$, für $1 < \mathrm{Ra} < 16$ bei $P = 4$, und darüber chaotisch. Der Regler hält die stationäre Strömung gegen den Uhrzeigersinn für jedes $\mathrm{Ra}$ unterhalb von

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

stabil, das bei $K = 0$ gleich 16 ist und wächst, je negativer $K$ wird (Abbildung 5 des Papers). Bei $\mathrm{Ra} = 50$ ist die stationäre Strömung für $K < -4.857$ stabil.

### Als Beiträge von Kanten und Quelltermen

- Die eigenen Quellterme des Loop geben $P\,(c - u)$ zu $\dot u$, $-u\,s - c$ zu $\dot c$ und $u\,c - s$ zu $\dot s$.
- Der Controller setzt das $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$ des Heater, das zwischen den Grenzen der Heizung $-\mathrm{Ra}\,W_1$ ist.
- Heating gibt $-q$ zum $\dot s$ des Loop.

**Parameter**: die Prandtl-Zahl des Rings `prandtl` 4 und seine Rayleigh-Zahl `rayleigh` 50, wie in Abbildung 10 des Papers, das 3,125-Fache der 16, bei der die ungeregelte Strömung chaotisch wird; die Verstärkung des Reglers `gain` $-35$, sobald er eingeschaltet ist, ebenfalls aus der Abbildung; die Grenze der Heizung `heaterLimit` 150, das Dreifache ihrer Heizung bei untätigem Regler (unsere Wahl). Der Lauf beginnt bei $u = c = 1$ und $s = 0$.

## Erwartetes Verhalten

In den ersten 9 Zeiteinheiten ist der Regler aus und die Strömung chaotisch: $c$ schwankt zwischen $-27.2$ und $21.3$, und die Strömung kehrt sich 6-mal um. Bleibt er aus, kehrt sie sich in 100 Zeiteinheiten 76-mal um, $c$ zwischen $-31.3$ und $25.3$: die unregelmäßigen Schwingungen mit Umkehrungen der Abbildungen 3 und 10 des Papers. Bei 9 schaltet sich der Regler mit $K = -35$ ein. Die Schwankungen wachsen zuerst, $c$ erreicht $-53.4$ und $37.4$, während die Heizung 2,5 Zeiteinheiten an ihrer Grenze und 1,9 bei null verbringt, zuletzt bei 14,4; dann geht die Strömung in ihren stationären Zustand gegen den Uhrzeigersinn über, $c$ ab 18,7 innerhalb von 0,1 um $\bar c = 7$. Bei 30 steht der Ring bei $u = 7.000$, $c = 7.000$, $s = -1.000$, und die Heizung ist wieder bei 50,00, $\mathrm{Ra}$ selbst: Der geregelte Ring läuft mit der Leistung des ungeregelten, mit einer anderen Strömung, wie das Paper über seine Abbildung 10 sagt.

Wie lange es dauert, hängt davon ab, wo das Chaos steht, wenn der Regler einschaltet. Bei jeder halben Zeiteinheit von 4 bis 16 eingeschaltet, fing er die Strömung jedes Mal ein, 3,2 bis 17,3 Zeiteinheiten später. Ohne die Grenze der Heizung, deren Leistung also unbegrenzt steigen darf, fing er sie nur 12-mal von diesen 25 ein; die übrigen Läufe schwingen immer weiter aus. Das Paper sagt dasselbe über seine Experimente: Der Regler gleicht nur kleine Schwankungen aus, daher muss man mit dem Einschalten unter Umständen warten, bis die Strömung in die Nähe des Zustands kommt, den er halten soll.

Nahe dem stationären Zustand schwingt der Ring so, wie es die lineare Analyse des Papers sagt (seine Gleichung 10 und Abbildung 11). Mit $K = -35$ schwingt $c$ mit einer Periode von 0,367, und seine Schwankung nimmt mit einer Rate von 0,68 pro Zeiteinheit ab; Gleichung (10) gibt 0,367 und 0,66. Um 0,05 vom stationären Zustand entfernt gestartet, nimmt die Schwankung von $c$ bei $K = -5.5$ mit einer Rate von 0,035 pro Zeiteinheit ab und bei $K = -5$ mit 0,009, bleibt bei $K = -4.857$ gleich und wächst bei $K = -4.7$ mit 0,009; Gleichung (10) gibt $-0.035$, $-0.008$, 0 und $+0.009$, die Grenzverstärkung bei $-4.857$. Bei $K = -4$, um 0,5 entfernt gestartet, wird die Strömung wieder chaotisch.

Im Labor (Abschnitt 3 des Papers) wurde der Ring oberhalb von etwa 215 W Heizleistung bei 20 °C Kühlmittel chaotisch. Bei 700 W schwankte die Temperaturdifferenz zwischen 3 und 9 Uhr um bis zu etwa 23 °C (Abbildung 13). Ein Regler mit einer Verstärkung von $-39$ W/°C, 33 Minuten nach Beginn eines Laufs eingeschaltet, machte die Strömung stationär und hielt sie über 15 Stunden so, mit der Leistung innerhalb von 8 % um 700 W (Abbildungen 16 und 17); die kleinste Verstärkung, die sie stationär hielt, war etwa $-27$ W/°C.

## Vereinfachungen

- Das Modell ist das des Papers, das die Reibung und den Wärmeübergang einer stationären laminaren Rohrströmung und eine konstante Prandtl-Zahl annimmt. Das Paper nennt es qualitativ richtig und zu einfach für quantitative Vorhersagen: Es sagt eine Grenzverstärkung voraus, die sich mit der Heizung ändert, während die Experimente bei jeder Heizung etwa $-27$ W/°C fanden. Seine Zeit und seine Temperaturen sind ohne Einheit, daher wird das Modell nur der Art nach mit den Experimenten verglichen.
- Die Grenzen der Heizung, 0 und 3 Ra, sind unsere: Das Modell des Papers lässt die Heizung jeden Wert annehmen, auch negative.
- Die Heizung wird einmal pro Zeitschritt berechnet und über ihn gehalten, wie es ein digitaler Regler täte. Mit dem Zeitschritt von 0,0001 ändert das die obigen Abklingraten um weniger als 0,001; mit 0,001 wäre der Ring etwas weniger stabil, seine Grenzverstärkung nahe $-5.0$.
- Abbildung 10 des Papers zeigt die geregelte Strömung ab $t = 0$; sie gibt ihren Anfangszustand nicht an, und ihre Kurven schwingen schneller, als Gleichung (10) und Abbildung 11 für dieselben Konstanten ergeben (die geregelte Welligkeit etwa alle 0,06 Zeiteinheiten, gegenüber 0,367), daher wird das Modell mit Gleichung (10) und Abbildung 11 verglichen und nicht mit der Zeitachse von Abbildung 10.
- Nur der Regler, der die Strömung gegen den Uhrzeigersinn stabilisiert, ist geschrieben. Das Paper kehrt auch das Vorzeichen der Verstärkung um, um die Strömung umzukehren (Abbildung 18), und verwendet $\mathrm{sgn}(c)$ im Regler, um die Strömung bei einer Heizung chaotisch zu machen, bei der sie stationär wäre (Abbildungen 12 und 19).

## Quellen

- Y. Wang, J. Singer und H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498: der Ring, sein Modell und sein Regler, die Stabilitätsgrenzen und Eigenwerte der geregelten Strömung und die Experimente.
- J. Singer, Y.-Z. Wang und H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125: der erste Bericht über das Experiment.
