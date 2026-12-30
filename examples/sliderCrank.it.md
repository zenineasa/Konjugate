<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Panoramica

Un manovellismo di spinta azionato da una coppia, con tutte le aste rigide e tutte le forze in esse determinate. Il perno di manovella e il pattino sono punti materiali scritti in $x$ e $y$; la manovella e la biella sono relazioni che mantengono solo le loro lunghezze (il modello di componente **Rigid rod**), e la guida del pattino lo tiene sull’asse $x$. La forza della manovella, la forza della biella e la forza normale della guida sono stati determinati, ricollegati alle masse come normali relazioni. Diversamente dal quadrilatero rigido, il cui perno non ha massa ed è collocato dove le aste si incontrano, qui le masse si muovono sotto l’azione di forze, quindi le lunghezze sono condizioni su posizioni che cambiano attraverso i loro tassi: Konjugate le deriva due volte per raggiungere le forze (indice 3) e riporta le masse sui vincoli dopo ogni passo accettato.

## Struttura del modello

- **Ground pivot A:** il perno fisso della manovella nell’origine; la sua posizione non si muove mai.
- **Crank pin B:** 0,5 kg, parte dalla sommità della manovella, da fermo; la **Crank force** (N) della manovella è determinata.
- **Slider C:** 1 kg sulla sua guida, frenato da uno smorzatore di 5 N s/m; la **Rod force** della biella e la **Normal force** (N) della guida sono determinate. La sua $x$ parte vicino a: la simulazione lo colloca dove la biella incontra la guida.
- **Crank:** un’asta rigida di 0,1 m da A a B. **Connecting rod:** un’asta rigida di 0,3 m da B a C.
- **Crank force, Drive torque, Rod force on B, Rod force on C:** ciascuna in $x$ e in $y$. La coppia motrice di 1 N m agisce sul perno come $\tau/r$ trasversalmente alla manovella, ed è un comando in tempo reale.

La configurazione di simulazione è Adattivo con una tolleranza relativa di $10^{-9}$, 5 s. L’elenco **Condizioni** mostra tre equazioni ridotte all’indice 3.

## Equazioni

### Le masse

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

La forza di ogni asta agisce lungo l’asta: la sua tensione determinata moltiplicata per il versore tra i suoi estremi.

### Le condizioni

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Comportamento atteso

La manovella accelera sotto la coppia mentre il pattino smorzato la frena, e la velocità si assesta verso il punto in cui lo smorzatore assorbe tutta la potenza motrice. Dopo 5 s la manovella gira a circa 39,5 rad/s (377 giri/min), avendo compiuto circa 32 giri. Le aste mantengono le loro lunghezze entro circa $5\times10^{-12}$ m e il pattino resta sulla guida entro $10^{-14}$ m. Rispetto allo stesso meccanismo scritto nel solo angolo di manovella (un’equazione del moto), l’angolo di manovella è entro circa $10^{-7}$ rad e il pattino entro circa $6\times10^{-9}$ m per tutta la simulazione, e la forza determinata della biella, che raggiunge circa 507 N, entro circa $10^{-4}$ N da quella richiesta da quel moto.

## Semplificazioni

Le aste sono prive di massa, i giunti senza attrito e la guida liscia; il perno e il pattino sono punti materiali. Il meccanismo si muove nel piano. La manovella non si trova mai in una posizione in cui biella e manovella si allineano con la guida in modo da rendere indeterminata la posizione del pattino; con una biella lunga tre volte la manovella, non può mai succedere. La manovella che accelera da ferma è una crescita voluta dal modello, che la validazione segnala come tale.
