<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Überblick

Ein Viertel eines Autos, das Fahrwerk auf seiner Federung und das Rad auf seinem Reifen, über eine 10 cm hohe Stufe in der Straße gefahren und in zwei Simulatoren aufgeteilt, die nur bei jedem Makroschritt Werte austauschen: der Co-Simulations-Benchmark von Sadjina, Kyllingstad, Skjong und Pedersen (2017). Jeder Simulator rechnet zwischen den Austauschen für sich, daher sind sich die beiden nie genau einig über die Energie, die zwischen ihnen fließt, und die Kopplung fügt Energie hinzu, die kein Teil des Autos hält. Das Beispiel misst diese Energie während des Laufs, allein aus den vier Werten, die die beiden Simulatoren austauschen.

## Modellstruktur

- **Chassis (S1):** die Masse des Fahrwerks allein, mit ihrer Position und Geschwindigkeit. Ihr Eingang ist die Federungskraft, über jeden Makroschritt gehalten; ihr Ausgang ist ihre Geschwindigkeit.
- **Suspension and wheel (S2):** Feder und Dämpfer der Federung, das Rad und der Reifen auf der Straße, mit der Fahrwerksposition, die er selbst integriert, Position und Geschwindigkeit des Rades, der empfangenen Fahrwerksgeschwindigkeit und der Federungskraft, die er meldet. Er rechnet in 10 Teilschritten je Makroschritt, wie das explizite Euler-Verfahren des Papers mit einem Mikroschritt von einem Zehntel des Makroschritts.
- **Coupling energy:** die Energie, die die Kopplung hinzugefügt hat, mit den beiden Kopplungswerten des vorigen Schritts.
- **Vier Beziehungen:** die Federungskraft ins Fahrwerk, die Fahrwerksgeschwindigkeit in S2 und die Kopplungswerte in die Energieprüfung.
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. Die Straßenhöhe ist **Live**: In der Desktop-App kann sie während des Laufs geändert werden, und jede Änderung der Höhe ist eine neue Stufe, bei der die Kopplung sich irren kann.
- **Laufkonfiguration „Macro step 1 ms“:** Euler, node by node, mit einem globalen Schritt von 1 ms, dem Makroschritt, und einem Messpunkt bei jedem Makroschritt. Lassen Sie sie 4 s laufen. Jeder Knoten liest die anderen so, wie sie zu Beginn des globalen Schritts waren; das ist genau eine Co-Simulation, deren Eingänge über jeden Makroschritt konstant gehalten werden. Ändern Sie den globalen Schritt, um den Makroschritt zu ändern.

## Gleichungen

### Die Bewegungsgleichungen

Das Viertelfahrzeug (Gl. 18 des Papers), mit $z_c$ und $z_w$ den Höhen von Fahrwerk und Rad und $z$ der Straße:

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 empfängt $F_c$ und gibt $\dot{z}_c$ zurück; S2 empfängt $\dot{z}_c$ und gibt $F_c$ zurück (Gl. 20). Jeder hält, was er empfangen hat, von $t_i$ bis $t_{i+1}$. Die Energie, die die Kopplung über den Makroschritt hinzufügt, ist

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

die Restenergie des Papers (seine Gl. 10) mit dem Vorzeichen hinzugefügter Energie: null, wenn die Kopplung genau weitergibt, was sie empfängt.

### Als Beiträge von Kanten und Quelltermen

- Der eigene Quellterm des Fahrwerks liefert $\dot{z}_c = v_c$; die Beziehung von S2 liefert $\dot{v}_c = -F_c/m_c$, mit $F_c$, wie S2 es zu Beginn des Schritts gemeldet hat.
- Die eigenen Quellterme von S2 liefern $\dot{z}_c = u$, $\dot{z}_w = v_w$ und $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, mit $F$ der Feder- und Dämpferkraft aus den eigenen Zuständen und der empfangenen Geschwindigkeit $u$, und setzen die gemeldete Kraft am Ende jedes Schritts nach derselben Formel.
- Die Beziehung vom Fahrwerk setzt $u$, die Geschwindigkeit, die S2 über den nächsten Schritt hält.
- Die Energieprüfung behält $u$ und $F$ vom vorigen Schritt und addiert $u_{\text{before}}\,F - F_{\text{before}}\,u$ als ihre Rate, sie summiert die Energie also einen Makroschritt verspätet auf.

**Parameter**: `mc` 400 kg, `mw` 40 kg, `kc` 15.000 N/m, `kw` 150.000 N/m, `dc` 1.000 N s/m, `nd` 0,5 (lineare Dämpfung) und die Straßenhöhe `road` 0,1 m, Tabelle II des Papers. Alles beginnt in Ruhe auf Höhe 0, daher hält die Reifenfeder zu Beginn 750 J.

## Erwartetes Verhalten

Das Fahrwerk steigt nach 0,48 s auf 16,2 cm und liegt nach 3,94 s wieder innerhalb von 1 mm um die 10 cm der Stufe. Über diese 4 s mit einem Makroschritt von 1 ms erreicht die Kopplungsenergie 6,35 J, gegenüber 750 J, die zu Beginn im Reifen gespeichert sind. Das Paper nennt 6,4 J. 5,48 J davon kommen in der ersten halben Sekunde hinzu, solange die meiste Energie zwischen den beiden Simulatoren fließt.

Verglichen mit demselben Viertelfahrzeug als ein Modell, gerechnet mit Adaptive bei einer relativen Toleranz von 1e-12, ist die Leistung, die das Fahrwerk an die Federung gibt, $\dot{z}_c F_c$, im Mittel über die 4 s um 1,23 W falsch und beträgt im Mittel 0,39 W, wo das eine Modell keine ergibt. Das Paper nennt 1,3 W und 0,4 W. Die halbe Leistung der Energieprüfung je Schritt, mit der das Paper den ersten Fehler allein aus den Kopplungswerten schätzt, beträgt im Mittel 1,15 W. Mit dem nichtlinearen Dämpfer des Papers ($d_c$ = 900, $n_d$ = 1,5), 2 s lang gerechnet, sind die drei 0,60 W, 3,6 W und 4,8 J; das Paper nennt 1, 4 und 5 auf eine Stelle.

Der Fehler wächst mit dem Makroschritt: bei 0,1 ms ist die Leistung im Mittel um 0,121 W falsch, bei 1 ms um 1,23 W und bei 10 ms um 14,5 W, wie Abbildung 4 des Papers zeigt. Lange genug gerechnet, klingt die Co-Simulation bei einem Makroschritt von 53,0 ms ab und wächst bei 53,5 ms ohne Ende. Das Paper sagt, sie werde bei etwa 58,5 ms instabil; innerhalb eines Laufs von 4 s übersteigt die größte Kraft in der letzten Sekunde die größte in der ersten Sekunde erstmals zwischen 58,5 und 59 ms.

## Vereinfachungen

- Die Straße ist eine einzige Stufe zu Beginn, wie im Paper; das Auto bewegt sich nicht entlang der Straße.
- Der Ausgang von S1, die Geschwindigkeit des Fahrwerks unter einer gehaltenen Kraft, ist exakt: Das explizite Euler-Verfahren integriert eine konstante Beschleunigung exakt. Nur S2 macht mit seinen 10 Euler-Teilschritten einen eigenen Fehler.
- Die Energieprüfung verwendet die Rechteckregel des Papers, einen Wert je Makroschritt, und addiert ihn einen Makroschritt verspätet.
- Gl. 10 des Papers wörtlich genommen, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ mit dem Eingang $-F_c$ von S1, ergibt dieselben 6,35 J mit umgekehrtem Vorzeichen; die Energie, die das Paper als hinzugefügt angibt, ist diese.
- Das Paper sagt nicht, wie lange der lineare Fall läuft; 4 s, die Länge seiner Abbildung 6, ergeben seine Zahlen.
- Die adaptive Makroschrittweite des Papers, das Verfahren, das es vorschlägt, ist nicht Teil dieses Beispiels: Jeder Makroschritt ist hier gleich.

## Quellen

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([Preprint](https://arxiv.org/abs/1602.06434)): der Benchmark, seine Aufteilung in zwei Simulatoren, seine Parameter, die Restenergie und seine Ergebnisse mit konstantem Makroschritt.
