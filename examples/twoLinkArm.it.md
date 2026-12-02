<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## Panoramica

Due giunti azionati indipendentemente, ciascuno un motore che aziona il proprio segmento rotante, costruiti applicando due volte gli stessi template Motor/Rotational link/Armature dynamics/Rotational drive. Il punto non è una fisica nuova — è dimostrare che quei template si combinano: lo stesso identico schema di quattro template che costruisce un giunto ne costruisce un secondo altrettanto facilmente, senza scrivere altro oltre alla scelta dei valori.

## Struttura del modello

- **Joint 1 supply → Joint 1 motor → Joint 1 link:** un’alimentazione da 24 V che aziona il primo giunto
- **Joint 2 supply → Joint 2 motor → Joint 2 link:** un’alimentazione da 12 V che aziona il secondo, a metà della tensione, così che i due giunti ruotino visibilmente a velocità diverse
- A differenza di Single Joint Actuator, ogni segmento qui è un **Rotational link** (il proprio angolo e la propria velocità angolare, con il termine sorgente autoreferenziale che integra l’uno dall’altra), non un Torque load fisso — perché lo scopo è seguire l’angolo in movimento proprio di ogni giunto, non contrastare un disturbo noto. È a questo che serve **Rotational drive**: collegare un motore direttamente all’inerzia di un segmento, invece di **Shaft dynamics**, che usa invece l’esempio Single Joint Actuator.

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni per il circuito d’armatura:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La seconda legge di Newton per il segmento, azionato direttamente senza un termine separato di attrito o di carico:

$$J\dot{\omega}_{link} = k_t i$$

La relazione cinematica propria del segmento — l’angolo è l’integrale della sua velocità angolare:

$$\dot{\theta} = \omega_{link}$$

### Come contributi di relazioni e termini sorgente

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Stati**:

- $V$ (`sourceVoltage`) — la tensione propria di Joint supply, letta da Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics, `sourceCurrent` in Rotational drive) — la corrente propria di Motor, letta da *entrambe* le relazioni con nomi associati diversi, poiché Motor è il destinatario dell’una e la sorgente dell’altra
- $\omega_{motor}$ (`targetAngularVelocity`) — la velocità angolare propria di Motor, letta da Armature dynamics per la forza controelettromotrice — ma, come spiega il Comportamento atteso più sotto, nulla in questo modello la scrive mai
- $\omega_{link}$ — la velocità angolare propria di Joint link: l’uscita di Rotational drive, letta direttamente (senza prefisso di ruolo, poiché è un termine sorgente) dal termine sorgente cinematico proprio del segmento

**Parametri**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive

## Comportamento atteso

La corrente sale rapidamente e si stabilizza a $V/R$ — 12 A per Joint 1, 6 A per Joint 2 — invece di un valore limitato dalla forza controelettromotrice. Questo perché Rotational drive scrive la velocità angolare sul *segmento*, non sullo stato `angularVelocity` proprio del motore, quindi il termine di forza controelettromotrice di Armature dynamics (che legge la velocità angolare propria del motore) non vede mai alcun movimento: resta esattamente a zero per tutta la simulazione. Con la corrente stabilizzata e nulla che vi si opponga, nemmeno il segmento converge a una velocità angolare stazionaria — subisce indefinitamente un’accelerazione angolare costante ($k_t i/J$: 120 rad/s² per Joint 1, 60 rad/s² per Joint 2), quindi il suo angolo cresce senza limite. Entrambi gli effetti hanno la stessa causa: Rotational drive è volutamente una relazione motore → segmento senza un percorso di ritorno verso lo stato di velocità proprio del motore.

## Semplificazioni

I due giunti sono completamente disaccoppiati — questo modello rappresenta due attuatori indipendenti, non la dinamica accoppiata di un vero braccio a due segmenti, in cui l’inerzia e l’orientamento propri del secondo segmento caricherebbero il motore del primo giunto. Costruire quell’accoppiamento richiederebbe una vera dinamica multicorpo (termini d’inerzia condivisi, carico dipendente dalla gravità), oltre ciò che una coppia di template può esprimere; raggruppare i tre nodi di ciascun giunto in un sottosistema è un buon modo per tenere i due visivamente ordinati mentre si sviluppa il modello.

La separazione degli stati di motore e segmento descritta sopra è essa stessa una semplificazione che vale la pena nominare: un vero giunto a presa diretta ha un’unica massa fisica rotante, ma questo modello tiene l’`angularVelocity` propria del motore e l’`angularVelocity` del segmento come due stati separati, senza un’equazione che li leghi. Qui va bene, poiché nulla in questo esempio ha bisogno della velocità propria del motore — ma è esattamente il tipo di lacuna che Position Controlled Joint ha dovuto colmare (con un termine esplicito di retroazione in velocità) quando un anello chiuso ha reso quell’accoppiamento mancante importante per la stabilità, non solo per la precisione.
