<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tank Calibration

## Überblick

Ein Wassertank mit 50 kg wird von einem 1-kW-Elektroheizer erwärmt und gibt Wärme an den Raum ab, doch die beiden Zahlen, die sein Verhalten bestimmen (wie viel Wärme es braucht, den Tank zu erwärmen, und wie schnell er Wärme verliert), sind nicht gut bekannt. Dieses Beispiel ist zum Ausprobieren der Parameterabstimmung da: Das Modell beginnt für beide mit falschen Schätzungen, und acht Stunden gemessener Wassertemperaturen sind gegeben, damit die Abstimmung die richtigen Werte wiederfinden kann.

## Modellstruktur

- **Water tank:** die Wassertemperatur, zu Beginn die 293,15 K des Raums
- **Electric heater:** ein fester Wärmestrom von 1 kW
- **Ambient air:** ein Rand mit fester Temperatur von 293,15 K
- **Heater input / Ambient heat loss:** die beiden thermischen Beziehungen, die beide die Temperatur des Tanks ändern
- **Water thermal capacitance:** ein *gemeinsamer Parameter*, von beiden Beziehungen verwendet, sodass seine Abstimmung beide zugleich ändert
- **Heat loss coefficient:** ein Parameter der Beziehung Ambient heat loss

Beide Unbekannten sind schon als **Anpassbar** markiert, mit dem Bereich, den jede annehmen darf: die Kapazität zwischen 100.000 und 600.000 J/K, der Wärmeverlustkoeffizient zwischen 2 und 60 W/K. Das Modell beginnt mit den Schätzungen 300.000 J/K und 10 W/K.

## Gleichungen

Der Tank erwärmt sich durch den Heizer und tauscht Wärme mit dem Raum aus:

$$C\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

Als die beiden Beziehungen, die jede zur Temperatur des Tanks beitragen:

$$\dot{T} = \frac{Q_{heater}}{C} \quad\text{— \textbf{Heater input}}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C} \quad\text{— \textbf{Ambient heat loss}}$$

Der Tank erwärmt sich anfangs mit $Q/C$, wie groß der Verlust auch ist, und flacht bei $T_{ambient} + Q/UA$ ab. Der frühe Teil der Messungen sagt also, was $C$ ist, und der späte, was $UA$ ist; deshalb lassen sich beide aus einer Simulation finden.

## Kalibrieren

1. **Die Messungen speichern.** Kopieren Sie die Tabelle unten in eine Textdatei und speichern Sie sie als `tank.csv`. Eine Zeile ist ein Messwert alle 10 Minuten über acht Stunden.
2. **Öffnen Sie die Parameterabstimmung** in der Werkzeugleiste und wählen Sie `tank.csv`. Die Spalte `tankTemperature` wird über den Namen der *Water temperature* des Tanks zugeordnet, und beide Unbekannten erscheinen als anpassbare Parameter mit ihren Bereichen.
3. **Anpassung starten.** Bevor sie beginnt, misst die Karte die Dauer einer Simulation und sagt, wie lange die ganze Anpassung dauern sollte. Während sie läuft, zeigt das Diagramm den Fehler jeder versuchten Simulation und den bisher besten, mit den besten gefundenen Werten daneben. Dieses Modell ist klein, also ist das voreingestellte Optimierungsverfahren in einem Bruchteil einer Sekunde fertig.
4. **Prüfen.** Die angepassten Werte sollten nahe bei **209.000 J/K** und **20 W/K** liegen, den Werten, mit denen die Messungen erzeugt wurden; das Diagramm vergleicht die gemessenen Temperaturen mit denen des Modells. Drücken Sie **Angepasste Werte übernehmen**, um sie ins Modell zu setzen, und simulieren Sie es, um zu sehen, wie es den Daten folgt.
5. **Um eine längere Suche zu beobachten,** wählen Sie das globale Optimierungsverfahren (ISRES) und erlauben Sie 20.000 Simulationen. Das Diagramm füllt sich dann während der Suche, und die Zahlen daneben bewegen sich weiter. Drücken Sie **Anhalten und bisher Bestes verwenden**, wann immer Sie möchten: Die besten gefundenen Werte bleiben erhalten und lassen sich übernehmen, auch wenn die Suche abgebrochen wurde.

```csv
time,tankTemperature
0,292.99
600,296.12
1200,298.58
1800,301.30
2400,303.96
3000,306.03
3600,308.22
4200,310.14
4800,311.93
5400,313.77
6000,315.47
6600,317.18
7200,318.41
7800,320.03
8400,321.32
9000,322.45
9600,323.76
10200,324.87
10800,325.97
11400,326.92
12000,327.88
12600,328.69
13200,329.57
13800,330.36
14400,330.98
15000,331.67
15600,332.31
16200,332.99
16800,333.68
17400,334.23
18000,334.51
18600,335.34
19200,335.71
19800,336.24
20400,336.61
21000,336.91
21600,337.06
22200,337.65
22800,337.88
23400,338.14
24000,338.79
24600,338.79
25200,339.00
25800,339.36
26400,339.47
27000,339.52
27600,339.97
28200,339.94
28800,340.30
```

## Erwartetes Verhalten

Mit den Anfangsschätzungen erwärmt sich das Modell zu langsam und pendelt sich zu hoch ein, weit weg von den Messungen. Nach der Abstimmung geht es bis auf das Rauschen der Messwerte von etwa 0,15 K durch sie hindurch, erwärmt sich bis zum Ende der acht Stunden von 293 K auf etwa 340 K und kriecht dann noch weiter gegen 343 K.

## Stattdessen eine Zielfunktion versuchen

Dieselbe Karte kann statt auf Daten auf ein Ziel hin abstimmen. Wählen Sie **Eine Zielfunktion optimieren**, setzen Sie das Ziel auf **Maximieren** und schreiben Sie die Zielfunktion in den Editor, der wie die Gleichung einer Beziehung funktioniert: Klicken Sie unter „Zusammenfassungen über den Lauf“ auf **final** und dann unter Zustände auf Water tank · Water temperature, sodass sie als Endwert der Wassertemperatur zu lesen ist. Lassen Sie jede Simulation 28800 s mit einem Schritt von 600 s laufen und starten Sie: Die Suche treibt beide Parameter an ihre unteren Grenzen, da eine kleinere thermische Masse sich schneller erwärmt und ein kleinerer Verlustkoeffizient weniger Wärme verliert, und das Fortschrittsdiagramm zeigt die Endtemperatur steigen statt eines Fehlers, der fällt. Fügen Sie mit dem Plus neben Grenzen eine Grenze hinzu, etwa dass das Maximum der Wassertemperatur höchstens 340 bleibt, und starten Sie erneut, um zu sehen, wie sich die Suche knapp darunter einpendelt. Übernehmen Sie ein Ergebnis nur, wenn Sie es behalten wollen; das kalibrierte Modell ist das, welches man behält.

## Die Zielfunktion als Programm schreiben

Manche Ziele sind keine Formel: wie lange das Wasser braucht, um sich nahe einer Temperatur einzupendeln, oder wie weit es darüber hinausschießt. Wählen Sie unter **Eine Zielfunktion optimieren** **Python-Programm** (oder **C++-Programm**) und beginnen Sie mit einer der Vorlagen. **Quadratischer Fehler gegenüber Messdaten** ist wieder die Kalibrierung, als Programm geschrieben: Fügen Sie die Messdaten hinzu, lassen Sie seine beiden Schlüssel an Water tank · Water temperature und die gemessene Spalte gebunden und starten Sie, und es findet dieselben 209000 J/K und 20 W/K. **Einschwingzeit auf einen Zielwert** liest einen Schlüssel, die Antwort, und gibt zurück, wie lange nach dem Start sie innerhalb von 2 % des Zielwerts bleibt; setzen Sie den Zielwert im Programm, binden Sie den Schlüssel an die Wassertemperatur, wählen Sie **Minimieren** und starten Sie, um zu sehen, welcher Tank sich am schnellsten einpendelt. Das Programm läuft in einem eigenen Prozess, einmal für die ganze Abstimmung gestartet; ein Fehler darin lässt also einen Versuch scheitern, mit seiner Meldung angezeigt, und nie die App.

## Vereinfachungen

Das Wasser ist ideal durchmischt, Raumtemperatur und Heizleistung bleiben fest, und die Messungen sind synthetisch: die Ausgabe des Modells selbst mit den wahren Werten, plus ein wenig zufälliges Rauschen.
