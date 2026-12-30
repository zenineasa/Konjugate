<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Panoramica

La versione rigida di Four Bar Linkage, accanto alla versione a molle. La stessa geometria manovella-bilanciere, la stessa manovella a velocità regolabile in tempo reale, ma le due aste sono esatte: il perno biella-bilanciere C viene collocato a ogni istante dove le lunghezze di entrambe le aste sono rispettate, invece di esservi tirato da molle-smorzatori rigidi. Le $x$ e $y$ di C sono due stati determinati (scritti **determinato** nella sua scheda, «determinato da 2 condizioni»), e ogni asta è una relazione che non aggiunge nulla a nessuno dei due perni e mantiene solo la propria lunghezza, una condizione elencata sotto **Vale a ogni istante** nella sua scheda, che Konjugate soddisfa con il metodo di Newton a ogni passo. Aprendo entrambe si possono confrontare le aste: quelle della versione a molle si discostano di qualche punto percentuale; queste reggono entro la tolleranza della soluzione.

## Struttura del modello

- **Ground pivot A, Ground pivot D:** fissi, come nella versione a molle.
- **Crank pin B:** azionato da **Crank drive X/Y** attorno ad A alla velocità angolare regolabile in tempo reale (2 rad/s per impostazione predefinita), come nella versione a molle.
- **Coupler-rocker pin C:** le sue $x$ e $y$ sono stati determinati, senza equazione né termini propri; i suoi stati di velocità restano sulla scheda ma non sono usati.
- **Coupler rod:** da B a C, mantiene la propria lunghezza: la condizione $(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2$ con $L_c$ = 3 m.
- **Rocker rod:** da D a C, mantiene la propria lunghezza: la condizione $(x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$ con $L_r$ = 2,5 m.

Le due condizioni e i due stati determinati di C formano un gruppo, due determinati e due rispettate, risolto insieme a ogni valutazione; l’elenco **Condizioni** della barra superiore lo mostra. La configurazione di simulazione è quella della versione a molle (Eulero nodo per nodo, 0,002 s, il perno di manovella semi-implicito), quindi il confronto è a parità di condizioni.

## Equazioni

### Le equazioni che governano

Un’asta rigida tiene due punti a distanza fissa, che è il vincolo che la versione a molle si limita ad approssimare:

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Elevata al quadrato, così non serve alcuna radice quadrata:

$$(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2, \qquad (x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$$

### Come contributi di relazioni e termini sorgente

Nessuna asta contribuisce ad alcuna equazione: ogni relazione mantiene la propria lunghezza come condizione, e le due condizioni insieme trovano $x_C$ e $y_C$, senza che nessuna delle due appartenga a una coordinata, con il metodo di Newton. La manovella è come nella versione a molle:

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Comportamento atteso

Il perno di manovella B descrive il suo cerchio attorno ad A, e C segue la classica curva di biella, oscillando avanti e indietro, come nella versione a molle. In una simulazione di 5 s, la biella resta entro circa $3\times10^{-10}$ e il bilanciere entro circa $1.4\times10^{-10}$ delle loro lunghezze (in termini relativi), e C si trova entro circa $10^{-9}$ m dal punto in cui si incontrano le circonferenze attorno a B e D, sul ramo superiore da cui parte. Nella versione a molle, con la stessa configurazione di simulazione, la biella si discosta fino al 2,66 % e il bilanciere fino al 2,40 %. La versione rigida non ha molle rigide, quindi non ha neppure il limite sul passo che esse impongono.

## Semplificazioni

Il meccanismo si muove nel piano; $z$ e gli stati di orientamento sono mantenuti ma non usati, come nella versione a molle. C non ha massa nella versione rigida: sta dove lo mettono le aste, quindi il modello è cinematico, senza forze nelle aste. Il metodo di Newton segue il ramo da cui parte C; un meccanismo azionato attraverso una posizione in cui le aste si allineano non avrebbe lì una soluzione unica, e questo non la raggiunge mai. La leggera deriva verso l’esterno della manovella con Eulero esplicito, segnalata nella versione a molle, è presente anche qui, ma le aste restano esatte.
