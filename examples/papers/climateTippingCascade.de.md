<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Überblick

Vier Teile des Klimas, die in einen anderen Zustand kippen können, der grönländische und der westantarktische Eisschild, die atlantische Umwälzzirkulation (AMOC) und der Amazonas-Regenwald, ziehen aneinander, während sie sich verändern. Dieses Beispiel baut das konzeptionelle Netzwerk von Wunderling et al. (2021) mit den Parametern ihres veröffentlichten Beispiels nach: Bei 1,6 °C Erwärmung kippt Grönland, und sein Schmelzwasser und der steigende Meeresspiegel ziehen danach die Westantarktis mit.

## Modellstruktur

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** ein Knoten je Kippelement, jeder mit einem Zustand $x$: −1 ist der heutige Zustand (eisbedeckt, eine starke Zirkulation, Regenwald), +1 der gekippte (fast eisfrei, zusammengebrochen, Savanne). Jedes Element beginnt bei −1.
- **Sieben Beziehungen:** eine je Wechselwirkung, die das Paper modelliert; jede schiebt das Element, auf das sie zeigt, um so mehr, je weiter sich das Element verändert, von dem sie ausgeht. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland und AMOC → West Antarctica destabilisieren; AMOC → Greenland stabilisiert; AMOC → Amazon und West Antarctica → AMOC, deren Vorzeichen unklar ist, sind 0, wie im Beispiel des Papers.
- **Gemeinsame Parameter:** die globale Erwärmung und die Kopplungsstärke $d$, beide **Live**, sodass sie in der Desktop-App während des Laufs geändert werden können, sowie die kritische Temperatur und die Zeitskala jedes Elements und die Stärke jeder Kopplung, jeder an einer Stelle in der Parametertabelle festgelegt.
- **Laufkonfiguration „150,000 years“:** Adaptive (Dormand–Prince) mit einer relativen Toleranz von 1e-8, ein Messpunkt alle 100 Jahre. Konjugate zählt die Zeit in Sekunden: Hier steht jede Sekunde für ein Jahr. Lassen Sie es 150.000 Sekunden laufen.

## Gleichungen

### Die Bewegungsgleichungen

Jedes Element folgt einer Kuspe, einer Falte mit zwei stabilen Zuständen zwischen ihren beiden Schwellen, angetrieben von der Erwärmung $\Delta T$ und angeschoben von den anderen Elementen (Gl. 3 des Papers):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

Für sich allein verlässt ein Element seinen unteren Zustand, wenn $\Delta T$ seine kritische Temperatur $T_{limit,i}$ überschreitet. Eine Kopplung ist null, solange das Element, von dem sie ausgeht, in seinem Anfangszustand $x_j = -1$ ist, und wächst, während dieses Element kippt.

### Als Beiträge von Kanten und Quelltermen

- Der eigene Quellterm jedes Elements liefert $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Jede Beziehung $j \to i$ liefert dem Element, auf das sie zeigt, $d\,s_{ij}\,(x_j + 1)/\tau_i$.

**Parameter**: globale Erwärmung $\Delta T$ = 1,6 K über vorindustriell (`warming`), Kopplungsstärke $d$ = 0,16 (`d`). Kritische Temperaturen (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1,55, 5,0, 5,5 und 3,8 K. Zeitskalen (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1.865,5, 913,7, 114,2 und 19,0 Jahre, im Verhältnis des Papers von 4.900 : 2.400 : 300 : 50 Jahren, so skaliert, dass Grönland allein, mit einer kritischen Temperatur von 1,8 °C, bei 4 °C Erwärmung in 4.900 Jahren von −1 nach +1 gelangt. Kopplungsstärken $s_{ij}$ (`sGreenlandAmoc` und so weiter): Greenland → AMOC 0,64, AMOC → Greenland −0,57, Greenland → West Antarctica 0,77, West Antarctica → Greenland 0,13, AMOC → West Antarctica 0,12, die beiden unklaren Kopplungen 0.

## Erwartetes Verhalten

Bei 1,6 °C und $d$ = 0,16 überschreitet Grönland nach 51.700 Jahren die Mitte seiner Falte ($x$ = 0) und die Westantarktis, von ihm gezogen, nach 75.200 Jahren; beide kommen bei etwa +1,16 zur Ruhe. Die AMOC schwächt sich auf −0,74 ab, ohne zu kippen, und der Amazonas bleibt bei −0,91. Ein Element gilt als gekippt, sobald es oberhalb von $1/\sqrt{3}$ zur Ruhe kommt, wie im Paper.

Bei 1,4, 1,5, 1,6 und 1,7 °C und Kopplungsstärken von 0,08, 0,16 und 0,24 ergibt das Modell jedes Feld von Abb. 3 des Papers: Bei 1,4 und 1,5 °C kippt nichts; bei 1,6 und 1,7 °C kippt Grönland bei 0,08 allein, nimmt bei 0,16 die Westantarktis mit und bei 0,24 die Westantarktis und die AMOC. Mit der stärkeren Kopplung kippt Grönland später, bei 1,6 °C nach 95.300 statt 51.700 Jahren, weil die schwächer werdende AMOC es stärker kühlt, nimmt dann aber zwei Elemente mit. Über alle diese Läufe weichen die Zustände höchstens um 0,000027 von einer unabhängigen Lösung mit SciPys DOP853 bei einer Toleranz von 1e-10 ab.

## Vereinfachungen

- Es ist ein konzeptionelles Modell, keine Projektion: Jedes Element ist eine einzige Zahl mit zwei Zuständen, und das Paper selbst warnt, die absoluten Zeiten nicht wörtlich zu nehmen; nur ihr Vergleich ist aussagekräftig.
- Grönlands kritische Temperatur ist 1,55 °C. Die Ergänzung des Papers gibt sie mit 1,6 °C an, doch bei genau 1,6 °C Erwärmung sitzt Grönland dann auf der Kante seiner Falte und kippt nicht, wo Abb. 3 es kippen zeigt. Jeder Wert von 1,49 bis 1,555 °C ergibt ganz Abb. 3; 1,55 ist derjenige davon, der auf die gedruckten 1,6 gerundet wird.
- Die Parameter sind eine Ziehung aus dem Ensemble des Papers, keine besten Schätzungen: Das Paper zieht jede kritische Temperatur aus einem veröffentlichten Bereich (Grönland 0,8 bis 3,2 °C, Westantarktis 0,8 bis 5,5 °C, AMOC 3,5 bis 6,0 °C, Amazonas 3,5 bis 4,5 °C) und jede Kopplungsstärke aus einer Expertenbefragung, millionenfach.
- Die Erwärmung bleibt während eines Laufs konstant, wie in den Gleichgewichtsexperimenten des Papers. Was gekippt ist, bleibt gekippt: Vom Ende des obigen Laufs aus gestartet und mit auf 0 °C zurückgenommener Erwärmung kommen Grönland und die Westantarktis bei +1,02 und +1,11 zur Ruhe, weiter gekippt, weil der obere Zustand einer Falte besteht, solange die Erwärmung über null liegt.
- Die beiden Kopplungen mit unklarem Vorzeichen bleiben null, sodass der Amazonas der AMOC nicht folgen kann. Erhält AMOC → Amazon ihren größten Wert, 0,4 (`sAmocAmazon`), kippt der Amazonas bei 2,0 °C und $d$ = 0,24 nach der AMOC, obwohl seine eigene kritische Temperatur 3,8 °C beträgt.

## Quellen

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: das Modell, seine Parameterbereiche und Tabelle S1 seiner Ergänzung.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: die Software, mit der die Ergebnisse des Papers berechnet wurden.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: die Expertenbefragung, aus der die Kopplungsstärken stammen.
