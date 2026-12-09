<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Überblick

Zehn Glühwürmchen, jedes blinkt in seinem eigenen Rhythmus, und keines führt die anderen: Sobald eines blinkt, wird jedes andere einen Schritt näher ans Blinken gezogen, und eines, das ganz bis zu seiner Schwelle gezogen wird, schließt sich dem an, das geblinkt hat, und blinkt von da an mit ihm. Renato Mirollo und Steven Strogatz (1990) bewiesen, dass solche Oszillatoren, identisch und jeder mit allen anderen gekoppelt, aus fast jedem möglichen Anfang im Gleichtakt blinken, wie es die Glühwürmchen Südostasiens tun und die Schrittmacherzellen des Herzens. Der Lauf startet die zehn an verstreuten Punkten ihres Zyklus; Gruppen bilden sich, verschmelzen, und ab 1,71 s, zweieinhalb Perioden später, blinken alle zehn zusammen.

## Modellstruktur

- **Zehn Glühwürmchen, je ein Knoten:** Jedes hat einen Zustand, seine Erregung $x$, die nach Gleichung 1.1 des Papers, Peskins Modell einer Schrittmacherzelle, auf eine Schwelle von 1 zusteigt. Ihre Startwerte wurden zufällig zwischen 0 und 1 gezogen und geordnet, von 0,114032 für Firefly 1 bis 0,875288 für Firefly 10, wie in der Simulation des Papers.
- **Sein Blinken, eine eigene Rücksetzung:** Wenn $x$ 1 oder mehr ist, $x^{+} = 0$. Das ↯ neben jedem Namen auf der Arbeitsfläche führt sie auf.
- **Pulse, eine Beziehung zwischen jedem Paar:** 45 Beziehungen mit je zwei Rücksetzungen, eine für jedes Ende. Wenn das $x$ eines der beiden Glühwürmchen durch 1 steigt, springt das $x$ des anderen um $\varepsilon$ nach oben, es sei denn, es blinkt im selben Zeitpunkt auch. Die Pulse von Glühwürmchen, die zusammen blinken, addieren sich. Eines, das ein Puls auf 1 oder darüber bringt, wird absorbiert: Seine eigene Rücksetzung bringt es mit denen, die geblinkt haben, auf 0, und es sendet keinen Puls, da es auf 1 gesprungen und nicht durch 1 gestiegen ist. Jede liest die Werte direkt vor dem Zeitpunkt. Auf der Arbeitsfläche zeichnen die Beziehungen den vollständigen Graphen, jede Beschriftung mit ↯ markiert.
- **Gemeinsame Parameter:** **Drive** $S_0$ = 2 und **Leak** $\gamma$ = 1, die Werte aus Abbildung 5 des Papers, von jedem Glühwürmchen genutzt, und **Pulse strength** $\varepsilon$ = 0,1, von jeder Beziehung genutzt. Die Pulsstärke ist **Live**: In der Desktop-App lässt sie sich während des Laufs ändern, zwischen 0 und 1.
- **Laufkonfiguration „Fifteen periods“:** Adaptive mit einer relativen Toleranz von 1e-10, einem globalen Schritt von 0,01 s und einem Messpunkt bei jedem, für 10,4 s, fünfzehn Eigenperioden eines Glühwürmchens. Jedes Blinken wird innerhalb seines Schritts lokalisiert, und seine Rücksetzungen werden zu diesem Zeitpunkt angewendet.

## Gleichungen

### Zwischen dem Blinken

Die Erregung jedes Glühwürmchens steigt, wie sich ein Kondensator über einen Leckwiderstand auflädt:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Von 0 aus folgt sie $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, steigt zuerst schnell und dann langsamer: wachsend und konkav, das Einzige, was der Beweis des Papers von ihr verlangt. Sie erreicht 1 nach $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, hier $\ln 2$ = 0,6931 s, die Periode eines Glühwürmchens allein. Das Paper schreibt dieselbe Kurve über der Phase $\phi = t/T$ als $x = f(\phi)$.

### Ein Blinken

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

die erste die eigene Rücksetzung eines Glühwürmchens, die zweite die jeder Beziehung, einmal für jede Richtung geschrieben. $x_A \nearrow 1$ liest sich „$x_A$ steigt durch 1“: Es ist in dem Zeitpunkt wahr, in dem der Verlauf $x_A$ durch 1 nach oben trägt, und nie, wenn eine Rücksetzung es dorthin springen lässt. Jeder Puls addiert $\varepsilon$ (seine Rücksetzung steht auf **addiert**, und die Karte eines Glühwürmchens fasst die neun zu einem Chip zusammen, „+ε aus 9 Beziehungen“), sodass eine Gruppe von $k$ Glühwürmchen, die zusammen blinken, jedes andere um $k\varepsilon$ anhebt, wie es die Simulationen des Artikels taten (S. 1654). Die Bedingung $x_B < 1$, direkt vor dem Zeitpunkt gelesen, lässt ein Glühwürmchen aus, das im selben Zeitpunkt blinkt: Es geht mit den anderen auf 0 und wird von ihren Pulsen nicht angehoben, sodass eine Gruppe, die zusammen blinkt, zusammenbleibt. Zusammen sind sie die Regel 1.2 des Artikels, $x_j^{+} = \min(1, x_j + \varepsilon)$, mit ihrer Absorption: Ein bis zur Schwelle gebrachtes Glühwürmchen „was not allowed to fire until the next time it reached threshold“ (S. 1654), und von da an „act as one“ (S. 1653). Ein Glühwürmchen, das die Pulse auf 1 oder darüber bringen, hat danach $x \ge 1$, sodass seine eigene Rücksetzung es in der nächsten Runde desselben Zeitpunkts auf 0 bringt, mit der Gruppe; es ist auf 1 gesprungen, also senden seine Pulse nichts. Es hat dann den Zustand der Gruppe, bitgenau, und blinkt mit ihr in jedem Zeitpunkt danach.

**Zustand**: $x$ (`x`), Erregung, von 0 bis 1.

**Parameter**: $S_0$ (`drive`), $\gamma$ (`leak`) und $\varepsilon$ (`epsilon`), alle drei gemeinsam.

## Erwartetes Verhalten

Die Erregung jedes Glühwürmchens, auf dem Ergebnisse-Tab seiner Karte, ist ein Sägezahn, und die Glühwürmchen verschmelzen zu Gruppen: Aus zehn Gruppen werden neun bei 0,118 s, acht bei 0,143 s, sieben bei 0,210 s und fünf bei 0,256 s, wo ein Blinken zwei auf einmal absorbiert. Von da an hebt das Blinken jeder Gruppe die anderen um $\varepsilon$ für jedes ihrer Mitglieder an, sodass die größeren Gruppen den Rest schnell heranziehen: Aus fünf werden vier bei 0,554 s, drei bei 0,616 s, zwei bei 1,066 s, und bei 1,705 s, 2,46 Perioden nach Beginn, absorbiert ein Blinken die letzte Gruppe, und alle zehn blinken für den Rest des Laufs zusammen.

Gleichmäßig über den Zyklus verteilte Gruppen sind der abstoßende Zustand des Papers: Für schwache Pulse liegen die Oszillatoren an seinem Fixpunkt in der Phase gleichmäßig verteilt (S. 1658), und ein Anfang in seiner Nähe wird von ihm weggedrängt, zuerst langsam.

Konjugate sagt in der Zusammenfassung des Laufs: „2 Stöße auf einmal zu Firefly 1 · Excitation bei 0,554436 s addiert; insgesamt wurden 23 Mal Stöße zusammen addiert.“ Ab dann erreichen die Pulse der Mitglieder einer Gruppe jedes andere Glühwürmchen im selben Zeitpunkt und werden addiert, wie die Simulationen des Artikels selbst sie addierten (S. 1654).

Zwei Glühwürmchen, Abschnitt 2 des Papers, aus Konjugate-Läufen desselben Modells mit zwei Knoten:

- Betrachten Sie das Paar direkt nach dem Blinken von A und lesen Sie die Phase $\phi$ von B ab: Der nächste solche Blick ergibt die Rückkehrabbildung $R(\phi)$. Konjugates Werte stimmen mit der Formel des Papers, $R = h(h(\phi))$ mit $h(\phi) = g(\varepsilon + f(1 - \phi))$, bei jeder Phase auf 4e-14 überein.
- Mit $\varepsilon$ = 0,1 hat $R$ einen Fixpunkt, $\phi^*$ = 0,550996, und seine Steigung dort ist 1,151876: größer als 1, also abstoßend, wie Proposition 2.2 des Papers sagt. Ein Millionstel von $\phi^*$ entfernt gestartet, synchronisiert sich das Paar nach 92 Blinkvorgängen von A.
- Mit der Kurvenfamilie 2.15 des Papers, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ anstelle der obigen Gleichung, ist $R$ eine Gerade der Steigung $\lambda^2 = e^{2 b \varepsilon}$ (Gleichung 2.13), und ihr Fixpunkt ist Gleichung 2.17. Für b = 1, 3 und 10 mit $\varepsilon$ von 0,02 bis 0,9 ergeben Konjugates Läufe den Fixpunkt auf 4e-13, Abbildung 4 des Papers, und die Steigung auf 2e-11, wo sie unter 1000 liegt; bei b = 10 und den stärksten Pulsen erreicht die Steigung 7e7, und aus zwei nahen Anfängen gemessen behält sie nur drei Stellen.
- Die Zahl der Blinkvorgänge bis zur Synchronisation, von 0,001 neben dem Fixpunkt aus, mal $\varepsilon b$ bleibt in diesen Läufen zwischen 3,0 und 3,3: Die Zeit bis zur Synchronisation ist umgekehrt proportional zu $\varepsilon b$, Gleichung 2.16 des Papers.

Viele Glühwürmchen: Aus je 20 zufälligen Anfängen für 2, 5, 10, 20 und 30 Glühwürmchen und Pulsstärken von 0,1, 0,2 und 0,3 synchronisiert sich jeder der 300 Konjugate-Läufe. Stärkere Pulse synchronisieren sie früher, und da sich die Pulse einer Gruppe addieren, tun es auch mehr Glühwürmchen: Bei 0,1 liegt der Median bei 6,75 Perioden für zwei Glühwürmchen, 2,08 für zehn und 0,97 für dreißig.

Abbildung 5 des Artikels ist ein Lauf von 100 Oszillatoren mit $S_0$ = 2, $\gamma$ = 1 und $\varepsilon$ = 0,3, „synchronised by 9 periods“. Konjugate-Läufe dieses Aufbaus, 100 Glühwürmchen und 4950 Beziehungen, mit Pulsen, die sich addieren: Mit $\varepsilon$ = 0,3 für jedes Glühwürmchen, wie die Bildunterschrift lautet, synchronisieren sich alle zehn zufälligen Anfänge innerhalb der ersten Periode, nach zwischen 0,12 und 0,17 einer Periode, da das erste Blinken jedes Glühwürmchen innerhalb von 0,3 unter der Schwelle absorbiert und eine Gruppe von vier bereits 1,2 sendet, genug, um alle übrigen zu absorbieren. Mit 0,003 für jedes, also 0,3 geteilt unter den hundert, bauen sie sich auf, wie es die Abbildung zeigt, Gruppen verschmelzen über mehrere Perioden: Nach der ersten Periode sind 60 bis 72 Gruppen übrig und nach der dritten 30 bis 42, und neun der zehn zufälligen Anfänge synchronisieren sich nach 9,3 bis 11,5 Perioden, der zehnte nach 19,7; der Median liegt bei 10,4 Perioden, gegenüber den 9 der Abbildung.

## Vereinfachungen

- Die Glühwürmchen sind identisch, und jedes sieht alle anderen, wie im Paper. Mit verschiedenen Rhythmen oder nur einigen sichtbaren Nachbarn ist Synchronisation nicht garantiert.
- Ein Puls ist augenblicklich: keine Verzögerung zwischen dem Blinken eines Glühwürmchens und der Antwort der anderen, und keine Zeit nach einem Blinken, in der ein Glühwürmchen die anderen ignoriert.
- Ein von einem Puls absorbiertes Glühwürmchen blinkt in diesem Zeitpunkt nicht, die Konvention des Artikels. Mit einer Schwelle, $x_A > 1$, statt des Durchgangs $x_A \nearrow 1$ geschrieben, würde ein absorbiertes Glühwürmchen in der nächsten Runde desselben Zeitpunkts pulsen und die Gruppe stoßen, die gerade geblinkt hat und auf 0 zurückgegangen ist, und die beiden würden diesen Zeitpunkt getrennt verlassen. Ohne die Bedingung $x_B < 1$ würden die Mitglieder einer zusammen blinkenden Gruppe einander direkt nach dem Gang auf 0 anheben, während ein von ihnen absorbiertes Glühwürmchen bei 0 bleibt, sodass es bei jedem Blinken erneut absorbiert würde und nie zu ihnen stieße. Die zehn Glühwürmchen synchronisieren sich dann nicht: Mit Schwellen geschrieben sind sie nach 30 Perioden noch sechs Gruppen, ohne die Bedingung nach 15 noch zwei.
- $x$ hat keine Einheit, und die Zeit ist in Sekunden mit einer Periode von $\ln 2$ s, wie in Abbildung 5 des Papers.

## Quellen

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: das Modell und seine Pulskopplung, die Absorption, die Rückkehrabbildung zweier Oszillatoren und ihr Fixpunkt, die lösbare Kurvenfamilie und der Beweis, dass fast jeder Anfang in Synchronisation endet.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, S. 268–278: das Integrate-and-Fire-Modell des Schrittmachers des Herzens, auf dem das Paper aufbaut, Gleichung 1.1.
