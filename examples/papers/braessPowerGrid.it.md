<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Panoramica

Otto macchine su una piccola rete elettrica, quattro generatori e quattro utenze collegati da dieci linee: la rete con cui Dirk Witthaut e Marc Timme (2012) hanno mostrato il paradosso di Braess in una rete elettrica. Ogni macchina gira ai 50 Hz della rete, e la rete funziona finché restano tutte sincronizzate, ciascuna con la propria fase fissa. Se ogni linea può portare 1,03 volte la potenza di una macchina, ci riescono. Costruite una seconda linea accanto a una di esse, più capacità e niente tolto, e la rete non può più restare sincronizzata: si spacca in due metà che girano a velocità diverse, un blackout su una rete vera.

## Struttura del modello

- **Generator 2, 3, 4, 7 e Consumer 1, 5, 6, 8:** un nodo per macchina, numerato come nell’articolo, ciascuno con due stati: la sua fase $\varphi$ in rad, misurata rispetto ai 50 Hz della rete, e il suo scarto di frequenza $\omega$ in rad/s, nullo finché gira sincronizzato. Un generatore immette la potenza $P$ nella rete, un’utenza la preleva, e ogni macchina è smorzata da $\alpha$.
- **Dieci linee, venti relazioni:** le linee 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 e 6–1, ciascuna come due relazioni, una verso la macchina a ogni estremo. Una linea trasporta potenza secondo il seno della differenza di fase ai suoi capi, al massimo la sua capacità $K$.
- **Parametri condivisi:** ogni costante in un solo punto nella tabella dei parametri. La capacità delle linee e il potenziamento della linea 3–4 sono **In tempo reale**, così nell’app desktop si possono cambiare durante la simulazione. Il potenziamento segue una programmazione: 0, la rete come la fa partire l’articolo, fino a 100 s, poi 1,03, una seconda linea accanto alla linea 3–4. Rimuovete la programmazione nella tabella dei parametri per tenere la rete come la fa partire l’articolo.
- **Configurazione di simulazione «200 seconds»:** Adaptive (Dormand–Prince) con una tolleranza relativa di 1e-8, un passo globale di 0,01 s e un campione ogni 0,1 s, per 200 s. Potenze e capacità sono nelle unità dell’articolo, con $P = 1$. Una simulazione così com’è mostra la rete sincronizzarsi, ricevere il potenziamento a 100 s e spaccarsi.

## Equazioni

### Le equazioni di bilancio

Il modello di rete elettrica dell’articolo (Witthaut e Timme 2012, eq. 1): la fase di ogni macchina $j$ rispetto al riferimento della rete è spinta dalla sua potenza, smorzata e tirata da ogni linea che la raggiunge,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

con $P_j = +P$ per un generatore e $-P$ per un’utenza, $K_{ij} = K$ per ogni linea e $K_{34} = K + \Delta K$ per la linea 3–4. La rete gira sincronizzata quando ogni $\dot{\varphi}_j = 0$: ogni linea porta allora una potenza fissa $K_{ij}\sin(\varphi_i - \varphi_j)$ e le potenze si bilanciano in ogni macchina. Una linea porta al massimo $K_{ij}$, e lungo ogni anello di linee le differenze di fase devono sommarsi a un numero intero di giri, perché ogni macchina ha una sola fase. In questa rete, con $\Delta K = 0$, uno stato così esiste solo quando

$$K \geq K_c = P$$

(l’eq. 2 dell’articolo). Per un piccolo potenziamento l’articolo calcola di quanto sale la capacità critica (eq. 8): con $K_c = (1 + \delta) P$ e $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### Come contributi di relazioni e termini sorgente

- I termini sorgente propri di ogni macchina danno $\dot{\varphi} = \omega$ e $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ per un generatore e $-P$ per un’utenza.
- Ogni linea $i$–$j$ dà $K \sin(\varphi_i - \varphi_j)$ a $\omega_j$ e $K \sin(\varphi_j - \varphi_i)$ a $\omega_i$; la linea 3–4 dà $(K + \Delta K)$ volte il seno.

**Parametri**: `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1,03 s⁻² e `upgrade` $\Delta K$ 0 s⁻², programmato a 1,03 s⁻² da 100 s: la figura 1 dell’articolo, $K = 1{,}03\,P$ e $\alpha = P$, con ogni macchina che parte da $\varphi = \omega = 0$.

## Comportamento atteso

Partendo da ferma la rete si sincronizza: dopo 7,9 s ogni scarto di frequenza è entro 0,01 rad/s da zero. Sei linee portano allora 1,0 ciascuna, il 97 % della loro capacità: dai generatori 2 e 7 all’utenza 1 e da lì all’utenza 6, e dal generatore 3 attraverso il generatore 4 alle utenze 5 e 8. Le linee 2–3, 7–3, 5–6 e 8–6 non portano niente. Le cinque macchine a sinistra, l’utenza 1 e i generatori 2, 3, 4 e 7, producono 3 più di quanto consumano, e le utenze 5, 6 e 8 a destra lo ricevono dalle linee 1–6, 4–5 e 4–8, che insieme possono portare 3,09.

Con il potenziamento della linea 3–4 a 1,03, come se accanto fosse costruita una seconda linea, non esiste più uno stato sincronizzato: la capacità critica sale da $K_c = P$ a $1{,}045\,P$, sopra l’1,03 della rete. Quando la programmazione fa questo cambiamento a 100 s sulla rete in funzione, le macchine iniziano a derivare in una frazione di secondo e gli scarti di frequenza superano 1 rad/s a 106,6 s. La rete si spacca in due: le cinque macchine a sinistra vanno 0,223 rad/s troppo veloci, le utenze 5, 6 e 8 vanno 0,371 rad/s troppo lente, e le due metà scivolano di un giro intero l’una rispetto all’altra ogni 10,6 s, con scarti fino a 1,5 rad/s. Proseguite la simulazione con il potenziamento riportato a 0 e la rete si risincronizza: tolto a 200 s, ogni scarto torna entro 0,01 rad/s 20,7 s dopo.

Calcolata dallo stato sincronizzato del modello, $K_c$ vale 1,00045, 1,0042, 1,0144 e 1,0443 per un potenziamento $\Delta K$ di 0,005, 0,05, 0,2 e 1, contro 1,00045, 1,0043, 1,0166 e 1,0742 dall’eq. 8 dell’articolo, valida solo per un piccolo potenziamento.

## Semplificazioni

- Tutte le macchine sono uguali: un’inerzia, uno smorzamento e una potenza. Anche un’utenza è una macchina che gira, come un motore.
- Nulla regola la rete: nessun generatore cambia la sua potenza quando la frequenza scende, quindi una rete fuori sincrono resta tale finché la linea non viene riportata com’era. Le protezioni di una rete vera sgancerebbero invece linee e macchine, ed è questo il blackout.
- Le linee non perdono niente lungo il percorso, come nell’articolo.
- La figura 1 dell’articolo aggiunge anche una nuova linea altrove nella rete; questo esempio costruisce l’altro cambiamento che mostra, la linea 3–4 resa due volte più forte.
- La capacità critica con il potenziamento, la deriva e le velocità delle due metà sono calcolate dalle equazioni dell’articolo, non citate da esso.

## Fonti

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036: il modello, la rete, i suoi parametri, la capacità critica e come sale con un potenziamento.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268: il paradosso come fu scoperto, in una rete stradale.
