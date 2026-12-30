<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Panoramica

La versione incomprimibile di Pump Suction Hydraulics, accanto a quella comprimibile. Lo stesso serbatoio, gli stessi tubi, raccordi, stantuffo pulsante e letture di NPSH, ma senza la comprimibilità artificiale e senza lo smorzamento lineare aggiuntivo di cui la versione comprimibile aveva bisogno per restare stabile con Eulero esplicito. La pressione di ogni giunzione, e la pressione di aspirazione della pompa, è determinata a ogni istante in modo che ciò che entra sia uguale a ciò che esce: l’acqua non si accumula nelle giunzioni, e le tre portate nei tubi sono un’unica portata, la richiesta dello stantuffo. La continuità legge solo le portate, che cambiano attraverso i loro tassi, quindi Konjugate la deriva una volta per raggiungere le pressioni (indice 2).

## Struttura del modello

- **Tank:** la pressione sulla superficie del liquido, una condizione al contorno quasi fissa come nella versione comprimibile.
- **Suction Line 1 / 2 / 3:** ciascuna un `flowRate`, accelerato dalla differenza di pressione ai suoi capi meno il suo attrito di Darcy–Weisbach, come nella versione comprimibile ma senza il suo smorzamento aggiunto.
- **Suction Manifold Junction / Branch Junction:** ciascuna una `pressure`, uno stato algebrico: 0 = la portata in ingresso meno la portata in uscita.
- **Pump:** la sua `pressure` di aspirazione, uno stato algebrico che fa erogare a Suction Line 3 esattamente la richiesta dello stantuffo, più le letture `npshHead`, `pressureAveraged` e `npshDesign` come nella versione comprimibile. La richiesta, un seno raddrizzato a semionda alla frequenza dell’albero, portato a regime con una rampa nel primo secondo, qui è un’equazione anziché un programma.

La configurazione di simulazione è Adattivo con una tolleranza relativa di $10^{-9}$, 20 s, senza sottopassi.

## Equazioni

### Inertanza del fluido (per linea di aspirazione)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Continuità (per giunzione e alla pompa)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Derivata una volta, la continuità dice che i tassi di variazione delle portate sono uguali, il che, con le equazioni di inertanza, dà ogni pressione a ogni istante. Gli spigoli della richiesta, dove il seno si spegne e dove la rampa termina, sono localizzati come eventi.

## Comportamento atteso

La portata segue la richiesta fin dall’inizio: le tre portate concordano entro circa $10^{-12}$ della portata di picco e seguono la richiesta entro circa $10^{-11}$ di essa. Ogni portata, pressione e lettura è entro circa $10^{-9}$ (rispetto al suo intervallo) da una soluzione indipendente SciPy Radau, e la suite di benchmark la confronta anche con OpenModelica. Nella finestra a regime (16–20 s):

| Grandezza | Intervallo | Media |
| --- | ---: | ---: |
| `npshHead` (m) | 4,10 – 6,60 | 5,35 |
| `npshDesign` (m, con un margine di sicurezza di 1 m) | 3,32 – 5,10 | 4,34 |
| `pressure` di Pump (kPa) | 77,6 – 128,6 | 102,0 |

Il margine è di circa 1,6 m superiore ai 3,76 m della versione comprimibile: lo smorzamento aggiunto di quella versione, dimensionato per le esigenze di Eulero esplicito, costa prevalenza che l’attrito reale non costa. La sua pulsazione qui è maggiore, perché nelle giunzioni nulla attenua gli impulsi dello stantuffo.

## Semplificazioni

L’acqua è incomprimibile e i tubi rigidi, quindi un’onda di pressione attraversa la linea istantaneamente; le pressioni della versione comprimibile sono in ritardo dove queste non lo sono. Come nella versione comprimibile, è modellato un solo ramo rappresentativo, e il fattore di attrito è l’approssimazione esplicita di Colebrook.
