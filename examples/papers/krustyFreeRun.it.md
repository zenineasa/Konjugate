<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Panoramica

La corsa libera a 15 cent di KRUSTY, il reattore a uranio che la NASA e Los Alamos hanno provato in Nevada nel 2018, come la descrivono Poston, Gibson, McClure e Sanchez (2020). L’operatore ha sollevato il riflettore finché il reattore è stato supercritico di 15,7 cent, poi lo ha lasciato andare. La potenza è salita da un centesimo di watt con un periodo di 51 s, ha scaldato i 32 kg di combustibile, e il combustibile, scaldandosi, si è dilatato e ha riportato indietro il reattore: la potenza ha raggiunto il massimo di 3,77 kW dopo circa 12 minuti e mezzo ed è poi scesa, e il combustibile si è assestato vicino a 218 °C senza che nessuno facesse nulla. Il modello ha cinque parti: cinetica puntiforme con sei gruppi di neutroni ritardati, una temperatura concentrata per il combustibile, una per la struttura che esso scalda (le sue fascette e le pareti dei tubi di calore), l’unica termocoppia ben legata al combustibile e un modello Monte Carlo del nocciolo in OpenMC, che dà il k efficace del reattore alla temperatura del combustibile. Konjugate ha eseguito quel modello OpenMC a otto temperature del combustibile e ha adattato un’equazione a ciò che ha dato; l’esempio usa l’equazione, quindi funziona ovunque, anche nell’edizione web, con o senza OpenMC, e con essa il modello supera del 5 % la potenza di picco misurata e di 2 °C la temperatura misurata. Un numero viene dalla misura stessa: quanto in fretta la struttura prende calore dal combustibile.

## Struttura del modello

- **Core neutronics:** un nodo con sette stati: la potenza di fissione `power`, in watt, e sei gruppi di precursori da `c1` a `c6`, ciascuno scritto come la potenza che daranno i suoi neutroni ritardati, anch’essa in watt. La potenza parte da 0,0098 W, i precursori al passo con essa sul periodo di 51 s, come in un reattore supercritico da tempo.
- **Fuel:** un nodo con uno stato, la temperatura del combustibile `temperature`, che parte da 292,15 K (19 °C), con una sua piccola perdita di calore verso la sala.
- **Structure:** un nodo con uno stato, la temperatura `temperature` delle fascette e delle pareti dei tubi di calore che il combustibile scalda, che parte da 292,15 K; prende calore solo dal combustibile.
- **Thermocouple:** un nodo con uno stato, la lettura `reading` della termocoppia ben legata, che segue il combustibile con un ritardo di 60 s.
- **OpenMC:** un nodo eseguito dal programma di nodo della suite OpenMC, che legge la temperatura del combustibile come `fuelTemperature` e imposta due stati: `keff`, il k efficace del reattore, e `keffStdDev`, la sua deviazione standard Monte Carlo. Per ogni calcolo il programma ricostruisce il nocciolo dal `build.py` della sua cartella del modello, con il combustibile dilatato come è a quella temperatura. Il nodo usa la sua versione adattata: un’equazione di `fuelTemperature` adattata a otto esecuzioni del programma, che il nodo conserva insieme all’equazione. Si calcola l’equazione, e OpenMC non viene caricato né serve.
- **Cinque relazioni:** Temperature feedback (il k efficace di OpenMC fissa la reattività del nocciolo), Fission heating (la potenza scalda il combustibile), Thermocouple contact (il combustibile scalda la termocoppia), e Heat into the structure e Heat out of the fuel (combustibile e struttura si scambiano calore attraverso una conduttanza, una relazione per ciascun capo).
- **Parametri condivisi:** ogni costante in un solo posto, nella tabella Parametri. `Reactivity inserted (dollars)` è **Live**, da 0 a 0,6, quindi nell’app desktop si può cambiare mentre la simulazione procede.
- **Configurazione di simulazione «Free run, 34 minutes»:** Stiff (Rosenbrock, quinto ordine; Rodas5P) con una tolleranza relativa di 1e-8, un campione al secondo, per 2040 s. Le unità sono SI ovunque, con la reattività inserita in dollari.

## Equazioni

### Le equazioni di bilancio

Cinetica puntiforme, con $\rho_{in}$ quella inserita, in dollari, e $\rho_{fb}$ la retroazione del combustibile:

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La retroazione del combustibile, dal k efficace alla sua temperatura $T$ e a temperatura ambiente:

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

Il k efficace, la versione adattata del nodo OpenMC: il candidato che l’adattamento di Konjugate ha preselezionato, il logaritmo di k come quadratica in $\sqrt{T}$, con la radice scalata per andare da −1 a 1 sulle temperature adattate, da 290 a 1200 K:

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

Il combustibile, scaldato dalla frazione $f$ della potenza di fissione che riceve, che perde un po’ verso la sala e il calore $G (T - T_s)$ verso la sua struttura, con un calore specifico che cresce con la temperatura:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

La struttura, di massa $m_s$, con il calore specifico del combustibile:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

La termocoppia:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Come contributi di relazioni e termini sorgente

- I termini sorgente propri del nocciolo danno $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ a $\dot P$ e $a_i \beta P/\Lambda - \lambda_i C_i$ a ciascun $\dot C_i$.
- La versione adattata del nodo OpenMC imposta $k$ a $k(T)$ a ogni passo.
- OpenMC → Core (Temperature feedback) dà $(1/k_{room} - 1/k)\,P/\Lambda$ a $\dot P$.
- Core → Fuel (Fission heating) dà $f P/(m\, c_p(T))$ a $\dot T$; il termine sorgente proprio del combustibile dà $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) dà $(T - T_{tc})/\tau$ a $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) dà $G (T - T_s)/(m_s\, c_p(T_s))$ a $\dot T_s$, e Structure → Fuel (Heat out of the fuel) dà $G (T_s - T)/(m\, c_p(T))$ a $\dot T$.

**Parametri**: da Stolte et al. (2021), il benchmark delle configurazioni critiche di KRUSTY: `betaEff` β 0,0069 e `generationTime` Λ 5,2 µs, e i 32,2 kg del combustibile. I sei gruppi di Keepin per la fissione veloce dell’U-235: rese 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 e costanti di decadimento 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, i 15,7 cent che dà il periodo misurato. Il calore specifico dell’U-10Mo secondo Burkes, Mickum e Wachs (2010), loro eq. 1: 137, 0,0512 e 1,99e-5 in J/(kg K), che dà 6,1 kJ/K per il combustibile a 800 °C (l’articolo della prova di sistema dice 6,0). `fuelFraction` 0,968: il 94 % dell’energia di fissione si deposita nel combustibile (articolo della prova di sistema), e il calore di decadimento aggiunge circa il 3 %. `lossCoefficient` 0,167 W/K, circa 30 W vicino a 200 °C (articolo degli esperimenti critici a caldo), `surroundings` 292,15 K e `timeConstant` 60 s per la termocoppia. Nostri: `structureMass` 6,118 kg (il 19 % dei 32,2 kg del combustibile) e `conductance` 1,935 W/K (la struttura segue il combustibile in 450 s a 100 °C), entrambi spiegati sotto; $c_0$ −0,037594, $c_1$ −0,0068242 e $c_2$ −0,0023408 della versione adattata; e `keffRoom` 0,9674165, il k efficace adattato a 292,15 K, perché la retroazione sia nulla all’inizio.

## Comportamento atteso

La potenza sale con un periodo di 51,4 s (51,1 s misurati) da 0,0098 W e supera 1 kW dopo 10 minuti, con il combustibile ancora a 31 °C. La potenza raggiunge il massimo di 3,97 kW a 12,45 min (3,77 kW misurati, nello stesso momento), quando il combustibile, vicino a 111 °C, ha ripreso 12,2 dei 15,7 cent, e scende a 100 W verso i 21 minuti e a una frazione di watt alla fine. Il combustibile raggiunge il massimo di 220,3 °C dopo 19 minuti, la termocoppia 0,8 °C sotto un minuto e mezzo dopo, contro i 218 °C misurati a 24 minuti (il testo dell’articolo dice 220 °C); poi entrambi si raffreddano lentamente, il combustibile fino a 207 °C alla fine (212 °C misurati), mentre la struttura, che si scalda ancora, ne prende il calore e la sala 30 W. Combustibile e termocoppia sono così vicini al massimo perché a quel punto la temperatura del combustibile cambia lentamente, molto più lentamente del ritardo di 60 s della termocoppia.

La potenza di picco la fissano la retroazione e quanto in fretta si scalda il combustibile stesso; la temperatura dopo, anche la struttura. Scaldando la struttura come un unico blocco con il combustibile, il modello arriva a 4,60 kW e 233 °C; senza di essa, a 3,87 kW e 233 °C. La massa della struttura fissa la temperatura, e la lentezza con cui prende il suo calore lascia salire la potenza quasi come se non ci fosse. Con la retroazione del combustibile dell’articolo stesso, digitalizzata dalla figura 14 dell’articolo della prova di sistema e adattata come quadratica in dollari ($a_1$ −0,0013714 per K, $a_2$ −3,046e-7 per K²), il modello arriva a 3,63 kW e 220,5 °C, più vicino alla potenza misurata che con la nostra; il modello di Los Alamos, che tratta a parte le fascette e i tubi di calore, era entro 1 °C.

Alzate `Reactivity inserted (dollars)` per vedere un impulso più grande: le corse a 30 e 60 cent dell’articolo degli esperimenti critici a caldo hanno raggiunto potenze più alte e, in quella a 60 cent, 467 °C, dove anche il contenitore a vuoto e il riflettore, che questo modello tralascia, si scaldano e compensano nel giro di ore. La versione adattata copre il combustibile da 290 a 1200 K, e una simulazione che lo scalda oltre lo segnala.

## Eseguire OpenMC in diretta

Il nodo OpenMC può eseguire OpenMC stesso al posto della sua versione adattata, nell’app desktop:

1. Installate la suite OpenMC da Estensioni e date a Konjugate un Python con OpenMC e i suoi dati nucleari (Impostazioni › Provider), oppure indicate il `cross_sections.xml` dei dati nell’impostazione Cross sections del nodo.
2. Salvate l’esempio come progetto e mettetegli accanto la cartella di esempio `krusty` della suite (`samples/krusty` nella suite, con `build.py`), con il nome `krusty`; oppure scegliete quella cartella come Model folder del nodo.
3. Sulla scheda del nodo OpenMC, scegliete Diretta.

Sul desktop, il tutorial «Eseguire OpenMC dentro un modello», in Tutorial su questo esempio alla fine di questa guida, guida attraverso questi passi con calcoli più rapidi, una breve simulazione in diretta e Confronta diretta e adattata.

Con la precisione con cui è stato fatto l’adattamento (300 000 neutroni per ciascuno di 100 lotti attivi), un calcolo richiede circa 11 minuti con 8 thread, e il nodo calcola una volta per minuto di tempo simulato, quindi la corsa libera richiede circa 6 ore. Meno particelle la rendono più veloce e ogni k efficace più rumoroso: 15,7 cent sono solo circa 108 pcm, quindi con molto rumore la simulazione segue il rumore. Adatta di nuovo… sulla scheda esegue di nuovo il nodo su un intervallo di temperature e lo adatta di nuovo, e Confronta diretta e adattata… mostra cosa cambia la versione adattata.

## Semplificazioni

- **La retroazione è nostra.** Abbiamo costruito un modello semplice del nocciolo in OpenMC 0.16 con dati ENDF/B-VIII.0, il `build.py` della suite: l’anello di combustibile, i tappi di BeO sopra e sotto, il riflettore radiale di BeO e la schermatura d’acciaio, con le dimensioni e le masse di Stolte et al., e senza contenitore a vuoto, fascette, tubi di calore o aria. A ogni temperatura il combustibile si dilata secondo la dilatazione termica di Burkes, Mickum e Wachs (loro eq. 2, il coefficiente medio dalla temperatura ambiente), verso l’alto dalla sua base, e le sue sezioni d’urto si allargano. Crea una versione adattata… di Konjugate lo ha eseguito a otto temperature scelte da sé tra 290 e 1200 K, con 300 000 neutroni per ciascuno di 100 lotti attivi a ognuna, circa ±16 pcm, e ha adattato equazioni pesate con quel rumore; ogni esecuzione sta entro 1,4 deviazioni standard dall’equazione tenuta. Essa dà −0,11 cent per K a 300 K, che salgono a −0,25 cent per K a 800 K, e 1,70 dollari dalla temperatura ambiente a 800 °C (l’articolo della prova di sistema dà 0,2 cent per °C a 800 °C e 1,42 dollari). La dilatazione è quasi tutto: a 600 K, la sola dilatazione dà −0,43 dollari e il solo allargamento Doppler +0,02 dollari, nulla oltre il rumore, come ci si aspetta da un reattore veloce.
- **Quale equazione conta.** La simulazione parte solo 15,7 cent, circa 108 pcm, sopra la criticità, e il valore dell’equazione a temperatura ambiente fissa da dove parte la retroazione, quindi equazioni che seguono tutte le otto esecuzioni entro il loro rumore danno simulazioni diverse: quelle che l’adattamento di Konjugate giudica quasi buone quanto la migliore arrivano a picchi da 3,28 a 3,97 kW e da 199 a 220 °C, e una quadratica in $T$ che abbiamo provato per prima, che segue peggio le esecuzioni, a 3,19 kW e 194 °C. Abbiamo tenuto quella preselezionata da Konjugate. Più esecuzioni vicino alla temperatura ambiente ridurrebbero la dispersione.
- **Come si dilata il combustibile conta quanto qualsiasi altra cosa.** Lasciamo crescere il combustibile verso l’alto dalla sua base. Se invece cresce verso il basso dalla sua sommità, la retroazione è più debole del 18–31 % e il modello arriva a 272 °C; se si alza il riflettore radiale di 2 cm, a filo con la sommità del combustibile, la retroazione è più forte del 17 % e il modello arriva a 196 °C. Il combustibile vero è tenuto da fascette e poggia su un supporto, e nessuna delle due scelte è esattamente lui; i 218 °C misurati stanno in questo intervallo e la nostra scelta cade 2 °C sopra, e l’intervallo, largo circa 75 °C, è la misura onesta di ciò che un modello così semplice può dire.
- **La struttura viene dalla misura.** La potenza misurata, integrata sull’impulso, porta circa 1090 kJ nel nocciolo, che scalderebbero il combustibile nudo a circa 250 °C e non a 218 °C; dunque circa il 19 % di massa in più di quella del combustibile (le sue fascette e le pareti dei tubi di calore) si scalda con esso. Le diamo il calore specifico del combustibile e le facciamo prendere calore dal combustibile attraverso una conduttanza, regolata perché lo segua in 450 s. Quel tempo è scelto, non calcolato: lo abbiamo scelto sulla potenza misurata e sulla termocoppia con un calcolo precedente della retroazione, e con questo da 300 a 600 s danno picchi da 3,95 a 4,02 kW e da 219 a 222 °C, quindi la scelta entro quell’intervallo conta poco. Scaldata come un unico blocco con il combustibile, la struttura ne rallenta il riscaldamento durante l’impulso, la retroazione arriva tardi e il modello supera del 22 % la potenza di picco misurata.
- **Una sola temperatura per il combustibile.** Il combustibile è un blocco; il centro e il bordo, la parte alta e quella bassa sono a una sola temperatura. La termocoppia è un ritardo su di essa, non un modello di dove si trova.
- **Solo il combustibile retroagisce.** Anche il contenitore a vuoto e il riflettore radiale cambiano la reattività scaldandosi, ma impiegano ore a scaldarsi (articolo della prova di sistema, figura 14), e la simulazione dura 34 minuti.
- **Il punto di partenza.** La figura 6 dell’articolo mostra la potenza da 0,0098 W a −3,88 min sul suo asse; la nostra simulazione parte da lì, a 0 s, quindi i tempi dell’articolo sono i nostri meno 3,88 min. I precursori partono al passo con la potenza sul periodo, come dà l’equazione inhour per 15,7 cent.

## Fonti

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88: la corsa libera a 15 cent, la sua potenza misurata (figure 6 e 7) e le temperature delle termocoppie, il suo periodo e la perdita di calore.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117: la quota dell’energia di fissione presa dal combustibile, la sua massa termica e la reattività in funzione della temperatura di combustibile, contenitore a vuoto e riflettore (figura 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology: β, Λ, e la geometria e le masse del nostro modello OpenMC.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory: il calore specifico e la dilatazione termica del combustibile.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley: i sei gruppi di neutroni ritardati per la fissione veloce dell’U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97: il codice del nostro calcolo della retroazione.
