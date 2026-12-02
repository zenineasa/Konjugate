<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tank Calibration

## Panoramica

Un serbatoio con 50 kg d’acqua viene scaldato da un riscaldatore elettrico da 1 kW e perde calore verso la stanza, ma i due numeri che ne decidono il comportamento (quanto calore serve per scaldare il serbatoio, e quanto in fretta disperde il calore) non sono ben noti. Questo esempio serve a provare la Stima dei parametri: il modello parte da valori sbagliati per entrambi, e sono fornite otto ore di temperature dell’acqua misurate perché la stima ritrovi i valori giusti.

## Struttura del modello

- **Water tank:** la temperatura dell’acqua, all’inizio quella della stanza, 293,15 K
- **Electric heater:** un flusso di calore fisso di 1 kW
- **Ambient air:** un contorno a temperatura fissa di 293,15 K
- **Heater input / Ambient heat loss:** le due relazioni termiche, che modificano entrambe la temperatura del serbatoio
- **Water thermal capacitance:** un *parametro condiviso*, usato da entrambe le relazioni, quindi stimarlo le modifica entrambe insieme
- **Heat loss coefficient:** un parametro della relazione Ambient heat loss

Entrambe le incognite sono già marcate **Stimabile**, con l’intervallo che ciascuna può assumere: la capacità tra 100.000 e 600.000 J/K, il coefficiente di perdita di calore tra 2 e 60 W/K. Il modello parte dai valori 300.000 J/K e 10 W/K.

## Equazioni

Il serbatoio si scalda grazie al riscaldatore e scambia calore con la stanza:

$$C\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

Come le due relazioni, ciascuna che si aggiunge alla temperatura del serbatoio:

$$\dot{T} = \frac{Q_{heater}}{C} \quad\text{— \textbf{Heater input}}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C} \quad\text{— \textbf{Ambient heat loss}}$$

Il serbatoio si scalda all’inizio a $Q/C$, qualunque sia la perdita, e si stabilizza a $T_{ambient} + Q/UA$. Quindi la prima parte delle misure dice quanto vale $C$ e l’ultima quanto vale $UA$, ed è per questo che entrambi si possono trovare da una sola simulazione.

## Calibrarlo

1. **Salvare le misure.** Copiare la tabella qui sotto in un file di testo e salvarlo come `tank.csv`. Ogni riga è una lettura ogni 10 minuti per otto ore.
2. **Aprire Stima dei parametri** dalla barra degli strumenti e scegliere `tank.csv`. La colonna `tankTemperature` è associata alla *Water temperature* del serbatoio per nome, ed entrambe le incognite compaiono come parametri stimabili con i loro intervalli.
3. **Avvia la stima.** Prima di iniziare, la scheda cronometra una simulazione e dice quanto dovrebbe durare l’intera stima. Durante l’esecuzione, il grafico mostra l’errore di ogni simulazione provata e il migliore finora, con accanto i migliori valori trovati. Questo modello è piccolo, quindi l’ottimizzatore predefinito finisce in una frazione di secondo.
4. **Esaminare.** I valori stimati dovrebbero essere vicini a **209.000 J/K** e **20 W/K**, quelli con cui sono state prodotte le misure; il grafico confronta le temperature misurate con quelle del modello. Premere **Applica i valori stimati** per inserirli nel modello, ed eseguirlo per vederlo seguire i dati.
5. **Per osservare una ricerca più lunga,** scegliere l’ottimizzatore globale (ISRES) e consentire 20.000 simulazioni. Il grafico allora si riempie man mano che la ricerca procede e i numeri accanto continuano a cambiare. Premere **Arresta e usa il migliore finora** in qualsiasi momento: i migliori valori trovati vengono mantenuti e si possono applicare, anche se la ricerca è stata interrotta.

```csv
time,tankTemperature
0,292.99
600,296.12
1200,298.58
1800,301.30
2400,303.96
3000,306.03
3600,308.22
4200,310.14
4800,311.93
5400,313.77
6000,315.47
6600,317.18
7200,318.41
7800,320.03
8400,321.32
9000,322.45
9600,323.76
10200,324.87
10800,325.97
11400,326.92
12000,327.88
12600,328.69
13200,329.57
13800,330.36
14400,330.98
15000,331.67
15600,332.31
16200,332.99
16800,333.68
17400,334.23
18000,334.51
18600,335.34
19200,335.71
19800,336.24
20400,336.61
21000,336.91
21600,337.06
22200,337.65
22800,337.88
23400,338.14
24000,338.79
24600,338.79
25200,339.00
25800,339.36
26400,339.47
27000,339.52
27600,339.97
28200,339.94
28800,340.30
```

## Comportamento atteso

Dai valori iniziali il modello si scalda troppo lentamente e si stabilizza troppo in alto, ben lontano dalle misure. Dopo la stima passa attraverso di esse entro il rumore delle letture, circa 0,15 K, scaldandosi da 293 K a circa 340 K alla fine delle otto ore e salendo ancora lentamente verso 343 K.

## Provare invece un obiettivo

La stessa scheda può stimare verso uno scopo invece che verso dei dati. Scegliere **Ottimizza un obiettivo**, impostare lo scopo su **Massimizza**, e scrivere l’obiettivo nell’editor, che funziona come l’equazione di una relazione: fare clic su **final** sotto Riepiloghi sulla simulazione, poi su Water tank · Water temperature sotto Stati, così che si legga come il valore finale della temperatura dell’acqua. Impostare ogni simulazione a 28800 s con un passo di 600 s ed eseguirla: la ricerca porta entrambi i parametri ai loro limiti inferiori, perché una massa termica più piccola si scalda più in fretta e un coefficiente di perdita più piccolo disperde meno calore, e il grafico di avanzamento mostra la temperatura finale che sale invece di un errore che scende. Aggiungere un limite con il più accanto a Limiti, ad esempio il max della temperatura dell’acqua che resta al massimo a 340, ed eseguire di nuovo per vedere la ricerca stabilizzarsi appena sotto. Applicare un risultato solo se lo si vuole tenere; il modello da tenere è quello calibrato.

## Scrivere l’obiettivo come un programma

Alcuni scopi non sono una formula: quanto tempo impiega l’acqua ad assestarsi vicino a una temperatura, o di quanto la supera. Sotto **Ottimizza un obiettivo**, scegliere **Programma Python** (o **Programma C++**) e partire da uno dei template. **Errore quadratico rispetto ai dati misurati** è di nuovo la calibrazione, scritta come un programma: aggiungere i dati misurati, mantenere le sue due chiavi associate a Water tank · Water temperature e alla colonna misurata, ed eseguirlo: trova gli stessi 209000 J/K e 20 W/K. **Tempo di assestamento verso un obiettivo** legge una chiave, la risposta, e restituisce dopo quanto tempo dall’inizio resta entro il 2 % dell’obiettivo; impostare l’obiettivo nel programma, associare la chiave alla temperatura dell’acqua, scegliere **Minimizza** ed eseguirlo per vedere quale serbatoio si assesta prima. Il programma viene eseguito in un processo a sé, avviato una sola volta per tutta la stima, quindi un errore nel programma fa fallire una prova, mostrandone il messaggio, e mai l’applicazione.

## Semplificazioni

L’acqua è perfettamente miscelata, la temperatura della stanza e la potenza del riscaldatore restano fisse, e le misure sono sintetiche: l’uscita del modello stesso con i valori veri, più un po’ di rumore casuale.
