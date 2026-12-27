<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Panoramica

La corsa libera a 15 cent di KRUSTY, il reattore a uranio che la NASA e Los Alamos hanno provato in Nevada nel 2018, come la descrivono Poston, Gibson, McClure e Sanchez (2020). L’operatore ha sollevato il riflettore finché il reattore è stato supercritico di 15,7 cent, poi lo ha lasciato andare. La potenza è salita da un centesimo di watt con un periodo di 51 s, ha scaldato i 32 kg di combustibile, e il combustibile, scaldandosi, si è dilatato e ha riportato indietro il reattore: la potenza ha raggiunto il massimo di 3,77 kW dopo circa 12 minuti e mezzo ed è poi scesa, e il combustibile si è assestato vicino a 218 °C senza che nessuno facesse nulla. Il modello ha quattro parti: cinetica puntiforme con sei gruppi di neutroni ritardati, una temperatura concentrata per il combustibile, una per la struttura che esso scalda (le sue fascette e le pareti dei tubi di calore), e l’unica termocoppia ben legata al combustibile. La retroazione che riporta indietro il reattore, cioè quanta reattività perde il combustibile scaldandosi, viene dal nostro calcolo Monte Carlo con OpenMC e non dall’articolo, e con essa il modello raggiunge la potenza di picco misurata entro il 2 % e la temperatura misurata entro 5 °C. Un numero viene dalla misura stessa: quanto in fretta la struttura prende calore dal combustibile.

## Struttura del modello

- **Core neutronics:** un nodo con sette stati: la potenza di fissione `power`, in watt, e sei gruppi di precursori da `c1` a `c6`, ciascuno scritto come la potenza che daranno i suoi neutroni ritardati, anch’essa in watt. La potenza parte da 0,0098 W, i precursori al passo con essa sul periodo di 51 s, come in un reattore supercritico da tempo.
- **Fuel:** un nodo con uno stato, la temperatura del combustibile `temperature`, che parte da 292,15 K (19 °C), con una sua piccola perdita di calore verso la sala.
- **Structure:** un nodo con uno stato, la temperatura `temperature` delle fascette e delle pareti dei tubi di calore che il combustibile scalda, che parte da 292,15 K; prende calore solo dal combustibile.
- **Thermocouple:** un nodo con uno stato, la lettura `reading` della termocoppia ben legata, che segue il combustibile con un ritardo di 60 s.
- **Cinque relazioni:** Temperature feedback (la temperatura del combustibile toglie reattività al nocciolo), Fission heating (la potenza scalda il combustibile), Thermocouple contact (il combustibile scalda la termocoppia), e Heat into the structure e Heat out of the fuel (combustibile e struttura si scambiano calore attraverso una conduttanza, una relazione per ciascun capo).
- **Parametri condivisi:** ogni costante in un solo posto, nella tabella Parametri. `Reactivity inserted (dollars)` è **Live**, da 0 a 0,6, quindi nell’app desktop si può cambiare mentre la simulazione procede.
- **Configurazione di simulazione «Free run, 34 minutes»:** Stiff (Rosenbrock, quinto ordine; Rodas5P) con una tolleranza relativa di 1e-8, un campione al secondo, per 2040 s. Le unità sono SI ovunque, con la reattività in dollari.

## Equazioni

### Le equazioni di bilancio

Cinetica puntiforme, con la reattività in dollari, $\rho_{in}$ quella inserita e $\rho_{fb}(T)$ la retroazione del combustibile:

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La retroazione del combustibile, quadratica nella sua temperatura:

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

Il combustibile, scaldato dalla frazione $f$ della potenza di fissione che riceve, che perde un po’ verso la sala e il calore $G (T - T_s)$ verso la sua struttura, con un calore specifico che cresce con la temperatura:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

La struttura, di massa $m_s$, con il calore specifico del combustibile:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

La termocoppia:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Come contributi di relazioni e termini sorgente

- I termini sorgente propri del nocciolo danno $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ a $\dot P$ e $a_i \beta P/\Lambda - \lambda_i C_i$ a ciascun $\dot C_i$.
- Fuel → Core (Temperature feedback) dà $\rho_{fb}(T)\,\beta P/\Lambda$ a $\dot P$.
- Core → Fuel (Fission heating) dà $f P/(m\, c_p(T))$ a $\dot T$; il termine sorgente proprio del combustibile dà $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) dà $(T - T_{tc})/\tau$ a $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) dà $G (T - T_s)/(m_s\, c_p(T_s))$ a $\dot T_s$, e Structure → Fuel (Heat out of the fuel) dà $G (T_s - T)/(m\, c_p(T))$ a $\dot T$.

**Parametri**: da Stolte et al. (2021), il benchmark delle configurazioni critiche di KRUSTY: `betaEff` β 0,0069 e `generationTime` Λ 5,2 µs, e i 32,2 kg del combustibile. I sei gruppi di Keepin per la fissione veloce dell’U-235: rese 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 e costanti di decadimento 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, i 15,7 cent che dà il periodo misurato. Il calore specifico dell’U-10Mo secondo Burkes, Mickum e Wachs (2010), loro eq. 1: 137, 0,0512 e 1,99e-5 in J/(kg K), che dà 6,1 kJ/K per il combustibile a 800 °C (l’articolo della prova di sistema dice 6,0). `fuelFraction` 0,968: il 94 % dell’energia di fissione si deposita nel combustibile (articolo della prova di sistema), e il calore di decadimento aggiunge circa il 3 %. `lossCoefficient` 0,167 W/K, circa 30 W vicino a 200 °C (articolo degli esperimenti critici a caldo), `surroundings` 292,15 K e `timeConstant` 60 s per la termocoppia. Nostri: `structureMass` 6,118 kg (il 19 % dei 32,2 kg del combustibile) e `conductance` 1,935 W/K (la struttura segue il combustibile in 450 s a 100 °C), e `feedbackLinear` −0,00123636 e `feedbackQuadratic` −1,0915e-6 (in dollari per K e per K²) a partire da `referenceTemperature` 292,15 K, entrambi spiegati sotto.

## Comportamento atteso

La potenza sale con un periodo di 51,5 s (51,1 s misurati) da 0,0098 W e supera 1 kW dopo 10 minuti, con il combustibile ancora a 31 °C. La potenza raggiunge il massimo di 3,82 kW a 12,53 min (3,77 kW misurati, 0,1 min prima), quando il combustibile, vicino a 110 °C, ha ripreso 12,4 dei 15,7 cent, e scende a 100 W verso i 21 minuti e a una frazione di watt alla fine. Il combustibile raggiunge il massimo di 223,1 °C dopo 20 minuti, la termocoppia 0,6 °C sotto un minuto e mezzo dopo, contro i 218 °C misurati a 23 minuti (il testo dell’articolo dice 220 °C); poi entrambi si raffreddano lentamente, il combustibile fino a 211 °C alla fine (212 °C misurati), mentre la struttura, che si scalda ancora, ne prende il calore e la sala 30 W. Combustibile e termocoppia sono così vicini al massimo perché a quel punto la temperatura del combustibile cambia lentamente, molto più lentamente del ritardo di 60 s della termocoppia.

La potenza di picco la fissano la retroazione e quanto in fretta si scalda il combustibile stesso; la temperatura dopo, anche la struttura. Scaldando la struttura come un unico blocco con il combustibile, il modello arriva a 4,43 kW e 237 °C; senza di essa, a 3,72 kW e 236 °C. La massa della struttura fissa la temperatura, e la lentezza con cui prende il suo calore lascia salire la potenza quasi come se non ci fosse. Con la retroazione del combustibile dell’articolo stesso, digitalizzata dalla figura 14 dell’articolo della prova di sistema e adattata allo stesso modo ($a_1$ −0,0013714, $a_2$ −3,046e-7), il modello arriva a 3,61 kW e 220 °C, più vicino alla misura che con la nostra; il modello di Los Alamos, che tratta a parte le fascette e i tubi di calore, era entro 1 °C.

Alzate `Reactivity inserted (dollars)` per vedere un impulso più grande: le corse a 30 e 60 cent dell’articolo degli esperimenti critici a caldo hanno raggiunto potenze più alte e, in quella a 60 cent, 467 °C, dove anche il contenitore a vuoto e il riflettore, che questo modello tralascia, si scaldano e compensano nel giro di ore.

## Semplificazioni

- **La retroazione è nostra.** Abbiamo costruito un modello semplice del nocciolo in OpenMC 0.16 con dati ENDF/B-VIII.0: l’anello di combustibile, i tappi di BeO sopra e sotto, il riflettore radiale di BeO e la schermatura d’acciaio, con le dimensioni e le masse di Stolte et al., e senza contenitore a vuoto, fascette, tubi di calore o aria. Abbiamo portato il combustibile a 293, 400, 500, 600, 800, 1000 e 1200 K, lasciandolo dilatare secondo la dilatazione termica di Burkes, Mickum e Wachs (loro eq. 2, il coefficiente medio dalla temperatura ambiente) e allargandone le sezioni d’urto, e simulato 300 000 neutroni per ciascuno di 100 lotti attivi a ogni temperatura, circa ±15 pcm. Una quadratica nulla a temperatura ambiente, adattata ai sette punti dall’adattatore di Konjugate stesso e pesata con il loro rumore, dà `feedbackLinear` e `feedbackQuadratic`: −0,13 cent per K a 300 K, che salgono a −0,23 cent per K a 800 K, e 1,63 dollari dalla temperatura ambiente a 800 °C (l’articolo della prova di sistema dà 0,2 cent per °C a 800 °C e 1,42 dollari). La quadratica non segue da vicino i punti: la retroazione di OpenMC cambia poco da 293 a 400 K e poi scende più in fretta, e la quadratica è troppo forte di 0,05 dollari a 400 e 500 K, più del doppio del rumore, e un po’ troppo debole a 800 e 1000 K. La dilatazione è quasi tutto: a 600 K, la sola dilatazione dà −0,43 dollari e il solo allargamento Doppler +0,02 dollari, nulla oltre il rumore, come ci si aspetta da un reattore veloce.
- **Come si dilata il combustibile conta quanto qualsiasi altra cosa.** Lasciamo crescere il combustibile verso l’alto dalla sua base. Se invece cresce verso il basso dalla sua sommità, la retroazione è più debole del 18–31 % e il modello arriva a 280 °C; se si alza il riflettore radiale di 2 cm, a filo con la sommità del combustibile, la retroazione è più forte del 17 % e il modello arriva a 197 °C. Il combustibile vero è tenuto da fascette e poggia su un supporto, e nessuna delle due scelte è esattamente lui; i 218 °C misurati stanno in questo intervallo e la nostra scelta cade 5 °C sopra, e l’intervallo, largo circa 80 °C, è la misura onesta di ciò che un modello così semplice può dire.
- **La struttura viene dalla misura.** La potenza misurata, integrata sull’impulso, porta circa 1090 kJ nel nocciolo, che scalderebbero il combustibile nudo a circa 250 °C e non a 218 °C; dunque circa il 19 % di massa in più di quella del combustibile (le sue fascette e le pareti dei tubi di calore) si scalda con esso. Le diamo il calore specifico del combustibile e le facciamo prendere calore dal combustibile attraverso una conduttanza, regolata perché lo segua in 450 s. Quel tempo è scelto, non calcolato: da 300 a 600 s il modello sta, in media quadratica, a 0,08–0,10 kW dalla potenza misurata durante l’impulso e a 7–8 °C dalla termocoppia per tutta la corsa, e 450 s è il centro. Scaldata come un unico blocco con il combustibile, la struttura ne rallenta il riscaldamento durante l’impulso, la retroazione arriva tardi e il modello supera del 17 % la potenza di picco misurata.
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
