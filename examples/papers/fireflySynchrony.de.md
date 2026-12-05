<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Überblick

Zehn Glühwürmchen, jedes blinkt in seinem eigenen Rhythmus, und keines führt die anderen: Sobald eines blinkt, wird jedes andere einen Schritt näher ans Blinken gezogen, und eines, das ganz bis zu seiner Schwelle gezogen wird, schließt sich dem an, das geblinkt hat, und blinkt von da an mit ihm. Renato Mirollo und Steven Strogatz (1990) bewiesen, dass solche Oszillatoren, identisch und jeder mit allen anderen gekoppelt, aus fast jedem möglichen Anfang im Gleichtakt blinken, wie es die Glühwürmchen Südostasiens tun und die Schrittmacherzellen des Herzens. Der Lauf startet die zehn an verstreuten Punkten ihres Zyklus; Gruppen bilden sich, verschmelzen, und ab 6,24 s, neun Perioden später, blinken alle zehn zusammen.

## Modellstruktur

- **Zehn Glühwürmchen, je ein Knoten:** Jedes hat einen Zustand, seine Erregung $x$, die nach Gleichung 1.1 des Papers, Peskins Modell einer Schrittmacherzelle, auf eine Schwelle von 1 zusteigt. Ihre Startwerte wurden zufällig zwischen 0 und 1 gezogen und geordnet, von 0,114032 für Firefly 1 bis 0,875288 für Firefly 10, wie in der Simulation des Papers.
- **Sein Blinken, eine eigene Rücksetzung:** Wenn $x$ 1 überschreitet, $x^{+} = 0$. Das ↯ neben jedem Namen auf der Arbeitsfläche listet sie auf.
- **Pulse, eine Beziehung zwischen jedem Paar:** 45 Beziehungen mit je zwei Rücksetzungen, eine für jedes Ende. Wenn eines der beiden Glühwürmchen blinkt, springt das $x$ des anderen um $\varepsilon$ nach oben, oder, wenn es dadurch 1 erreichen oder überschreiten würde, wird es absorbiert: Es geht mit dem, das geblinkt hat, auf 0. Jede liest die Werte direkt vor dem Zeitpunkt. Auf der Arbeitsfläche zeichnen die Beziehungen den vollständigen Graphen, jede Beschriftung mit ↯ markiert.
- **Gemeinsame Parameter:** **Drive** $S_0$ = 2 und **Leak** $\gamma$ = 1, die Werte aus Abbildung 5 des Papers, von jedem Glühwürmchen genutzt, und **Pulse strength** $\varepsilon$ = 0,1, von jeder Beziehung genutzt. Die Pulsstärke ist **Live**: In der Desktop-App lässt sie sich während des Laufs ändern, zwischen 0 und 1.
- **Laufkonfiguration „Fifteen periods“:** Adaptive mit einer relativen Toleranz von 1e-10, einem globalen Schritt von 0,01 s und einem Messpunkt bei jedem, für 10,4 s, fünfzehn Eigenperioden eines Glühwürmchens. Jedes Blinken wird innerhalb seines Schritts lokalisiert, und seine Rücksetzungen werden zu diesem Zeitpunkt angewendet.

## Gleichungen

### Zwischen dem Blinken

Die Erregung jedes Glühwürmchens steigt, wie sich ein Kondensator über einen Leckwiderstand auflädt:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Von 0 aus folgt sie $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, steigt zuerst schnell und dann langsamer: wachsend und konkav, das Einzige, was der Beweis des Papers von ihr verlangt. Sie erreicht 1 nach $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, hier $\ln 2$ = 0,6931 s, die Periode eines Glühwürmchens allein. Das Paper schreibt dieselbe Kurve über der Phase $\phi = t/T$ als $x = f(\phi)$.

### Ein Blinken

$$\text{when } x > 1: \qquad x^{+} = 0$$

$$\text{when } x_A > 1: \qquad x_B^{+} = \begin{cases} x_B + \varepsilon & x_B + \varepsilon < 1 \\ 0 & \text{otherwise} \end{cases}$$

die erste die eigene Rücksetzung eines Glühwürmchens, die zweite die jeder Beziehung, einmal für jede Richtung geschrieben. Sie sind die Regel 1.2 des Papers, $x_j^{+} = \min(1, x_j + \varepsilon)$, mit ihrer Absorption: Ein Glühwürmchen, das an die Schwelle gebracht wurde, „durfte erst feuern, wenn es die Schwelle das nächste Mal erreichte“ (S. 1654), und von da an „handeln die beiden als eines“ (S. 1653). Konjugate setzt es zum selben Zeitpunkt auf 0 wie das, das geblinkt hat, sodass beide denselben Zustand haben, bis aufs Bit, und zu jedem späteren Zeitpunkt zusammen blinken. Jede rechte Seite liest die Werte direkt vor dem Zeitpunkt, wie es Konjugates Rücksetzungen tun.

**Zustand**: $x$ (`x`), Erregung, von 0 bis 1.

**Parameter**: $S_0$ (`drive`), $\gamma$ (`leak`) und $\varepsilon$ (`epsilon`), alle drei gemeinsam.

## Erwartetes Verhalten

Die Erregung jedes Glühwürmchens, auf dem Ergebnisse-Tab seiner Karte, ist ein Sägezahn, und die Glühwürmchen verschmelzen zu Gruppen: Aus zehn Gruppen werden neun bei 0,118 s, acht bei 0,143 s, sieben bei 0,210 s und fünf bei 0,256 s, wo ein Blinken zwei auf einmal absorbiert. Aus fünf werden vier bei 0,554 s und drei bei 1,204 s: Firefly 1 allein, Firefly 2 bis 6 und Firefly 7 bis 10, anfangs etwa eine Drittelperiode auseinander. Sie halten sechs Perioden lang Abstand, doch der Abstand wird von Zyklus zu Zyklus ungleichmäßiger, Firefly 1 nähert sich der Gruppe vor ihm, bis ein Blinken von Firefly 2 bis 6 es bei 5,603 s absorbiert. Bei 6,2354 s, 8,996 Perioden nach dem Start und nach 103 Blinkvorgängen, absorbiert ein Blinken von Firefly 7 bis 10 die anderen sechs, und alle zehn blinken für den Rest des Laufs zusammen.

Gleichmäßig über den Zyklus verteilte Gruppen sind der abstoßende Zustand des Papers: Für schwache Pulse liegen die Oszillatoren an seinem Fixpunkt in der Phase gleichmäßig verteilt (S. 1658), und ein Anfang in seiner Nähe wird von ihm weggedrängt, zuerst langsam, wie die drei Gruppen hier.

Konjugate meldet einmal: „Excitation hatte bei 0.554436311 s zwei Rücksetzungen; die zuerst darunter aufgeführte wurde genommen.“ Ab diesem Zeitpunkt blinkt eine Gruppe von Glühwürmchen zusammen, und die Pulse aller ihrer Mitglieder erreichen jedes andere Glühwürmchen zum selben Zeitpunkt. Konjugate nimmt einen davon, sodass das Blinken einer Gruppe die anderen um $\varepsilon$ anhebt, gleich wie groß sie ist. Die eigenen Simulationen des Papers addierten sie (S. 1654), und es beweist die Synchronisation in beiden Fällen: „es scheint unwahrscheinlich, dass 10 gleichzeitig blinkende Glühwürmchen die 10-fache Wirkung eines einzelnen hätten“ (S. 1655).

Zwei Glühwürmchen, Abschnitt 2 des Papers, aus Konjugate-Läufen desselben Modells mit zwei Knoten:

- Betrachten Sie das Paar direkt nach dem Blinken von A und lesen Sie die Phase $\phi$ von B ab: Der nächste solche Blick ergibt die Rückkehrabbildung $R(\phi)$. Konjugates Werte stimmen mit der Formel des Papers, $R = h(h(\phi))$ mit $h(\phi) = g(\varepsilon + f(1 - \phi))$, bei jeder Phase auf 4e-14 überein.
- Mit $\varepsilon$ = 0,1 hat $R$ einen Fixpunkt, $\phi^*$ = 0,550996, und seine Steigung dort ist 1,151876: größer als 1, also abstoßend, wie Proposition 2.2 des Papers sagt. Ein Millionstel von $\phi^*$ entfernt gestartet, synchronisiert sich das Paar nach 83 Blinkvorgängen von A.
- Mit der Kurvenfamilie 2.15 des Papers, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ anstelle der obigen Gleichung, ist $R$ eine Gerade der Steigung $\lambda^2 = e^{2 b \varepsilon}$ (Gleichung 2.13), und ihr Fixpunkt ist Gleichung 2.17. Für b = 1, 3 und 10 mit $\varepsilon$ von 0,02 bis 0,9 ergeben Konjugates Läufe den Fixpunkt auf 4e-13, Abbildung 4 des Papers, und die Steigung auf 2e-11, wo sie unter 1000 liegt; bei b = 10 und den stärksten Pulsen erreicht die Steigung 7e7, und aus zwei nahen Anfängen gemessen behält sie nur drei Stellen.
- Die Zahl der Blinkvorgänge bis zur Synchronisation, von 0,001 neben dem Fixpunkt aus, mal $\varepsilon b$ bleibt in diesen Läufen zwischen 3,0 und 3,3: Die Zeit bis zur Synchronisation ist umgekehrt proportional zu $\varepsilon b$, Gleichung 2.16 des Papers.

Viele Glühwürmchen: Aus je 20 zufälligen Anfängen für 2, 5, 10, 20 und 30 Glühwürmchen und Pulsstärken von 0,1, 0,2 und 0,3 synchronisiert sich jeder der 300 Konjugate-Läufe. Eine doppelte Pulsstärke halbiert die Zeit ungefähr, und mehr Glühwürmchen brauchen nur wenig länger: Bei 0,1 liegt der Median bei 10,4 Perioden für zehn Glühwürmchen und 11,5 für dreißig.

Abbildung 5 des Papers ist ein Lauf von 100 Oszillatoren mit $S_0$ = 2, $\gamma$ = 1 und $\varepsilon$ = 0,3, nach 9 Perioden synchron. Konjugate-Läufe dieses Aufbaus, 100 Glühwürmchen und 4950 Beziehungen, synchronisieren sich aus zehn zufälligen Anfängen nach 1,28 bis 10,39 Perioden, im Median nach 5,17. Sie kommen auf anderem Weg dorthin: Da jedes Blinken die anderen um 0,3 anhebt, wird jedes Glühwürmchen innerhalb von 0,3 unter seiner Schwelle absorbiert, sodass jeder Lauf am Ende der ersten Periode bei zwei großen Gruppen angekommen ist, 58 und 42 Glühwürmchen beim ersten Anfang. Da das Blinken einer Gruppe einmal zählt, sind zwei Gruppen die beiden Glühwürmchen oben, mit $\varepsilon$ = 0,3, bis eine die andere absorbiert. Der allmähliche Aufbau der Abbildung folgt auch nicht aus ihrer Bildunterschrift: Mit 0,3 für jeden Oszillator und addierten Pulsen würde schon das erste Blinken die etwa dreißig Oszillatoren innerhalb von 0,3 unter der Schwelle absorbieren, und jede Gruppe von vier, die zusammen blinkt, sendet einen Puls von 1,2, genug, um jeden anderen Oszillator zu absorbieren, sodass die hundert innerhalb der ersten Periode zusammen blinken würden. Ihr langsamer Aufbau sieht nach addierten Pulsen von 0,003 je Oszillator aus, 0,3 auf die hundert verteilt. Konjugate kann Pulse, die zum selben Zeitpunkt ankommen, nicht addieren, daher wird die Abbildung selbst hier nicht nachgebildet.

## Vereinfachungen

- Die Glühwürmchen sind identisch, und jedes sieht alle anderen, wie im Paper. Mit verschiedenen Rhythmen oder nur einigen sichtbaren Nachbarn ist Synchronisation nicht garantiert.
- Ein Puls ist augenblicklich: keine Verzögerung zwischen dem Blinken eines Glühwürmchens und der Antwort der anderen, und keine Zeit nach einem Blinken, in der ein Glühwürmchen die anderen ignoriert.
- Das Blinken einer Gruppe zählt einmal: Die Pulse von Glühwürmchen, die zum selben Zeitpunkt blinken, addieren sich nicht (siehe Erwartetes Verhalten).
- Ein von einem Puls absorbiertes Glühwürmchen blinkt zu diesem Zeitpunkt nicht, die Konvention des Papers. Als einfacher Sprung $x_B^{+} = x_B + \varepsilon$ geschrieben, würde ein absorbiertes Glühwürmchen 1 überschreiten und in der nächsten Runde desselben Zeitpunkts blinken, und seine Pulse würden auch das Glühwürmchen erreichen, das gerade geblinkt hat und auf 0 zurückgegangen ist, sodass die beiden diesen Zeitpunkt $\varepsilon$ auseinander verlassen würden. Die zehn Glühwürmchen synchronisieren sich dann nie: Nach 30 Perioden sind es noch drei Gruppen.
- $x$ hat keine Einheit, und die Zeit ist in Sekunden mit einer Periode von $\ln 2$ s, wie in Abbildung 5 des Papers.

## Quellen

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: das Modell und seine Pulskopplung, die Absorption, die Rückkehrabbildung zweier Oszillatoren und ihr Fixpunkt, die lösbare Kurvenfamilie und der Beweis, dass fast jeder Anfang in Synchronisation endet.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, S. 268–278: das Integrate-and-Fire-Modell des Schrittmachers des Herzens, auf dem das Paper aufbaut, Gleichung 1.1.
