<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Panoramica

Un anello d'acqua in posizione verticale, riscaldato nella metà inferiore e raffreddato in quella superiore, come lo costruirono Wang, Singer e Bau (1992): un tubo di vetro di 3 cm di diametro piegato in un anello di 76 cm di diametro. L'acqua calda sale, quella fredda scende, e l'acqua circola. Riscaldata poco circola in modo stazionario in un verso; riscaldata di più il flusso diventa caotico, accelera, rallenta e si inverte a caso. Un regolatore che varia la potenza del riscaldatore in proporzione a quanto una differenza di temperatura è lontana dal suo valore stazionario riporta il flusso stazionario, alla stessa potenza media. Questo è il modello dell'anello dato dall'articolo, le equazioni di Lorenz, con il suo regolatore acceso a metà simulazione, come l'articolo lo accese in laboratorio 33 minuti dopo l'inizio di una prova.

## Struttura del modello

- **Loop:** un nodo con i tre stati dell'articolo: la portata $u$, positiva in senso antiorario; $c$, proporzionale alla differenza di temperatura tra le posizioni delle 3 e delle 9; e $s$, proporzionale alla differenza tra le posizioni delle 6 e delle 12. Tutti e tre sono adimensionali, come nell'articolo.
- **Heater:** un nodo con uno stato Update, il riscaldamento $q$, il $-\mathrm{Ra}\,W_1$ dell'articolo: il numero di Rayleigh prodotto dal riscaldatore, proporzionale alla sua potenza. Vale $\mathrm{Ra}$ quando il regolatore non fa nulla.
- **Controller** (Loop → Heater): imposta il riscaldamento a partire da $c$, una volta a ogni passo temporale.
- **Heating** (Heater → Loop): la parte del riscaldamento in $\dot s$.
- **Parametri condivisi:** il numero di Rayleigh `rayleigh` e il guadagno del regolatore `gain` sono **Live**, quindi nell'app desktop si possono cambiare mentre la simulazione procede. Il guadagno è 0 fino a 9 unità di tempo e $-35$ da lì in poi, secondo un programma; togliete il programma del guadagno nella tabella dei parametri per simulare con il regolatore acceso fin dall'inizio, oppure impostatelo a 0 per lasciarlo spento.
- **Configurazione di simulazione "Thirty time units":** Runge–Kutta 4 con un passo temporale di 0,0001 e un campione ogni 0,01. Il tempo è nelle unità dell'articolo, quelle delle sue equazioni da (6) a (8).

## Equazioni

### Le equazioni che lo governano

Le equazioni da (6) a (9) dell'articolo, con $P$ il numero di Prandtl dell'anello, $\mathrm{Ra}$ il suo numero di Rayleigh, $W_1$ il primo modo di Fourier della temperatura di parete e $K$ il guadagno del regolatore:

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Senza il regolatore ($K = 0$) il flusso è stazionario, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ e $s = -1$, per $1 < \mathrm{Ra} < 16$ con $P = 4$, e caotico oltre. Il regolatore mantiene stabile il flusso stazionario antiorario per ogni $\mathrm{Ra}$ al di sotto di

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

che vale 16 con $K = 0$ e cresce man mano che $K$ diventa più negativo (la figura 5 dell'articolo). Con $\mathrm{Ra} = 50$ il flusso stazionario è stabile per $K < -4.857$.

### Come contributi di archi e termini sorgente

- I termini sorgente propri del Loop danno $P\,(c - u)$ a $\dot u$, $-u\,s - c$ a $\dot c$ e $u\,c - s$ a $\dot s$.
- Il Controller imposta il $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$ dello Heater, che è $-\mathrm{Ra}\,W_1$ entro i limiti del riscaldatore.
- Heating dà $-q$ al $\dot s$ del Loop.

**Parametri**: il numero di Prandtl dell'anello `prandtl` 4 e il suo numero di Rayleigh `rayleigh` 50, come nella figura 10 dell'articolo, 3,125 volte il 16 al quale il flusso non regolato diventa caotico; il guadagno del regolatore `gain` $-35$ una volta acceso, anch'esso quello della figura; il limite del riscaldatore `heaterLimit` 150, tre volte il suo riscaldamento con il regolatore inattivo (nostra scelta). La simulazione parte da $u = c = 1$ e $s = 0$.

## Comportamento atteso

Per le prime 9 unità di tempo il regolatore è spento e il flusso è caotico: $c$ oscilla tra $-27.2$ e $21.3$ e il flusso si inverte 6 volte. Lasciato spento, si inverte 76 volte in 100 unità di tempo, con $c$ tra $-31.3$ e $25.3$: le oscillazioni irregolari con inversioni delle figure 3 e 10 dell'articolo. A 9 il regolatore si accende con $K = -35$. Le oscillazioni prima crescono, con $c$ che raggiunge $-53.4$ e $37.4$, mentre il riscaldatore passa 2,5 unità di tempo al suo limite e 1,9 a zero, l'ultima volta a 14,4; poi il flusso si assesta nel suo stato stazionario antiorario, con $c$ entro 0,1 da $\bar c = 7$ da 18,7 in poi. A 30 l'anello è a $u = 7.000$, $c = 7.000$, $s = -1.000$, e il riscaldamento è tornato a 50,00, lo stesso $\mathrm{Ra}$: l'anello regolato funziona alla potenza dell'anello non regolato, con un flusso diverso, come dice l'articolo della sua figura 10.

Quanto ci vuole dipende da dove si trova il caos quando il regolatore si accende. Acceso a ogni mezza unità di tempo da 4 a 16, ha catturato il flusso ogni volta, da 3,2 a 17,3 unità di tempo dopo. Senza il limite del riscaldatore, lasciando salire la sua potenza senza limiti, lo ha catturato solo 12 volte su quelle 25; le altre simulazioni oscillano sempre di più. L'articolo dice lo stesso dei suoi esperimenti: il regolatore contrasta solo piccole oscillazioni, quindi può essere necessario aspettare ad accenderlo finché il flusso non si avvicina allo stato che deve mantenere.

Vicino allo stato stazionario l'anello oscilla come dice l'analisi lineare dell'articolo (la sua equazione 10 e la sua figura 11). Con $K = -35$, $c$ oscilla con un periodo di 0,367 e la sua ampiezza diminuisce con un tasso di 0,68 per unità di tempo; l'equazione (10) dà 0,367 e 0,66. Partendo a 0,05 dallo stato stazionario, l'ampiezza di $c$ diminuisce con un tasso di 0,035 per unità di tempo a $K = -5.5$ e di 0,009 a $K = -5$, resta costante a $K = -4.857$ e cresce di 0,009 a $K = -4.7$; l'equazione (10) dà $-0.035$, $-0.008$, 0 e $+0.009$, il guadagno marginale a $-4.857$. A $K = -4$, partendo a 0,5, il flusso torna caotico.

In laboratorio (la sezione 3 dell'articolo) l'anello diventava caotico sopra circa 215 W di riscaldamento con refrigerante a 20 °C. A 700 W la differenza di temperatura tra le 3 e le 9 oscillava fino a circa 23 °C (figura 13). Un regolatore con un guadagno di $-39$ W/°C, acceso 33 minuti dopo l'inizio di una prova, rese il flusso stazionario e lo mantenne così per oltre 15 ore, con la potenza entro l'8 % di 700 W (figure 16 e 17); il guadagno più piccolo che lo manteneva stazionario era di circa $-27$ W/°C.

## Semplificazioni

- Il modello è quello dell'articolo, che assume l'attrito e lo scambio termico di un flusso laminare stazionario in tubo e un numero di Prandtl costante. L'articolo lo definisce qualitativamente corretto e troppo semplice per previsioni quantitative: prevede un guadagno marginale che cambia con il riscaldamento, mentre gli esperimenti hanno trovato circa $-27$ W/°C a ogni riscaldamento. Il suo tempo e le sue temperature sono adimensionali, quindi il modello è confrontato con gli esperimenti solo nell'andamento.
- I limiti del riscaldatore, 0 e 3 Ra, sono nostri: il modello dell'articolo lascia che il riscaldamento assuma qualsiasi valore, anche negativo.
- Il riscaldamento è calcolato una volta a ogni passo temporale e mantenuto per tutto il passo, come farebbe un regolatore digitale. Con il passo temporale di 0,0001 questo cambia i tassi di smorzamento indicati sopra di meno di 0,001; con 0,001 l'anello sarebbe un po' meno stabile, con il guadagno marginale vicino a $-5.0$.
- La figura 10 dell'articolo mostra il flusso regolato da $t = 0$; non dà il suo stato iniziale, e le sue curve oscillano più velocemente di quanto diano l'equazione (10) e la figura 11 per le stesse costanti (l'increspatura regolata circa ogni 0,06 unità di tempo, contro 0,367), quindi il modello è confrontato con l'equazione (10) e la figura 11 anziché con l'asse dei tempi della figura 10.
- È scritto solo il regolatore che stabilizza il flusso antiorario. L'articolo inverte anche il segno del guadagno per invertire il flusso (figura 18) e usa $\mathrm{sgn}(c)$ nel regolatore per rendere caotico il flusso a un riscaldamento in cui sarebbe stazionario (figure 12 e 19).

## Fonti

- Y. Wang, J. Singer e H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498: l'anello, il suo modello e il suo regolatore, i limiti di stabilità e gli autovalori del flusso regolato, e gli esperimenti.
- J. Singer, Y.-Z. Wang e H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125: il primo resoconto dell'esperimento.
