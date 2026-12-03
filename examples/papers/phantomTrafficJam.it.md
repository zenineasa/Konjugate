<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Panoramica

Ventidue auto girano su un anello di 230 m senza nulla sulla strada che le fermi, e un ingorgo compare lo stesso, poi si sposta all’indietro lungo l’anello. Questo esempio ricostruisce l’esperimento della strada ad anello di Sugiyama et al. (2008) a partire da equazioni di inseguimento e costanti pubblicate, e a 300 secondi mette l’auto 1 sotto il pilota automatico FollowerStopper di Stern et al. (2018), che dissolve l’ingorgo.

## Struttura del modello

- **Car 1 (autopilot) … Car 22:** un nodo per auto, con la sua posizione $x$ (m, misurata lungo l’anello) e la sua velocità $v$ (m/s). Le auto partono distanziate di 10,45 m, alla velocità stazionaria dell’anello di 6,276 m/s (22,6 km/h); l’auto 1 parte 1 m/s più lenta, la piccola perturbazione da cui cresce l’ingorgo.
- **Car $k+1$ → Car $k$:** una relazione da ogni auto verso l’auto che la segue, che porta la legge di guida. L’ultima, Car 1 → Car 22, aggiunge la lunghezza dell’anello alla distanza, così che l’auto 22 segua l’auto 1 attraverso la linea di partenza.
- **Parametri condivisi:** le cinque costanti di guida (sensibilità $a$, peso dell’inseguimento del veicolo davanti $b$, velocità massima, lunghezza dell’auto, scala di distanziamento), la lunghezza dell’anello e le impostazioni del pilota automatico, ciascuna impostata in un solo punto nella tabella dei parametri. La velocità impostata del pilota automatico è **In tempo reale**: nell’applicazione desktop si può cambiare durante la simulazione, o associare a un controller di gioco.
- **Configurazione di simulazione «Ring road»:** Runge–Kutta 4 con un passo di 0,02 s, un campione ogni 0,1 s. Simularla per 450 secondi per vedere l’ingorgo formarsi e poi sparire.

## Equazioni

### Le equazioni di bilancio

Ogni conducente umano segue la legge Bando-FtL, un modello di velocità ottimale con un termine di inseguimento del veicolo davanti, dove $s$ è la distanza dall’auto davanti e $v_\ell$ la sua velocità:

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ è la funzione di velocità ottimale di Bando et al. (1995, eq. 24), $\tanh(\Delta x - 2) + \tanh 2$ nelle loro unità, scalata qui sulla velocità massima $v_{max}$ e sulla scala di distanza $d$; loro misurano la distanza $\Delta x$ da auto ad auto e trascurano la lunghezza delle auto, mentre qui $s$ è lo spazio tra i paraurti. Con $b = 0$ la legge è la loro, e mostrano che il flusso uniforme è instabile quando $V'(s) > a/2$ (la loro eq. 12); con il termine di inseguimento del leader lo stesso calcolo dà $V'(s) > a/2 + b/s^2$. Su questo anello $V'(s)$ vale 1,64 al secondo contro 0,81, quindi il flusso uniforme non può durare; con 22 auto servirebbe una sensibilità $a$ superiore a 2,05 al secondo per mantenerlo.

Da 300 secondi l’auto 1 segue invece il comando FollowerStopper $u$ con una risposta del primo ordine, $\dot{v} = (u - v)/\tau$. Il comando vale 0 quando la distanza è entro il limite di arresto, la velocità impostata $U$ quando è oltre il limite di sicurezza, e in mezzo passa linearmente verso $\bar{v} = \min(\max(v_\ell, 0), U)$ e poi verso $U$, attraverso tre limiti che si allargano quando l’auto si avvicina:

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### Come contributi di relazioni e termini sorgente

- Il termine sorgente proprio di ogni auto dà $\dot{x} = v$.
- Ogni relazione Car $k+1$ → Car $k$ dà il $\dot{v}$ dell’auto $k$, leggendo posizioni e velocità di entrambe le auto; Car 1 → Car 22 legge anche la lunghezza dell’anello. Car 2 → Car 1 contiene entrambe le leggi, scelte in base al tempo di simulazione: la legge umana prima di `tOn`, il pilota automatico dopo.

**Parametri**: $a$ = 0,5 al secondo (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9,28 m/s (`vMax`), $\ell_{car}$ = 4,5 m (`carLength`), $d$ = 2,5 m (`spacingScale`), lunghezza dell’anello 230 m (`ringLength`); per il pilota automatico $U$ = 6 m/s (`setSpeed`), attivazione a 300 s (`tOn`), $\tau$ = 0,73 s (`tau`), $\Delta x^0$ = 4,5, 5,25, 6,0 m (`xa`, `xb`, `xc`) e $d_j$ = 1,5, 1,0, 0,5 m/s² (`da`, `db`, `dc`).

## Comportamento atteso

Il flusso uniforme è instabile: la dispersione delle velocità delle auto (la loro deviazione standard) supera 1 m/s dopo 39 secondi, e una fascia di auto lente e ammassate si forma e si sposta all’indietro lungo l’anello. A regime, tra 400 e 600 secondi di una simulazione senza pilota automatico (impostare `tOn` oltre la fine della simulazione), l’ingorgo arretra a 23,4 km/h, le velocità delle auto vanno da 6,1 a 31,3 km/h e l’anello smaltisce 1.934 auto all’ora. Sugiyama et al. hanno filmato un ingorgo che arretrava a circa 20 km/h, con auto che si fermavano del tutto e raggiungevano circa 40 km/h fuori da esso.

Konjugate segnala il modello con un avviso, che cresce «qualunque sia il passo»: un’amplificazione di 1,00173 per passo di 0,02 s, ovvero 0,0865 al secondo. È l’instabilità del traffico stessa, non un’instabilità numerica. Linearizzando l’anello si ottiene un tasso di crescita di 0,0879 al secondo, e una simulazione avviata da una perturbazione molto più piccola cresce a 0,0869 al secondo. Su 600 secondi le velocità differiscono al massimo di 0,0000095 m/s da una soluzione indipendente ottenuta con DOP853 di SciPy a una tolleranza di 1e-10.

Quando l’auto 1 passa al pilota automatico a 300 secondi, la dispersione delle velocità scende sotto 1 m/s 29 secondi dopo e sotto 0,01 m/s 83 secondi dopo il passaggio; ogni auto allora viaggia a 6 m/s e l’anello smaltisce 2.066 auto all’ora. Qualsiasi velocità impostata fino a 6 m/s elimina l’onda; da 6,5 m/s, sopra la velocità stazionaria propria dell’anello, l’onda sopravvive. Stern et al. hanno misurato lo stesso andamento sul loro anello reale: la dispersione delle velocità è scesa da 3,31 m/s a 0,67 e 0,64 m/s con velocità impostate di 7,0 e 7,5 m/s, ed è risalita a 1,56 m/s a 8,0 m/s. Il loro anello aveva 21 auto su 260 m, quindi i numeri non si possono confrontare uno a uno.

## Semplificazioni

- I conducenti sono identici e perfettamente costanti, senza errori casuali, quindi le auto più lente del modello rallentano a 6,1 km/h dove quelle reali si fermavano, e una volta che il pilota automatico ha regolarizzato il flusso la dispersione delle velocità scende a zero, cosa mai successa su un anello reale.
- Le costanti $a$, $b$, $\ell_{car}$ e $d$ sono quelle che Kardous et al. riportano per questo modello, tipiche delle calibrazioni su esperimenti ad anello. Nessuno dei due articoli indica $v_{max}$: 9,28 m/s è ricavato dai margini di stabilità che Hayat, Piccoli e Xiang danno per esso a una distanza di 10,4 m, una deduzione e non un valore pubblicato. La velocità stazionaria del modello, 22,6 km/h, è inferiore ai 30 km/h che ai conducenti era stato chiesto di mantenere.
- Con le stesse costanti l’anello di Stern et al. (21 auto su 260 m) è appena instabile: nessuna onda visibile si forma entro dieci minuti, mentre quella reale si è formata dopo 79 secondi.
- Acceleratore e freno dell’auto con pilota automatico sono un unico ritardo del primo ordine di 0,73 s, scelto per corrispondere al tempo di salita di 1,6 s che Stern et al. riportano per il suo regolatore di velocità.
- Un anello non ha corsie, rampe né cambi di corsia: lo si usa proprio perché elimina ogni altra causa di ingorgo.

## Fonti

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001: l’esperimento.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221: il FollowerStopper e i suoi risultati misurati.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035: il modello a velocità ottimale, la sua funzione di velocità (eq. 24) e quando il flusso uniforme è instabile (eq. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913): il modello Bando-FtL e le sue costanti.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381): i margini di stabilità da cui è ricavata la velocità massima.
