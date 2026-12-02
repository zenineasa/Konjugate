<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## Panoramica

Un motore in corrente continua che aziona un singolo giunto rotoidale contro un carico esterno fisso — il mattone elettromeccanico di base con cui è assemblato ogni altro esempio di robotica di questa serie. È costruito interamente con tre template della libreria dei componenti (Voltage source, Motor, Torque load) collegati da altri due (Armature dynamics, Shaft dynamics), quindi è anche la dimostrazione più semplice possibile della libreria: nulla qui è stato scritto a mano oltre alla scelta dei valori.

## Struttura del modello

- **DC supply:** una sorgente di tensione fissa da 24 V
- **Motor:** gli stati corrente d’armatura e velocità angolare, all’inizio fermo
- **Load torque:** una coppia resistente esterna fissa di 0,1 N·m (attrito dei cuscinetti, un carico sostenuto, la gravità su un braccio — secondo l’applicazione)
- **Armature dynamics:** la relazione elettrica, dall’alimentazione al motore
- **Shaft dynamics:** la relazione meccanica, dal carico al rotore proprio del motore

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni per il circuito d’armatura — la tensione di alimentazione si ripartisce tra la caduta resistiva, la forza controelettromotrice e l’induttanza:

$$V = L\dot{i} + Ri + k_e\omega$$

La seconda legge di Newton per il rotore — la coppia netta (coppia motrice meno attrito viscoso meno il carico) ne accelera l’inerzia:

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### Come contributi di relazioni e termini sorgente

Risolvendo ciascuna per la propria derivata si ottengono esattamente le due relazioni usate da questo modello — una relazione per equazione, perché ciascuna ha bisogno di uno stato dell’*altro* nodo (la tensione, o la coppia di carico) oltre a quelli del motore. Nessuna è un termine sorgente: un termine sorgente può riferirsi solo a stati già presenti sul proprio nodo, ed entrambe ne richiedono uno che si trova altrove.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**Stati** — letti da un nodo collegato, associati automaticamente per nome (`sourceX`/`targetX`):

- $V$ (`sourceVoltage`) — la tensione propria di DC supply, letta da Armature dynamics
- $i$ (`targetCurrent`) — la corrente propria di Motor, letta da entrambe le relazioni
- $\omega$ (`targetAngularVelocity`) — la velocità angolare propria di Motor, letta da entrambe le relazioni
- $\tau_{load}$ (`sourceTorque`) — lo stato proprio di Load torque, letto da Shaft dynamics

**Parametri** — costanti impostate direttamente sulla relazione, non lette da alcun nodo:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics

## Comportamento atteso

La corrente sale rapidamente verso il suo limite elettrico stazionario mentre la velocità angolare cresce più lentamente contro l’inerzia propria del rotore, e si stabilizza quando la coppia motrice bilancia esattamente l’attrito viscoso più la coppia di carico. I due stati sono accoppiati in entrambi i versi — la forza controelettromotrice (il termine $k_e\omega$) retroagisce sull’equazione della corrente, quindi la velocità propria del motore limita la corrente che assorbe mentre accelera.

## Semplificazioni

La coppia di carico è fissa invece di dipendere dal moto proprio del giunto (nessuna dipendenza da $\sin(\theta)$ come per la gravità), non c’è rapporto di riduzione tra motore e giunto, e le costanti di tempo elettrica e meccanica del motore sono valori semplificati, tipici dei manuali, e non i dati della scheda tecnica di un motore reale specifico.
