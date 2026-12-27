<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Überblick

Der 15-Cent-Freilauf von KRUSTY, dem Uranreaktor, den NASA und Los Alamos 2018 in Nevada testeten, wie Poston, Gibson, McClure und Sanchez (2020) ihn beschreiben. Der Bediener hob den Reflektor an, bis der Reaktor 15,7 Cent überkritisch war, und ließ ihn dann in Ruhe. Die Leistung stieg von einem Hundertstel Watt mit einer Periode von 51 s, heizte die 32 kg Brennstoff auf, und der Brennstoff dehnte sich beim Erwärmen aus und drehte den Reaktor zurück: Die Leistung erreichte nach etwa 12½ Minuten ihr Maximum von 3,77 kW und fiel wieder ab, und der Brennstoff kam nahe 218 °C zur Ruhe, ohne dass jemand etwas tat. Das Modell hat vier Teile: Punktkinetik mit sechs Gruppen verzögerter Neutronen, eine konzentrierte Temperatur für den Brennstoff, eine für die Struktur, die er erwärmt (seine Klemmen und die Wände der Wärmerohre), und das eine Thermoelement, das gut mit dem Brennstoff verbunden war. Die Rückkopplung, die den Reaktor zurückdreht, also wie viel Reaktivität der Brennstoff beim Erwärmen verliert, stammt aus unserer eigenen Monte-Carlo-Rechnung mit OpenMC statt aus dem Artikel, und damit trifft das Modell die gemessene Spitzenleistung auf 2 % und die gemessene Temperatur auf 5 °C. Eine Zahl stammt aus der Messung selbst: wie schnell die Struktur dem Brennstoff Wärme abnimmt.

## Modellstruktur

- **Core neutronics:** ein Knoten mit sieben Zuständen: der Spaltleistung `power` in Watt und sechs Vorläufergruppen `c1` bis `c6`, jede als die Leistung geschrieben, die ihre verzögerten Neutronen liefern werden, ebenfalls in Watt. Die Leistung beginnt bei 0,0098 W, die Vorläufer im Gleichschritt mit ihr auf der Periode von 51 s, wie bei einem Reaktor, der schon lange überkritisch ist.
- **Fuel:** ein Knoten mit einem Zustand, der Temperatur des Brennstoffs `temperature`, beginnend bei 292,15 K (19 °C), mit seinem eigenen kleinen Wärmeverlust an den Raum.
- **Structure:** ein Knoten mit einem Zustand, der Temperatur `temperature` der Klemmen und Wärmerohrwände, die der Brennstoff erwärmt, beginnend bei 292,15 K; sie nimmt Wärme nur vom Brennstoff auf.
- **Thermocouple:** ein Knoten mit einem Zustand, der Anzeige `reading` des gut verbundenen Thermoelements, das dem Brennstoff mit 60 s Verzögerung folgt.
- **Fünf Beziehungen:** Temperature feedback (die Temperatur des Brennstoffs nimmt dem Kern Reaktivität), Fission heating (die Leistung heizt den Brennstoff), Thermocouple contact (der Brennstoff heizt das Thermoelement) sowie Heat into the structure und Heat out of the fuel (Brennstoff und Struktur tauschen Wärme über einen Leitwert aus, eine Beziehung für jedes Ende).
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. `Reactivity inserted (dollars)` ist **Live**, von 0 bis 0,6, sodass es in der Desktop-App während des Laufs geändert werden kann.
- **Laufkonfiguration „Free run, 34 minutes“:** Steif (Rosenbrock, fünfte Ordnung; Rodas5P) mit einer relativen Toleranz von 1e-8, ein Messpunkt pro Sekunde, Laufzeit 2040 s. Die Einheiten sind durchweg SI, die Reaktivität in Dollar.

## Gleichungen

### Die Bilanzgleichungen

Punktkinetik, mit der Reaktivität in Dollar, $\rho_{in}$ eingebracht und $\rho_{fb}(T)$ die Rückkopplung des Brennstoffs:

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

Die Rückkopplung des Brennstoffs, quadratisch in seiner Temperatur:

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

Der Brennstoff, geheizt durch den Anteil $f$ der Spaltleistung, den er aufnimmt, mit einem kleinen Verlust an den Raum und der Wärme $G (T - T_s)$ an seine Struktur, mit einer spezifischen Wärme, die mit der Temperatur steigt:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

Die Struktur, mit der Masse $m_s$ und der spezifischen Wärme des Brennstoffs:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

Das Thermoelement:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Als Beiträge von Kanten und Quelltermen

- Die eigenen Quellterme des Kerns geben $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ zu $\dot P$ und $a_i \beta P/\Lambda - \lambda_i C_i$ zu jedem $\dot C_i$.
- Fuel → Core (Temperature feedback) gibt $\rho_{fb}(T)\,\beta P/\Lambda$ zu $\dot P$.
- Core → Fuel (Fission heating) gibt $f P/(m\, c_p(T))$ zu $\dot T$; der eigene Quellterm des Brennstoffs gibt $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) gibt $(T - T_{tc})/\tau$ zu $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) gibt $G (T - T_s)/(m_s\, c_p(T_s))$ zu $\dot T_s$, und Structure → Fuel (Heat out of the fuel) gibt $G (T_s - T)/(m\, c_p(T))$ zu $\dot T$.

**Parameter**: aus Stolte et al. (2021), dem Benchmark der kritischen Konfigurationen von KRUSTY: `betaEff` β 0,0069 und `generationTime` Λ 5,2 µs sowie die 32,2 kg des Brennstoffs. Keepins sechs Gruppen für die schnelle Spaltung von U-235: Ausbeuten 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 und Zerfallskonstanten 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, die 15,7 Cent, die die gemessene Periode ergibt. Die spezifische Wärme von U-10Mo nach Burkes, Mickum und Wachs (2010), ihre Gl. 1: 137, 0,0512 und 1,99e-5 in J/(kg K), was für den Brennstoff bei 800 °C 6,1 kJ/K ergibt (der Artikel zum Systemtest nennt 6,0). `fuelFraction` 0,968: 94 % der Spaltenergie werden im Brennstoff deponiert (Artikel zum Systemtest), und die Nachzerfallswärme fügt etwa 3 % hinzu. `lossCoefficient` 0,167 W/K, etwa 30 W bei 200 °C (Artikel zu den warmen Kritikalitäten), `surroundings` 292,15 K und `timeConstant` 60 s für das Thermoelement. Unsere: `structureMass` 6,118 kg (19 % der 32,2 kg des Brennstoffs) und `conductance` 1,935 W/K (die Struktur folgt dem Brennstoff bei 100 °C in 450 s), und `feedbackLinear` −0,00123636 und `feedbackQuadratic` −1,0915e-6 (in Dollar pro K und pro K²) ab `referenceTemperature` 292,15 K, beide unten erläutert.

## Erwartetes Verhalten

Die Leistung steigt mit einer Periode von 51,5 s (gemessen 51,1 s) von 0,0098 W und überschreitet nach 10 Minuten 1 kW, während der Brennstoff noch bei 31 °C liegt. Die Leistung erreicht bei 12,53 min ihr Maximum von 3,82 kW (gemessen 3,77 kW, 0,1 min früher), wenn der Brennstoff, nahe 110 °C, 12,4 der 15,7 Cent zurückgenommen hat, und fällt bis 21 Minuten auf 100 W und bis zum Ende auf einen Bruchteil eines Watts. Der Brennstoff erreicht nach 20 Minuten sein Maximum von 223,1 °C, das Thermoelement anderthalb Minuten später 0,6 °C darunter, gegenüber gemessenen 218 °C nach 23 Minuten (der Text des Artikels nennt 220 °C); danach kühlen beide langsam ab, der Brennstoff bis zum Ende auf 211 °C (gemessen 212 °C), da die noch warm werdende Struktur seine Wärme aufnimmt und der Raum 30 W. Brennstoff und Thermoelement liegen im Maximum so nah beieinander, weil sich die Temperatur des Brennstoffs dann nur noch langsam ändert, viel langsamer als die Verzögerung des Thermoelements von 60 s.

Die Spitzenleistung wird von der Rückkopplung bestimmt und davon, wie schnell sich der Brennstoff selbst erwärmt; die Temperatur danach auch von der Struktur. Erwärmt man die Struktur als einen Block mit dem Brennstoff, erreicht das Modell 4,43 kW und 237 °C; lässt man sie weg, 3,72 kW und 236 °C. Die Masse der Struktur bestimmt die Temperatur, und dass sie ihre Wärme langsam aufnimmt, lässt die Leistung fast so ansteigen, als gäbe es sie nicht. Mit der eigenen Rückkopplung des Artikels für den Brennstoff, digitalisiert aus Abbildung 14 des Artikels zum Systemtest und auf dieselbe Weise angepasst ($a_1$ −0,0013714, $a_2$ −3,046e-7), erreicht das Modell 3,61 kW und 220 °C, näher an der Messung als mit unserer; das Modell von Los Alamos, das die Klemmen und Wärmerohre getrennt behandelt, lag auf 1 °C genau.

Setzen Sie `Reactivity inserted (dollars)` höher, um einen größeren Ausbruch zu sehen: Die 30-Cent- und 60-Cent-Läufe des Artikels zu den warmen Kritikalitäten erreichten höhere Leistungen und im 60-Cent-Lauf 467 °C, wo sich auch der Vakuumbehälter und der Reflektor, die dieses Modell weglässt, erwärmen und über Stunden gegensteuern.

## Vereinfachungen

- **Die Rückkopplung ist unsere.** Wir haben in OpenMC 0.16 mit Daten aus ENDF/B-VIII.0 ein einfaches Modell des Kerns gebaut: den Brennstoffring, die BeO-Stopfen darüber und darunter, den radialen BeO-Reflektor und die Stahlabschirmung, mit den Abmessungen und Massen von Stolte et al., und ohne Vakuumbehälter, Klemmen, Wärmerohre oder Luft. Wir haben den Brennstoff auf 293, 400, 500, 600, 800, 1000 und 1200 K erwärmt, ihn sich nach der Wärmeausdehnung von Burkes, Mickum und Wachs (ihre Gl. 2, der mittlere Koeffizient ab Raumtemperatur) ausdehnen lassen und seine Wirkungsquerschnitte verbreitert, und bei jeder Temperatur 300.000 Neutronen in jedem von 100 aktiven Batches gerechnet, etwa ±15 pcm. Eine quadratische Funktion, die bei Raumtemperatur null ist, von Konjugates eigenem Anpasser an die sieben Punkte angepasst und nach ihrem Rauschen gewichtet, ergibt `feedbackLinear` und `feedbackQuadratic`: −0,13 Cent pro K bei 300 K, steigend auf −0,23 Cent pro K bei 800 K, und 1,63 Dollar von Raumtemperatur bis 800 °C (der Artikel zum Systemtest nennt 0,2 Cent pro °C bei 800 °C und 1,42 Dollar). Die quadratische Funktion folgt den Punkten nicht genau: Die Rückkopplung von OpenMC ändert sich von 293 bis 400 K kaum und fällt danach schneller, und die quadratische Funktion ist bei 400 und 500 K um 0,05 Dollar zu stark, mehr als das Doppelte des Rauschens, und bei 800 und 1000 K etwas zu schwach. Die Ausdehnung macht fast alles aus: Bei 600 K gibt die Ausdehnung allein −0,43 Dollar und die Doppler-Verbreiterung allein +0,02 Dollar, nichts innerhalb des Rauschens, wie man es von einem schnellen Reaktor erwartet.
- **Wie sich der Brennstoff ausdehnt, zählt so viel wie alles andere.** Wir lassen den Brennstoff von seinem Fuß aus nach oben wachsen. Lässt man ihn stattdessen von seiner Oberseite aus nach unten wachsen, ist die Rückkopplung 18–31 % schwächer und das Modell erreicht 280 °C; hebt man den radialen Reflektor um 2 cm an, bündig mit der Oberseite des Brennstoffs, ist die Rückkopplung 17 % stärker und das Modell erreicht 197 °C. Der echte Brennstoff wird von Klemmen gehalten und steht auf einer Stütze, und keine der beiden Annahmen trifft ihn genau; die gemessenen 218 °C liegen in diesem Bereich, und unsere Wahl landet 5 °C darüber, und der Bereich, etwa 80 °C breit, ist das ehrliche Maß dafür, was ein so einfaches Modell aussagen kann.
- **Die Struktur stammt aus der Messung.** Die gemessene Leistung, über den Ausbruch integriert, bringt etwa 1090 kJ in den Kern, was den bloßen Brennstoff auf etwa 250 °C heizen würde, nicht auf 218 °C, also erwärmt sich etwa 19 % mehr Masse als die des Brennstoffs (seine Klemmen und die Wände der Wärmerohre) mit. Wir geben ihr die spezifische Wärme des Brennstoffs und lassen sie über einen Leitwert Wärme vom Brennstoff aufnehmen, so eingestellt, dass sie ihm in 450 s folgt. Diese Zeit ist gewählt, nicht berechnet: Von 300 bis 600 s liegt das Modell im quadratischen Mittel 0,08–0,10 kW von der gemessenen Leistung während des Ausbruchs und 7–8 °C vom Thermoelement über den ganzen Lauf entfernt, und 450 s ist die Mitte. Als ein Block mit dem Brennstoff erwärmt, bremst die Struktur dessen Erwärmung während des Ausbruchs, die Rückkopplung kommt zu spät, und das Modell erreicht 17 % mehr als die gemessene Spitzenleistung.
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
