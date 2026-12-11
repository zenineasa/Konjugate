<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Panoramica

Mille neuroni modello, il cui impulso raggiunge ogni altro neurone con un peso proprio, e un po’ di rumore dal talamo: la rete del modello semplice di neuroni a impulsi di Eugene Izhikevich (2003), la sua figura 3, costruita esattamente come la costruisce il programma stampato nell’articolo. Quattro neuroni su cinque sono eccitatori, da sparo regolare a chattering; gli altri sono inibitori, da sparo rapido a soglia bassa; ognuno estrae a caso i suoi quattro numeri, e ognuna delle 999.000 connessioni il proprio peso, come li estrae il programma dell’articolo. Nulla nel cablaggio è ritmico e nessun neurone fa da pacemaker, eppure la rete scarica a raffiche: quasi tutti i neuroni insieme all’inizio, poi ancora e ancora, circa nove volte al secondo, il ritmo alfa, e in coppie rapide distanti circa da 20 a 35 ms, il ritmo gamma, come fa la corteccia di una persona sveglia. Ogni neurone scarica tra 7 e 8 volte nel secondo coperto dall’esecuzione. Eseguito accanto al programma stesso dell’articolo con gli stessi neuroni, pesi e rumore, il modello dà ogni impulso nello stesso millisecondo e, con le somme fatte nello stesso ordine, ogni potenziale di membrana fino all’ultimo bit.

## Struttura del modello

- **Mille neuroni, un nodo ciascuno:** Neuron 1 fino a Neuron 800 sono eccitatori e Neuron 801 fino a Neuron 1000 inibitori, numerati come nel raster dell’articolo e disposti su una griglia, 40 per riga, gli inibitori nelle righe in alto. Ognuno ha le equazioni dell’articolo con i propri a, b, c e d, e quattro stati: il potenziale di membrana v in mV, la variabile di recupero u, il conteggio dei suoi impulsi n e il suo ingresso sinaptico s, ciò che gli impulsi dell’ultimo millisecondo aggiungono alla sua corrente. Il tempo è in millisecondi, un millisecondo scritto come un secondo.
- **Synapses, un array di relazioni:** una relazione scritta una volta per ogni coppia ordinata di neuroni, 999.000 membri, ognuno con il proprio peso $S_{ij}$, una colonna dei valori dell’array (docs/relationshipArrays.md). Quando il neurone j scarica, l’s del neurone i guadagna $S_{ij}$. La sua scheda mostra la definizione una volta ed elenca i membri, e **Trova un membro** ne trova uno dai suoi due neuroni («17 42»).
- **Thalamus, un nodo con un programma:** ogni millisecondo estrae la corrente di ogni neurone da una distribuzione normale, con una dispersione di 5 per un neurone eccitatorio e di 2 per uno inibitorio, e la mantiene fino al successivo. Il suo programma è in Python, con un flusso casuale con seme, quindi ogni esecuzione, su ogni computer, estrae gli stessi numeri. «Thalamic input to neuron k» somma la corrente al v del neurone.
- **Network e Spike count:** l’unico stato di Network, **All spikes** N, conta ogni impulso di ogni neurone dall’inizio, tramite un secondo piccolo array, Spike count, un membro per neurone. Legge i neuroni e non cambia nulla di loro: serve per il grafico.
- **Parametri condivisi, Live:** **Excitatory input spread** $\sigma_E$ = 5 e **Inhibitory input spread** $\sigma_I$ = 2, il rumore talamico. Nell’app desktop ognuno si può cambiare mentre l’esecuzione procede.
- **Configurazione di esecuzione «One second, as in figure 3»:** Euler, node by node, con un passo globale di 1 ms, il millisecondo dell’articolo, ogni neurone in due sottopassi di 0,5 ms, i mezzi passi dell’articolo, campionata ogni millisecondo, per 1000 ms. L’esecuzione richiede circa due minuti, nell’app desktop come in un browser; il risultato è di circa 110 MB.

## Equazioni

### Ogni neurone

Le equazioni (1) e (2) dell’articolo, il suo reset (3), il suo ingresso talamico $I$ e il suo ingresso sinaptico $s$:

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ vale sul millisecondo e non a metà di esso, quindi questi reset vengono letti una volta al millisecondo, alla fine del secondo sottopasso di un neurone, dove il programma dell’articolo fa il suo lavoro di una volta al millisecondo. Il limite di 100.000 mV non scatta mai al passo dell’articolo, dove i due mezzi passi portano v al massimo a circa 1650 mV; con un passo più fine, $0.04\,v^2$ porterebbe v oltre 30 fino all’infinito entro il millisecondo, e il limite ne fa subito un impulso. u non ha tasso: si muove una volta al millisecondo, di $a\,(b\,v - u)$ a partire dal v raggiunto dai due mezzi passi, come nel programma dell’articolo, e un impulso vi aggiunge d. L’impulso proprio di un neurone gli dà il suo peso $S_{ii}$, perché la S dell’articolo ha una diagonale: un array non ha membri da un nodo a sé stesso, quindi questo è un reset proprio del neurone. Quando un’impostazione e un colpo (kick) dello stesso stato scattano nello stesso istante, il colpo si somma al valore impostato, quindi $u^{+} = u + a\,(b\,v - u) + d$ a un impulso e $s^{+} = 0 + S_{ii}$.

Il programma dell’articolo estrae a caso un $r$ tra 0 e 1 per ogni neurone. Un neurone eccitatorio ha $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ e $d = 8 - 6\,r^2$: $r = 0$ è sparo regolare e $r = 1$ chattering, e $r^2$ rende la maggior parte a sparo regolare. Un neurone inibitorio ha $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ e $d = 2$: da soglia bassa a $r = 0$ a sparo rapido a $r = 1$. Ogni neurone parte da $v = -65$ e $u = b\,v$, come nell’articolo. La scheda di un neurone indica il suo $r$.

### Un impulso che raggiunge ogni neurone

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

per ogni membro di Synapses, dal neurone j al neurone i. I pesi sono la $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$ dell’articolo: tra 0 e 0,5 da un neurone eccitatorio, tra −1 e 0 da uno inibitorio, estratti colonna per colonna dopo gli $r$ dei neuroni, da un unico flusso con seme, a quattro cifre significative. Con Euler, node by node, i reset di una relazione vengono letti alla fine di ogni passo globale, dopo quelli dei neuroni stessi: l’attraversamento confronta v all’inizio del passo con v come l’ha lasciato il secondo sottopasso del neurone, prima del suo reset, quindi vede ogni impulso una volta, e ogni impulso di un millisecondo somma il suo peso all’s di ogni altro neurone dopo che s è tornato a 0. s viene poi mantenuto per il millisecondo successivo, come il programma dell’articolo mantiene la sua corrente I.

## Il programma dell’articolo, riga per riga

Il programma MATLAB dell’articolo fa, ogni millisecondo:

| Il programma dell’articolo | Nel modello |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, la sua corrente mantenuta per il millisecondo |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | i reset di ogni neurone sul millisecondo |
| `I = I+sum(S(:,fired),2);` | Synapses e l’$S_{ii}$ proprio del neurone, in s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` due volte | l’equazione di v, Euler esplicito, due sottopassi di 0,5 ms |
| `u = u+a.*(b.*v-u);` | il reset di u sul millisecondo |

Scritto in JavaScript e alimentato con i neuroni e i pesi del modello e le correnti estratte dal suo Thalamus, il programma dell’articolo dà gli stessi impulsi del modello, gli stessi neuroni negli stessi millisecondi, 7555 prima dell’ultimo millisecondo, e lo stesso potenziale di membrana per ogni neurone in ogni millisecondo, fino all’ultimo bit, non appena la sua somma dell’ingresso sinaptico viene fatta nell’ordine in cui la somma il modello (prima il peso proprio del neurone, poi gli altri nell’ordine dell’array). Sommati nell’ordine proprio del programma, i potenziali differiscono per arrotondamento e gli impulsi restano gli stessi. `tests/engine/spikingNeuronNetwork.mjs` lo verifica con 72 neuroni a ogni build del motore.

## Comportamento atteso

La figura 3 dell’articolo mostra gli impulsi dei mille neuroni su un secondo, e una «dinamica asincrona simile a quella corticale»: ogni neurone scarica in modo irregolare, circa 8 volte al secondo, e le linee verticali scure di scarica sincronizzata vanno e vengono, a circa 10 Hz (alfa) e 40 Hz (gamma). L’esecuzione:

- **La prima raffica.** Ogni neurone parte insieme da −65 mV, quindi il rumore talamico li porta insieme sopra soglia: 948 neuroni scaricano nei primi 60 ms, 237 impulsi nei 5 ms attorno a 35 ms, una banda scura a sinistra del raster, come nella figura.
- **Alfa.** Da lì in poi le raffiche tornano a 149, 292, 385, 501, 719 e 906 ms, distanti da 93 a 218 ms, le più grandi a 149 e 292 ms.
- **Gamma.** Le raffiche arrivano in coppie distanti da 19 a 36 ms: a 149 e 168 ms, 385 e 415 ms, 501 e 534 ms, 719 e 754 ms, e 906 e 942 ms.
- **Lo spettro di potenza** del numero di impulsi in ogni millisecondo, da 100 ms in poi, ha i suoi picchi a 8,9 Hz e 36,7 Hz, 157 e 68 volte il suo livello tra 60 e 200 Hz.
- **Frequenze.** 7567 impulsi, 7,57 al secondo per ogni neurone: 7,66 per gli eccitatori e 7,18 per gli inibitori. I neuroni scaricano da 0 a 17 volte, 7 la mediana; 3 non scaricano mai.

Per vederlo, traccia **All spikes** su Network: ogni raffica è un gradino, il primo il più alto. **Spikes** n di un neurone sale di un gradino a ogni suo impulso. Il potenziale di membrana di qualunque neurone, come la figura dell’articolo disegna quello di Neuron 1, mostra il rumore e ogni salita; si prende un campione ogni millisecondo, dopo i reset, quindi il picco di un impulso a 30 mV non viene mai campionato, mentre la figura disegna ogni impulso fino a 30 mV. Il riepilogo dell’esecuzione dice quante volte i pesi di più impulsi sono stati sommati insieme all’s di un neurone.

**Solo Euler, node by node, è il programma dell’articolo.** I suoi due mezzi passi e i suoi reset una volta al millisecondo sono ciò che dice la configurazione di esecuzione. Un altro metodo muove v e u in altro modo e trova un reset nel proprio istante, e un passo globale diverso da 1 ms cambia i sottopassi: a 0,5 ms i reset scattano ancora una volta al millisecondo, ma ogni sottopasso dura 0,25 ms, e un neurone che supera 100.000 mV scarica subito, dove il programma dell’articolo aspetterebbe il millisecondo. Il passo di Euler del primo ordine è la scelta dell’articolo; gli impulsi che dà sono quelli della rete dell’articolo.

## Semplificazioni

- **Il rumore e i pesi sono quelli dell’articolo, non i suoi numeri.** Le correnti talamiche vengono dal generatore con seme proprio di Konjugate, non dal randn di MATLAB, e gli $r$ dei neuroni e i pesi da un generatore con seme proprio dell’esempio, non dal rand di MATLAB, quindi il raster è la rete dell’articolo, non gli impulsi della figura stessa; solo le sue statistiche si possono confrontare con la figura. Il programma dell’articolo non fissa alcun seme: ogni esecuzione estrae di nuovo i pesi, i parametri dei neuroni e il rumore di ogni millisecondo, quindi nessuno può ricostruire la rete e gli impulsi della figura stessa. Ciò che è esatto è che il modello, con le stesse estrazioni, dà gli impulsi e i potenziali di quel programma fino all’ultimo bit (Comportamento atteso). Il programma dell’articolo, su altre estrazioni della rete, scarica da 7,2 a 7,7 volte al secondo per neurone, con i picchi a 8 e da 32 a 33 Hz.
- **Pesi a quattro cifre significative.** Un milione di pesi a piena precisione renderebbero il file più grande della metà; una differenza dello 0,01 % di un peso è molto al di sotto di tutto ciò che la rete mostra, e il confronto sopra usa gli stessi valori.
- **v per v.** L’equazione è scritta $0.04\,(v \cdot v)$ invece di $0.04\,v^2$: il `v.^2` dell’articolo eleva al quadrato in modo esatto, e Konjugate calcola una potenza con il `pow` del sistema, che può differirne nell’ultimo bit.
- **L’ultimo millisecondo.** Un neurone che arriva a 30 a 1000 ms viene resettato lì; il programma dell’articolo lo troverebbe in un 1001° millisecondo che non esegue. I 12 impulsi in più del modello rispetto al programma sono questi.
- **Niente ritardi, niente plasticità.** Come nell’articolo: le connessioni sono casuali e fisse, e nulla di esse viene appreso.

## Fonti

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: il modello, la rete di 1000 neuroni, il suo programma e la figura 3.
- Il programma dell’articolo, come lo pubblica anche l’autore: [net.m](https://www.izhikevich.org/publications/net.m).
- L’esempio Spiking Neuron Gallery: lo stesso modello, un neurone di ogni tipo dell’articolo, la sua figura 2.
