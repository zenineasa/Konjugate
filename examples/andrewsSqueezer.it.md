<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Panoramica

Il meccanismo schiacciatore di Andrews, un classico problema di prova per i sistemi meccanici vincolati: sette corpi rigidi in un piano, un motore che ne aziona uno e una molla che ne tira un altro, uniti in anelli chiusi. Proviene dall’IVP Test Set di Mazzia e Magherini, con la sua soluzione di riferimento, e l’esempio la riproduce all’istante del set di prove. I corpi sono scritti nei loro sette angoli, le equazioni del moto sono quelle del set di prove, e gli anelli si chiudono a ogni istante mediante sei condizioni i cui sei moltiplicatori, le forze nei giunti, sono determinati. Le condizioni leggono solo gli angoli, che cambiano attraverso i loro tassi, quindi Konjugate le deriva due volte per raggiungere i moltiplicatori (indice 3).

## Struttura del modello

Un solo nodo, **Squeezer**, contiene l’intero meccanismo:

- **Gli angoli** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), inizializzati ai valori consistenti del set di prove.
- **I loro tassi** (rad/s), inizializzati a zero.
- **Le loro accelerazioni**, stati algebrici: ciascuna determinata dalla propria riga delle equazioni del moto, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **I moltiplicatori** $\lambda_1, \dots, \lambda_6$, determinati.
- **Sei condizioni**, dall’anello 1 all’anello 3, ciascuno in $x$ e in $y$: la chiusura $g(q) = 0$.

La coppia del motore, 0,033 N m, è un parametro; le masse, le inerzie, le lunghezze e la molla sono quelle del set di prove, scritte nelle equazioni. La configurazione di simulazione è Adattivo con una tolleranza relativa di $10^{-10}$ sull’intervallo del set di prove, 0,03 s.

## Equazioni

### Equazioni del moto

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

Le accelerazioni e i moltiplicatori sono determinati insieme, in un blocco di 13, dalle sette righe sopra e dalle chiusure derivate due volte.

## Comportamento atteso

Il motore fa girare la manovella $\beta$ di circa due giri e mezzo in 0,03 s. A $t$ = 0,03 s i sette angoli concordano con il riferimento del set di prove fino a circa 9,5 cifre significative (la massima differenza relativa è circa $3\times10^{-10}$), e gli anelli restano chiusi entro circa $10^{-13}$ m a ogni campione. La suite di benchmark esegue lo stesso confronto con Adattivo, Stiff e Runge–Kutta 4.

## Semplificazioni

Nessuna propria: il modello è quello del set di prove, costanti comprese. Il meccanismo continua ad accelerare sotto il suo motore senza nulla che lo limiti, cosa che la validazione segnala come una crescita voluta dal modello; l’intervallo di 0,03 s del set di prove è il confronto che conta.
