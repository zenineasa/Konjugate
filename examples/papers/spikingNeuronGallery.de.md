<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Überblick

Acht Modellneuronen nebeneinander, jedes mit denselben zwei Gleichungen und seinen eigenen vier Zahlen: Eugene Izhikevichs einfaches Modell spikender Neuronen (2003), angeordnet wie die Galerie seiner Abbildung 2. Sie stehen paarweise in der Reihenfolge der Abbildung: regulär spikende und intrinsisch burstende Neuronen der Hirnrinde, ratternde (chattering) und schnell spikende, ein thalamokortikales Neuron zweimal, dann ein Resonator und ein Neuron mit niedriger Schwelle. Bei 10 ms erhält jedes eine Stromstufe, und jedes antwortet in seinem eigenen Muster: Spikes, die langsamer werden, ein Burst und danach einzelne Spikes, Bursts wieder und wieder, ein schneller gleichmäßiger Zug, ein Rebound-Burst, ein Spike-Zug, den ein kurzer Puls auslöst und der dann weiterläuft. Ein Spike ist ein Reset: Erreicht das Membranpotenzial 30 mV, wird es auf c zurückgesetzt und die Erholungsvariable im selben Augenblick um d erhöht, beides aus den Werten unmittelbar davor.

## Modellstruktur

- **Acht Neuronen, je ein Knoten:** nach ihren Typen benannt, in der Reihenfolge der Abbildung. Jedes hat die Gleichungen des Papers mit seinen eigenen a, b, c und d und drei Zustände: das Membranpotenzial v in mV, die Erholungsvariable u und die Zahl seiner Spikes n. Die Zeit ist in Millisekunden, eine Millisekunde als eine Sekunde geschrieben.
- **Drei Resets an jedem Neuron, alle mit einer Bedingung:** wenn v ≥ 30, v⁺ = c, u⁺ = u + d und n⁺ = n + 1. Jeder liest die Werte unmittelbar vor dem Augenblick, sodass u von dem Wert aus erhöht wird, den es hatte, als v 30 erreichte, wie es das „v ← c, u ← u + d“ des Papers sagt. Das ↯ neben jedem Namen auf der Arbeitsfläche listet sie auf.
- **Der Eingangsstrom:** Jedes Neuron beginnt in Ruhe unter seinem **Holding current** $I_0$ und erhält ab der **Step time** $t_{\mathrm{on}}$ = 10 ms seinen **Input current** $I$. Der Eingangsstrom ist an jedem Neuron **Live**: In der Desktop-App kann er während des Laufs geändert werden, ein Neuron nach dem anderen. Der Resonator hat außerdem einen **Pulse current**, 5 für 5 ms ab 122 ms.
- **Integration:** Jedes Neuron ist semi-implizit: In jedem Schritt bewegt sich zuerst v und dann u aus dem neuen v. Unter Runge–Kutta 4 wird diese Wahl nicht verwendet.
- **Laufkonfiguration „As drawn in figure 2“:** Euler, node by node, mit einem Schritt von 0,25 ms und einem Messpunkt bei jedem Schritt, für 220 ms. Jeder Reset wird am Ende des Schritts angewendet, in dem v 30 erreichte. So wurde die Abbildung gezeichnet, und mit dieser Konfiguration öffnet sich das Beispiel.
- **Exakte Spike-Zeiten:** Wählen Sie im Simulationsdialog Runge–Kutta 4 als Verfahren, mit einem globalen Schritt von 0,1 und einem Messpunkt alle 0,1. Der Augenblick, in dem v 30 erreicht, wird dann innerhalb jedes Schritts lokalisiert, und die drei Resets werden dort angewendet.

## Gleichungen

### Das Modell

Die Gleichungen (1) und (2) des Papers, mit seinem Reset (3):

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a ist die Rate, mit der u sich erholt, b wie stark u unterhalb der Schwelle v folgt, c das Potenzial, auf das v zurückgesetzt wird, und d der Sprung von u bei jedem Spike. Das Ruhepotenzial unter einem konstanten Strom ist die kleinere Wurzel von $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, mit $u = b\,v$: −70 mV für b = 0,2 bei I = 0.

### Die Neuronen

| Neuron | a | b | c | d | $I_0$ | $I$ ab 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0,02 | 0,2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0,02 | 0,2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0,02 | 0,2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0,1 | 0,2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | 0,49 | 1,1 |
| Thalamo-cortical, from −87 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | −29,51 | 0 |
| Resonator (RZ) | 0,1 | 0,26 | −65 | 2 | 0 | 0,2 und ein Puls von 5 |
| Low-threshold spiking (LTS) | 0,02 | 0,25 | −65 | 2 | 0 | 10 |

Die Werte von a, b, c und d sind die des Papers, aus seiner Abbildung 2 und seinem Text. $I = 10$ stammt aus seiner Bildunterschrift. Jedes Neuron beginnt in Ruhe unter $I_0$: v auf seinem Ruhepotenzial und $u = b\,v$.

### Als Quellterme und Resets

- Die eigenen Quellterme des Knotens geben $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, mit $I(t) = I_0$ vor $t_{\mathrm{on}}$ und $I$ danach (beim Resonator zuzüglich des Pulses), und $\dot u = a\,(b\,v - u)$. Die Spike-Zahl n hat keine Rate: Sie ändert sich nur bei ihrem Reset.
- Die drei Resets teilen die Bedingung $v \ge 30$ und feuern daher im selben Augenblick.

## Erwartetes Verhalten

**As drawn in figure 2.** Jedes Neuron zeigt das Muster der Abbildung, mit derselben Zahl von Spikes in der Zeitspanne, die jedes Teilbild abdeckt. Die Zeiten unten zählen ab der Stufe bei 10 ms. Das regulär spikende Neuron feuert bei 4,0, 23,5, 69,5, 115,8 und 161,8 ms, gegenüber 4,0, 23,4, 69,1, 115,1 und 160,7 ms, gemessen an der Abbildung; sein Intervall wächst von 19,5 auf gleichmäßige 46 ms. Das intrinsisch burstende Neuron feuert einen Burst aus drei Spikes und dann alle 32,25 ms einen, 8 Spikes wie in der Abbildung, jeder auf 1,2 ms genau. Das ratternde Neuron feuert Bursts aus 7, 4, 4 und 4 Spikes alle 55,5 ms, wie die Abbildung, jeder Spike auf 2,0 ms genau. Das schnell spikende Neuron feuert 22 Spikes in 192 ms, eingeschwungen etwa alle 9,25 ms, jeder auf 1,4 ms genau zu den 22 der Abbildung. Das thalamokortikale Neuron, bei −63 mV gehalten, feuert bei 11,8, 46,0, 96,5 und 147,5 ms (13,1, 44,0, 99,7 und 152,6 ms in der Abbildung). Von −87 mV losgelassen, feuert es in den ersten 53 ms einen Rebound-Burst aus 6 Spikes und ruht dann nahe −64 mV; die Abbildung zeigt 5. Der Resonator antwortet auf die Stufe mit abklingenden Schwingungen, etwa 47 ms auseinander, und bleibt in Ruhe; der Puls, 112 ms nach der Stufe, lässt ihn bei 115,8, 161,5 und 206,5 ms spiken (119,7, 161,1 und 202,9 ms in der Abbildung), und er spikt weiter, nachdem der Puls vorbei ist. Das Neuron mit niedriger Schwelle feuert einen schnellen Zug, der sich auf etwa einen Spike alle 14,8 ms verlangsamt: 16 Spikes in den 200 ms des Teilbilds, wo die Abbildung 17 hat.

**Exakte Spike-Zeiten.** Die Gleichungen selbst geben dieselben Muster, aber nicht die Zahlen der Abbildung. Das regulär spikende Neuron feuert bei 3,5, 20,6, 65,5, 110,3 und 155,1 ms, sein Intervall pendelt sich bei 44,8 ms ein. Die Bursts des ratternden Neurons haben 8, 5, 5 und 5 Spikes, alle 59,3 ms. Das schnell spikende Neuron feuert alle 7,34 ms, 28 Spikes in 196 ms gegenüber den 22 der Abbildung. Das thalamokortikale Neuron feuert von −63 mV aus 5 Spikes und von −87 mV aus einen Rebound-Burst von 8. Jeder Spike erreicht seine Spitze bei 30 mV, wie die Abbildung ihn zeichnet; im Lauf wie gezeichnet erreicht jeder Spike den Wert, den v am Ende seines Schritts hatte, zwischen 35 und 116 mV, bevor er zurückgesetzt wird.

**Welches Verfahren die Abbildung reproduziert.** Die Abbildung ist das Bild eines numerischen Verfahrens, nicht der exakten Lösung der Gleichungen. Euler, node by node, semi-implizit, mit 0,25 ms reproduziert sie, wie oben. Das ist das Verfahren des MATLAB-Codes, den der Autor mit seinem Paper von 2004 veröffentlichte: Schritte von 0,25 ms, zuerst v bewegt, dann u aus dem neuen v, dann der Reset. Explizites Euler mit demselben Schritt, das u aus dem alten v bewegt, tut es nicht: Die Bursts des ratternden Neurons weichen um bis zu 41 ms von denen der Abbildung ab, und das schnell spikende Neuron feuert 3 Spikes zu viel. Ebenso wenig semi-implizites Euler mit 0,1 ms, der Zeitauflösung, die die Bildunterschrift angibt: 2 Spikes zu viel beim ratternden Neuron und 4 beim schnell spikenden. Mit 0,5 ms, dem Schritt des Netzwerkprogramms des Papers, verliert semi-implizites Euler bei jedem Neuron Spikes, 9 der 29 des schnell spikenden Neurons.

**Den Augenblick lokalisieren.** Runge–Kutta 4 mit 0,1 ms, mit lokalisiertem Augenblick jedes Spikes, gibt jede Spike-Zeit auf 0,05 ms genau zu Adaptiv (Dormand–Prince) mit einer relativen Toleranz von 1e-10 über die 220 ms, und jede Zahl gleich. Mit 0,05 ms stimmen die beiden auf 0,005 ms überein. Die Lokalisierung zählt: Dasselbe Runge–Kutta 4 mit 0,1 ms, bei dem jeder Reset am Ende des Schritts angewendet wird, in dem v 30 erreichte, wie ein Programm mit festem Schritt ihn anwendet, verschiebt die Spikes des schnell spikenden Neurons innerhalb von 200 ms um bis zu 4,4 ms. Mit 0,5 ms ist Runge–Kutta 4 zu grob für den Anstieg eines Spikes, lokalisiert oder nicht: Das ratternde Neuron verliert 4 seiner 23 Spikes und das schnell spikende 8 seiner 29.

**Stabilitätsbefunde.** Die numerischen Stabilitätsbefunde des Laufs markieren jedes Neuron: Auf dem Weg zu jedem Spike wächst v mit jedem Schritt schneller, und genau danach sucht die Überwachung bei einem Modell, das davonläuft. Hier ist dieses Davonlaufen der Spike selbst, und der Reset beendet es; diese Befunde zeigen also keinen Fehler an.

## Vereinfachungen

- Das Paper gibt den Strom nur als „eine Stufe des Gleichstroms I = 10“ an. Das thalamokortikale Neuron und der Resonator vertragen diese Stufe nicht: Eine Stufe von 10 lässt das thalamokortikale Neuron etwa alle 3 ms feuern, und der Resonator hat oberhalb eines Stroms von 0,42 keinen Ruhezustand. Ihre Ströme sind hier so gewählt, dass sie die Niveaus, die die Abbildung beschriftet, und die Muster, die sie zeichnet, ergeben: das thalamokortikale Neuron von 0,49 bei −63 mV gehalten und auf 1,1 gestuft, von −29,51 bei −87 mV gehalten und auf 0 losgelassen, und der Resonator auf 0,2 gestuft mit einem Puls von 5 für 5 ms. Die Stromverläufe der Abbildung sind nicht in einem Maßstab gezeichnet, daher lassen sich diese Werte nicht aus ihnen ablesen. Bei I = 0 ruht das thalamokortikale Neuron bei −64,4 mV, nicht bei den −63 mV, die die Abbildung beschriftet.
- Das von −87 mV losgelassene thalamokortikale Neuron feuert im Lauf wie gezeichnet 6 Spikes und exakt 8, wo die Abbildung 5 zeigt. Sein Rebound hängt davon ab, wie weit sich u während des Haltens eingestellt hatte, was das Paper nicht sagt: Hier beginnt es vollständig eingestellt.
- Die Spike-Zeiten wurden an der veröffentlichten Abbildung gemessen, mit 3,5 Pixeln pro Millisekunde nach ihrem 40-ms-Maßstab, auf etwa 0,3 ms genau, und werden ab der Stufe jedes Teilbilds gezählt, die in jedem Teilbild an einer anderen Stelle liegt. Hier kommt die Stufe jedes Neurons bei 10 ms, und die Läufe decken 210 ms danach ab, etwas mehr als das längste Teilbild.
- Das Netzwerk des Papers aus 1000 Neuronen, in dem der Spike eines Neurons das Potenzial der Neuronen, mit denen es verbunden ist, im selben Augenblick ändert, ist nicht Teil dieses Beispiels.

## Quellen

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: das Modell, sein Reset, die Werte von a, b, c und d für jeden Neuronentyp und Abbildung 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([sein MATLAB-Code](https://www.izhikevich.org/publications/figure1.m)): das semi-implizite Euler mit 0,25 ms, mit dem der Autor die Feuermuster des Modells zeichnet.
