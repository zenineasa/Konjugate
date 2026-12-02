<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Panoramica

Quattro parti del clima che possono ribaltarsi in un altro stato, le calotte glaciali della Groenlandia e dell’Antartide occidentale, la circolazione meridionale di ribaltamento atlantica (AMOC) e la foresta amazzonica, si trascinano a vicenda mentre cambiano. Questo esempio ricostruisce la rete concettuale di Wunderling et al. (2021) con i parametri del loro esempio pubblicato: a 1,6 °C di riscaldamento la Groenlandia si ribalta, e la sua acqua di fusione e l’innalzamento del livello del mare trascinano dopo di essa l’Antartide occidentale.

## Struttura del modello

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** un nodo per elemento di ribaltamento, ciascuno con uno stato $x$: −1 è lo stato attuale (coperto di ghiaccio, una circolazione forte, foresta pluviale), +1 quello ribaltato (quasi senza ghiaccio, collassata, savana). Ogni elemento parte da −1.
- **Sette relazioni:** una per ogni interazione modellata nell’articolo, ciascuna che spinge l’elemento verso cui punta di una quantità che cresce man mano che l’elemento da cui parte cambia. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland e AMOC → West Antarctica destabilizzano; AMOC → Greenland stabilizza; AMOC → Amazon e West Antarctica → AMOC, il cui segno è incerto, valgono 0, come nell’esempio dell’articolo.
- **Parametri condivisi:** il riscaldamento globale e l’intensità d’interazione $d$, entrambi **In tempo reale**, quindi nell’applicazione desktop si possono cambiare durante la simulazione, e la temperatura critica e la scala temporale di ogni elemento e l’intensità di ogni collegamento, ciascuno impostato in un solo punto nella tabella dei parametri.
- **Configurazione di simulazione «150,000 years»:** Adattivo (Dormand–Prince) con una tolleranza relativa di 1e-8, un campione ogni 100 anni. Konjugate conta il tempo in secondi: qui ogni secondo rappresenta un anno. Simularla per 150.000 secondi.

## Equazioni

### Le equazioni di bilancio

Ogni elemento segue una cuspide, una piega che ha due stati stabili tra le sue due soglie, spinta dal riscaldamento $\Delta T$ e dagli altri elementi (eq. 3 dell’articolo):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

Da solo, un elemento lascia il suo stato inferiore quando $\Delta T$ supera la sua temperatura critica $T_{limit,i}$. Un accoppiamento è nullo finché l’elemento da cui parte è nel suo stato iniziale, $x_j = -1$, e cresce man mano che quell’elemento si ribalta.

### Come contributi di relazioni e termini sorgente

- Il termine sorgente proprio di ogni elemento dà $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Ogni relazione $j \to i$ dà $d\,s_{ij}\,(x_j + 1)/\tau_i$ all’elemento verso cui punta.

**Parametri**: riscaldamento globale $\Delta T$ = 1,6 K sopra il livello preindustriale (`warming`), intensità d’interazione $d$ = 0,16 (`d`). Temperature critiche (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1,55, 5,0, 5,5 e 3,8 K. Scale temporali (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1.865,5, 913,7, 114,2 e 19,0 anni, nel rapporto dell’articolo di 4.900 : 2.400 : 300 : 50 anni, scalate in modo che la Groenlandia da sola, con una temperatura critica di 1,8 °C, passi da −1 a +1 in 4.900 anni con 4 °C di riscaldamento. Intensità dei collegamenti $s_{ij}$ (`sGreenlandAmoc` e così via): Greenland → AMOC 0,64, AMOC → Greenland −0,57, Greenland → West Antarctica 0,77, West Antarctica → Greenland 0,13, AMOC → West Antarctica 0,12, i due collegamenti incerti 0.

## Comportamento atteso

A 1,6 °C con $d$ = 0,16, la Groenlandia supera il centro della sua piega ($x$ = 0) dopo 51.700 anni e l’Antartide occidentale, trascinata da essa, dopo 75.200 anni; entrambe si assestano vicino a +1,16. L’AMOC si indebolisce fino a −0,74 senza ribaltarsi, e l’Amazzonia resta a −0,91. Un elemento conta come ribaltato quando si assesta sopra $1/\sqrt{3}$, come nell’articolo.

Simulato a 1,4, 1,5, 1,6 e 1,7 °C e con intensità d’interazione di 0,08, 0,16 e 0,24, il modello riproduce ogni pannello della fig. 3 dell’articolo: nulla si ribalta a 1,4 o 1,5 °C; a 1,6 e 1,7 °C la Groenlandia si ribalta da sola a 0,08, porta con sé l’Antartide occidentale a 0,16, e l’Antartide occidentale e l’AMOC a 0,24. Con l’interazione più forte la Groenlandia si ribalta più tardi, dopo 95.300 anni invece di 51.700 a 1,6 °C, perché l’AMOC che si indebolisce la raffredda di più, ma poi porta con sé due elementi. In tutte queste simulazioni gli stati differiscono al massimo di 0,000027 da una soluzione indipendente ottenuta con DOP853 di SciPy a una tolleranza di 1e-10.

## Semplificazioni

- È un modello concettuale, non una proiezione: ogni elemento è un solo numero con due stati, e l’articolo stesso avverte che i tempi assoluti non vanno presi alla lettera; ha senso solo il loro confronto.
- La temperatura critica della Groenlandia è 1,55 °C. Il supplemento dell’articolo la riporta come 1,6 °C, ma a esattamente 1,6 °C di riscaldamento la Groenlandia si trova allora sul bordo della sua piega e non si ribalta, mentre la fig. 3 la mostra ribaltarsi. Ogni valore da 1,49 a 1,555 °C riproduce tutta la fig. 3; 1,55 è quello che si arrotonda all’1,6 stampato.
- I parametri sono una sola estrazione dell’insieme dell’articolo, non stime migliori: l’articolo estrae ogni temperatura critica da un intervallo pubblicato (Groenlandia da 0,8 a 3,2 °C, Antartide occidentale da 0,8 a 5,5 °C, AMOC da 3,5 a 6,0 °C, Amazzonia da 3,5 a 4,5 °C) e ogni intensità di collegamento da una consultazione di esperti, milioni di volte.
- Il riscaldamento è mantenuto costante durante una simulazione, come negli esperimenti di equilibrio dell’articolo. Ciò che si è ribaltato resta ribaltato: ripartendo dalla fine della simulazione qui sopra con il riscaldamento riportato a 0 °C, la Groenlandia e l’Antartide occidentale si assestano a +1,02 e +1,11, ancora ribaltate, perché lo stato superiore di una piega dura finché il riscaldamento è sopra zero.
- I due collegamenti dal segno incerto sono lasciati a zero, quindi l’Amazzonia non può seguire l’AMOC. Dando ad AMOC → Amazon il suo valore più grande, 0,4 (`sAmocAmazon`), l’Amazzonia si ribalta a 2,0 °C con $d$ = 0,24, dopo l’AMOC, sebbene la sua temperatura critica sia 3,8 °C.

## Fonti

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: il modello, i suoi intervalli di parametri e la tabella S1 del suo supplemento.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: il software con cui sono stati calcolati i risultati dell’articolo.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: la consultazione di esperti da cui provengono le intensità dei collegamenti.
