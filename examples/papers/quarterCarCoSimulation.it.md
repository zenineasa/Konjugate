<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Panoramica

Un quarto di automobile, la scocca sulla sospensione e la ruota sul pneumatico, che passa su un gradino di 10 cm nella strada ed è divisa in due simulatori che si scambiano valori solo a ogni macropasso: il problema di riferimento di co-simulazione di Sadjina, Kyllingstad, Skjong e Pedersen (2017). Ogni simulatore procede da solo tra uno scambio e l’altro, quindi i due non concordano mai esattamente sull’energia che passa tra loro, e l’accoppiamento aggiunge energia che nessuna parte dell’auto contiene. L’esempio misura quell’energia durante la simulazione, dai quattro valori che i due simulatori si scambiano e da nient’altro.

## Struttura del modello

- **Chassis (S1):** la sola massa della scocca, con la sua posizione e la sua velocità. Il suo ingresso è la forza della sospensione, mantenuta su ogni macropasso; la sua uscita è la sua velocità.
- **Suspension and wheel (S2):** la molla e lo smorzatore della sospensione, la ruota e il pneumatico sulla strada, con la posizione della scocca che integra da sé, la posizione e la velocità della ruota, la velocità della scocca ricevuta e la forza della sospensione che comunica. Procede in 10 sottopassi per macropasso, come l’Euler esplicito dell’articolo con un micropasso di un decimo del macropasso.
- **Coupling energy:** l’energia che l’accoppiamento ha aggiunto, con i due valori di accoppiamento del passo precedente.
- **Quattro relazioni:** la forza della sospensione verso la scocca, la velocità della scocca verso S2 e i valori di accoppiamento verso il controllo dell’energia.
- **Parametri condivisi:** ogni costante in un solo punto della tabella dei parametri. L’altezza della strada è **In tempo reale**: nell’app desktop si può cambiare mentre la simulazione procede, e ogni cambio di altezza è un nuovo gradino su cui l’accoppiamento può sbagliare.
- **Configurazione di simulazione «Macro step 1 ms»:** Euler, node by node, con un passo globale di 1 ms, il macropasso, e un campione a ogni macropasso. Eseguitela per 4 s. Ogni nodo legge gli altri com’erano all’inizio del passo globale, cioè esattamente una co-simulazione con gli ingressi costanti su ogni macropasso; cambiate il passo globale per cambiare il macropasso.

## Equazioni

### Le equazioni di bilancio

Il quarto di auto (l’eq. 18 dell’articolo), con $z_c$ e $z_w$ le altezze della scocca e della ruota e $z$ quella della strada:

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 riceve $F_c$ e restituisce $\dot{z}_c$; S2 riceve $\dot{z}_c$ e restituisce $F_c$ (eq. 20). Ciascuno mantiene ciò che ha ricevuto da $t_i$ a $t_{i+1}$. L’energia che l’accoppiamento aggiunge sul macropasso è

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

l’energia residua dell’articolo (la sua eq. 10) con il segno dell’energia aggiunta: zero quando l’accoppiamento trasmette esattamente ciò che riceve.

### Come contributi di relazioni e termini sorgente

- Il termine sorgente proprio della scocca dà $\dot{z}_c = v_c$; la relazione da S2 dà $\dot{v}_c = -F_c/m_c$, con $F_c$ come S2 l’ha comunicata all’inizio del passo.
- I termini sorgente propri di S2 danno $\dot{z}_c = u$, $\dot{z}_w = v_w$ e $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, con $F$ la forza di molla e smorzatore dai suoi stati e dalla velocità ricevuta $u$, e fissano la forza comunicata con la stessa formula alla fine di ogni passo.
- La relazione dalla scocca fissa $u$, la velocità che S2 mantiene nel passo successivo.
- Il controllo dell’energia conserva $u$ e $F$ del passo precedente e aggiunge $u_{\text{before}}\,F - F_{\text{before}}\,u$ come tasso, quindi somma l’energia con un macropasso di ritardo.

**Parametri**: `mc` 400 kg, `mw` 40 kg, `kc` 15.000 N/m, `kw` 150.000 N/m, `dc` 1.000 N s/m, `nd` 0,5 (smorzamento lineare) e l’altezza della strada `road` 0,1 m, la tabella II dell’articolo. Tutto parte da fermo all’altezza 0, quindi la molla del pneumatico contiene 750 J all’inizio.

## Comportamento atteso

La scocca sale a 16,2 cm dopo 0,48 s ed è di nuovo entro 1 mm dai 10 cm del gradino a 3,94 s. In quei 4 s con un macropasso di 1 ms, l’energia dell’accoppiamento arriva a 6,35 J, contro i 750 J immagazzinati nel pneumatico all’inizio. L’articolo riporta 6,4 J. 5,48 J sono aggiunti nel primo mezzo secondo, mentre passa tra i due simulatori la maggior parte dell’energia.

Rispetto allo stesso quarto di auto come un unico modello, eseguito con Adaptive a una tolleranza relativa di 1e-12, la potenza che la scocca passa alla sospensione, $\dot{z}_c F_c$, è sbagliata in media di 1,23 W sui 4 s, e vale in media 0,39 W dove il modello unico non ne dà. L’articolo riporta 1,3 W e 0,4 W. Metà della potenza per passo del controllo dell’energia, che l’articolo usa per stimare il primo errore dai soli valori di accoppiamento, vale in media 1,15 W. Con lo smorzatore non lineare dell’articolo ($d_c$ = 900, $n_d$ = 1,5), eseguito per 2 s, i tre valori sono 0,60 W, 3,6 W e 4,8 J; l’articolo riporta 1, 4 e 5 a una cifra.

L’errore cresce di pari passo con il macropasso: a 0,1 ms la potenza è sbagliata in media di 0,121 W, a 1 ms di 1,23 W e a 10 ms di 14,5 W, come mostra la figura 4 dell’articolo. Eseguita abbastanza a lungo, la co-simulazione si smorza con un macropasso di 53,0 ms e cresce senza fine con 53,5 ms. L’articolo dice che diventa instabile intorno a 58,5 ms; in una simulazione di 4 s, la forza più grande dell’ultimo secondo supera per la prima volta la più grande del primo secondo tra 58,5 e 59 ms.

## Semplificazioni

- La strada è un unico gradino all’inizio, come nell’articolo; l’auto non si muove lungo la strada.
- L’uscita di S1, la velocità della scocca sotto una forza mantenuta, è esatta: l’Euler esplicito integra esattamente un’accelerazione costante. Solo S2 commette un errore proprio, con i suoi 10 sottopassi di Euler.
- Il controllo dell’energia usa la regola del rettangolo dell’articolo, un valore per macropasso, e lo aggiunge con un macropasso di ritardo.
- L’eq. 10 dell’articolo presa alla lettera, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ con l’ingresso $-F_c$ di S1, dà gli stessi 6,35 J con il segno opposto; l’energia che l’articolo riporta come aggiunta è questa.
- L’articolo non dice quanto dura il caso lineare; 4 s, la durata della sua figura 6, danno i suoi numeri.
- Il macropasso adattivo dell’articolo, il metodo che propone, non fa parte di questo esempio: qui ogni macropasso è uguale.

## Fonti

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([preprint](https://arxiv.org/abs/1602.06434)): il problema di riferimento, la sua divisione in due simulatori, i suoi parametri, l’energia residua e i suoi risultati con un macropasso costante.
