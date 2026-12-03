<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Panoramica

Quaranta valori attorno a un anello, ciascuno spinto da una forzante costante, smorzato e trascinato dai suoi vicini: la piccola «atmosfera» che Edward Lorenz scrisse nel 1995 per studiare quanto in fretta le previsioni del tempo perdono qualità. Con una forzante di 8 è caotica, un piccolo errore raddoppia in circa 0,42 unità di tempo (Sakov e Oke; 2,1 giorni con i 5 giorni per unità di Lorenz), ed è diventata il test di riferimento dei metodi con cui i centri meteorologici tengono una previsione al passo con le osservazioni. Eseguitela così com’è per vedere onde crescere da un anello a riposo; seguite una registrazione di letture rumorose con lo stimatore del gemello in tempo reale per vedere una previsione tenuta in rotta, compresi i siti che nessuno legge.

## Struttura del modello

- **Da Site 1 a Site 40:** un nodo per ogni sito dell’anello, ciascuno con il suo valore $x$ e una copia del valore del vicino di sinistra (`left`).
- **Tre relazioni verso ogni sito:** dal vicino di destra, $x_{k+1}$ per la copia che il sito tiene di $x_{k-1}$; dal vicino di sinistra, meno $x_{k-1}$ per la copia propria di quel vicino, $x_{k-2}$; e una che imposta la copia del sito al valore del vicino di sinistra. 120 in tutto.
- **Termine proprio di ogni sito:** la forzante meno il suo valore, $F - x_k$.
- **Parametro condiviso:** la forzante `forcing`, 8, **Live**, così nell’app desktop si può cambiare mentre la simulazione procede (da 0 a 16).
- **Configurazione di simulazione «30 time units»:** Adattivo (Dormand–Prince) con una tolleranza relativa di 1e-8, un passo globale di 0,001 e un campione ogni 0,01. Eseguitela per 30. I valori non hanno unità; un’unità di tempo sono i 5 giorni che le diede Lorenz, scritta come un secondo.
- **Stato iniziale:** ogni sito a 8, lo stato stazionario dell’anello, e Site 1 (in rosso) a 8,01.
- **Configurazione del gemello in tempo reale:** conservata con l’esempio per la registrazione `lorenz96Readings.csv` (sotto): la lettura di ogni sito, da `site1` a `site40`, associata al suo valore e stimata, così **Gemello in tempo reale** si apre con essa pronta.

## Equazioni

### Le equazioni di bilancio

Il modello di Lorenz, per $k = 1, \dots, 40$ attorno all’anello ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$):

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

I termini quadratici portano i valori attorno all’anello, come un’avvezione, e conservano l’energia totale $\tfrac{1}{2}\sum x_k^2$; il termine lineare la smorza e la forzante la alimenta.

### Come contributi di relazioni e termini sorgente

Una relazione in Konjugate collega due nodi, e il termine quadratico moltiplica valori di tre siti diversi da quello di $k$. Perciò ogni sito tiene una copia del valore del vicino di sinistra, $\ell_k = x_{k-1}$, e il termine è diviso fra i due vicini:

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{dal sito } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{dal sito } k-1} \; \underbrace{-\,x_k + F}_{\text{termine proprio}}$$

La copia è un Update: viene impostata alla fine di ogni passo globale, quindi dentro un passo mantiene il valore dell’inizio del passo, e un vicino viene letto fino a un passo in ritardo. Con il passo globale di 0,001 questo sposta l’anello dal Lorenz-96 esatto di 0,002 (media quadratica sui siti) dopo 0,05, il tempo fra le letture nel gemello qui sotto, e di 0,09 dopo un’unità di tempo; una simulazione esatta partita a 0,002 di distanza si è spostata di 0,035 dopo un’unità di tempo. Un passo globale più grande rende la differenza proporzionalmente più grande. Ogni sito lascia assestare i suoi Update, così un valore messo dall’esterno (lo stimatore del gemello che sposta le sue copie) ha subito la sua copia reimpostata.

## Comportamento atteso

Dal riposo a 8 con Site 1 spinto, la spinta cresce attorno all’anello: a $t = 1$ i valori sono fra 4,4 e 10,9 e a $t = 2$ fra −7,8 e 10,2, e da lì in poi è caotico. Dopo $t = 10$ i valori hanno media 2,46 e deviazione standard 3,69 (Sakov e Oke: 2,34 e 3,66, su una simulazione molto più lunga). Abbassate la forzante durante la simulazione per vedere ciò che descrive Lorenz: per forzanti molto piccole ogni sito decade al valore stazionario $F$, per forzanti un po’ più grandi la maggior parte delle simulazioni si ripete, e per forzanti ancora più grandi l’anello è caotico.

L’esperimento gemello di Sakov e Oke: una simulazione «vera» dell’anello, da uno stato sul suo attrattore, letta in ogni sito ogni 0,05 con un rumore di 1 per 50 unità di tempo, è `examples/dataSources/lorenz96Readings.csv`. L’esempio conserva per essa la configurazione di un gemello in tempo reale: **Stimare** su ogni sito con quel rumore, 40 membri, un passo a ogni lettura, e ogni sito libero di derivare di 0,06 per passo oltre quanto dice il modello (16,1 all’ora, come lo scrive la vista per ingegneri). Nella finestra del gemello, **Dimostrazioni** › **Un anello caotico** apre l’esempio e gli riproduce la registrazione alla velocità con cui il gemello riesce a seguire, circa tre minuti, poiché ogni passo richiede più tempo dei 0,05 di dati che copre. Il suo avviso di deriva è disattivato: su un anello caotico il modello da solo si allontana dalle letture in un paio di secondi qualunque cosa faccia il gemello, quindi l’avviso sarebbe sempre acceso. Ciò che dice che il gemello funziona è quanto la sua stima resta vicina alla verità, e misurarlo richiede una verità nota; nella sala, il salto di ogni sito a ogni passo resta entro la dispersione delle sue letture. Un sito appare comunque di tanto in tanto inclinato sopra o sotto le sue letture, per la stessa ragione, e poi torna; la stima resta al passo. In media sui passi dopo 20 unità di tempo, la stima del gemello è a 0,30 dalla verità (media quadratica sui siti), un terzo dell’errore proprio delle letture, 1,0; una stima con la media di lungo periodo sarebbe a 3,6. Un filtro di Kalman d’insieme indipendente in NumPy, con la stessa deriva, dà 0,290 ± 0,017 su cinque simulazioni con le stesse letture. Il filtro di Sakov e Oke, che moltiplica la dispersione dei membri per 1,06 dopo ogni passo al posto della deriva, dà 0,22 (0,217 su queste letture). Con una deriva di 0,03 la simulazione del gemello ha tenuto la rotta (0,34), ma una delle cinque simulazioni NumPy l’ha persa; con più deriva l’errore del gemello cresce (0,33 a 0,1, 0,44 a 0,25). Con 28 membri una deriva di 0,06 perde la rotta e 0,1 dà 0,47, contro 0,24 con l’inflazione di 1,08 di Sakov e Oke. Leggendo solo un sito su due, una deriva di 0,06 perde la rotta; a 0,1 il gemello è a 0,43 dalla verità sui siti che legge e a 0,51 su quelli che non legge mai (un’inflazione di 1,10 dà 0,36 e 0,43).

## Semplificazioni

- Un vicino viene letto fino a un passo globale in ritardo (sopra). L’esempio usa un passo di 0,001; un passo di 0,01 renderebbe la differenza dieci volte più grande.
- I valori di Lorenz sono adimensionali e non rappresentano alcuna grandezza precisa; l’anello è un banco di prova, non un modello meteorologico.
- Lo stimatore del gemello è un filtro di Kalman d’insieme stocastico, come nella letteratura con cui è confrontato, ma allarga il suo insieme aggiungendo una deriva casuale a ogni membro, non moltiplicando la dispersione (inflazione), e non ha localizzazione. I suoi numeri sono confrontati con quelli pubblicati a parità di membri e letture, senza affermare che sia lo stesso metodo.

## Fonti

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4–8 settembre 1995, ECMWF, 1–18: il modello e la sua unità di tempo di 5 giorni.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414: l’anello di 40 con una forzante di 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371: l’esperimento gemello con ogni sito letto ogni 0,05, e gli errori del filtro di Kalman d’insieme in esso (le sue figg. 4 e 5); tempo di raddoppio del modello, e media e deviazione standard su una simulazione lunga.
- P. N. Raanes e altri, [DAPPER](https://github.com/nansencenter/DAPPER) (licenza MIT): le impostazioni e gli errori di Sakov e Oke, predisposti in `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724: il filtro con osservazioni perturbate che usa il gemello.
