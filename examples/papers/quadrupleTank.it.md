<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Panoramica

Quattro serbatoi d’acqua e due pompe, un banco di laboratorio costruito da Karl Henrik Johansson (2000) per insegnare il controllo multivariabile. Ogni pompa riempie direttamente un serbatoio inferiore e, tramite la sua valvola, il serbatoio superiore dall’altro lato, che si svuota nell’altro serbatoio inferiore. Due regolatori PI mantengono i due livelli inferiori. Impostando le valvole in un modo il banco è facile da controllare; impostandole nell’altro lo stesso banco ha uno zero nel semipiano destro: spingendo di più una pompa, il livello che alimenta per primo sale, poi scende, e un regolatore tarato per il caso facile si arrende.

## Struttura del modello

- **Tank 1, Tank 2 (lower), Tank 3, Tank 4 (upper):** un nodo per serbatoio, ciascuno con uno stato, il suo livello $h$ in cm. Ciascuno si svuota attraverso il foro sul fondo.
- **Pump 1, Pump 2:** un nodo per pompa con il suo regolatore PI. Ciascuna tiene due stati: il livello letto dal suo regolatore ($m$, attraverso un sensore di livello con un ritardo di 1 s) e l’integrale del suo errore (`integral`).
- **Otto relazioni:** ogni pompa verso il suo serbatoio inferiore (la quota $\gamma$ della sua portata fissata dalla valvola) e verso il serbatoio superiore dall’altro lato (il resto, $1-\gamma$); Tank 3 che si svuota in Tank 1 e Tank 4 in Tank 2; e ogni sensore di livello, Tank 1 → Pump 1 e Tank 2 → Pump 2.
- **Parametri condivisi:** ogni costante in un solo punto nella tabella dei parametri. Le due valvole, le tensioni manuali delle due pompe, i due riferimenti e gli interruttori di accensione dei due regolatori sono **In tempo reale**, quindi nell’applicazione desktop si possono cambiare durante la simulazione. Il riferimento di Tank 1 sale di 2 cm dopo 100 s.
- **Configurazione di simulazione «600 seconds»:** Adattivo (Dormand–Prince) con una tolleranza relativa di 1e-8, un campione ogni secondo. Simularla per 600 s. Le unità sono cm, s e V, come nell’articolo.

## Equazioni

### Le equazioni di bilancio

Le equazioni del banco, come le scrivono Johansson e colleghi (1999), con $q_i = a_i\sqrt{2 g h_i}$ la portata uscente dal serbatoio $i$ e $v_1$, $v_2$ le tensioni delle pompe:

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

La tensione di ogni pompa è il suo valore manuale più un regolatore PI sul livello del suo serbatoio inferiore, misurato in volt da un sensore di guadagno $k_c$:

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Linearizzato attorno a un punto di lavoro, i due zeri finiti della matrice di trasferimento del banco sono le radici di

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

con $T_i = (A_i/a_i)\sqrt{2h_i/g}$. Uno dei due è nel semipiano destro, e il banco a fase non minima, quando $\gamma_1 + \gamma_2 < 1$.

### Come contributi di relazioni e termini sorgente

- Il termine sorgente proprio di ogni serbatoio dà $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pump $i$ → il suo serbatoio inferiore dà $\gamma_i k_i v_i / A$, e → il serbatoio superiore dall’altro lato $(1-\gamma_i) k_i v_i / A$, con $v_i$ ricavato dagli stati propri della pompa come sopra.
- Tank 3 → Tank 1 e Tank 4 → Tank 2 danno $a\sqrt{2 g \max(h, 0)}/A$ del serbatoio sopra al serbatoio sotto.
- Ogni sensore dà $(h - m)/\tau_s$ al livello misurato della sua pompa, e il termine sorgente proprio di ogni pompa integra $r - m$ finché il suo regolatore è acceso.

**Parametri**: aree dei serbatoi (da `area1` a `area4`) 28, 32, 28 e 32 cm²; aree dei fori (da `a1` a `a4`) 0,071, 0,057, 0,071 e 0,057 cm²; `g` 981 cm/s²; guadagno del sensore `kc` 0,5 V/cm, ritardo del sensore `tauS` 1 s. Nel punto di lavoro a fase minima P−: guadagni delle pompe `k1`, `k2` 3,33 e 3,35 cm³/(V s), valvole `gamma1`, `gamma2` 0,70 e 0,60, tensioni delle pompe `v1`, `v2` 3,00 V, regolatori `kp1` 3,0 con `ti1` 30 s e `kp2` 2,7 con `ti2` 40 s. Nel punto a fase non minima P+ le impostazioni dell’articolo sono `k1`, `k2` 3,14 e 3,29, `gamma1`, `gamma2` 0,43 e 0,34, `v1`, `v2` 3,15 V, e `kp1` 1,5 con `ti1` 110 s e `kp2` −0,12 con `ti2` 220 s (una fonte riporta −0,1).

## Comportamento atteso

L’esempio parte in P− con entrambi i regolatori accesi: a 3,00 V su entrambe le pompe i livelli si fermano a 12,26, 12,78, 1,63 e 1,41 cm (il punto di lavoro dell’articolo: 12,4, 12,7, 1,8 e 1,4 cm). Dopo 100 s il riferimento di Tank 1 sale di 2 cm, 1 V al sensore. Tank 1 lo segue con una piccola sovraelongazione, con un picco a 7,19 V, ed entrambi i livelli sono entro 0,05 V dai loro riferimenti 46 s dopo il gradino ed entro 0,02 V dopo 70 s; Tank 2 si muove al massimo di 0,15 cm.

In P+ con le impostazioni P+ dell’articolo lo stesso gradino impiega circa 2.400 s ad assestarsi entro 0,05 V, e Tank 2 oscilla di 3 cm nel frattempo. Senza i regolatori, in P+, alzare la pompa 1 di 0,5 V e abbassare la pompa 2 di 0,5 V fa salire Tank 1 di 0,27 cm nei primi 27 s, poi lo fa scendere sotto il livello di partenza dopo 70 s e assestarsi 0,90 cm più in basso: lo zero nel semipiano destro in $s = +0.013$ s⁻¹. In P− lo stesso cambiamento fa salire Tank 1 in modo costante di 1,13 cm.

Impostando Valve 1 a 0,43 e Valve 2 a 0,34 a 300 s mentre girano i regolatori P−, questi si arrendono: circa tre minuti dopo la pompa 2 è a 0 V e ci resta, Tank 3 è vuoto, e Tank 2, alimentato dalla pompa 1 attraverso Tank 4, supera i 20 cm e si assesta a 38,9 cm, mentre Tank 1 mantiene il suo riferimento. Con i regolatori impostati nello stesso momento sulle impostazioni P+ dell’articolo, entrambi i livelli tengono, con Tank 2 che oscilla di 3,9 cm, e si assestano entro 0,05 V dopo circa 2.500 s. Linearizzato ai livelli dell’articolo, le costanti di tempo del modello sono 62,7, 90,3, 23,9 e 30,0 s in P− e 63,2, 91,4, 39,0 e 56,1 s in P+ (l’articolo: 62, 90, 23, 30 e 63, 91, 39, 56 s), e i suoi guadagni statici 2,6, 1,5, 1,4 e 2,8 in P− e 1,5, 2,5, 2,6 e 1,6 in P+ (l’articolo: 2,6, 1,5, 1,4, 2,8 e 1,5, 2,5, 2,5, 1,6); in queste simulazioni i livelli differiscono al massimo di 0,000001 cm da una soluzione indipendente ottenuta con DOP853 di SciPy a una tolleranza di 1e-10.

## Semplificazioni

- Le costanti sono quelle del banco dell’articolo. I livelli a cui il modello si ferma, ricavati da esse, differiscono dai punti di lavoro dell’articolo al massimo di 0,17 cm.
- Una pompa non può girare all’indietro e un serbatoio non può contenere meno di niente, ma nulla impedisce a un serbatoio di riempirsi troppo: i serbatoi del banco reale traboccherebbero prima di 38,9 cm.
- I regolatori non hanno alcuna protezione contro il windup dell’integratore, quindi uno saturo continua ad accumulare il suo integrale.
- Il ritardo di 1 s dei sensori di livello è nostro; nessuna delle fonti ne indica uno.
- Gli zeri sono ricavati dalle equazioni e dalle costanti dell’articolo, non citati da esso.

## Fonti

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465: il banco, il suo modello, i suoi punti di lavoro e i suoi regolatori PI.
- K. H. Johansson, A. Horch, O. Wijk, A. Hansson (1999), [Teaching multivariable control using the quadruple-tank process](https://people.kth.se/~kallej/papers/quadtank_cdc99.pdf), 38th IEEE Conference on Decision and Control: le equazioni del modello e quando è a fase non minima.
- Q. Saeed, V. Uddin, R. Katebi (2010), [Multivariable predictive PID control for quadruple tank](https://strathprints.strath.ac.uk/42140/), World Academy of Science, Engineering and Technology 43: le costanti, i punti di lavoro e le impostazioni PI dell’articolo, citati.
- M. K. Wafi, B. L. Widjiantoro (2023), [Distributed estimation with decentralized control for quadruple-tank process](https://arxiv.org/abs/2304.04763): le stesse costanti e gli stessi punti di lavoro, e le costanti di tempo e le matrici di trasferimento dell’articolo, citati.
