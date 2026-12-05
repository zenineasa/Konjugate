<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Panoramica

Dieci lucciole, ognuna lampeggia con un ritmo suo, e nessuna a guidarle: ogni volta che una lampeggia, ogni altra viene avvicinata di un passo al lampeggio, e quella spinta fino alla soglia si unisce a quella che ha lampeggiato e lampeggia con lei da quel momento. Renato Mirollo e Steven Strogatz (1990) dimostrarono che tali oscillatori, identici e ciascuno accoppiato a tutti gli altri, finiscono per lampeggiare all’unisono da quasi ogni possibile partenza, come fanno le lucciole del sud-est asiatico e le cellule pacemaker del cuore. La simulazione fa partire le dieci in punti sparsi del loro ciclo; si formano gruppi, si fondono e, da 6,24 s, nove periodi dopo, tutte e dieci lampeggiano insieme.

## Struttura del modello

- **Dieci lucciole, un nodo ciascuna:** ognuna ha uno stato, la sua eccitazione $x$, che sale verso una soglia di 1 secondo l’equazione 1.1 dell’articolo, il modello di Peskin di una cellula pacemaker. I valori iniziali sono stati estratti a caso tra 0 e 1 e ordinati, da 0,114032 per Firefly 1 a 0,875288 per Firefly 10, come nella simulazione dell’articolo.
- **Il suo lampeggio, un reset proprio:** quando $x$ supera 1, $x^{+} = 0$. Il ↯ accanto a ogni nome sulla tela lo elenca.
- **Impulsi, una relazione tra ogni coppia:** 45 relazioni, ciascuna con due reset, uno per estremità. Quando una delle due lucciole lampeggia, la $x$ dell’altra salta in su di $\varepsilon$ oppure, se questo la portasse a 1 o oltre, viene assorbita: va a 0 insieme a quella che ha lampeggiato. Ciascuno legge i valori subito prima dell’istante. Sulla tela le relazioni disegnano il grafo completo, ogni etichetta segnata con ↯.
- **Parametri condivisi:** **Drive** $S_0$ = 2 e **Leak** $\gamma$ = 1, i valori della figura 5 dell’articolo, usati da ogni lucciola, e **Pulse strength** $\varepsilon$ = 0,1, usato da ogni relazione. L’intensità dell’impulso è **Live**: nell’app desktop si può cambiare durante la simulazione, tra 0 e 1.
- **Configurazione di simulazione «Fifteen periods»:** Adaptive con una tolleranza relativa di 1e-10, un passo globale di 0,01 s e un campione a ogni passo, per 10,4 s, quindici periodi propri di una lucciola. Ogni lampeggio viene localizzato all’interno del suo passo e i suoi reset vengono applicati in quell’istante.

## Equazioni

### Tra un lampeggio e l’altro

L’eccitazione di ogni lucciola sale come si carica un condensatore attraverso una perdita:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Da 0 segue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, salendo in fretta all’inizio e poi più lentamente: crescente e concava, l’unica cosa che la dimostrazione dell’articolo le chiede. Raggiunge 1 dopo $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, qui $\ln 2$ = 0,6931 s, il periodo di una lucciola da sola. L’articolo scrive la stessa curva in funzione della fase $\phi = t/T$ come $x = f(\phi)$.

### Un lampeggio

$$\text{when } x > 1: \qquad x^{+} = 0$$

$$\text{when } x_A > 1: \qquad x_B^{+} = \begin{cases} x_B + \varepsilon & x_B + \varepsilon < 1 \\ 0 & \text{otherwise} \end{cases}$$

il primo è il reset proprio di una lucciola, il secondo quello di ogni relazione, scritto una volta per ciascun verso. Sono la regola 1.2 dell’articolo, $x_j^{+} = \min(1, x_j + \varepsilon)$, con il suo assorbimento: una lucciola portata alla soglia «non poteva scattare fino alla volta successiva in cui raggiungeva la soglia» (p. 1654), e da quel momento le due «agiscono come una» (p. 1653). Konjugate la porta a 0 nello stesso istante di quella che ha lampeggiato, così le due hanno lo stesso stato, fino al bit, e lampeggiano insieme a ogni istante successivo. Ogni membro destro legge i valori subito prima dell’istante, come fanno i reset di Konjugate.

**Stato**: $x$ (`x`), eccitazione, da 0 a 1.

**Parametri**: $S_0$ (`drive`), $\gamma$ (`leak`) e $\varepsilon$ (`epsilon`), tutti e tre condivisi.

## Comportamento atteso

L’eccitazione di ogni lucciola, nella scheda dei risultati della sua card, è un dente di sega, e le lucciole si fondono in gruppi: dieci gruppi diventano nove a 0,118 s, otto a 0,143 s, sette a 0,210 s e cinque a 0,256 s, dove un lampeggio ne assorbe due in una volta. Cinque diventano quattro a 0,554 s e tre a 1,204 s: Firefly 1 da sola, Firefly da 2 a 6 e Firefly da 7 a 10, all’inizio a circa un terzo di periodo l’una dall’altra. Mantengono le distanze per sei periodi, ma la spaziatura diventa meno regolare da un ciclo all’altro, con Firefly 1 che si avvicina al gruppo davanti a lei, finché un lampeggio di Firefly da 2 a 6 la assorbe a 5,603 s. A 6,2354 s, 8,996 periodi dopo l’inizio e dopo 103 lampeggi, un lampeggio di Firefly da 7 a 10 assorbe le altre sei, e tutte e dieci lampeggiano insieme per il resto della simulazione.

Gruppi distribuiti uniformemente sul ciclo sono lo stato repulsivo dell’articolo: per impulsi deboli il suo punto fisso ha gli oscillatori equispaziati in fase (p. 1658), e una partenza vicina ne viene allontanata, lentamente all’inizio, come i tre gruppi qui.

Konjugate segnala una volta: «Excitation ha avuto due reset a 0.554436311 s; è stato preso il primo dell’elenco.» Da quell’istante un gruppo di lucciole lampeggia insieme, e gli impulsi di tutti i suoi membri raggiungono ogni altra lucciola nello stesso istante. Konjugate ne prende uno, quindi il lampeggio di un gruppo alza le altre di $\varepsilon$, qualunque sia la sua dimensione. Le simulazioni dell’articolo stesso li sommavano (p. 1654), e la sincronizzazione vi è dimostrata in entrambi i casi: «sembra improbabile che 10 lucciole che lampeggiano simultaneamente abbiano 10 volte l’effetto di una» (p. 1655).

Due lucciole, la sezione 2 dell’articolo, da simulazioni Konjugate dello stesso modello con due nodi:

- Osservate la coppia subito dopo il lampeggio di A e leggete la fase $\phi$ di B: l’osservazione successiva dà la mappa di ritorno $R(\phi)$. I valori di Konjugate coincidono con la formula dell’articolo, $R = h(h(\phi))$ con $h(\phi) = g(\varepsilon + f(1 - \phi))$, fino a 4e-14 a ogni fase.
- Con $\varepsilon$ = 0,1, $R$ ha un punto fisso, $\phi^*$ = 0,550996, e lì la sua pendenza è 1,151876: più di 1, quindi respinge, come dice la proposizione 2.2 dell’articolo. Partita a un milionesimo da $\phi^*$, la coppia si sincronizza dopo 83 lampeggi di A.
- Con la famiglia di curve 2.15 dell’articolo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ al posto dell’equazione sopra, $R$ è una retta di pendenza $\lambda^2 = e^{2 b \varepsilon}$ (equazione 2.13), e il suo punto fisso è l’equazione 2.17. Per b = 1, 3 e 10 con $\varepsilon$ da 0,02 a 0,9, le simulazioni Konjugate danno il punto fisso fino a 4e-13, la figura 4 dell’articolo, e la pendenza fino a 2e-11 dove è sotto 1000; con b = 10 e gli impulsi più forti la pendenza arriva a 7e7 e, misurata da due partenze vicine, conserva solo tre cifre.
- Il numero di lampeggi fino alla sincronizzazione, partendo a 0,001 dal punto fisso, moltiplicato per $\varepsilon b$, resta tra 3,0 e 3,3 in queste simulazioni: il tempo di sincronizzazione è inversamente proporzionale a $\varepsilon b$, l’equazione 2.16 dell’articolo.

Molte lucciole: da 20 partenze casuali per ciascun caso di 2, 5, 10, 20 e 30 lucciole e intensità d’impulso di 0,1, 0,2 e 0,3, ognuna delle 300 simulazioni Konjugate si sincronizza. Raddoppiare l’intensità dell’impulso dimezza circa il tempo, e più lucciole impiegano solo un po’ di più: a 0,1 la mediana è di 10,4 periodi per dieci lucciole e 11,5 per trenta.

La figura 5 dell’articolo è una simulazione di 100 oscillatori con $S_0$ = 2, $\gamma$ = 1 e $\varepsilon$ = 0,3, sincronizzati entro 9 periodi. Le simulazioni Konjugate di quella configurazione, 100 lucciole e 4950 relazioni, si sincronizzano dopo da 1,28 a 10,39 periodi da dieci partenze casuali, mediana 5,17. Ci arrivano in un altro modo: poiché ogni lampeggio alza le altre di 0,3, ogni lucciola a meno di 0,3 dalla soglia viene assorbita, così ogni simulazione è ridotta a due grandi gruppi alla fine del primo periodo, 58 e 42 lucciole per la prima partenza. Dato che il lampeggio di un gruppo conta una volta, due gruppi sono le due lucciole di sopra, con $\varepsilon$ = 0,3, finché uno assorbe l’altro. Neppure la crescita graduale della figura segue dalla sua didascalia: con 0,3 per oscillatore e impulsi sommati, già il primo lampeggio assorbirebbe la trentina di oscillatori a meno di 0,3 dalla soglia, e qualsiasi gruppo di quattro che lampeggia insieme manda un impulso di 1,2, abbastanza per assorbire ogni altro oscillatore, così i cento lampeggerebbero insieme entro il primo periodo. La sua crescita lenta somiglia a impulsi sommati di 0,003 per oscillatore, 0,3 ripartito fra i cento. Konjugate non può sommare impulsi che arrivano nello stesso istante, quindi la figura in sé qui non è riprodotta.

## Semplificazioni

- Le lucciole sono identiche e ognuna vede tutte le altre, come nell’articolo. Con ritmi diversi o solo alcune vicine in vista, la sincronizzazione non è garantita.
- Un impulso è istantaneo: nessun ritardo tra il lampeggio di una lucciola e la risposta delle altre, e nessun tempo dopo un lampeggio in cui una lucciola ignora le altre.
- Il lampeggio di un gruppo conta una volta: gli impulsi di lucciole che lampeggiano nello stesso istante non si sommano (vedi Comportamento atteso).
- Una lucciola assorbita da un impulso non lampeggia in quell’istante, la convenzione dell’articolo. Scritto come il semplice salto $x_B^{+} = x_B + \varepsilon$, una lucciola assorbita supererebbe 1 e lampeggerebbe al turno successivo dello stesso istante, e i suoi impulsi raggiungerebbero anche la lucciola che ha appena lampeggiato ed è tornata a 0, così le due lascerebbero quell’istante a $\varepsilon$ di distanza. Le dieci lucciole allora non si sincronizzano mai: dopo 30 periodi sono ancora tre gruppi.
- $x$ non ha unità, e il tempo è in secondi con un periodo di $\ln 2$ s, come nella figura 5 dell’articolo.

## Fonti

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: il modello e il suo accoppiamento a impulsi, l’assorbimento, la mappa di ritorno di due oscillatori e il suo punto fisso, la famiglia di curve risolubile e la dimostrazione che quasi ogni partenza finisce in sincronia.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: il modello integra-e-scatta del pacemaker cardiaco su cui si basa l’articolo, equazione 1.1.
