<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Panoramica

Un pendolo scritto come si disegna un meccanismo, non come lo risolve un libro di testo: la massa è un punto materiale con una $x$, una $y$ e due velocità, l’asta è una condizione che vale a ogni istante, $x^2+y^2=L^2$, e la forza dell’asta è uno stato determinato. Nelle equazioni della massa non compare nessun angolo. La condizione legge solo la posizione della massa, che cambia attraverso i suoi tassi, quindi Konjugate la deriva fino a raggiungere la forza dell’asta (due volte fino alla velocità lungo l’asta, ancora una fino alla forza: indice 3), integra il modello ridotto e riporta la massa sulla circonferenza e la sua velocità sulla tangente dopo ogni passo accettato. Accanto, lo stesso pendolo scritto nel suo angolo mostra dove dovrebbe trovarsi la massa.

## Struttura del modello

- **Bob:** $x$ e $y$ (m), le velocità $v_x$ e $v_y$ (m/s) e la **Tension** dell’asta (N), uno stato determinato. I suoi termini propri sono la gravità e la forza dell’asta lungo l’asta; la sua condizione **rod** mantiene la lunghezza dell’asta. Il rilascio avviene a 2 rad dal punto più basso, sopra l’orizzontale, da fermo. Le velocità sono contrassegnate **Parte vicino a**: un valore iniziale la cui velocità ha una componente lungo l’asta viene spostato della minima distanza sulla tangente alla circonferenza, e il riepilogo della simulazione indica di quanto.
- **Pendulum in its angle:** $\theta$ e $\omega$, lo stesso pendolo in un’unica equazione, $\ddot\theta = -\frac{g}{L}\sin\theta$, rilasciato dallo stesso angolo.

La configurazione di simulazione è Adattivo (Dormand–Prince 5(4)) con una tolleranza relativa di $10^{-9}$, 10 s. L’elenco **Condizioni** della barra superiore mostra l’asta ridotta: un’equazione, indice 3.

## Equazioni

### La massa

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### L’asta, e ciò che ne consegue

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

L’ultima riga è la prima che legge $T$: dà la forza dell’asta a ogni istante, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. Le prime due valgono a ogni passo accettato perché la simulazione riporta $x$, $y$, $v_x$ e $v_y$ su di esse.

## Comportamento atteso

La massa cade da sopra l’orizzontale e oscilla tra $\pm 2$ rad con un periodo di circa 2,67 s. Nella simulazione di 10 s, l’asta resta entro circa $10^{-11}$ m da 1 m e la velocità lungo di essa entro circa $4\times10^{-11}$ m/s; la massa è entro circa $2\times10^{-8}$ m dalla massa del pendolo ad angolo e dal moto esatto (ellittico). La forza dell’asta è $m g\,(3\cos\theta - 2\cos\theta_0)$ entro circa $4\times10^{-8}$ N: spinge con 4,08 N al rilascio, dove la massa è sopra l’orizzontale, e tira con 37,6 N nel punto più basso. Restringendo la tolleranza l’errore si riduce di conseguenza.

## Semplificazioni

L’asta è priva di massa e rigida e il perno senza attrito; non c’è resistenza dell’aria, quindi l’oscillazione non cresce né si smorza. Il moto è nel piano. La massa rilasciata parte dove un pendolo è instabile, cosa che la validazione segnala come una crescita voluta dal modello.
