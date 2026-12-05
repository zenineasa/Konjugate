<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Panoramica

Una palla lasciata cadere da 1 m rimbalza con 0,8 volte la sua velocità ogni volta che raggiunge il pavimento. Il rimbalzo è un reset: nell’istante in cui l’altezza della palla scende sotto 0, la sua velocità riceve un nuovo valore, −e volte quello che era. Nient’altro salta nel modello, e non serve un pavimento stiff: il coefficiente di restituzione e è un numero che si indica, si regola e si muove dal vivo.

## Struttura del modello

- **Ball:** un nodo con due tassi di variazione, la sua altezza (che parte da 1 m) e la sua velocità (che parte da ferma)
- **I suoi termini propri:** l’altezza cambia con la velocità; la gravità agisce sulla velocità finché la palla è sopra il pavimento o sale, e nulla agisce mentre è a riposo
- **Un reset di Velocity:** quando Height scende sotto 0, Velocity diventa −e volte quello che era, oppure 0 quando questo è più lento della velocità di riposo
- **Configurazione di simulazione:** cinque secondi con Runge–Kutta 4, che localizza ogni rimbalzo nel suo istante esatto

## Equazioni

### Tra un rimbalzo e l’altro

La palla cade liberamente, e la gravità si ferma quando è a riposo sul pavimento:

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### Al rimbalzo

Il reset è scritto sotto l’equazione di Velocity, nella notazione che Konjugate usa per un aggiornamento: $v^{+}$ è la velocità subito dopo l’istante, e il membro di destra legge i valori subito prima:

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

Nella scheda Equazioni del nodo è la riga segnata con ↯ sotto Velocity, con sotto la riga a parole: «quando Height scende sotto 0, Velocity diventa −e·Velocity se −e·Velocity > restSpeed, altrimenti 0». **+ Aggiungi un reset** sotto uno stato ne aggiunge un altro; la sua condizione parte da quella del primo reset del nodo, così una condizione si scrive una sola volta.

**Stati**:

- $h$ (`height`) — l’altezza della palla sopra il pavimento, in m
- $v$ (`velocity`) — la sua velocità, positiva verso l’alto, in m/s, impostata dal reset a ogni rimbalzo

**Parametri**:

- $g$ (`gravity`), 9,81 m/s² — il termine proprio di Velocity
- $e$ (`restitution`), 0,8, dal vivo — il reset: trascinare il suo cursore mentre il modello gira, e il rimbalzo successivo prende il nuovo valore
- $v_{\text{rest}}$ (`restSpeed`), 0,1 m/s — il reset: un rimbalzo più lento di così finisce con la palla a riposo

## Comportamento atteso

La palla raggiunge il pavimento a $t_1 = \sqrt{2h_0/g} = 0{,}4515$ s a 4,43 m/s e riparte a 3,54 m/s; ogni volo successivo dura $e$ volte il precedente, e ogni picco è $e^2$ volte il precedente, 0,64 m dopo il primo rimbalzo. Con Runge–Kutta 4 ogni rimbalzo è localizzato nel suo istante esatto, a circa $10^{-14}$ s. Dopo 17 rimbalzi il successivo sarebbe più lento della velocità di riposo, quindi a 3,962 s la velocità diventa 0 e la palla resta a riposo sul pavimento per il resto della simulazione. Il suo grafico disegna ogni rimbalzo come un salto verticale della velocità nel suo istante, con una tacca leggera sull’asse del tempo.

L’istante è localizzato dove la condizione è già vera, quindi a ogni rimbalzo la palla è un arrotondamento sotto il pavimento, circa $10^{-12}$ m o meno, e lì resta a riposo; nessun grafico lo mostra. Se si vuole che resti esattamente a 0, aggiungere sotto Height un secondo reset con la stessa condizione: quando $h < 0$: $h^{+} = 0$.

Con Eulero, nodo per nodo, il metodo con cui parte la finestra Esegui, un reset viene applicato alla fine del sottopasso in cui la sua condizione è diventata vera, con fino a un sottopasso di ritardo. Il riepilogo della simulazione lo dice, e la finestra Esegui offre **Usa Runge–Kutta 4** a un clic.

## Senza velocità di riposo

Con il reset scritto in modo semplice, $v^{+} = -e\,v$, e la gravità sempre attiva, il modello chiede infiniti rimbalzi prima di $t_\infty = t_1\,(1+e)/(1-e) = 4{,}0637$ s. La simulazione rimbalza correttamente finché i rimbalzi si accumulano, poi si ferma e lo dice: quanti rimbalzi, il rapporto tra loro, l’istante in cui si accumulano e come dare alla palla un modo di fermarsi, come fa questo esempio.

## Semplificazioni

La palla è un punto che si muove in una dimensione, il pavimento è rigido, e ogni rimbalzo è istantaneo e fa perdere una frazione fissa della velocità, qualunque sia la velocità.
