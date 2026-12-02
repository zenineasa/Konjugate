<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## Panoramica

Tre giunti azionati indipendentemente — Shoulder, Elbow, Wrist — concatenati nello stesso modo in cui Two Link Arm ne concatena due, ciascuno costruito con lo stesso schema di template Motor/Rotational link/Armature dynamics/Rotational drive. Se Two Link Arm mostrava che lo schema si combina, questo esempio mostra che cosa succede una volta combinato su tre livelli con una rastremazione fisicamente sensata: la tensione cala lungo la catena (24 V, 18 V, 12 V), come i giunti esterni di un braccio reale di solito hanno attuatori meno potenti, e il momento d’inerzia cala ancora più in fretta (0,02, 0,01, 0,005 kg·m²), come i segmenti esterni di un braccio reale sono più leggeri di ciò che li sostiene. Le due rastremazioni non si compensano — Wrist, più leggero e meno potente, finisce per accelerare *più in fretta* dei tre, non più lentamente.

## Struttura del modello

- **Shoulder supply → Shoulder motor → Shoulder link:** 24 V, momento d’inerzia 0,02 kg·m²
- **Elbow supply → Elbow motor → Elbow link:** 18 V, momento d’inerzia 0,01 kg·m²
- **Wrist supply → Wrist motor → Wrist link:** 12 V, momento d’inerzia 0,005 kg·m²

I tre giunti condividono la stessa resistenza d’armatura, induttanza, costante di forza controelettromotrice e costante di coppia — variano solo la tensione di alimentazione e il momento d’inerzia — quindi la rastremazione descritta sopra è l’unica cosa che distingue il comportamento di un giunto da quello di un altro. Come in Two Link Arm, ogni segmento è un **Rotational link** (il proprio angolo e la propria velocità angolare, con il termine sorgente autoreferenziale che integra l’uno dall’altra) azionato da **Rotational drive**, non un Torque load fisso — il punto è l’angolo in movimento proprio di ogni giunto, non un disturbo noto.

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni per il circuito d’armatura di ogni giunto:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La seconda legge di Newton per ogni segmento, azionato direttamente senza un termine separato di attrito o di carico:

$$J\dot{\omega}_{link} = k_t i$$

La relazione cinematica propria di ogni segmento — l’angolo è l’integrale della sua velocità angolare:

$$\dot{\theta} = \omega_{link}$$

### Come contributi di relazioni e termini sorgente

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**Stati** (per giunto):

- $V$ (`sourceVoltage`) — la tensione propria di Joint supply, letta da Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics, `sourceCurrent` in Rotational drive) — la corrente propria di Motor, letta da *entrambe* le relazioni con nomi associati diversi, poiché Motor è il destinatario dell’una e la sorgente dell’altra
- $\omega_{motor}$ (`targetAngularVelocity`) — la velocità angolare propria di Motor, letta da Armature dynamics per la forza controelettromotrice — ma, come spiega il Comportamento atteso più sotto, nulla in questo modello la scrive mai
- $\omega_{link}$ — la velocità angolare propria di Joint link: l’uscita di Rotational drive, letta direttamente (senza prefisso di ruolo, poiché è un termine sorgente) dal termine sorgente cinematico proprio del segmento

**Parametri** (comuni ai tre giunti):

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0,5 H, $k_e$ (`backEmfConstant`) = 0,1 V·s/rad — Armature dynamics
- $k_t$ (`torqueConstant`) = 0,1 N·m/A — Rotational drive; $J$ (`momentOfInertia`) varia da giunto a giunto (vedere Struttura del modello)

## Comportamento atteso

Esattamente come in Two Link Arm, Rotational drive scrive la velocità angolare sul *segmento*, mai sullo stato `angularVelocity` proprio del motore — quindi il termine di forza controelettromotrice di Armature dynamics resta a zero per tutta la simulazione, e la corrente di ogni giunto si stabilizza nettamente a $V/R$ invece che a un valore limitato dalla forza controelettromotrice: **12 A** (Shoulder), **9 A** (Elbow), **6 A** (Wrist), come conferma la simulazione del modello. Con la corrente stabilizzata e nulla che vi si opponga, ogni segmento subisce indefinitamente un’accelerazione angolare costante $k_t i/J$ — confermata anch’essa simulando il modello, leggendo la pendenza della velocità angolare una volta stabilizzata la corrente: **60 rad/s²** (Shoulder), **90 rad/s²** (Elbow), **120 rad/s²** (Wrist).

Quest’ordine è la ragion d’essere di questo esempio. Tensione e corrente calano entrambe in modo monotono lungo la catena — Wrist assorbe la corrente minore dei tre, esattamente metà di quella di Shoulder — quindi Wrist produce anche la coppia minore ($k_t i$: da 1,2 N·m per Shoulder a 0,6 N·m per Wrist, di nuovo esattamente la metà). Se il momento d’inerzia fosse comune ai giunti come ogni altro parametro, la sola coppia deciderebbe l’ordine e Wrist accelererebbe più lentamente. Non è così, perché il momento d’inerzia cala *più in fretta* della coppia — a un quarto di quello di Shoulder per Wrist, contro appena la metà per la coppia — quindi vince il denominatore più piccolo e Wrist finisce con l’accelerazione angolare più alta dei tre. La stessa struttura a due rastremazioni varrebbe per qualsiasi braccio reale a giunti in cascata: quella che cala più in fretta lungo la catena, la forza d’azionamento o la massa portata, decide quale estremità si muove più velocemente, e non è sempre quella che si indovinerebbe dalla sola tensione.

## Semplificazioni

Esattamente come in Two Link Arm: i tre giunti sono completamente disaccoppiati (questo modello rappresenta tre attuatori indipendenti, non la dinamica accoppiata di un braccio reale, in cui il peso e l’orientamento propri di un segmento esterno caricherebbero ogni giunto a monte — costruire quell’accoppiamento richiederebbe una vera dinamica multicorpo, oltre ciò che uno schema di template può esprimere), e ogni giunto tiene l’`angularVelocity` propria del suo motore e l’`angularVelocity` del suo segmento come due stati separati e non collegati, quindi qui la forza controelettromotrice non si oppone mai davvero al moto. Raggruppare i tre nodi di ciascun giunto in un sottosistema è un buon modo per tenere i tre visivamente ordinati mentre si sviluppa il modello — ancor più che con due, perché senza di esso la cascata si legge meno immediatamente come «un solo braccio».
