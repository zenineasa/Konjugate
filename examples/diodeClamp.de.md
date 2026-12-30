<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Überblick

Das kleinste Modell, das eine zu jedem Zeitpunkt geltende Bedingung braucht. Eine sinusförmige Quelle mit 5 V und 50 Hz speist über einen Widerstand R1 einen Knotenpunkt; eine Diode führt vom Knotenpunkt nach Masse und ein zweiter Widerstand R2 vom Knotenpunkt zu einem Kondensator. Der Knotenpunkt speichert keine Ladung, seine Spannung ist also nichts, was sich mit einer Rate ändert: Sie ist zu jedem Zeitpunkt genau der Wert, bei dem sich die in ihn fließenden Ströme zu null addieren. Wegen des exponentiellen Diodenstroms lässt sich dieser Wert nicht als „Spannung = …“ schreiben, deshalb ist die Spannung des Knotenpunkts eine Bilanz (in seiner Karte als **0 =** geschrieben, „die Summe dessen, was ihn erreicht, ist null“), den Konjugate in jedem Schritt mit dem Newton-Verfahren bestimmt. Das Modell ist beim Öffnen sofort startbereit.

## Modellstruktur

- **Junction** (als Punkt gezeichnet): ein Zustand, seine Spannung $V$, mit **0 =** markiert. Sein eigener Anteil ist der Strom des Quellenzweigs durch R1 abzüglich des Diodenstroms.
- **Capacitor**: ein Zustand, seine Ladung $q$ in Coulomb; seine Spannung ist $q/C$.
- **Resistor** (R2): eine in beide Richtungen wirkende Beziehung vom Knotenpunkt zum Kondensator, der Strom $(V - q/C)/R_2$. Da sie in beide Richtungen wirkt, wird er zur Ladung des Kondensators addiert und von der Bilanz des Knotenpunkts abgezogen, was die Kirchhoffsche Knotenregel am Knotenpunkt ist.

Die Simulationseinstellung ist Steif (Rodas5P) über fünf Perioden (0,1 s), wobei die Ladung eine eigene absolute Toleranz erhält, weil sie in der Größenordnung von $10^{-5}$ C liegt. **Amplitude** ist ein Live-Parameter, Sie können die Quelle also während der Simulation ändern.

## Gleichungen

### Die maßgebenden Gleichungen

Die Kirchhoffsche Knotenregel am Knotenpunkt, mit Shockleys Diodengleichung für den Diodenstrom:

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

Der Kondensator lädt sich mit dem Strom durch R2:

$$\dot{q} = \frac{V - q/C}{R_2}$$

### Als Beiträge von Beziehungen und Quelltermen

Der eigene Anteil des Knotenpunkts sind die ersten beiden Terme (Quellenzweig minus Diode), und der Anteil der Beziehung Resistor, $(V - q/C)/R_2$, wird am Knotenpunkt davon abgezogen und zur Ladung des Kondensators addiert. Konjugate summiert diese Anteile zur Gleichung des Knotenpunkts und löst sie bei jeder Auswertung nach $V$; die Ladung des Kondensators wird wie jeder Ratenzustand integriert.

## Erwartetes Verhalten

In jeder positiven Halbwelle leitet die Diode und hält den Knotenpunkt nahe 0,69 V, wie weit die Quelle auch darüber steigt; in jeder negativen Halbwelle sperrt die Diode, und der Knotenpunkt folgt der Quelle über den Teiler aus R1 und R2 mit dem Kondensator bis etwa −2,9 V. Der Kondensator lädt sich in den ersten Perioden negativ auf, bis etwa −1,4 V, sodass sich der Ausgang der Klemmschaltung tiefer einpendelt, als er beginnt. Die Gleichung des Knotenpunkts ist an jedem Abtastpunkt auf etwa $10^{-11}$ A erfüllt, und die Simulation stimmt mit einer unabhängigen Referenz (Runge–Kutta 4 mit Mikrosekundenschritt und Newton in jeder Stufe) auf etwa $10^{-8}$ V überein. Erhöhen Sie **Amplitude** während der Simulation, bewegen sich die positiven Spitzen kaum, während die negativen ihr folgen.

## Vereinfachungen

Die Diode ist Shockleys ideale Gleichung mit fester Temperaturspannung: kein Serienwiderstand, keine Sperrschichtkapazität, kein Durchbruch und keine Temperaturabhängigkeit. Die Quelle ist ideal, und die Widerstände sind linear. Das Tutorial „Eine Bedingung, die zu jedem Zeitpunkt gilt“ beginnt mit diesem Modell, bei dem die Spannung des Knotenpunkts noch als Ratenzustand geführt ist, und führt Sie durch die Wahl von **0 =**.
