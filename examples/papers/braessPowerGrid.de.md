<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Überblick

Acht Maschinen in einem kleinen Stromnetz, vier Generatoren und vier Verbraucher, verbunden durch zehn Leitungen: das Netz, an dem Dirk Witthaut und Marc Timme (2012) das Braess-Paradoxon in einem Stromnetz gezeigt haben. Jede Maschine dreht sich mit den 50 Hz des Netzes, und das Netz funktioniert, solange alle im Gleichtakt bleiben, jede mit ihrer eigenen festen Phase. Kann jede Leitung das 1,03-Fache der Leistung einer Maschine tragen, gelingt das. Baut man neben einer der Leitungen eine zweite, also mehr Kapazität und nichts weggenommen, kann das Netz nicht mehr im Gleichtakt bleiben: Es zerfällt in zwei Hälften, die sich verschieden schnell drehen, auf einem echten Netz ein Stromausfall.

## Modellstruktur

- **Generator 2, 3, 4, 7 und Consumer 1, 5, 6, 8:** ein Knoten je Maschine, nummeriert wie im Paper, jeder mit zwei Zuständen: seiner Phase $\varphi$ in rad, gemessen gegen die 50 Hz des Netzes, und seiner Frequenzabweichung $\omega$ in rad/s, null, solange er im Gleichtakt läuft. Ein Generator speist die Leistung $P$ ins Netz ein, ein Verbraucher entnimmt sie, und jede Maschine ist mit $\alpha$ gedämpft.
- **Zehn Leitungen, zwanzig Beziehungen:** die Leitungen 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 und 6–1, jede als zwei Beziehungen, eine in die Maschine an jedem Ende. Eine Leitung überträgt Leistung mit dem Sinus der Phasendifferenz über ihr, höchstens ihre Kapazität $K$.
- **Gemeinsame Parameter:** jede Konstante an einer Stelle in der Parametertabelle. Die Leitungskapazität und der Ausbau der Leitung 3–4 sind **Live**, sodass sie in der Desktop-App während des Laufs geändert werden können. Der Ausbau folgt einem Zeitplan: 0, das Netz, wie das Paper es beginnt, bis 100 s, danach 1,03, eine zweite Leitung neben der Leitung 3–4. Entfernt man den Zeitplan in der Parametertabelle, bleibt das Netz so, wie das Paper es beginnt.
- **Laufkonfiguration „200 seconds“:** Adaptive (Dormand–Prince) mit einer relativen Toleranz von 1e-8, einem globalen Schritt von 0,01 s und einem Messpunkt alle 0,1 s, 200 s lang. Leistungen und Kapazitäten sind in den Einheiten des Papers, mit $P = 1$. Ein Lauf ohne Änderungen zeigt, wie das Netz in den Gleichtakt findet, nach 100 s ausgebaut wird und zerfällt.

## Gleichungen

### Die Bewegungsgleichungen

Das Modell eines Stromnetzes aus dem Paper (Witthaut und Timme 2012, Gl. 1): Die Phase jeder Maschine $j$ gegen die Referenz des Netzes wird von ihrer Leistung angetrieben, gedämpft und von jeder Leitung zu ihr gezogen,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

mit $P_j = +P$ für einen Generator und $-P$ für einen Verbraucher, $K_{ij} = K$ für jede Leitung und $K_{34} = K + \Delta K$ für die Leitung 3–4. Das Netz läuft im Gleichtakt, wenn jedes $\dot{\varphi}_j = 0$ ist: Jede Leitung überträgt dann eine feste Leistung $K_{ij}\sin(\varphi_i - \varphi_j)$, und an jeder Maschine gleichen sich die Leistungen aus. Eine Leitung trägt höchstens $K_{ij}$, und um jede Masche von Leitungen müssen sich die Phasendifferenzen zu ganzen Umdrehungen addieren, da jede Maschine nur eine Phase hat. In diesem Netz gibt es einen solchen Zustand mit $\Delta K = 0$ nur, wenn

$$K \geq K_c = P$$

(Gl. 2 des Papers). Für einen kleinen Ausbau berechnet das Paper, wie die kritische Kapazität steigt (Gl. 8): mit $K_c = (1 + \delta) P$ und $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### Als Beiträge von Kanten und Quelltermen

- Die eigenen Quellterme jeder Maschine liefern $\dot{\varphi} = \omega$ und $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ für einen Generator und $-P$ für einen Verbraucher.
- Jede Leitung $i$–$j$ liefert $K \sin(\varphi_i - \varphi_j)$ an $\omega_j$ und $K \sin(\varphi_j - \varphi_i)$ an $\omega_i$; die Leitung 3–4 liefert $(K + \Delta K)$ mal den Sinus.

**Parameter**: `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1,03 s⁻² und `upgrade` $\Delta K$ 0 s⁻², laut Zeitplan ab 100 s 1,03 s⁻²: Abbildung 1 des Papers, $K = 1{,}03\,P$ und $\alpha = P$, jede Maschine beginnt bei $\varphi = \omega = 0$.

## Erwartetes Verhalten

Aus der Ruhe rastet das Netz im Gleichtakt ein: Nach 7,9 s liegt jede Frequenzabweichung innerhalb von 0,01 rad/s um null. Sechs Leitungen tragen dann je 1,0, 97 % ihrer Kapazität: von den Generatoren 2 und 7 zum Verbraucher 1 und weiter zum Verbraucher 6, und vom Generator 3 über den Generator 4 zu den Verbrauchern 5 und 8. Die Leitungen 2–3, 7–3, 5–6 und 8–6 tragen nichts. Die fünf Maschinen links, Verbraucher 1 und die Generatoren 2, 3, 4 und 7, erzeugen 3 mehr, als sie verbrauchen, und die Verbraucher 5, 6 und 8 rechts nehmen es über die Leitungen 1–6, 4–5 und 4–8 ab, die zusammen 3,09 tragen können.

Mit einem Ausbau der Leitung 3–4 von 1,03, als wäre daneben eine zweite Leitung gebaut, gibt es keinen Zustand im Gleichtakt mehr: Die kritische Kapazität steigt von $K_c = P$ auf $1{,}045\,P$, über die 1,03 des Netzes. Nimmt der Zeitplan diese Änderung nach 100 s im laufenden Netz vor, beginnen die Maschinen innerhalb von Sekundenbruchteilen zu driften, und die Frequenzabweichungen überschreiten bei 106,6 s 1 rad/s. Das Netz zerfällt in zwei Teile: Die fünf Maschinen links laufen 0,223 rad/s zu schnell, die Verbraucher 5, 6 und 8 laufen 0,371 rad/s zu langsam, und die beiden Hälften verschieben sich alle 10,6 s um eine ganze Umdrehung gegeneinander, mit Abweichungen bis 1,5 rad/s. Setzt man den Lauf mit dem Ausbau wieder auf 0 fort, rastet das Netz wieder ein: Nach 200 s zurückgenommen, liegt jede Abweichung 20,7 s später wieder innerhalb von 0,01 rad/s.

Aus dem Zustand im Gleichtakt des Modells berechnet, ist $K_c$ 1,00045, 1,0042, 1,0144 und 1,0443 für einen Ausbau $\Delta K$ von 0,005, 0,05, 0,2 und 1, gegenüber 1,00045, 1,0043, 1,0166 und 1,0742 nach Gl. 8 des Papers, die nur für einen kleinen Ausbau gilt.

## Vereinfachungen

- Jede Maschine ist gleich: eine Trägheit, eine Dämpfung und eine Leistung. Auch ein Verbraucher ist eine drehende Maschine, etwa ein Motor.
- Nichts regelt das Netz: Kein Generator ändert seine Leistung, wenn die Frequenz fällt, sodass ein Netz außer Takt außer Takt bleibt, bis die Leitung wieder zurückgeändert wird. Der Schutz eines echten Netzes würde stattdessen Leitungen und Maschinen abschalten, und das ist der Stromausfall.
- Die Leitungen verlieren unterwegs nichts, wie im Paper.
- Abbildung 1 des Papers fügt auch an anderer Stelle eine neue Leitung hinzu; dieses Beispiel baut die andere Änderung, die es zeigt: die Leitung 3–4 doppelt so stark.
- Die kritische Kapazität mit dem Ausbau, die Drift und die Geschwindigkeiten der beiden Hälften sind aus den Gleichungen des Papers berechnet, nicht aus ihm zitiert.

## Quellen

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036: das Modell, das Netz, seine Parameter, die kritische Kapazität und ihr Anstieg mit einem Ausbau.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268: das Paradoxon, wie es zuerst gefunden wurde, in einem Straßennetz.
