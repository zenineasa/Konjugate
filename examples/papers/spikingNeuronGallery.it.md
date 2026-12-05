<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Panoramica

Otto neuroni modello uno accanto all’altro, ciascuno con le stesse due equazioni e i propri quattro numeri: il modello semplice di neuroni a impulsi di Eugene Izhikevich (2003), disposto come la galleria della sua figura 2. Stanno a due a due, nell’ordine della figura: neuroni della corteccia a scarica regolare e a raffiche intrinseche, «chattering» e a scarica rapida, un neurone talamo-corticale due volte, poi un risonatore e un neurone a soglia bassa. A 10 ms ciascuno riceve un gradino di corrente, e ciascuno risponde con il proprio schema: impulsi che rallentano, una raffica e poi impulsi singoli, raffiche ancora e ancora, un treno rapido e regolare, una raffica di rimbalzo, un treno di impulsi che un breve impulso di corrente fa partire e che poi continua. Un impulso è un reset: quando il potenziale di membrana raggiunge 30 mV, viene riportato a c e la variabile di recupero sale di d nello stesso istante, entrambi dai valori appena precedenti.

## Struttura del modello

- **Otto neuroni, un nodo ciascuno:** con il nome del loro tipo, nell’ordine della figura. Ognuno ha le equazioni dell’articolo con i propri a, b, c e d, e tre stati: il potenziale di membrana v in mV, la variabile di recupero u e il numero dei suoi impulsi n. Il tempo è in millisecondi, un millisecondo scritto come un secondo.
- **Tre reset su ogni neurone, tutti con una sola condizione:** quando v ≥ 30, v⁺ = c, u⁺ = u + d e n⁺ = n + 1. Ognuno legge i valori appena prima dell’istante, così u sale dal valore che aveva quando v ha raggiunto 30, come dice il «v ← c, u ← u + d» dell’articolo. Il ↯ accanto a ogni nome sulla tela li elenca.
- **La corrente d’ingresso:** ogni neurone parte a riposo sotto la sua **Holding current** $I_0$ e riceve la sua **Input current** $I$ dallo **Step time** $t_{\mathrm{on}}$ = 10 ms in poi. La corrente d’ingresso è **Live** su ogni neurone: nell’app desktop si può cambiare mentre la simulazione procede, un neurone alla volta. Il risonatore ha anche una **Pulse current**, 5 per 5 ms da 122 ms.
- **Integrazione:** ogni neurone è semi-implicito: a ogni passo si muove prima v e poi u dal nuovo v. Con Runge–Kutta 4 questa scelta non si usa.
- **Configurazione di simulazione «As drawn in figure 2»:** Euler, node by node, con un passo di 0,25 ms e un campione a ogni passo, per 220 ms. Ogni reset è applicato alla fine del passo in cui v ha raggiunto 30. È così che la figura è stata disegnata, ed è la configurazione con cui l’esempio si apre.
- **Tempi di impulso esatti:** nella finestra Esegui, scegliete Runge–Kutta 4 come metodo, con un passo globale di 0,1 e un campione ogni 0,1. L’istante in cui v raggiunge 30 viene allora localizzato all’interno di ogni passo, e i tre reset vengono applicati lì.

## Equazioni

### Il modello

Le equazioni (1) e (2) dell’articolo, con il suo reset (3):

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a è la velocità con cui u si recupera, b quanto u segue v sotto soglia, c il potenziale a cui v viene riportato e d il salto di u a ogni impulso. Il potenziale di riposo sotto una corrente costante è la radice minore di $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, con $u = b\,v$: −70 mV per b = 0,2 con I = 0.

### I neuroni

| Neurone | a | b | c | d | $I_0$ | $I$ da 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0,02 | 0,2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0,02 | 0,2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0,02 | 0,2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0,1 | 0,2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | 0,49 | 1,1 |
| Thalamo-cortical, from −87 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | −29,51 | 0 |
| Resonator (RZ) | 0,1 | 0,26 | −65 | 2 | 0 | 0,2 e un impulso di 5 |
| Low-threshold spiking (LTS) | 0,02 | 0,25 | −65 | 2 | 0 | 10 |

I valori di a, b, c e d sono quelli dell’articolo, dalla sua figura 2 e dal suo testo. $I = 10$ è quello della sua didascalia. Ogni neurone parte a riposo sotto $I_0$: v al suo potenziale di riposo e $u = b\,v$.

### Come termini sorgente e reset

- I termini sorgente propri del nodo danno $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, con $I(t) = I_0$ prima di $t_{\mathrm{on}}$ e $I$ da lì in poi (più l’impulso sul risonatore), e $\dot u = a\,(b\,v - u)$. Il numero di impulsi n non ha tasso: cambia solo al suo reset.
- I tre reset condividono la condizione $v \ge 30$, quindi scattano nello stesso istante.

## Comportamento atteso

**As drawn in figure 2.** Ogni neurone dà lo schema che mostra la figura, con lo stesso numero di impulsi nel tempo coperto da ogni riquadro. I tempi qui sotto contano dal gradino a 10 ms. Il neurone a scarica regolare scarica a 4,0, 23,5, 69,5, 115,8 e 161,8 ms, contro 4,0, 23,4, 69,1, 115,1 e 160,7 ms misurati sulla figura; il suo intervallo cresce da 19,5 a 46 ms costanti. Il neurone a raffiche intrinseche emette una raffica di tre impulsi e poi uno ogni 32,25 ms, 8 impulsi come nella figura, ciascuno entro 1,2 ms. Il neurone «chattering» emette raffiche di 7, 4, 4 e 4 impulsi ogni 55,5 ms, come la figura, ogni impulso entro 2,0 ms. Il neurone a scarica rapida emette 22 impulsi in 192 ms, circa ogni 9,25 ms una volta assestato, ciascuno entro 1,4 ms dai 22 della figura. Il neurone talamo-corticale tenuto a −63 mV scarica a 11,8, 46,0, 96,5 e 147,5 ms (13,1, 44,0, 99,7 e 152,6 ms nella figura). Rilasciato da −87 mV, emette una raffica di rimbalzo di 6 impulsi nei primi 53 ms e poi riposa vicino a −64 mV; la figura ne mostra 5. Il risonatore risponde al gradino con oscillazioni che si smorzano, a circa 47 ms l’una dall’altra, e resta a riposo; l’impulso di corrente, 112 ms dopo il gradino, lo fa scaricare a 115,8, 161,5 e 206,5 ms (119,7, 161,1 e 202,9 ms nella figura), e continua a scaricare dopo che l’impulso è finito. Il neurone a soglia bassa emette un treno rapido che rallenta fino a circa un impulso ogni 14,8 ms: 16 impulsi nei 200 ms del riquadro, dove la figura ne ha 17.

**Tempi di impulso esatti.** Le equazioni stesse danno gli stessi schemi, ma non i numeri della figura. Il neurone a scarica regolare scarica a 3,5, 20,6, 65,5, 110,3 e 155,1 ms, con l’intervallo che si assesta a 44,8 ms. Le raffiche del neurone «chattering» hanno 8, 5, 5 e 5 impulsi, ogni 59,3 ms. Il neurone a scarica rapida scarica ogni 7,34 ms, 28 impulsi in 196 ms contro i 22 della figura. Il neurone talamo-corticale emette 5 impulsi da −63 mV e una raffica di rimbalzo di 8 da −87 mV. Ogni impulso ha il picco a 30 mV, come lo disegna la figura; nella simulazione come disegnata, ogni impulso raggiunge il valore che v aveva alla fine del suo passo, tra 35 e 116 mV, prima di essere riportato indietro.

**Quale metodo riproduce la figura.** La figura è l’immagine di un metodo numerico, non della soluzione esatta delle equazioni. Euler, node by node, semi-implicito, a 0,25 ms la riproduce, come sopra. È il metodo del codice MATLAB che l’autore ha pubblicato con il suo articolo del 2004: passi di 0,25 ms, prima si muove v, poi u dal nuovo v, poi il reset. Euler esplicito con lo stesso passo, che muove u dal vecchio v, non la riproduce: le raffiche del neurone «chattering» si spostano fino a 41 ms da quelle della figura e il neurone a scarica rapida emette 3 impulsi di troppo. Neppure Euler semi-implicito a 0,1 ms, la risoluzione temporale indicata dalla didascalia: 2 impulsi di troppo sul neurone «chattering» e 4 su quello a scarica rapida. A 0,5 ms, il passo del programma di rete dell’articolo, Euler semi-implicito perde impulsi su ogni neurone, 9 dei 29 del neurone a scarica rapida.

**Localizzare l’istante.** Runge–Kutta 4 a 0,1 ms, con l’istante di ogni impulso localizzato, dà ogni tempo di impulso entro 0,05 ms da quello di Adattivo (Dormand–Prince) con una tolleranza relativa di 1e-10 sui 220 ms, e ogni conteggio uguale. A 0,05 ms i due coincidono entro 0,005 ms. La localizzazione conta: lo stesso Runge–Kutta 4 a 0,1 ms con ogni reset applicato alla fine del passo in cui v ha raggiunto 30, come lo applica un programma a passo fisso, sposta gli impulsi del neurone a scarica rapida fino a 4,4 ms in 200 ms. A 0,5 ms Runge–Kutta 4 è troppo grossolano per la salita di un impulso, localizzato o no: il neurone «chattering» perde 4 dei suoi 23 impulsi e quello a scarica rapida 8 dei suoi 29.

**Rilievi di stabilità.** I rilievi di stabilità numerica della simulazione segnano ogni neurone: nella salita verso ogni impulso, v cresce più in fretta a ogni passo, che è ciò che il monitoraggio cerca in un modello che diverge. Qui quella divergenza è l’impulso stesso, e il reset la chiude, quindi questi rilievi non indicano alcun errore.

## Semplificazioni

- L’articolo dà la corrente solo come «un gradino di corrente continua I = 10». Il neurone talamo-corticale e il risonatore non reggono quel gradino: un gradino di 10 fa scaricare il neurone talamo-corticale circa ogni 3 ms, e il risonatore non ha uno stato di riposo sopra una corrente di 0,42. Le loro correnti sono scelte qui per dare i livelli che la figura indica e gli schemi che disegna: il neurone talamo-corticale tenuto a −63 mV da 0,49 e portato a 1,1, tenuto a −87 mV da −29,51 e rilasciato a 0, e il risonatore portato a 0,2 con un impulso di 5 per 5 ms. Le tracce di corrente della figura non sono disegnate a una sola scala, quindi non vi si possono leggere questi valori. Con I = 0 il neurone talamo-corticale riposa a −64,4 mV, non ai −63 mV che la figura indica.
- Il neurone talamo-corticale rilasciato da −87 mV emette 6 impulsi nella simulazione come disegnata e 8 esattamente, dove la figura ne mostra 5. Il suo rimbalzo dipende da quanto u si era assestato mentre era tenuto, cosa che l’articolo non dice: qui parte completamente assestato.
- I tempi degli impulsi sono stati misurati sulla figura pubblicata, a 3,5 pixel per millisecondo secondo la sua barra di scala da 40 ms, con una precisione di circa 0,3 ms, e sono contati dal gradino di ogni riquadro, che cade in un punto diverso di ogni riquadro. Qui il gradino di ogni neurone arriva a 10 ms, e le simulazioni coprono 210 ms dopo, un po’ più del riquadro più lungo.
- La rete di 1000 neuroni dell’articolo, in cui l’impulso di un neurone cambia in quell’istante il potenziale dei neuroni a cui è collegato, non fa parte di questo esempio.

## Fonti

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: il modello, il suo reset, i valori di a, b, c e d per ogni tipo di neurone e la figura 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([il suo codice MATLAB](https://www.izhikevich.org/publications/figure1.m)): l’Euler semi-implicito a 0,25 ms con cui l’autore disegna gli schemi di scarica del modello.
