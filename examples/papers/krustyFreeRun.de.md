<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Überblick

Der 15-Cent-Freilauf von KRUSTY, dem Uranreaktor, den NASA und Los Alamos 2018 in Nevada testeten, wie Poston, Gibson, McClure und Sanchez (2020) ihn beschreiben. Der Bediener hob den Reflektor an, bis der Reaktor 15,7 Cent überkritisch war, und ließ ihn dann in Ruhe. Die Leistung stieg von einem Hundertstel Watt mit einer Periode von 51 s, heizte die 32 kg Brennstoff auf, und der Brennstoff dehnte sich beim Erwärmen aus und drehte den Reaktor zurück: Die Leistung erreichte nach etwa 12½ Minuten ihr Maximum von 3,77 kW und fiel wieder ab, und der Brennstoff kam nahe 218 °C zur Ruhe, ohne dass jemand etwas tat. Das Modell hat fünf Teile: Punktkinetik mit sechs Gruppen verzögerter Neutronen, eine konzentrierte Temperatur für den Brennstoff, eine für die Struktur, die er erwärmt (seine Klemmen und die Wände der Wärmerohre), das eine Thermoelement, das gut mit dem Brennstoff verbunden war, und ein Monte-Carlo-Modell des Kerns in OpenMC, das den k-effektiv des Reaktors bei der Temperatur des Brennstoffs liefert. Konjugate hat dieses OpenMC-Modell bei acht Brennstofftemperaturen gerechnet und eine Gleichung an seine Ergebnisse angepasst; das Beispiel rechnet mit der Gleichung, läuft also überall, auch in der Web-Ausgabe, mit oder ohne OpenMC, und damit liegt das Modell 5 % über der gemessenen Spitzenleistung und 2 °C über der gemessenen Temperatur. Eine Zahl stammt aus der Messung selbst: wie schnell die Struktur dem Brennstoff Wärme abnimmt.

## Modellstruktur

- **Core neutronics:** ein Knoten mit sieben Zuständen: der Spaltleistung `power` in Watt und sechs Vorläufergruppen `c1` bis `c6`, jede als die Leistung geschrieben, die ihre verzögerten Neutronen liefern werden, ebenfalls in Watt. Die Leistung beginnt bei 0,0098 W, die Vorläufer im Gleichschritt mit ihr auf der Periode von 51 s, wie bei einem Reaktor, der schon lange überkritisch ist.
- **Fuel:** ein Knoten mit einem Zustand, der Temperatur des Brennstoffs `temperature`, beginnend bei 292,15 K (19 °C), mit seinem eigenen kleinen Wärmeverlust an den Raum.
- **Structure:** ein Knoten mit einem Zustand, der Temperatur `temperature` der Klemmen und Wärmerohrwände, die der Brennstoff erwärmt, beginnend bei 292,15 K; sie nimmt Wärme nur vom Brennstoff auf.
- **Thermocouple:** ein Knoten mit einem Zustand, der Anzeige `reading` des gut verbundenen Thermoelements, das dem Brennstoff mit 60 s Verzögerung folgt.
- **OpenMC:** ein Knoten, den das Knotenprogramm der OpenMC-Suite rechnet; es liest die Temperatur des Brennstoffs als `fuelTemperature` und setzt zwei Zustände: `keff`, den k-effektiv des Reaktors, und `keffStdDev`, seine Monte-Carlo-Standardabweichung. Für jede Rechnung baut das Programm den Kern neu aus dem `build.py` seines Modellordners, mit dem Brennstoff so ausgedehnt, wie er bei dieser Temperatur ist. Der Knoten ist in seiner angepassten Version im Einsatz: einer Gleichung in `fuelTemperature`, angepasst an acht Läufe des Programms, die der Knoten mit der Gleichung aufbewahrt. Die Gleichung wird gerechnet, und OpenMC wird weder geladen noch gebraucht.
- **Fünf Beziehungen:** Temperature feedback (der k-effektiv von OpenMC bestimmt die Reaktivität des Kerns), Fission heating (die Leistung heizt den Brennstoff), Thermocouple contact (der Brennstoff heizt das Thermoelement) sowie Heat into the structure und Heat out of the fuel (Brennstoff und Struktur tauschen Wärme über einen Leitwert aus, eine Beziehung für jedes Ende).
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. `Reactivity inserted (dollars)` ist **Live**, von 0 bis 0,6, sodass es in der Desktop-App während des Laufs geändert werden kann.
- **Laufkonfiguration „Free run, 34 minutes“:** Steif (Rosenbrock, fünfte Ordnung; Rodas5P) mit einer relativen Toleranz von 1e-8, ein Messpunkt pro Sekunde, Laufzeit 2040 s. Die Einheiten sind durchweg SI, die eingebrachte Reaktivität in Dollar.

## Gleichungen

### Die Bilanzgleichungen

Punktkinetik, mit $\rho_{in}$ eingebracht, in Dollar, und $\rho_{fb}$ der Rückkopplung des Brennstoffs:

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

Die Rückkopplung des Brennstoffs, aus dem k-effektiv bei seiner Temperatur $T$ und bei Raumtemperatur:

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

Der k-effektiv, die angepasste Version des OpenMC-Knotens: der Kandidat, den Konjugates Anpassung vorgewählt hat, der Logarithmus von k als quadratische Funktion von $\sqrt{T}$, die Wurzel so skaliert, dass sie über die angepassten Temperaturen, 290 bis 1200 K, von −1 bis 1 läuft:

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

Der Brennstoff, geheizt durch den Anteil $f$ der Spaltleistung, den er aufnimmt, mit einem kleinen Verlust an den Raum und der Wärme $G (T - T_s)$ an seine Struktur, mit einer spezifischen Wärme, die mit der Temperatur steigt:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

Die Struktur, mit der Masse $m_s$ und der spezifischen Wärme des Brennstoffs:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

Das Thermoelement:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Als Beiträge von Kanten und Quelltermen

- Die eigenen Quellterme des Kerns geben $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ zu $\dot P$ und $a_i \beta P/\Lambda - \lambda_i C_i$ zu jedem $\dot C_i$.
- Die angepasste Version des OpenMC-Knotens setzt $k$ in jedem Schritt auf $k(T)$.
- OpenMC → Core (Temperature feedback) gibt $(1/k_{room} - 1/k)\,P/\Lambda$ zu $\dot P$.
- Core → Fuel (Fission heating) gibt $f P/(m\, c_p(T))$ zu $\dot T$; der eigene Quellterm des Brennstoffs gibt $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) gibt $(T - T_{tc})/\tau$ zu $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) gibt $G (T - T_s)/(m_s\, c_p(T_s))$ zu $\dot T_s$, und Structure → Fuel (Heat out of the fuel) gibt $G (T_s - T)/(m\, c_p(T))$ zu $\dot T$.

**Parameter**: aus Stolte et al. (2021), dem Benchmark der kritischen Konfigurationen von KRUSTY: `betaEff` β 0,0069 und `generationTime` Λ 5,2 µs sowie die 32,2 kg des Brennstoffs. Keepins sechs Gruppen für die schnelle Spaltung von U-235: Ausbeuten 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 und Zerfallskonstanten 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, die 15,7 Cent, die die gemessene Periode ergibt. Die spezifische Wärme von U-10Mo nach Burkes, Mickum und Wachs (2010), ihre Gl. 1: 137, 0,0512 und 1,99e-5 in J/(kg K), was für den Brennstoff bei 800 °C 6,1 kJ/K ergibt (der Artikel zum Systemtest nennt 6,0). `fuelFraction` 0,968: 94 % der Spaltenergie werden im Brennstoff deponiert (Artikel zum Systemtest), und die Nachzerfallswärme fügt etwa 3 % hinzu. `lossCoefficient` 0,167 W/K, etwa 30 W bei 200 °C (Artikel zu den warmen Kritikalitäten), `surroundings` 292,15 K und `timeConstant` 60 s für das Thermoelement. Unsere: `structureMass` 6,118 kg (19 % der 32,2 kg des Brennstoffs) und `conductance` 1,935 W/K (die Struktur folgt dem Brennstoff bei 100 °C in 450 s), beide unten erläutert; $c_0$ −0,037594, $c_1$ −0,0068242 und $c_2$ −0,0023408 der angepassten Version; und `keffRoom` 0,9674165, der angepasste k-effektiv bei 292,15 K, sodass die Rückkopplung am Anfang null ist.

## Erwartetes Verhalten

Die Leistung steigt mit einer Periode von 51,4 s (gemessen 51,1 s) von 0,0098 W und überschreitet nach 10 Minuten 1 kW, während der Brennstoff noch bei 31 °C liegt. Die Leistung erreicht bei 12,45 min ihr Maximum von 3,97 kW (gemessen 3,77 kW, im selben Moment), wenn der Brennstoff, nahe 111 °C, 12,2 der 15,7 Cent zurückgenommen hat, und fällt bis 21 Minuten auf 100 W und bis zum Ende auf einen Bruchteil eines Watts. Der Brennstoff erreicht nach 19 Minuten sein Maximum von 220,3 °C, das Thermoelement anderthalb Minuten später 0,8 °C darunter, gegenüber gemessenen 218 °C nach 24 Minuten (der Text des Artikels nennt 220 °C); danach kühlen beide langsam ab, der Brennstoff bis zum Ende auf 207 °C (gemessen 212 °C), da die noch warm werdende Struktur seine Wärme aufnimmt und der Raum 30 W. Brennstoff und Thermoelement liegen im Maximum so nah beieinander, weil sich die Temperatur des Brennstoffs dann nur noch langsam ändert, viel langsamer als die Verzögerung des Thermoelements von 60 s.

Die Spitzenleistung wird von der Rückkopplung bestimmt und davon, wie schnell sich der Brennstoff selbst erwärmt; die Temperatur danach auch von der Struktur. Erwärmt man die Struktur als einen Block mit dem Brennstoff, erreicht das Modell 4,60 kW und 233 °C; lässt man sie weg, 3,87 kW und 233 °C. Die Masse der Struktur bestimmt die Temperatur, und dass sie ihre Wärme langsam aufnimmt, lässt die Leistung fast so ansteigen, als gäbe es sie nicht. Mit der eigenen Rückkopplung des Artikels für den Brennstoff, digitalisiert aus Abbildung 14 des Artikels zum Systemtest und als quadratische Funktion in Dollar angepasst ($a_1$ −0,0013714 pro K, $a_2$ −3,046e-7 pro K²), erreicht das Modell 3,63 kW und 220,5 °C, näher an der gemessenen Leistung als mit unserer; das Modell von Los Alamos, das die Klemmen und Wärmerohre getrennt behandelt, lag auf 1 °C genau.

Setzen Sie `Reactivity inserted (dollars)` höher, um einen größeren Ausbruch zu sehen: Die 30-Cent- und 60-Cent-Läufe des Artikels zu den warmen Kritikalitäten erreichten höhere Leistungen und im 60-Cent-Lauf 467 °C, wo sich auch der Vakuumbehälter und der Reflektor, die dieses Modell weglässt, erwärmen und über Stunden gegensteuern. Die angepasste Version deckt den Brennstoff von 290 bis 1200 K ab, und ein Lauf, der ihn darüber hinaus erwärmt, meldet das.

## OpenMC live rechnen

Der OpenMC-Knoten kann statt seiner angepassten Version OpenMC selbst rechnen, in der Desktop-App:

1. Installieren Sie die OpenMC-Suite über Erweiterungen und geben Sie Konjugate ein Python mit OpenMC und seinen Kerndaten (Einstellungen › Provider), oder nennen Sie die `cross_sections.xml` der Daten in der Einstellung Cross sections des Knotens.
2. Speichern Sie das Beispiel als Projekt und legen Sie den Beispielordner `krusty` der Suite (`samples/krusty` in der Suite, mit `build.py`) daneben, mit dem Namen `krusty`; oder wählen Sie diesen Ordner als Model folder des Knotens.
3. Wählen Sie auf der Karte des OpenMC-Knotens Live.

Auf dem Desktop führt Sie das Tutorial „OpenMC in einem Modell ausführen“, unter „Tutorials zu diesem Beispiel“ am Ende dieser Anleitung, durch diese Schritte, mit schnelleren Berechnungen, einer kurzen Live-Simulation und „Live und angepasst vergleichen“.

Mit der Genauigkeit, mit der die Anpassung gemacht wurde (300.000 Neutronen in jedem von 100 aktiven Batches), dauert eine Rechnung mit 8 Threads etwa 11 Minuten, und der Knoten rechnet einmal pro Minute simulierter Zeit, sodass der Freilauf etwa 6 Stunden dauert. Weniger Teilchen machen ihn schneller und jeden k-effektiv verrauschter: 15,7 Cent sind nur etwa 108 pcm, sodass der Lauf bei viel Rauschen dem Rauschen folgt. Neu anpassen… auf der Karte rechnet den Knoten erneut über einen Temperaturbereich und passt neu an, und Live und angepasst vergleichen… zeigt, was die angepasste Version ändert.

## Vereinfachungen

- **Die Rückkopplung ist unsere.** Wir haben in OpenMC 0.16 mit Daten aus ENDF/B-VIII.0 ein einfaches Modell des Kerns gebaut, das `build.py` der Suite: den Brennstoffring, die BeO-Stopfen darüber und darunter, den radialen BeO-Reflektor und die Stahlabschirmung, mit den Abmessungen und Massen von Stolte et al., und ohne Vakuumbehälter, Klemmen, Wärmerohre oder Luft. Für jede Temperatur dehnt sich der Brennstoff nach der Wärmeausdehnung von Burkes, Mickum und Wachs aus (ihre Gl. 2, der mittlere Koeffizient ab Raumtemperatur), von seinem Fuß aus nach oben, und seine Wirkungsquerschnitte werden verbreitert. Konjugates Angepasste Version erstellen… hat es bei acht Temperaturen zwischen 290 und 1200 K gerechnet, die es selbst gewählt hat, bei jeder 300.000 Neutronen in jedem von 100 aktiven Batches, etwa ±16 pcm, und Gleichungen angepasst, gewichtet nach diesem Rauschen; jeder Lauf liegt innerhalb von 1,4 Standardabweichungen von der behaltenen Gleichung. Sie ergibt −0,11 Cent pro K bei 300 K, steigend auf −0,25 Cent pro K bei 800 K, und 1,70 Dollar von Raumtemperatur bis 800 °C (der Artikel zum Systemtest nennt 0,2 Cent pro °C bei 800 °C und 1,42 Dollar). Die Ausdehnung macht fast alles aus: Bei 600 K gibt die Ausdehnung allein −0,43 Dollar und die Doppler-Verbreiterung allein +0,02 Dollar, nichts innerhalb des Rauschens, wie man es von einem schnellen Reaktor erwartet.
- **Die Wahl der Gleichung zählt.** Der Lauf beginnt nur 15,7 Cent, etwa 108 pcm, über kritisch, und der Wert der Gleichung bei Raumtemperatur bestimmt, wo die Rückkopplung beginnt, also ergeben Gleichungen, die alle den acht Läufen innerhalb ihres Rauschens folgen, verschiedene Läufe: Die, die Konjugates Anpassung als etwa so gut wie die beste wertet, erreichen 3,28 bis 3,97 kW und 199 bis 220 °C, und eine quadratische Funktion in $T$, die wir zuerst versucht haben und die den Läufen weniger gut folgt, 3,19 kW und 194 °C. Wir haben die behalten, die Konjugate vorgewählt hat. Mehr Läufe nahe Raumtemperatur würden die Streuung verringern.
- **Wie sich der Brennstoff ausdehnt, zählt so viel wie alles andere.** Wir lassen den Brennstoff von seinem Fuß aus nach oben wachsen. Lässt man ihn stattdessen von seiner Oberseite aus nach unten wachsen, ist die Rückkopplung 18–31 % schwächer und das Modell erreicht 272 °C; hebt man den radialen Reflektor um 2 cm an, bündig mit der Oberseite des Brennstoffs, ist die Rückkopplung 17 % stärker und das Modell erreicht 196 °C. Der echte Brennstoff wird von Klemmen gehalten und steht auf einer Stütze, und keine der beiden Annahmen trifft ihn genau; die gemessenen 218 °C liegen in diesem Bereich, und unsere Wahl landet 2 °C darüber, und der Bereich, etwa 75 °C breit, ist das ehrliche Maß dafür, was ein so einfaches Modell aussagen kann.
- **Die Struktur stammt aus der Messung.** Die gemessene Leistung, über den Ausbruch integriert, bringt etwa 1090 kJ in den Kern, was den bloßen Brennstoff auf etwa 250 °C heizen würde, nicht auf 218 °C, also erwärmt sich etwa 19 % mehr Masse als die des Brennstoffs (seine Klemmen und die Wände der Wärmerohre) mit. Wir geben ihr die spezifische Wärme des Brennstoffs und lassen sie über einen Leitwert Wärme vom Brennstoff aufnehmen, so eingestellt, dass sie ihm in 450 s folgt. Diese Zeit ist gewählt, nicht berechnet: Wir haben sie mit einer früheren Rechnung der Rückkopplung an der gemessenen Leistung und dem Thermoelement gewählt, und mit dieser ergeben 300 bis 600 s Maxima von 3,95 bis 4,02 kW und 219 bis 222 °C, sodass die Wahl innerhalb dieses Bereichs wenig ausmacht. Als ein Block mit dem Brennstoff erwärmt, bremst die Struktur dessen Erwärmung während des Ausbruchs, die Rückkopplung kommt zu spät, und das Modell erreicht 22 % mehr als die gemessene Spitzenleistung.
- **Eine Temperatur für den Brennstoff.** Der Brennstoff ist ein Block; Mitte und Rand, oben und unten haben eine Temperatur. Das Thermoelement ist eine Verzögerung darauf, kein Modell seiner Lage.
- **Nur der Brennstoff koppelt zurück.** Auch der Vakuumbehälter und der radiale Reflektor ändern die Reaktivität, wenn sie sich erwärmen, aber das dauert Stunden (Artikel zum Systemtest, Abbildung 14), und der Lauf dauert 34 Minuten.
- **Der Anfangspunkt.** Abbildung 6 des Artikels zeigt die Leistung ab 0,0098 W bei −3,88 min auf ihrer Achse; unser Lauf beginnt dort, bei 0 s, sodass die Zeiten des Artikels unsere minus 3,88 min sind. Die Vorläufer beginnen im Gleichschritt mit der Leistung auf der Periode, wie es die Inhour-Gleichung für 15,7 Cent ergibt.

## Quellen

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88: der 15-Cent-Freilauf, seine gemessene Leistung (Abbildungen 6 und 7) und Thermoelementtemperaturen, seine Periode und der Wärmeverlust.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117: der Anteil des Brennstoffs an der Spaltenergie, seine Wärmekapazität und die Reaktivität über der Temperatur für Brennstoff, Vakuumbehälter und Reflektor (Abbildung 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology: β, Λ sowie Geometrie und Massen für unser OpenMC-Modell.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory: die spezifische Wärme und Wärmeausdehnung des Brennstoffs.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley: die sechs Gruppen verzögerter Neutronen für die schnelle Spaltung von U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97: der Code unserer Rückkopplungsrechnung.
