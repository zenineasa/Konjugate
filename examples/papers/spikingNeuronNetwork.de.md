<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Überblick

Tausend Modellneuronen, deren Spikes jedes andere Neuron mit einem eigenen Gewicht erreichen, und ein wenig Rauschen aus dem Thalamus: das Netzwerk aus Eugene Izhikevichs einfachem Modell spikender Neuronen (2003), seine Abbildung 3, genau so aufgebaut, wie das im Paper abgedruckte Programm es aufbaut. Vier von fünf Neuronen sind erregend, von regulär spikend bis ratternd (chattering); die übrigen sind hemmend, von schnell spikend bis mit niedriger Schwelle; jedes zieht seine vier Zahlen zufällig, und jede der 999.000 Verbindungen ihr eigenes Gewicht, wie das Programm des Papers sie zieht. Nichts an der Verschaltung ist rhythmisch, und kein Neuron ist ein Schrittmacher, und doch feuert das Netzwerk in Salven: zu Beginn fast jedes Neuron zugleich, dann wieder und wieder, etwa neunmal pro Sekunde, der Alpha-Rhythmus, und in schnellen Paaren etwa 20 bis 35 ms auseinander, der Gamma-Rhythmus, wie es die Hirnrinde eines wachen Menschen tut. Jedes Neuron feuert in der Sekunde, die der Lauf umfasst, zwischen 7- und 8-mal. Neben dem eigenen Programm des Papers mit denselben Neuronen, Gewichten und demselben Rauschen gerechnet, liefert das Modell jeden Spike in derselben Millisekunde und, wenn die Summen in derselben Reihenfolge gebildet werden, jedes Membranpotenzial bis aufs letzte Bit.

## Modellstruktur

- **Tausend Neuronen, je ein Knoten:** Neuron 1 bis Neuron 800 sind erregend und Neuron 801 bis Neuron 1000 hemmend, nummeriert wie im Rasterbild des Papers und auf einem Gitter angeordnet, 40 pro Reihe, die hemmenden in den oberen Reihen. Jedes hat die Gleichungen des Papers mit eigenem a, b, c und d sowie vier Zustände: das Membranpotenzial v in mV, die Erholungsvariable u, die Zahl seiner Spikes n und seinen synaptischen Eingang s, das, was die Spikes der letzten Millisekunde zu seinem Strom beitragen. Die Zeit ist in Millisekunden angegeben, eine Millisekunde als eine Sekunde geschrieben.
- **Synapses, ein Beziehungs-Array:** eine Beziehung, einmal geschrieben für jedes geordnete Paar von Neuronen, 999.000 Mitglieder, jedes mit seinem eigenen Gewicht $S_{ij}$, einer Spalte der Werte des Arrays (docs/relationshipArrays.md). Feuert Neuron j, erhält das s von Neuron i den Wert $S_{ij}$ dazu. Seine Karte zeigt die Definition einmal und listet die Mitglieder auf, und **Mitglied finden** findet eines über seine beiden Neuronen („17 42“).
- **Thalamus, ein Knoten mit einem Programm:** Jede Millisekunde zieht er den Strom jedes Neurons aus einer Normalverteilung, mit einer Streuung von 5 für ein erregendes und 2 für ein hemmendes Neuron, und hält ihn bis zur nächsten. Sein Programm ist in Python geschrieben, mit einem geseedeten Zufallsstrom, sodass jeder Lauf auf jedem Rechner dieselben Zahlen zieht. „Thalamic input to neuron k“ addiert den Strom zum v des Neurons.
- **Network und Spike count:** Der eine Zustand von Network, **All spikes** N, zählt jeden Spike jedes Neurons seit dem Start, über ein zweites, kleines Array, Spike count, ein Mitglied pro Neuron. Es liest die Neuronen und ändert nichts an ihnen: Es ist zum Plotten da.
- **Gemeinsame Parameter, Live:** **Excitatory input spread** $\sigma_E$ = 5 und **Inhibitory input spread** $\sigma_I$ = 2, das thalamische Rauschen. In der Desktop-App lässt sich jeder während des Laufs ändern.
- **Laufkonfiguration „One second, as in figure 3“:** Euler, node by node, mit einem globalen Schritt von 1 ms, der Millisekunde des Papers, jedes Neuron in zwei Teilschritten von 0,5 ms, den halben Schritten des Papers, jede Millisekunde abgetastet, über 1000 ms. Der Lauf dauert etwa zwei Minuten, in der Desktop-App wie im Browser; das Ergebnis ist etwa 110 MB groß.

## Gleichungen

### Jedes Neuron

Die Gleichungen (1) und (2) des Papers, sein Reset (3), sein thalamischer Eingang $I$ und sein synaptischer Eingang $s$:

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ gilt auf der Millisekunde und nicht in ihrer Mitte, sodass diese Resets einmal pro Millisekunde gelesen werden, am Ende des zweiten Teilschritts eines Neurons, dort, wo das Programm des Papers seine Arbeit einmal pro Millisekunde verrichtet. Die Grenze von 100.000 mV greift beim Schritt des Papers nie, bei dem die zwei halben Schritte v auf höchstens etwa 1650 mV bringen; bei einem feineren Schritt würde $0.04\,v^2$ v innerhalb der Millisekunde über 30 hinaus bis ins Unendliche tragen, und die Grenze macht daraus sofort einen Spike. u hat keine Rate: Es bewegt sich einmal pro Millisekunde, um $a\,(b\,v - u)$ aus dem v, das die zwei halben Schritte erreicht haben, wie im Programm des Papers, und ein Spike addiert d dazu. Der eigene Spike eines Neurons gibt ihm sein eigenes Gewicht $S_{ii}$, denn das S des Papers hat eine Diagonale: Ein Array hat kein Mitglied von einem Knoten zu sich selbst, also ist dies ein eigener Reset des Neurons. Feuern ein Setzen und ein Stoß (kick) desselben Zustands im selben Augenblick, wird der Stoß zum gesetzten Wert addiert, also $u^{+} = u + a\,(b\,v - u) + d$ bei einem Spike und $s^{+} = 0 + S_{ii}$.

Das Programm des Papers zieht für jedes Neuron ein zufälliges $r$ zwischen 0 und 1. Ein erregendes Neuron hat $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ und $d = 8 - 6\,r^2$: $r = 0$ ist regulär spikend und $r = 1$ ratternd, und $r^2$ macht die meisten regulär spikend. Ein hemmendes Neuron hat $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ und $d = 2$: von niedriger Schwelle bei $r = 0$ bis schnell spikend bei $r = 1$. Jedes Neuron beginnt bei $v = -65$ und $u = b\,v$, wie im Paper. Die Karte eines Neurons nennt sein $r$.

### Ein Spike erreicht jedes Neuron

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

für jedes Mitglied von Synapses, von Neuron j zu Neuron i. Die Gewichte sind das $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$ des Papers: zwischen 0 und 0,5 von einem erregenden Neuron, zwischen −1 und 0 von einem hemmenden, Spalte für Spalte nach den $r$ der Neuronen aus einem geseedeten Strom gezogen, auf vier signifikante Stellen. Unter Euler, node by node, werden die Resets einer Beziehung am Ende jedes globalen Schritts gelesen, nach denen der Neuronen selbst: Das Kreuzen vergleicht v zu Beginn des Schritts mit v, wie der zweite Teilschritt des Neurons es hinterlassen hat, vor seinem eigenen Reset, sieht also jeden Spike einmal, und jeder Spike einer Millisekunde addiert sein Gewicht zum s jedes anderen Neurons, nachdem s auf 0 zurückgesetzt wurde. s wird dann durch die nächste Millisekunde gehalten, wie das Programm des Papers seinen Strom I hält.

## Das Programm des Papers, Zeile für Zeile

Das MATLAB-Programm des Papers tut jede Millisekunde Folgendes:

| Das Programm des Papers | Im Modell |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, sein Strom für die Millisekunde gehalten |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | die Resets jedes Neurons auf der Millisekunde |
| `I = I+sum(S(:,fired),2);` | Synapses und das eigene $S_{ii}$ des Neurons, in s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` zweimal | die Gleichung von v, explizites Euler, zwei Teilschritte von 0,5 ms |
| `u = u+a.*(b.*v-u);` | der Reset von u auf der Millisekunde |

In JavaScript ausgeschrieben und mit den Neuronen und Gewichten des Modells sowie den Strömen, die sein Thalamus gezogen hat, gefüttert, liefert das Programm des Papers dieselben Spikes wie das Modell, dieselben Neuronen in denselben Millisekunden, 7555 davon vor der letzten Millisekunde, und dasselbe Membranpotenzial für jedes Neuron in jeder Millisekunde, bis aufs letzte Bit, sobald seine Summe des synaptischen Eingangs in der Reihenfolge gebildet wird, in der das Modell sie addiert (zuerst das eigene Gewicht des Neurons, dann die anderen in der Reihenfolge des Arrays). In der eigenen Reihenfolge des Programms summiert, unterscheiden sich die Potenziale um Rundungen, und die Spikes bleiben dieselben. `tests/engine/spikingNeuronNetwork.mjs` prüft dies bei 72 Neuronen in jedem Engine-Build.

## Erwartetes Verhalten

Die Abbildung 3 des Papers zeigt die Spikes der tausend Neuronen über eine Sekunde und „kortexähnliche asynchrone Dynamik“: Jedes Neuron feuert unregelmäßig, etwa 8-mal pro Sekunde, und die dunklen senkrechten Linien synchronen Feuerns kommen und gehen, bei etwa 10 Hz (Alpha) und 40 Hz (Gamma). Der Lauf:

- **Die erste Salve.** Jedes Neuron beginnt zugleich bei −65 mV, sodass das thalamische Rauschen sie gemeinsam über die Schwelle bringt: 948 Neuronen feuern in den ersten 60 ms, 237 Spikes in den 5 ms um 35 ms, ein dunkles Band am linken Rand des Rasterbilds, wie in der Abbildung.
- **Alpha.** Danach kehren Salven bei 149, 292, 385, 501, 719 und 906 ms wieder, 93 bis 218 ms auseinander, die größten bei 149 und 292 ms.
- **Gamma.** Salven kommen in Paaren 19 bis 36 ms auseinander: bei 149 und 168 ms, 385 und 415 ms, 501 und 534 ms, 719 und 754 ms sowie 906 und 942 ms.
- **Das Leistungsspektrum** der Zahl der Spikes in jeder Millisekunde, ab 100 ms, hat seine Spitzen bei 8,9 Hz und 36,7 Hz, 157- und 68-mal so hoch wie sein Niveau zwischen 60 und 200 Hz.
- **Raten.** 7567 Spikes, 7,57 pro Sekunde für jedes Neuron: 7,66 für die erregenden und 7,18 für die hemmenden. Die Neuronen feuern 0- bis 17-mal, im Median 7-mal; 3 feuern nie.

Um es zu sehen, plotte **All spikes** auf Network: Jede Salve ist eine Stufe, die erste die höchste. **Spikes** n eines Neurons steigt bei jedem seiner Spikes um eine Stufe. Das Membranpotenzial eines beliebigen Neurons, so wie die Abbildung des Papers das von Neuron 1 zeichnet, zeigt das Rauschen und jeden Aufstrich; abgetastet wird jede Millisekunde, nach den Resets, sodass die Spitze eines Spikes bei 30 mV nie erfasst wird, während die Abbildung jeden Spike bis 30 mV zeichnet. Die Zusammenfassung des Laufs sagt, wie oft die Gewichte mehrerer Spikes auf einmal zum s eines Neurons addiert wurden.

**Nur Euler, node by node, ist das Programm des Papers.** Seine zwei halben Schritte und seine Resets einmal pro Millisekunde sind das, was die Laufkonfiguration angibt. Ein anderes Verfahren bewegt v und u anders und findet einen Reset in seinem eigenen Augenblick, und ein anderer globaler Schritt als 1 ms ändert die Teilschritte: Bei 0,5 ms feuern die Resets weiterhin einmal pro Millisekunde, aber jeder Teilschritt ist 0,25 ms lang, und ein Neuron, das über 100.000 mV hinausläuft, feuert sofort, wo das Programm des Papers auf die Millisekunde warten würde. Der Euler-Schritt erster Ordnung ist die Wahl des Papers; die Spikes, die er liefert, sind die des Netzwerks des Papers.

## Vereinfachungen

- **Rauschen und Gewichte sind die des Papers, nicht seine Zahlen.** Die thalamischen Ströme stammen aus Konjugates eigenem geseedeten Generator, nicht aus MATLABs randn, und die $r$ der Neuronen sowie die Gewichte aus einem geseedeten Generator des Beispiels, nicht aus MATLABs rand, sodass das Rasterbild das Netzwerk des Papers zeigt, nicht die Spikes der Abbildung selbst; nur seine Statistik lässt sich mit der Abbildung vergleichen. Das Programm des Papers setzt selbst keinen Seed: Jeder Lauf zieht die Gewichte, die Parameter der Neuronen und das Rauschen jeder Millisekunde neu, sodass niemand das Netzwerk und die Spikes der Abbildung selbst nachbauen kann. Exakt ist, dass das Modell bei denselben Ziehungen die Spikes und Potenziale dieses Programms bis aufs letzte Bit liefert (Erwartetes Verhalten). Das Programm des Papers feuert bei anderen Ziehungen des Netzwerks 7,2- bis 7,7-mal pro Sekunde und Neuron, mit Spitzen bei 8 und 32 bis 33 Hz.
- **Gewichte auf vier signifikante Stellen.** Eine Million Gewichte in voller Genauigkeit würden die Datei um die Hälfte größer machen; ein Unterschied von 0,01 % eines Gewichts liegt weit unter allem, was das Netzwerk zeigt, und der Vergleich oben nutzt dieselben Werte.
- **v mal v.** Die Gleichung ist als $0.04\,(v \cdot v)$ statt $0.04\,v^2$ geschrieben: `v.^2` im Paper quadriert exakt, und Konjugate rechnet eine Potenz mit dem `pow` des Systems, das davon im letzten Bit abweichen kann.
- **Die letzte Millisekunde.** Ein Neuron, das bei 1000 ms 30 erreicht, wird dort zurückgesetzt; das Programm des Papers fände es in einer 1001. Millisekunde, die es nicht rechnet. Die 12 Spikes, die das Modell mehr hat als das Programm, sind diese.
- **Keine Verzögerungen, keine Plastizität.** Wie im Paper: Die Verbindungen sind zufällig und fest, und nichts an ihnen wird gelernt.

## Quellen

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: das Modell, das Netzwerk aus 1000 Neuronen, sein Programm und Abbildung 3.
- Das Programm des Papers, wie der Autor es auch veröffentlicht: [net.m](https://www.izhikevich.org/publications/net.m).
- Das Beispiel Spiking Neuron Gallery: dasselbe Modell, ein Neuron jedes Typs des Papers, seine Abbildung 2.
