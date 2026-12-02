<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## Panoramica

Una singola ruota motrice che converte la rotazione di un motore nel moto rettilineo di un telaio — la conversione da rotazione a traslazione al cuore della trasmissione di un robot su ruote. Il moto è limitato a un asse; non c’è uno stato di direzione o sterzo, perché il punto è la conversione in sé, non la navigazione completa in 2D.

## Struttura del modello

- **Drive supply:** una sorgente di tensione fissa da 24 V
- **Drive motor:** corrente d’armatura e velocità angolare
- **Bearing friction:** una piccola coppia resistente fissa (0,02 N·m), che rappresenta le perdite di cuscinetti e riduttore
- **Chassis:** posizione e velocità lungo un unico asse, con il termine sorgente autoreferenziale che integra l’una dall’altra
- **Traction:** converte la corrente del motore in accelerazione del telaio tramite il raggio della ruota — il nuovo template introdotto da questo esempio

A differenza di Two Link Arm, questo usa **Shaft dynamics** (contro Bearing friction), non Rotational drive — quindi la velocità angolare propria del motore è davvero pilotata qui, e la forza controelettromotrice interviene pienamente.

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni per il circuito d’armatura:

$$V = L\dot{i} + Ri + k_e\omega$$

La seconda legge di Newton per il rotore:

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

La seconda legge di Newton per il telaio — la forza di trazione (coppia motrice divisa per il raggio della ruota) ne accelera la massa, senza nulla che vi si opponga:

$$m\dot{v} = \frac{k_t i}{r}$$

La relazione cinematica propria del telaio:

$$\dot{x} = v$$

### Come contributi di relazioni e termini sorgente

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**Stati**:

- $V$ (`sourceVoltage`) — la tensione propria di Drive supply, letta da Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics e Shaft dynamics; `sourceCurrent` in Traction) — la corrente propria di Drive motor, letta da tutte e tre le relazioni con nomi associati diversi a seconda del ruolo che Motor ha in ciascuna
- $\omega$ (`targetAngularVelocity`) — la velocità angolare propria di Drive motor, letta (per la forza controelettromotrice) e scritta (da Shaft dynamics) — davvero pilotata qui, a differenza dell’abbinamento con Rotational drive di Two Link Arm
- $\tau_{bearing}$ (`sourceTorque`) — lo stato proprio di Bearing friction, letto da Shaft dynamics
- $v$ — la velocità propria di Chassis: l’uscita di Traction, letta direttamente dal termine sorgente cinematico proprio del telaio

**Parametri**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $k_t$ (un’istanza separata di `torqueConstant`), $r$ (`wheelRadius`), $m$ (`chassisMass`) — Traction

## Comportamento atteso

Corrente e velocità angolare salgono come in Single Joint Actuator, stabilizzandosi su una corrente stazionaria non nulla quando la coppia motrice bilancia l’attrito dei cuscinetti. Poiché Traction porta quella corrente stabilizzata direttamente nell’accelerazione del telaio senza nulla che vi si opponga, il telaio non raggiunge una velocità limite — una volta stabilizzata la corrente, accelera indefinitamente a un tasso circa costante.

## Semplificazioni

Traction legge direttamente la corrente del motore, senza slittamento della ruota, resistenza al rotolamento né reazione dell’inerzia del telaio sull’albero proprio del motore. È proprio questa assenza a impedire qui al telaio di raggiungere una velocità limite — una trasmissione reale avrebbe bisogno almeno di un termine di resistenza dipendente dalla velocità (resistenza aerodinamica, resistenza al rotolamento) per bilanciare la forza di trazione stazionaria e produrne una.
