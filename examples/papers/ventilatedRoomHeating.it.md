<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Panoramica

Una stanza di 2,44 m di lato, dalla sezione 4.2 di Zuo, Wetter, Tian, Li, Jin e Chen (2016): l’aria a 22,2 °C entra da una fessura sotto il soffitto di una parete ed esce da una fessura a filo del pavimento della parete opposta, e un regolatore PI aggiunge calore all’aria per tenere la stanza a 30 °C. Il modello contiene due stanze affiancate, ciascuna con la propria copia dello stesso regolatore. La prima è la stanza perfettamente miscelata della simulazione degli edifici, una sola temperatura dell’aria per tutta la stanza, con i numeri della stanza autonoma dell’articolo. La seconda è la stanza calcolata da OpenFOAM, il suo flusso d’aria e la sua temperatura in 57.996 celle, come nodo della suite OpenFOAM. La stanza miscelata ha bisogno di 614 W per restare a 30 °C. La stanza OpenFOAM ha bisogno di 314 W, circa la metà: la scatola riscaldata sul suo pavimento, che la stanza miscelata omette come quella dell’articolo, le dà circa 100 W, il soffitto e le pareti prendono meno calore di quanto glielo faccia prendere una sola temperatura per tutta la sua aria, e l’aria che esce a filo del pavimento è più fredda della media della stanza e porta via meno calore. Anche la sua zona occupata, sotto 1,22 m, è più fredda della sua media. Konjugate ha calcolato la stanza OpenFOAM con quattro potenze di riscaldamento e ha adattato equazioni a dove si stabilizzava; l’esempio calcola le equazioni, quindi funziona ovunque, anche nell’edizione web, con o senza la suite OpenFOAM. Con la suite e OpenFOAM nell’app desktop, il nodo OpenFOAM esegue OpenFOAM stesso.

## Struttura del modello

- **Well-mixed room:** un nodo con uno stato, la temperatura dell’aria `temperature`, che parte da 295,35 K (22,2 °C), la temperatura all’ingresso. La sua parte propria è il calore che il flusso d’aria porta dentro e fuori e il calore che soffitto, pavimento e pareti scambiano con esso.
- **OpenFOAM room:** un nodo eseguito dal programma di nodo della suite OpenFOAM, con il caso dell’esempio Ventilated room, paper's flow della suite. Legge `heating`, il calore aggiunto uniformemente all’aria in tutte le sue celle, in watt, e imposta tre stati: `roomTemperature`, la temperatura media dell’aria della stanza, `occupiedTemperature`, la media sotto la sommità della scatola sul pavimento, a 1,22 m, e `outletTemperature`, la media sull’uscita. Il nodo è in uso come sua versione adattata: un’equazione di `heating` per ogni uscita, adattata a quattro esecuzioni del caso, che il nodo conserva con le equazioni. Si calcolano le equazioni, e né la suite né OpenFOAM vengono caricati o servono.
- **Heating:** un nodo con uno stato, `heating`, il calore che riceve la stanza OpenFOAM, impostato dal suo regolatore.
- **Due regolatori PI,** uno per ogni stanza, ciascuno di quattro nodi: Error (il setpoint meno la temperatura della stanza), Integral (l’integrale dell’errore), Demand (le azioni proporzionale e integrale sommate) e Heater (la richiesta limitata tra 0 e il limite del riscaldatore). L’Heater di ogni regolatore riscalda la sua stanza attraverso una relazione chiamata Heating.
- **Parametri condivisi:** ogni costante in un solo posto, nella tabella dei parametri. `Set point`, `Controller gain` e `Integral time` sono **Live**, quindi nell’app desktop si possono cambiare mentre la simulazione procede, per entrambe le stanze insieme.
- **Configurazione di simulazione «Heating, 800 s»:** un passo e un campione ogni 6 s, per 800 s. Le unità sono SI ovunque.

## Equazioni

### Le equazioni di bilancio

La stanza miscelata, di volume $V$, in cui entra aria di densità $\rho$ e calore specifico $c_p$ con portata $F$ e temperatura $T_{in}$, con il calore $Q$ aggiunto e con soffitto, pavimento e pareti a temperature fisse che scambiano calore con essa attraverso un coefficiente $h$:

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

La versione adattata della stanza OpenFOAM: i candidati che l’adattamento di Konjugate ha preselezionato, ciascuno un polinomio del calore, con il calore scalato per andare da −1 a 1 sull’intervallo adattato, da 0 a 596 W:

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Ogni regolatore, con l’errore $e$ e il suo integrale $I$:

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

Il secondo termine di $dI/dt$ impedisce all’integrale di caricarsi mentre il riscaldatore è bloccato a 0 o al suo limite; altrimenti è zero.

### Come contributi di relazioni e termini sorgente

- Il termine sorgente proprio della stanza miscelata dà $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ a $\dot T$.
- Heater → Well-mixed room (Heating) dà $Q/(\rho\, c_p V)$ a $\dot T$.
- Heater → Heating (Heating) imposta il calore ricevuto dalla stanza OpenFOAM a $Q$.
- La versione adattata del nodo OpenFOAM ne ricava $T_{room}$, $T_{occupied}$ e $T_{outlet}$ a ogni passo.
- In ogni regolatore: stanza → Error (Error) imposta $e$, Error → Integral (Integrating) dà $e$ a $\dot I$, Demand → Integral (Anti-windup) gli dà $(Q - u_d)/K_p$, Error → Demand (Proportional) e Integral → Demand (Integral action) impostano $u_d$, e Demand → Heater (Limit) imposta $Q$.

**Parametri**: da Zuo et al. (2016): i 2,44 m di lato della stanza, $V$ 14,53 m³; l’ingresso a 22,2 °C, alto 0,03 m lungo la parete di 2,44 m, a 0,455 m/s, $F$ 0,0333 m³/s; il soffitto a 25,8 °C, il pavimento a 26,9 °C e le pareti a 27,4 °C; $h$ 3 W/(m² K), che danno i suoi flussi di calore a 30 °C (sotto); e il setpoint $T_{set}$ 30 °C. $A_c$ 5,954 m², $A_f$ 4,465 m² (il pavimento meno l’impronta della scatola, di 1,22 m di lato) e $A_w$ 23,55 m² (le pareti meno le due fessure). $\rho$ 1,2 kg/m³ e $c_p$ 1006 J/(kg K). Nostri: il guadagno del regolatore $K_p$ 50 W/K e il tempo integrale $T_i$ 60 s, che l’articolo non dà, e il limite del riscaldatore $Q_{max}$ 4 kW, che suggerisce la sua figura 14b; i coefficienti della versione adattata, da esecuzioni della stanza OpenFOAM, sotto.

## Comportamento atteso

La stanza miscelata parte dai 22,2 °C dell’ingresso con il riscaldatore a 390 W, si scalda con una costante di tempo di circa due minuti, raggiunge 30 °C a 312 s e tocca il massimo di 30,39 °C a 462 s, con il riscaldatore al più a 735 W, e si stabilizza a 30,08 °C con 614 W entro 800 s. Senza riscaldamento si stabilizzerebbe a 25,7 °C, i 25,7 °C dell’articolo per la sua stanza autonoma. A 30 °C la sua parete est prende 45 W dall’aria e il pavimento 42 W, i 45 W e 42 W dell’articolo (la sua figura 14d), e l’aria in uscita 314 W.

La versione adattata della stanza OpenFOAM è dove la stanza si stabilizza per un dato calore, quindi risponde entro una finestra, senza i minuti che l’aria impiega a scaldarsi: con i primi 390 W del regolatore è subito a 30,69 °C, il regolatore riduce, e oscilla sopra e sotto 30 °C per mezzo minuto prima che l’integrale la faccia salire in modo regolare. Resta entro 0,1 °C da 30 °C da 534 s e finisce a 29,98 °C con 314 W, la sua zona occupata a 29,82 °C e la sua uscita a 29,05 °C. Senza riscaldamento si stabilizza a 26,9 °C, contro i 26,8 °C della simulazione accoppiata dell’articolo.

La stessa stanza, tenuta alla stessa temperatura dallo stesso regolatore, richiede quindi circa metà del calore appena la sua aria non è più supposta miscelata. Dei 614 W della stanza miscelata, l’aria in uscita ne porta via 314 W e soffitto, pavimento e pareti ne prendono 300 W. Nella stanza OpenFOAM eseguita in diretta, da 600 a 800 s, la scatola dà 100 W, soffitto, pavimento e pareti prendono 141 W, e l’aria esce a 29,1 °C e porta via 278 W, mentre la stanza, che si raffredda ancora da sopra 30 °C, cede circa 40 W del calore che la sua aria contiene.

Alzate `Controller gain` e le due stanze rispondono più in fretta, con oscillazioni più ampie nella stanza OpenFOAM. Sopra circa 105 W/K, l’inverso di quanto si scalda la sua versione adattata per ogni watt, oscillerebbe di più a ogni finestra anziché di meno; il controllo del guadagno si ferma a 90 W/K. Impostate `Set point` tra 20 e 35 °C per tenere un’altra temperatura: sotto i 25,7 °C e 26,9 °C a cui ogni stanza si stabilizza senza riscaldamento, il suo riscaldatore resta spento.

## Eseguire OpenFOAM in diretta

La stanza OpenFOAM può eseguire OpenFOAM stesso al posto della sua versione adattata, nell’app desktop:

1. Installate OpenFOAM (la v2512 di openfoam.com è quella con cui la suite è stata verificata) e la suite OpenFOAM da Estensioni.
2. Salvate l’esempio come progetto e mettete accanto la cartella dell’esempio Ventilated room, paper's flow della suite (`samples/ventilatedRoomPaper` nella suite), con il nome `ventilatedRoomPaper`; oppure scegliete quella cartella come caso del nodo.
3. Nella scheda della stanza OpenFOAM, scegliete Diretta.

Ogni finestra di 6 s comprende 60 passi temporali del caso da 0,1 s. Su quattro core di un portatile del 2019 ogni finestra ha richiesto circa 36 s, quindi gli 800 s hanno richiesto 82 minuti. In diretta la stanza si scalda nel giro di minuti, cosa che la versione adattata non può fare: raggiunge 30 °C a 210 s, sale oltre fino a 31,2 °C a 366 s, perché la sua aria si sta ancora scaldando quando il regolatore riduce, ed è a 29,98 °C a 800 s con 280 W, la sua zona occupata a 29,68 °C, non ancora stabilizzata, con il calore di nuovo in salita man mano che si esaurisce il calore della sua sovraelongazione. Adatta di nuovo… nella scheda esegue di nuovo la stanza a potenze che sceglie e la adatta di nuovo, e Confronta diretta e adattata… mostra che cosa cambia la versione adattata.

## Semplificazioni

- **La regolazione è nostra.** Zuo et al. collegano un regolatore PI al calore aggiunto all’aria della stanza, come qui, ma non ne danno i guadagni. I nostri sono modesti perché la stanza adattata non ha capacità termica: è dove la stanza si stabilizza per un dato calore, quindi un guadagno sopra circa 105 W/K correggerebbe troppo a ogni finestra. Con 50 W/K e 60 s la stanza miscelata impiega cinque minuti a raggiungere 30 °C, dove quella dell’articolo ne impiega meno di uno; il calore a cui si stabilizza ogni stanza non dipende dai guadagni.
- **La versione adattata è dove la stanza si stabilizza.** Crea una versione adattata… di Konjugate ha eseguito la stanza OpenFOAM a 0, 56, 394 e 596 W, ciascuna potenza tenuta per 960 s, circa sei costanti di tempo della stanza, e ha preso la media di ogni uscita sugli ultimi 120 s, perché le temperature di una stanza riscaldata oscillano fino a un kelvin anche quando si è stabilizzata. La temperatura della stanza segue una retta per le quattro esecuzioni entro 0,22 °C, quella della zona occupata una quadratica entro 0,04 °C. A 30 °C la retta sta circa 0,1 °C sotto le esecuzioni, quindi la stanza adattata richiede circa 10 W più di quanto richiederebbero loro. La versione adattata omette come la stanza ci arriva: con OpenFOAM in diretta la stanza si scalda nel giro di minuti e va oltre (sopra).
- **Due stanze, un articolo.** L’articolo dà il flusso d’aria della stanza come 0,455 m/s all’ingresso, un terzo degli 1,37 m/s dell’esperimento di Wang e Chen (2009) a cui si ispira. Usiamo gli 0,455 m/s dell’articolo. L’esempio Ventilated room della suite, agli 1,37 m/s dell’esperimento, resta entro 0,4 °C e 0,05 m/s dalle misure di Wang e Chen.
- **La stanza riscaldata dell’articolo non torna.** La stanza autonoma dell’articolo, a 30 °C, perde 45 W dalla parete est e 42 W dal pavimento (la sua figura 14d), il che con le temperature delle pareti dà $h$ 3 W/(m² K) e, con il flusso d’aria dell’articolo, 614 W in tutto, come nella nostra stanza miscelata. La sua figura 14b mostra circa 1,0 kW, che richiederebbe un flusso d’aria di 0,074 m³/s, più del doppio di quello dell’articolo. La sua stanza accoppiata a 30 °C richiede 1,8 kW, 3,2 °C sopra i suoi 26,8 °C senza riscaldamento, circa 560 W per grado, dove la nostra stanza OpenFOAM ne richiede circa 105 W per grado. Non sappiamo da dove venga la differenza.
- **La scatola è omessa nella stanza miscelata.** La stanza autonoma dell’articolo omette la scatola riscaldata sul pavimento, e così la nostra. La stanza OpenFOAM la ha, a 36,7 °C, e le dà circa 100 W a 30 °C.
- **Calore aggiunto uniformemente all’aria.** Il calore entra in ogni cella della stanza OpenFOAM in proporzione al suo volume, come lo aggiunge il modello accoppiato dell’articolo, non da un riscaldatore in un punto.
- **Le pareti sono tenute a temperature fisse.** Le loro temperature sono quelle dell’esperimento, e non si scaldano con l’aria. La turbolenza della stanza OpenFOAM è il modello k-epsilon RNG con funzioni di parete; la stanza accoppiata dell’articolo è calcolata da un modello di fluidodinamica veloce (fast fluid dynamics), laminare, su 20 per 20 per 20 celle.

## Fonti

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381: la stanza, i suoi modelli autonomo e accoppiato, le sue temperature e i flussi di calore senza riscaldamento e tenuta a 30 °C (sezione 4) e la regolazione PI del suo calore.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119: l’esperimento a cui si ispira la stanza, il suo flusso d’aria e le temperature misurati.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631: OpenFOAM, il codice della nostra stanza.
