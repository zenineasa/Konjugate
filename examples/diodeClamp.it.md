<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Panoramica

Il più piccolo modello che richiede una condizione valida a ogni istante. Una sorgente sinusoidale da 5 V e 50 Hz alimenta un punto di giunzione attraverso un resistore R1; un diodo va dalla giunzione a massa, e un secondo resistore R2 dalla giunzione a un condensatore. La giunzione non accumula carica, quindi la sua tensione non è qualcosa che cambia con un certo tasso: è il valore che fa sommare a zero le correnti che vi arrivano, a ogni istante. La corrente esponenziale del diodo impedisce di scrivere quel valore come «tensione = …», quindi la tensione della giunzione è un bilancio (scritto **0 =** nella sua scheda, «la somma di ciò che lo raggiunge è zero») che Konjugate trova con il metodo di Newton a ogni passo. Si apre pronto per la simulazione.

## Struttura del modello

- **Junction** (disegnato come un punto): uno stato, la sua tensione $V$, contrassegnato **0 =**. Il suo termine proprio è la corrente del ramo della sorgente attraverso R1 meno la corrente del diodo.
- **Capacitor**: uno stato, la sua carica $q$ in coulomb; la sua tensione è $q/C$.
- **Resistor** (R2): una relazione bidirezionale dalla giunzione al condensatore, la corrente $(V - q/C)/R_2$. Agendo in entrambi i versi, viene sommata alla carica del condensatore e sottratta dal bilancio della giunzione, che è la legge di Kirchhoff delle correnti alla giunzione.

La configurazione di simulazione è Stiff (Rodas5P) su cinque cicli (0,1 s), con una tolleranza assoluta propria per la carica perché è dell’ordine di $10^{-5}$ C. **Amplitude** è un parametro in tempo reale, quindi si può modificare la sorgente durante la simulazione.

## Equazioni

### Le equazioni che governano

La legge di Kirchhoff delle correnti alla giunzione, con l’equazione del diodo di Shockley per la corrente del diodo:

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

Il condensatore si carica con la corrente che attraversa R2:

$$\dot{q} = \frac{V - q/C}{R_2}$$

### Come contributi di relazioni e termini sorgente

Il termine proprio della giunzione sono i primi due termini (ramo della sorgente meno diodo), e il contributo della relazione Resistor, $(V - q/C)/R_2$, viene sottratto da esso alla giunzione e sommato alla carica del condensatore. Konjugate somma questi contributi nell’equazione della giunzione e la risolve rispetto a $V$ a ogni valutazione; la carica del condensatore è integrata come qualsiasi stato a tasso di variazione.

## Comportamento atteso

In ogni semionda positiva il diodo conduce e tiene la giunzione vicino a 0,69 V, per quanto la sorgente salga oltre; in ogni semionda negativa il diodo è interdetto e la giunzione segue la sorgente, attraverso il partitore formato da R1 e R2 con il condensatore, fino a circa −2,9 V. Il condensatore si carica negativamente nei primi cicli, fino a circa −1,4 V, per cui l’uscita del circuito di clamp si assesta più in basso di dove parte. L’equazione della giunzione è soddisfatta entro circa $10^{-11}$ A a ogni campione, e la simulazione concorda con un riferimento indipendente (Runge–Kutta 4 con passo di un microsecondo e Newton a ogni stadio) entro circa $10^{-8}$ V. Aumentando **Amplitude** durante la simulazione, i picchi positivi si muovono appena, mentre quelli negativi la seguono.

## Semplificazioni

Il diodo è l’equazione ideale di Shockley con una tensione termica fissa: nessuna resistenza serie, nessuna capacità di giunzione, nessuna rottura e nessuna dipendenza dalla temperatura. La sorgente è ideale e i resistori sono lineari. Il tutorial «Una condizione che vale a ogni istante» parte da questo modello con la tensione della giunzione lasciata come stato a tasso di variazione e guida nella scelta di **0 =**.
