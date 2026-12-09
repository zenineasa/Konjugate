<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Panoramica

Dieci lucciole, ognuna lampeggia con un ritmo suo, e nessuna a guidarle: ogni volta che una lampeggia, ogni altra viene avvicinata di un passo al lampeggio, e quella spinta fino alla soglia si unisce a quella che ha lampeggiato e lampeggia con lei da quel momento. Renato Mirollo e Steven Strogatz (1990) dimostrarono che tali oscillatori, identici e ciascuno accoppiato a tutti gli altri, finiscono per lampeggiare all’unisono da quasi ogni possibile partenza, come fanno le lucciole del sud-est asiatico e le cellule pacemaker del cuore. La simulazione fa partire le dieci in punti sparsi del loro ciclo; si formano gruppi, si fondono e, da 1,71 s, due periodi e mezzo dopo, tutte e dieci lampeggiano insieme.

## Struttura del modello

- **Dieci lucciole, un nodo ciascuna:** ognuna ha uno stato, la sua eccitazione $x$, che sale verso una soglia di 1 secondo l’equazione 1.1 dell’articolo, il modello di Peskin di una cellula pacemaker. I valori iniziali sono stati estratti a caso tra 0 e 1 e ordinati, da 0,114032 per Firefly 1 a 0,875288 per Firefly 10, come nella simulazione dell’articolo.
- **Il suo lampeggio, un reset proprio:** quando $x$ è 1 o più, $x^{+} = 0$. Il ↯ accanto a ogni nome sulla tela lo elenca.
- **Impulsi, una relazione tra ogni coppia:** 45 relazioni, ciascuna con due reset, uno per estremità. Quando la $x$ di una delle due lucciole sale attraverso 1, la $x$ dell’altra salta in su di $\varepsilon$, a meno che anch’essa lampeggi in quell’istante. Gli impulsi di lucciole che lampeggiano insieme si sommano. Una che un impulso porta a 1 o oltre viene assorbita: il suo reset la porta a 0 con quelle che hanno lampeggiato, e non invia impulsi, perché è saltata a 1 e non è salita attraverso 1. Ciascuno legge i valori subito prima dell’istante. Sulla tela le relazioni disegnano il grafo completo, ogni etichetta segnata con ↯.
- **Parametri condivisi:** **Drive** $S_0$ = 2 e **Leak** $\gamma$ = 1, i valori della figura 5 dell’articolo, usati da ogni lucciola, e **Pulse strength** $\varepsilon$ = 0,1, usato da ogni relazione. L’intensità dell’impulso è **Live**: nell’app desktop si può cambiare durante la simulazione, tra 0 e 1.
- **Configurazione di simulazione «Fifteen periods»:** Adaptive con una tolleranza relativa di 1e-10, un passo globale di 0,01 s e un campione a ogni passo, per 10,4 s, quindici periodi propri di una lucciola. Ogni lampeggio viene localizzato all’interno del suo passo e i suoi reset vengono applicati in quell’istante.

## Equazioni

### Tra un lampeggio e l’altro

L’eccitazione di ogni lucciola sale come si carica un condensatore attraverso una perdita:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Da 0 segue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, salendo in fretta all’inizio e poi più lentamente: crescente e concava, l’unica cosa che la dimostrazione dell’articolo le chiede. Raggiunge 1 dopo $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, qui $\ln 2$ = 0,6931 s, il periodo di una lucciola da sola. L’articolo scrive la stessa curva in funzione della fase $\phi = t/T$ come $x = f(\phi)$.

### Un lampeggio

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

il primo è il reset proprio di una lucciola, il secondo quello di ogni relazione, scritto una volta per ciascun verso. $x_A \nearrow 1$ si legge «$x_A$ sale attraverso 1»: è vero nell’istante in cui il flusso porta $x_A$ in su attraverso 1, e mai quando un reset ve la fa saltare. Ogni impulso somma $\varepsilon$ (il suo reset è su **aggiunge**, e la scheda di una lucciola riunisce i nove in un solo chip, «+ε da 9 relazioni»), così un gruppo di $k$ lucciole che lampeggiano insieme alza ciascuna delle altre di $k\varepsilon$, come facevano le simulazioni dell’articolo (p. 1654). La condizione $x_B < 1$, letta subito prima dell’istante, lascia fuori una lucciola che lampeggia nello stesso istante: va a 0 con le altre e i loro impulsi non la alzano, così un gruppo che lampeggia insieme resta insieme. Insieme sono la regola 1.2 dell’articolo, $x_j^{+} = \min(1, x_j + \varepsilon)$, con il suo assorbimento: una lucciola portata alla soglia «was not allowed to fire until the next time it reached threshold» (p. 1654), e da lì le due «act as one» (p. 1653). Una lucciola che gli impulsi portano a 1 o oltre ha $x \ge 1$ dopo di essi, così nel turno successivo dello stesso istante il suo reset la porta a 0, con il gruppo; è saltata a 1, quindi i suoi impulsi non agiscono. Ha allora lo stato del gruppo, al bit, e lampeggia con esso in ogni istante successivo.

**Stato**: $x$ (`x`), eccitazione, da 0 a 1.

**Parametri**: $S_0$ (`drive`), $\gamma$ (`leak`) e $\varepsilon$ (`epsilon`), tutti e tre condivisi.

## Comportamento atteso

L’eccitazione di ogni lucciola, nella scheda Risultati della sua scheda, è un dente di sega, e le lucciole si fondono in gruppi: dieci gruppi diventano nove a 0,118 s, otto a 0,143 s, sette a 0,210 s e cinque a 0,256 s, dove un lampeggio ne assorbe due insieme. Da lì il lampeggio di ogni gruppo alza le altre di $\varepsilon$ per ciascuno dei suoi membri, così i gruppi più grandi attirano presto il resto: cinque diventano quattro a 0,554 s, tre a 0,616 s, due a 1,066 s, e a 1,705 s, 2,46 periodi dall’inizio, un lampeggio assorbe l’ultimo gruppo e tutte e dieci lampeggiano insieme per il resto della simulazione.

Gruppi distribuiti uniformemente sul ciclo sono lo stato repulsivo dell’articolo: per impulsi deboli il suo punto fisso ha gli oscillatori equispaziati in fase (p. 1658), e una partenza vicina ne viene allontanata, lentamente all’inizio.

Konjugate dice nel riepilogo della simulazione: «2 impulsi sommati insieme a Firefly 1 · Excitation a 0,554436 s; in tutto, impulsi sommati insieme 23 volte.» Da lì gli impulsi dei membri di un gruppo raggiungono ogni altra lucciola nello stesso istante e si sommano, come li sommavano le simulazioni stesse dell’articolo (p. 1654).

Due lucciole, la sezione 2 dell’articolo, da simulazioni Konjugate dello stesso modello con due nodi:

- Osservate la coppia subito dopo il lampeggio di A e leggete la fase $\phi$ di B: l’osservazione successiva dà la mappa di ritorno $R(\phi)$. I valori di Konjugate coincidono con la formula dell’articolo, $R = h(h(\phi))$ con $h(\phi) = g(\varepsilon + f(1 - \phi))$, fino a 4e-14 a ogni fase.
- Con $\varepsilon$ = 0,1, $R$ ha un punto fisso, $\phi^*$ = 0,550996, e lì la sua pendenza è 1,151876: più di 1, quindi respinge, come dice la proposizione 2.2 dell’articolo. Partita a un milionesimo da $\phi^*$, la coppia si sincronizza dopo 92 lampeggi di A.
- Con la famiglia di curve 2.15 dell’articolo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ al posto dell’equazione sopra, $R$ è una retta di pendenza $\lambda^2 = e^{2 b \varepsilon}$ (equazione 2.13), e il suo punto fisso è l’equazione 2.17. Per b = 1, 3 e 10 con $\varepsilon$ da 0,02 a 0,9, le simulazioni Konjugate danno il punto fisso fino a 4e-13, la figura 4 dell’articolo, e la pendenza fino a 2e-11 dove è sotto 1000; con b = 10 e gli impulsi più forti la pendenza arriva a 7e7 e, misurata da due partenze vicine, conserva solo tre cifre.
- Il numero di lampeggi fino alla sincronizzazione, partendo a 0,001 dal punto fisso, moltiplicato per $\varepsilon b$, resta tra 3,0 e 3,3 in queste simulazioni: il tempo di sincronizzazione è inversamente proporzionale a $\varepsilon b$, l’equazione 2.16 dell’articolo.

Molte lucciole: da 20 partenze casuali per ciascun caso di 2, 5, 10, 20 e 30 lucciole e intensità d’impulso di 0,1, 0,2 e 0,3, ognuna delle 300 simulazioni Konjugate si sincronizza. Impulsi più forti le sincronizzano prima e, poiché gli impulsi di un gruppo si sommano, anche più lucciole: a 0,1 la mediana è di 6,75 periodi per due lucciole, 2,08 per dieci e 0,97 per trenta.

La figura 5 dell’articolo è una simulazione di 100 oscillatori con $S_0$ = 2, $\gamma$ = 1 e $\varepsilon$ = 0,3, «synchronised by 9 periods». Simulazioni Konjugate di quella configurazione, 100 lucciole e 4950 relazioni, con impulsi che si sommano: con $\varepsilon$ = 0,3 per ogni lucciola, come dice la didascalia, tutte e dieci le partenze casuali si sincronizzano entro il primo periodo, dopo tra 0,12 e 0,17 di periodo, perché il primo lampeggio assorbe ogni lucciola entro 0,3 dalla soglia e un gruppo di quattro invia già 1,2, abbastanza per assorbire tutte le altre. Con 0,003 per ciascuna, 0,3 diviso fra le cento, si raccolgono come nella figura, con gruppi che si fondono nell’arco di più periodi: dopo il primo periodo restano da 60 a 72 gruppi e dopo il terzo da 30 a 42, e nove delle dieci partenze casuali si sincronizzano dopo 9,3–11,5 periodi, la decima dopo 19,7; la mediana è di 10,4 periodi, contro i 9 della figura.

## Semplificazioni

- Le lucciole sono identiche e ognuna vede tutte le altre, come nell’articolo. Con ritmi diversi o solo alcune vicine in vista, la sincronizzazione non è garantita.
- Un impulso è istantaneo: nessun ritardo tra il lampeggio di una lucciola e la risposta delle altre, e nessun tempo dopo un lampeggio in cui una lucciola ignora le altre.
- Una lucciola assorbita da un impulso non lampeggia in quell’istante, la convenzione dell’articolo. Scritto con un livello, $x_A > 1$, al posto dell’attraversamento $x_A \nearrow 1$, una lucciola assorbita invierebbe un impulso nel turno successivo dello stesso istante, spingendo il gruppo che ha appena lampeggiato ed è tornato a 0, e le due lascerebbero quell’istante separate. Senza la condizione $x_B < 1$, i membri di un gruppo che lampeggia insieme si alzerebbero a vicenda subito dopo essere tornati a 0, mentre una lucciola che assorbono resta a 0, così verrebbe assorbita di nuovo a ogni lampeggio e non si unirebbe mai a loro. Le dieci lucciole allora non si sincronizzano: scritte con livelli sono ancora sei gruppi dopo 30 periodi, e senza la condizione due gruppi dopo 15.
- $x$ non ha unità, e il tempo è in secondi con un periodo di $\ln 2$ s, come nella figura 5 dell’articolo.

## Fonti

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: il modello e il suo accoppiamento a impulsi, l’assorbimento, la mappa di ritorno di due oscillatori e il suo punto fisso, la famiglia di curve risolubile e la dimostrazione che quasi ogni partenza finisce in sincronia.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: il modello integra-e-scatta del pacemaker cardiaco su cui si basa l’articolo, equazione 1.1.
