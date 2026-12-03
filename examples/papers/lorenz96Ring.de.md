<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Überblick

Vierzig Werte auf einem Ring, jeder von einem konstanten Antrieb angetrieben, gedämpft und von seinen Nachbarn mitgetragen: die kleine „Atmosphäre“, die Edward Lorenz 1995 aufschrieb, um zu untersuchen, wie schnell Wettervorhersagen ihre Güte verlieren. Bei einem Antrieb von 8 ist sie chaotisch, ein kleiner Fehler verdoppelt sich in etwa 0,42 Zeiteinheiten (Sakov und Oke; 2,1 Tage bei Lorenz’ 5 Tagen pro Einheit), und sie ist zum Standardtest der Verfahren geworden, mit denen Wetterdienste eine Vorhersage mit den Beobachtungen im Gleichschritt halten. Lassen Sie sie so laufen, wie sie ist, um Wellen aus einem ruhenden Ring wachsen zu sehen; folgen Sie mit dem Schätzer des Live-Zwillings einer Aufzeichnung verrauschter Messwerte, um eine Vorhersage auf Kurs gehalten zu sehen, auch an Stellen, die niemand misst.

## Modellstruktur

- **Site 1 bis Site 40:** ein Knoten je Stelle auf dem Ring, jeder mit seinem Wert $x$ und einer Kopie des Werts seines linken Nachbarn (`left`).
- **Drei Beziehungen in jede Stelle:** vom rechten Nachbarn $x_{k+1}$ mal die Kopie der Stelle von $x_{k-1}$; vom linken Nachbarn minus $x_{k-1}$ mal dessen eigene Kopie, $x_{k-2}$; und eine, die die Kopie der Stelle auf den Wert ihres linken Nachbarn setzt. Insgesamt 120.
- **Der eigene Term jeder Stelle:** der Antrieb minus ihr Wert, $F - x_k$.
- **Gemeinsamer Parameter:** der Antrieb `forcing`, 8, **Live**, sodass er in der Desktop-App während des Laufs geändert werden kann (von 0 bis 16).
- **Laufkonfiguration „30 time units“:** Adaptiv (Dormand–Prince) mit einer relativen Toleranz von 1e-8, einem globalen Zeitschritt von 0,001 und einem Abtastwert alle 0,01. Lassen Sie sie 30 laufen. Die Werte haben keine Einheit; eine Zeiteinheit sind die 5 Tage, die Lorenz ihr gab, geschrieben als eine Sekunde.
- **Anfangszustand:** jede Stelle bei 8, dem Ruhezustand des Rings, und Site 1 (rot) bei 8,01.
- **Einrichtung des Live-Zwillings:** mit dem Beispiel für die Aufzeichnung `lorenz96Readings.csv` (unten) gespeichert: der Messwert jeder Stelle, `site1` bis `site40`, ihrem Wert zugeordnet und geschätzt, sodass **Live-Zwilling** damit bereit öffnet.

## Gleichungen

### Die Bewegungsgleichungen

Lorenz’ Modell, für $k = 1, \dots, 40$ rund um den Ring ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$):

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

Die quadratischen Terme tragen die Werte um den Ring, wie Advektion, und erhalten die Gesamtenergie $\tfrac{1}{2}\sum x_k^2$; der lineare Term dämpft sie und der Antrieb speist sie.

### Als Beiträge von Kanten und Quelltermen

Eine Beziehung verbindet in Konjugate zwei Knoten, und der quadratische Term multipliziert Werte dreier Stellen außer der eigenen von $k$. Darum behält jede Stelle eine Kopie des Werts ihres linken Nachbarn, $\ell_k = x_{k-1}$, und der Term wird auf die beiden Nachbarn aufgeteilt:

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{von Stelle } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{von Stelle } k-1} \; \underbrace{-\,x_k + F}_{\text{eigener Term}}$$

Die Kopie ist ein Update: Sie wird am Ende jedes globalen Zeitschritts gesetzt, behält also innerhalb eines Schritts den Wert vom Schrittbeginn, und ein Nachbar wird bis zu einen Schritt zu spät gelesen. Beim globalen Zeitschritt von 0,001 bringt das den Ring nach 0,05, der Zeit zwischen den Messwerten im Zwilling unten, um 0,002 (quadratischer Mittelwert über die Stellen) vom exakten Lorenz-96 ab, und nach einer Zeiteinheit um 0,09; ein exakter Lauf, der 0,002 daneben beginnt, hat sich nach einer Zeiteinheit um 0,035 entfernt. Ein größerer globaler Zeitschritt macht den Unterschied entsprechend größer. Jede Stelle lässt ihre Updates sich einschwingen, sodass ein von außen gesetzter Wert (der Schätzer des Zwillings, der seine Kopien verschiebt) seine Kopie sofort neu gesetzt bekommt.

## Erwartetes Verhalten

Aus der Ruhe bei 8 mit angestoßener Site 1 wächst der Anstoß um den Ring: bei $t = 1$ liegen die Werte zwischen 4,4 und 10,9 und bei $t = 2$ zwischen −7,8 und 10,2, und von da an ist er chaotisch. Nach $t = 10$ liegen die Werte im Mittel bei 2,46 mit einer Standardabweichung von 3,69 (Sakov und Oke: 2,34 und 3,66, über einen viel längeren Lauf). Senken Sie den Antrieb während des Laufs, um zu sehen, was Lorenz beschreibt: Bei sehr kleinem Antrieb klingt jede Stelle auf den Ruhewert $F$ ab, bei etwas größerem wiederholen sich die meisten Läufe, und bei noch größerem ist der Ring chaotisch.

Das Zwillingsexperiment von Sakov und Oke: ein „wahrer“ Lauf des Rings, von einem Zustand auf seinem Attraktor, an jeder Stelle alle 0,05 mit einem Rauschen von 1 gemessen, 50 Zeiteinheiten lang, ist `examples/dataSources/lorenz96Readings.csv`. Das Beispiel speichert dafür die Einrichtung eines Live-Zwillings: **Schätzen** an jeder Stelle mit diesem Rauschen, 40 Mitglieder, ein Schritt des Zwillings bei jedem Messwert, und jede Stelle darf je Schritt um 0,06 über das hinaus driften, was das Modell sagt (16,1 je Stunde, wie die Ingenieursansicht es schreibt). Im Fenster des Zwillings öffnet **Vorführungen** › **Ein chaotischer Ring** das Beispiel und spielt ihm die Aufzeichnung vor, so schnell, wie der Zwilling folgen kann, etwa drei Minuten, da jeder Schritt länger dauert als die 0,05 an Daten, die er abdeckt. Seine Driftwarnung ist ausgeschaltet: Auf einem chaotischen Ring entfernt sich das Modell allein innerhalb von ein, zwei Sekunden von den Messwerten, was der Zwilling auch tut, sodass die Warnung immer an wäre. Ob der Zwilling arbeitet, sagt, wie nah seine Schätzung an der Wahrheit bleibt, und das zu messen braucht eine bekannte Wahrheit; im Raum bleibt der Sprung jeder Stelle bei jedem Schritt innerhalb der Streuung ihrer Messwerte. Eine Stelle wird trotzdem ab und zu als über oder unter ihren Messwerten liegend angezeigt, aus demselben Grund, und kehrt zurück; die Schätzung bleibt im Gleichschritt. Gemittelt über die Schritte nach 20 Zeiteinheiten liegt die Schätzung des Zwillings 0,30 von der Wahrheit entfernt (quadratischer Mittelwert über die Stellen), ein Drittel des eigenen Fehlers der Messwerte von 1,0; eine Schätzung mit dem langjährigen Mittel läge 3,6 daneben. Ein unabhängiger Ensemble-Kalman-Filter in NumPy mit derselben Drift ergibt auf denselben Messwerten 0,290 ± 0,017 über fünf Läufe. Der Filter von Sakov und Oke, der die Streuung der Mitglieder nach jedem Schritt mit 1,06 multipliziert statt der Drift, ergibt 0,22 (0,217 auf diesen Messwerten). Mit einer Drift von 0,03 blieb der Lauf des Zwillings auf Kurs (0,34), aber einer der fünf NumPy-Läufe verlor ihn; mit mehr Drift wächst der Fehler des Zwillings (0,33 bei 0,1, 0,44 bei 0,25). Mit 28 Mitgliedern verliert eine Drift von 0,06 den Kurs, und 0,1 ergibt 0,47, gegenüber 0,24 mit der Inflation von 1,08 von Sakov und Oke. Wird nur jede zweite Stelle gemessen, verliert eine Drift von 0,06 den Kurs; bei 0,1 liegt der Zwilling an den gemessenen Stellen 0,43 von der Wahrheit entfernt und an den nie gemessenen 0,51 (eine Inflation von 1,10 ergibt 0,36 und 0,43).

## Vereinfachungen

- Ein Nachbar wird bis zu einen globalen Zeitschritt zu spät gelesen (oben). Das Beispiel nutzt einen Schritt von 0,001; ein Schritt von 0,01 würde den Unterschied zehnmal größer machen.
- Lorenz’ Werte sind dimensionslos und stehen für keine bestimmte Größe; der Ring ist ein Prüfstand, kein Wettermodell.
- Der Schätzer des Zwillings ist ein stochastischer Ensemble-Kalman-Filter wie in der Literatur, mit der er verglichen wird, aber er weitet sein Ensemble durch zufällige Drift jedes Mitglieds, nicht durch Multiplizieren der Streuung (Inflation), und er hat keine Lokalisierung. Seine Zahlen werden mit den veröffentlichten bei gleicher Zahl von Mitgliedern und Messwerten verglichen, nicht als dasselbe Verfahren ausgegeben.

## Quellen

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4.–8. September 1995, ECMWF, 1–18: das Modell und seine Zeiteinheit von 5 Tagen.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414: der Ring aus 40 Stellen bei einem Antrieb von 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371: das Zwillingsexperiment mit jeder Stelle alle 0,05 gemessen, und die Fehler des Ensemble-Kalman-Filters darin (seine Abb. 4 und 5); die Verdopplungszeit des Modells sowie Mittel und Standardabweichung über einen langen Lauf.
- P. N. Raanes und andere, [DAPPER](https://github.com/nansencenter/DAPPER) (MIT-Lizenz): die Einstellungen und Fehler von Sakov und Oke, eingerichtet in `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724: der Filter mit gestörten Beobachtungen, den der Zwilling verwendet.
