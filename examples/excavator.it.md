<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Excavator

## Panoramica

Le quattro funzioni di un piccolo escavatore, fatte per essere guidate a mano con due joystick come fa un operatore: la rotazione della cabina, il braccio, l’avambraccio e la benna. Ciascuna è un giunto la cui velocità segue un comando in tempo reale da −1 a 1 attraverso il ritardo del proprio impianto idraulico, quindi un joystick tenuto inclinato muove il suo giunto in modo costante e un joystick rilasciato lo ferma. La posizione della punta della benna, la sua altezza dal suolo e il suo sbraccio dall’asse di rotazione, è calcolata esattamente a ogni passo dai quattro angoli. Associare un asse del joystick a ciascun comando (Impostazioni › Controller, oppure Associa… nei comandi in tempo reale durante una simulazione online) e scavare. Con l’add-on Pose Visualizer (1.0.7 o successivo), premere Pose nella barra laterale sinistra durante la simulazione per vedere la macchina in 3D mentre la si guida.

## Struttura del modello

- **Cab:** l’angolo di rotazione e la sua velocità, che segue lo *Swing command*
- **Boom:** l’angolo del braccio sopra l’orizzontale e la sua velocità, che segue il *Boom command*
- **Stick:** l’angolo del giunto dell’avambraccio (rispetto al braccio) e la sua velocità, che segue lo *Stick command*, e il suo angolo assoluto
- **Bucket:** l’angolo del giunto della benna (rispetto all’avambraccio) e la sua velocità, che segue il *Bucket command*, e il suo angolo assoluto
- **Stick on boom / Bucket on stick:** relazioni che fissano l’angolo assoluto di ciascuna parte, l’angolo del suo giunto più l’angolo assoluto della parte a cui è appesa
- **Boom reach / Stick reach / Bucket reach:** relazioni che fissano l’altezza e lo sbraccio della punta della benna, ciascuna aggiungendo la quota della propria parte
- **Bucket tip:** la sua altezza (m, 0 è il suolo) e il suo sbraccio (m)
- **Machine pose:** dove si trovano nello spazio la cabina, il braccio, l’avambraccio e la benna, sei stati ciascuno (`boomX`, `boomY`, `boomZ`, `boomRoll`, `boomPitch`, `boomYaw` e così via), e un parallelepipedo per ciascuno nelle sue dimensioni reali, che l’add-on Pose Visualizer disegna
- **Cab pose / Boom pose / Stick pose / Bucket pose:** relazioni che fissano la posa di ciascuna parte: la cabina ruotata dalla rotazione, il braccio sulla cabina al suo perno, l’avambraccio all’estremità del braccio, la benna a quella dell’avambraccio

La disposizione abituale dei comandi è: joystick sinistro, sinistra e destra per la rotazione, avanti e indietro per l’avambraccio; joystick destro, avanti e indietro per il braccio, sinistra e destra per la benna.

## Equazioni

La velocità $\omega$ di ogni giunto segue il suo comando $u$ (da −1 a 1) verso la sua velocità massima $\omega_{max}$, con il ritardo $\tau$ dell’impianto idraulico di 0,3 s, e fa variare il suo angolo $\theta$:

$$\dot{\omega} = \frac{\omega_{max}\,u - \omega}{\tau} \qquad \dot{\theta} = \omega$$

Le velocità massime sono 0,5 rad/s per la rotazione, 0,3 per il braccio, 0,4 per l’avambraccio e 0,6 per la benna. L’angolo assoluto di ciascuna parte è fissato, non integrato:

$$\phi_{boom} = \theta_{boom} \qquad \phi_{stick} = \phi_{boom} + \theta_{stick} \qquad \phi_{bucket} = \phi_{stick} + \theta_{bucket}$$

E l’altezza $h$ e lo sbraccio $r$ della punta, con il perno del braccio a 1,8 m di altezza e 0,8 m in avanti, un braccio di 5,7 m, un avambraccio di 2,9 m e una benna di 1,5 m, sono la somma delle quote delle tre parti, ciascuna fissata dalla propria relazione:

$$h = 1.8 + 5.7\sin\phi_{boom} + 2.9\sin\phi_{stick} + 1.5\sin\phi_{bucket}$$

$$r = 0.8 + 5.7\cos\phi_{boom} + 2.9\cos\phi_{stick} + 1.5\cos\phi_{bucket}$$

In 3D (x e y il suolo, z verso l’alto), ogni parte è tenuta all’estremità della precedente e ruotata dalla rotazione $s$; il suo beccheggio è l’opposto del suo angolo assoluto, perché Pose Visualizer ruota un corpo secondo la sua imbardata e poi secondo il suo beccheggio:

$$\mathbf{p}_{boom} = (0.8\cos s,\; 0.8\sin s,\; 1.8) \qquad \mathbf{p}_{stick} = \mathbf{p}_{boom} + 5.7\,(\cos\phi_{boom}\cos s,\; \cos\phi_{boom}\sin s,\; \sin\phi_{boom})$$

e lo stesso per la benna a partire dall’avambraccio. L’estremità della benna è la punta.

## Comportamento atteso

Con tutti i comandi al centro non si muove nulla: la punta attende a 0,93 m dal suolo, a 5,52 m in avanti. Con il comando tenuto tutto in basso, il braccio scende a 0,3 rad/s, raggiunge la piena velocità in circa un secondo, e la punta tocca il suolo circa un secondo dopo, continuando ad avanzare. Ogni parte mantiene il suo angolo rispetto a quella a cui è appesa, quindi abbassare il braccio porta giù con sé l’avambraccio e la benna.

## Semplificazioni

I giunti non hanno finecorsa, quindi una funzione tenuta abbastanza a lungo ruota oltre il punto in cui i cilindri di una macchina reale la fermerebbero, e il suolo non oppone resistenza: una punta sotto 0 m vi è penetrata. La velocità di ogni funzione dipende solo dal proprio comando, come se la pompa avesse portata sufficiente per tutte e quattro insieme; una macchina reale rallenta quando più funzioni condividono la pompa. La rotazione fa girare tutto il braccio, ma altezza e sbraccio non ne dipendono. I parallelepipedi disegnati dalla vista 3D servono solo a mostrare dove si trova ogni parte: non collidono tra loro né con il suolo.
