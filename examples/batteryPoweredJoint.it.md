<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## Panoramica

Un singolo attuatore di giunto, ma alimentato da una batteria che si scarica invece che da un’alimentazione fissa, con due percorsi separati di riscaldamento resistivo — le perdite proprie dell’avvolgimento del motore e la resistenza interna propria della batteria — che cedono ciascuno calore per conduzione allo stesso contorno ambiente. I comportamenti termico, elettrico e meccanico sono accoppiati attraverso un’unica catena continua — è l’esempio di punta interdisciplinare della serie, che collega template di tutti e tre i domini invece di mostrarli separatamente.

## Struttura del modello

- **Battery:** tensione, stato di carica e la propria temperatura — abbraccia l’elettrico e il termico, perché in una batteria reale i comportamenti elettrico e termico sono accoppiati
- **Motor** e **Load torque:** la stessa coppia di attuatore di Single Joint Actuator
- **Motor housing:** una massa termica che rappresenta la carcassa del motore, all’inizio a temperatura ambiente
- **Ambient air:** un contorno a temperatura fissa
- **Resistive heating:** perdite I²R dovute alla corrente del motore, immesse nella carcassa
- **Internal resistance heating:** lo stesso template Resistive heating, applicato una seconda volta, dalla corrente del motore alla temperatura propria della batteria — ha bisogno solo di una sorgente che porti una corrente e di un destinatario che porti una temperatura, il che descrive la resistenza interna propria di una batteria altrettanto bene dell’avvolgimento di un motore, con una resistenza molto più piccola e una massa termica più grande che riflettono le caratteristiche proprie di un pacco batteria
- **Discharge:** scarica lo stato di carica della batteria in proporzione alla corrente assorbita
- **Housing conduction, Battery conduction:** due relazioni Conduction *bidirezionali* verso lo stesso nodo Ambient air — il calore che lascia l’uno o l’altro corpo è esattamente quello che entra nell’ambiente, non solo approssimativamente bilanciato

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni per il circuito d’armatura, e la seconda legge di Newton per il rotore — la stessa coppia di Single Joint Actuator, solo con una batteria al posto di un’alimentazione fissa:

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

La scarica della batteria, proporzionale alla corrente assorbita:

$$\dot{Q}_{batt} = -\alpha i$$

Il riscaldamento I²R (effetto Joule) — la stessa legge vale per qualsiasi resistenza percorsa da corrente, che sia un avvolgimento o la resistenza interna propria di una cella:

$$C\dot{T} = Ri^2$$

La legge di raffreddamento di Newton per la conduzione tra due corpi termici:

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### Come contributi di relazioni e termini sorgente

Ogni relazione di questo modello è una relazione tra nodi — nessuno stato di questi cinque nodi si può calcolare solo dai loro stati propri, quindi qui non c’è alcun termine sorgente:

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Le temperature di Motor housing e di Battery ricevono ciascuna *due* contributi separati (il proprio riscaldamento, più la propria relazione di conduzione), e quella di Ambient air riceve contributi da *entrambe* le relazioni di conduzione — si sommano, secondo la regola di Konjugate per cui più relazioni rivolte allo stesso stato contribuiscono in modo additivo.

**Stati**:

- $V$ (`sourceVoltage`) — la tensione propria di Battery, letta da Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics e Shaft dynamics; `sourceCurrent` in Resistive heating, Internal resistance heating e Discharge) — la corrente propria di Motor, letta da tutte e cinque le relazioni che consumano corrente
- $\omega$ (`targetAngularVelocity`) — la velocità angolare propria di Motor, letta per la forza controelettromotrice e scritta da Shaft dynamics
- $\tau_{load}$ (`sourceTorque`) — lo stato proprio di Load torque, letto da Shaft dynamics
- $T_{housing}$ (`targetTemperature` in Resistive heating; `sourceTemperature`/`targetTemperature` in Housing conduction, a seconda del ruolo) — la temperatura propria di Motor housing
- $T_{batt}$ (`targetTemperature` in Internal resistance heating; `sourceTemperature` in Battery conduction) — la temperatura propria di Battery
- $Q_{batt}$ (`targetStateOfCharge`) — lo stato di carica proprio di Battery, scritto da Discharge
- $T_{ambient}$ (il lato complementare di entrambe le relazioni di conduzione bidirezionali) — la temperatura propria di Ambient air

**Parametri**:

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`) — Resistive heating
- $R_{internal}$ (un’istanza separata di `resistance`), $C_{batt}$ (un’istanza separata di `thermalCapacitance`) — Internal resistance heating
- $\alpha$ (`dischargeCoefficient`) — Discharge
- $k_1$ (`conductance`), $C_{housing}$ (uguale al valore di Resistive heating) — Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (uguale al valore di Internal resistance heating) — Battery conduction

## Comportamento atteso

Corrente e velocità angolare salgono e si stabilizzano esattamente come in Single Joint Actuator, con la corrente che si stabilizza intorno a 9,8 A. La carcassa e la batteria si scaldano entrambe per le proprie perdite I²R, ma a ritmi molto diversi: la resistenza d’avvolgimento più grande della carcassa (2 Ω) contro una massa termica più piccola (50 J/K) si scalda in fretta (293,15 K → 424 K in 60 s in una simulazione di riferimento), mentre la resistenza interna molto più piccola della batteria (0,2 Ω) contro una massa termica più grande (100 J/K) si scalda molto più lentamente (→ 328 K negli stessi 60 s) — il contrasto è di per sé un buon punto didattico sul perché le perdite d’avvolgimento di solito dominano il bilancio termico totale di un piccolo attuatore. Lo stato di carica della batteria cala in modo costante e lineare finché il motore continua ad assorbire la sua corrente stabilizzata.

Ambient air qui non è uno spettatore passivo: riceve calore vero da *entrambe* le relazioni di conduzione contemporaneamente e non ha alcun percorso d’uscita proprio, quindi anche la sua temperatura sale (→ 368 K negli stessi 60 s in quella simulazione di riferimento) — più in fretta di quella della batteria, poiché accumula contributi da due sorgenti insieme.

## Semplificazioni

La tensione della batteria resta fissa qualunque sia lo stato di carica (una batteria reale cala man mano che si scarica), e il coefficiente di scarica è un semplice fattore lineare invece della curva di capacità non lineare di una cella reale. Le resistenze d’avvolgimento e interna di Resistive heating sono valori semplificati e illustrativi, non ricavati da un modello fisico comune né dalla scheda tecnica di un componente reale.

La temperatura di Ambient air illustra in modo più netto una semplificazione già presente nelle relazioni bidirezionali in stile Thermal Equilibrium: ogni relazione Conduction tratta il lato *opposto* come se condividesse il *proprio* parametro di capacità termica, poiché l’equazione porta un solo valore di questo tipo. Con una sola relazione in ingresso è un’approssimazione modesta; qui, con due relazioni in ingresso che usano capacità diverse (50 J/K dalla carcassa, 100 J/K dalla batteria), Ambient air non ha affatto un’unica massa termica efficace coerente — sono in realtà due approssimazioni separate che arrivano sullo stesso stato e si sommano. Un vero contorno infinito, o un nodo che riceva davvero più percorsi di calore con una contabilità dimensionalmente coerente, avrebbe bisogno di una capacità che appartenga al nodo ricevente stesso invece che a ciascuna relazione — un vero miglioramento di modellazione, oltre ciò che una relazione bidirezionale a parametro condiviso può esprimere, e non qualcosa da nascondere qui.
