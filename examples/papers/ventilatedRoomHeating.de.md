<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Überblick

Ein Raum von 2,44 m Kantenlänge nach Abschnitt 4.2 von Zuo, Wetter, Tian, Li, Jin und Chen (2016): Luft mit 22,2 °C strömt durch einen Schlitz unter der Decke einer Wand ein und durch einen Schlitz am Boden der gegenüberliegenden Wand aus, und ein PI-Regler führt der Luft Wärme zu, um den Raum auf 30 °C zu halten. Das Modell enthält zwei Räume nebeneinander, jeder mit seiner eigenen Kopie desselben Reglers. Der erste ist der ideal durchmischte Raum der Gebäudesimulation, eine Lufttemperatur für den ganzen Raum, mit den Zahlen des eigenständigen Raums der Arbeit. Der zweite ist der von OpenFOAM berechnete Raum, seine Luftströmung und Temperatur in 57.996 Zellen, als Knoten der OpenFOAM-Suite. Der durchmischte Raum braucht 614 W, um bei 30 °C zu bleiben. Der OpenFOAM-Raum braucht 314 W, etwa die Hälfte: Die beheizte Kiste auf seinem Boden, die der durchmischte Raum wie der der Arbeit weglässt, gibt ihm etwa 100 W, seine Decke und Wände nehmen weniger Wärme auf, als eine einzige Temperatur für seine ganze Luft sie aufnehmen lässt, und die Luft, die am Boden austritt, ist kühler als der Mittelwert des Raums und trägt weniger Wärme fort. Auch seine Aufenthaltszone unter 1,22 m ist kühler als sein Mittelwert. Konjugate hat den OpenFOAM-Raum bei vier Heizleistungen gerechnet und Gleichungen daran angepasst, wo er sich einstellte; das Beispiel rechnet die Gleichungen und läuft daher überall, auch in der Web-Edition, mit oder ohne die OpenFOAM-Suite. Mit der Suite und OpenFOAM in der Desktop-App rechnet der OpenFOAM-Knoten OpenFOAM selbst.

## Modellstruktur

- **Well-mixed room:** ein Knoten mit einem Zustand, der Lufttemperatur `temperature`, beginnend bei 295,35 K (22,2 °C), der Temperatur am Einlass. Sein eigener Teil ist die Wärme, die der Luftstrom hinein- und hinausträgt, und die Wärme, die Decke, Boden und Wände mit ihm austauschen.
- **OpenFOAM room:** ein Knoten, der vom Knotenprogramm der OpenFOAM-Suite gerechnet wird, mit dem Fall des Beispiels Ventilated room, paper's flow der Suite. Er liest `heating`, die Wärme, die der Luft gleichmäßig in allen Zellen zugeführt wird, in Watt, und setzt drei Zustände: `roomTemperature`, die mittlere Temperatur der Raumluft, `occupiedTemperature`, den Mittelwert unterhalb der Oberkante der Kiste auf dem Boden bei 1,22 m, und `outletTemperature`, den Mittelwert über dem Auslass. Der Knoten wird als seine angepasste Version verwendet: eine Gleichung von `heating` für jeden Ausgang, angepasst an vier Läufe des Falls, die der Knoten mit den Gleichungen aufbewahrt. Die Gleichungen werden gerechnet, und weder die Suite noch OpenFOAM wird geladen oder gebraucht.
- **Heating:** ein Knoten mit einem Zustand, `heating`, der Wärme, die der OpenFOAM-Raum erhält, gesetzt von seinem Regler.
- **Zwei PI-Regler,** einer für jeden Raum, jeder aus vier Knoten: Error (der Sollwert minus die Raumtemperatur), Integral (das Integral des Fehlers), Demand (der Proportional- und der Integralanteil zusammen) und Heater (die Anforderung, gehalten zwischen 0 und der Grenze der Heizung). Der Heater jedes Reglers heizt seinen Raum über eine Beziehung namens Heating.
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. `Set point`, `Controller gain` und `Integral time` sind **Live**, sodass sie in der Desktop-App während des Laufs geändert werden können, für beide Räume zugleich.
- **Laufkonfiguration „Heating, 800 s“:** ein Schritt und ein Messpunkt alle 6 s, für 800 s. Die Einheiten sind durchweg SI.

## Gleichungen

### Die Bilanzgleichungen

Der durchmischte Raum mit dem Volumen $V$, in den Luft der Dichte $\rho$ und der spezifischen Wärme $c_p$ mit dem Volumenstrom $F$ und der Temperatur $T_{in}$ strömt, mit der zugeführten Wärme $Q$ und mit Decke, Boden und Wänden auf festen Temperaturen, die über einen Koeffizienten $h$ Wärme mit ihm austauschen:

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

Die angepasste Version des OpenFOAM-Raums: die Kandidaten, die Konjugates Anpassung vorausgewählt hat, jeder ein Polynom der Wärme, die Wärme so skaliert, dass sie über den angepassten Bereich von 0 bis 596 W von −1 bis 1 läuft:

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Jeder Regler, mit dem Fehler $e$ und seinem Integral $I$:

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

Der zweite Term von $dI/dt$ verhindert, dass das Integral aufläuft, solange die Heizung bei 0 oder an ihrer Grenze gehalten wird; sonst ist er null.

### Als Beiträge von Kanten und Quelltermen

- Der eigene Quellterm des durchmischten Raums liefert $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ zu $\dot T$.
- Heater → Well-mixed room (Heating) liefert $Q/(\rho\, c_p V)$ zu $\dot T$.
- Heater → Heating (Heating) setzt die Heizleistung des OpenFOAM-Raums auf $Q$.
- Die angepasste Version des OpenFOAM-Knotens setzt daraus in jedem Schritt $T_{room}$, $T_{occupied}$ und $T_{outlet}$.
- In jedem Regler: Raum → Error (Error) setzt $e$, Error → Integral (Integrating) liefert $e$ zu $\dot I$, Demand → Integral (Anti-windup) liefert $(Q - u_d)/K_p$ dazu, Error → Demand (Proportional) und Integral → Demand (Integral action) setzen $u_d$, und Demand → Heater (Limit) setzt $Q$.

**Parameter**: aus Zuo et al. (2016): die Kantenlänge des Raums von 2,44 m, $V$ 14,53 m³; der Einlass mit 22,2 °C, 0,03 m hoch entlang der 2,44 m breiten Wand mit 0,455 m/s, $F$ 0,0333 m³/s; die Decke bei 25,8 °C, der Boden bei 26,9 °C und die Wände bei 27,4 °C; $h$ 3 W/(m² K), den ihre Wärmeströme bei 30 °C ergeben (unten); und der Sollwert $T_{set}$ 30 °C. $A_c$ 5,954 m², $A_f$ 4,465 m² (der Boden ohne die Grundfläche der Kiste, 1,22 m im Quadrat) und $A_w$ 23,55 m² (die Wände ohne die beiden Schlitze). $\rho$ 1,2 kg/m³ und $c_p$ 1006 J/(kg K). Unsere: die Verstärkung des Reglers $K_p$ 50 W/K und die Nachstellzeit $T_i$ 60 s, die die Arbeit nicht angibt, und die Grenze der Heizung $Q_{max}$ 4 kW, die Abbildung 14b der Arbeit nahelegt; die Koeffizienten der angepassten Version, aus Läufen des OpenFOAM-Raums, siehe unten.

## Erwartetes Verhalten

Der durchmischte Raum beginnt bei den 22,2 °C des Einlasses mit seiner Heizung bei 390 W, erwärmt sich mit einer Zeitkonstante von etwa zwei Minuten, erreicht 30 °C nach 312 s und hat bei 462 s sein Maximum von 30,39 °C, seine Heizung höchstens bei 735 W, und stellt sich bis 800 s bei 30,08 °C mit 614 W ein. Ohne Heizung stellte er sich bei 25,7 °C ein, den 25,7 °C der Arbeit für ihren eigenständigen Raum. Bei 30 °C nimmt seine Ostwand der Luft 45 W ab und sein Boden 42 W, die 45 W und 42 W der Arbeit (ihre Abbildung 14d), und die ausströmende Luft 314 W.

Die angepasste Version des OpenFOAM-Raums ist, wo sich der Raum für eine Heizleistung einstellt, sodass sie innerhalb eines Fensters antwortet, ohne die Minuten, die die Luft zum Erwärmen braucht: Mit den ersten 390 W des Reglers liegt sie sofort bei 30,69 °C, der Regler nimmt zurück, und sie schwankt eine halbe Minute lang über und unter 30 °C, bevor das Integral sie gleichmäßig hinaufführt. Ab 534 s liegt sie innerhalb von 0,1 °C um 30 °C und endet bei 29,98 °C mit 314 W, ihre Aufenthaltszone bei 29,82 °C und ihr Auslass bei 29,05 °C. Ohne Heizung stellt sie sich bei 26,9 °C ein, gegenüber den 26,8 °C der gekoppelten Simulation der Arbeit.

Derselbe Raum, vom selben Regler auf derselben Temperatur gehalten, braucht also etwa die Hälfte der Wärme, sobald seine Luft nicht als durchmischt angenommen wird. Von den 614 W des durchmischten Raums trägt die ausströmende Luft 314 W fort, und Decke, Boden und Wände nehmen 300 W auf. Im live gerechneten OpenFOAM-Raum gibt von 600 bis 800 s die Kiste 100 W ab, Decke, Boden und Wände nehmen 141 W auf, und die Luft tritt mit 29,1 °C aus und trägt 278 W fort, während der Raum, der noch von über 30 °C abkühlt, etwa 40 W der Wärme abgibt, die seine Luft enthält.

Stellen Sie `Controller gain` höher, und beide Räume antworten schneller, die Schwankungen des OpenFOAM-Raums werden größer. Über etwa 105 W/K, dem Kehrwert dessen, wie stark sich seine angepasste Version pro Watt erwärmt, schwankte er mit jedem Fenster stärker statt schwächer; der Regler für die Verstärkung endet bei 90 W/K. Stellen Sie `Set point` zwischen 20 und 35 °C, um eine andere Temperatur zu halten: unterhalb der 25,7 °C und 26,9 °C, bei denen sich jeder Raum ungeheizt einstellt, bleibt seine Heizung aus.

## OpenFOAM live rechnen

Der OpenFOAM-Raum kann statt seiner angepassten Version OpenFOAM selbst rechnen, in der Desktop-App:

1. Installieren Sie OpenFOAM (v2512 von openfoam.com ist die Version, mit der die Suite geprüft wurde) und die OpenFOAM-Suite über Erweiterungen.
2. Speichern Sie das Beispiel als Projekt und legen Sie den Beispielordner Ventilated room, paper's flow der Suite (`samples/ventilatedRoomPaper` in der Suite) daneben, mit dem Namen `ventilatedRoomPaper`; oder wählen Sie diesen Ordner als Fall des Knotens.
3. Wählen Sie auf der Karte des OpenFOAM-Raums Live.

Jedes Fenster von 6 s umfasst 60 Zeitschritte des Falls von 0,1 s. Auf vier Kernen eines Laptops von 2019 dauerte jedes Fenster etwa 36 s, die 800 s also 82 Minuten. Live gerechnet erwärmt sich der Raum über Minuten, was die angepasste Version nicht kann: Er erreicht 30 °C nach 210 s, schießt bei 366 s auf 31,2 °C über, weil seine Luft sich noch erwärmt, wenn der Regler zurücknimmt, und liegt bei 800 s bei 29,98 °C mit 280 W, seine Aufenthaltszone bei 29,68 °C, noch nicht eingeschwungen, seine Heizleistung wieder steigend, während die Wärme seines Überschwingens aufgebraucht wird. Neu anpassen… auf der Karte rechnet den Raum erneut bei Heizleistungen, die es wählt, und passt neu an, und Live und angepasst vergleichen… zeigt, was die angepasste Version ändert.

## Vereinfachungen

- **Die Regelung ist unsere.** Zuo et al. verbinden einen PI-Regler mit der Wärme, die der Raumluft zugeführt wird, wie hier, geben aber seine Parameter nicht an. Unsere sind zurückhaltend, weil der angepasste Raum keine Wärmekapazität hat: Er ist, wo sich der Raum für eine Heizleistung einstellt, sodass eine Verstärkung über etwa 105 W/K in jedem Fenster überkorrigieren würde. Mit 50 W/K und 60 s braucht der durchmischte Raum fünf Minuten bis 30 °C, wo der der Arbeit weniger als eine braucht; die Wärme, bei der sich jeder Raum einstellt, hängt nicht von den Parametern ab.
- **Die angepasste Version ist, wo sich der Raum einstellt.** Konjugates Angepasste Version erstellen… hat den OpenFOAM-Raum bei 0, 56, 394 und 596 W gerechnet, jede Leistung 960 s lang gehalten, etwa sechs Zeitkonstanten des Raums, und von jedem Ausgang den Mittelwert über die letzten 120 s genommen, da die Temperaturen eines beheizten Raums auch eingeschwungen um bis zu ein Kelvin flackern. Die Raumtemperatur folgt einer Geraden durch die vier Läufe auf 0,22 °C genau, die der Aufenthaltszone einer quadratischen Funktion auf 0,04 °C. Bei 30 °C liegt die Gerade etwa 0,1 °C unter den Läufen, sodass der angepasste Raum etwa 10 W mehr braucht, als sie bräuchten. Die angepasste Version lässt weg, wie der Raum dorthin kommt: Mit OpenFOAM live erwärmt sich der Raum über Minuten und schießt über (oben).
- **Zwei Räume, eine Arbeit.** Die Arbeit gibt den Luftstrom des Raums mit 0,455 m/s durch den Einlass an, einem Drittel der 1,37 m/s des Experiments von Wang und Chen (2009), dem er nachgebildet ist. Wir verwenden die 0,455 m/s der Arbeit. Das Beispiel Ventilated room der Suite, mit den 1,37 m/s des Experiments, kommt den Messungen von Wang und Chen auf 0,4 °C und 0,05 m/s nahe.
- **Der beheizte Raum der Arbeit geht nicht auf.** Der eigenständige Raum der Arbeit verliert bei 30 °C 45 W durch seine Ostwand und 42 W durch seinen Boden (ihre Abbildung 14d), was mit den Temperaturen der Wände $h$ 3 W/(m² K) ergibt und mit dem Luftstrom der Arbeit insgesamt 614 W, wie in unserem durchmischten Raum. Ihre Abbildung 14b zeigt etwa 1,0 kW, wofür ein Luftstrom von 0,074 m³/s nötig wäre, mehr als doppelt so viel wie der der Arbeit. Ihr gekoppelter Raum braucht bei 30 °C 1,8 kW, 3,2 °C über seinen ungeheizten 26,8 °C, etwa 560 W pro Grad, wo unser OpenFOAM-Raum etwa 105 W pro Grad braucht. Woher der Unterschied kommt, wissen wir nicht.
- **Die Kiste fehlt im durchmischten Raum.** Der eigenständige Raum der Arbeit lässt die beheizte Kiste auf dem Boden weg, und unserer auch. Der OpenFOAM-Raum hat sie, bei 36,7 °C, und sie gibt dem Raum bei 30 °C etwa 100 W.
- **Wärme gleichmäßig der Luft zugeführt.** Die Wärme geht in jede Zelle des OpenFOAM-Raums im Verhältnis zu ihrem Volumen, wie das gekoppelte Modell der Arbeit sie zuführt, nicht von einer Heizung an einem Ort.
- **Die Wände werden auf festen Temperaturen gehalten.** Ihre Temperaturen sind die des Experiments, und sie erwärmen sich nicht mit der Luft. Die Turbulenz des OpenFOAM-Raums ist das RNG-k-epsilon-Modell mit Wandfunktionen; der gekoppelte Raum der Arbeit wird von einem Modell der schnellen Strömungsdynamik (Fast Fluid Dynamics) berechnet, laminar, auf 20 mal 20 mal 20 Zellen.

## Quellen

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381: der Raum, seine eigenständigen und gekoppelten Modelle, seine Temperaturen und Wärmeströme ungeheizt und auf 30 °C gehalten (Abschnitt 4) und die PI-Regelung seiner Wärme.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119: das Experiment, dem der Raum nachgebildet ist, seine gemessene Luftströmung und Temperaturen.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631: OpenFOAM, der Code unseres Raums.
