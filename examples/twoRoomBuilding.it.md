<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## Panoramica

Due zone termiche, che perdono ciascuna calore attraverso il proprio involucro verso l’aria esterna fredda, si scambiano calore attraverso una parete divisoria interna — l’unico esempio di questa serie con più di due nodi termici, e uno sguardo a come una parete divisoria possa essere modellata con due normali relazioni orientate invece di una relazione bidirezionale.

## Struttura del modello

- **Living room:** la temperatura dell’aria, all’inizio 295,15 K
- **Bedroom:** la temperatura dell’aria, all’inizio 290,15 K
- **Outdoor air:** un contorno a temperatura fissa di 278,15 K
- **Living room envelope loss / Bedroom envelope loss:** relazioni indipendenti dall’esterno verso ciascuna zona, ognuna con la propria conduttanza d’involucro e la propria capacità termica
- **Heat transfer to living room / Heat transfer to bedroom:** la parete divisoria, scritta come due relazioni orientate separate invece di una relazione bidirezionale

## Equazioni

### Le equazioni di bilancio

Ogni zona perde calore attraverso il proprio involucro verso l’aria esterna, e scambia calore con l’altra zona attraverso la parete divisoria comune:

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### Come contributi di relazioni e termini sorgente

Ogni relazione qui ha bisogno di uno stato di un altro nodo, quindi in questo modello non c’è alcun termine sorgente — quattro relazioni, una per termine delle equazioni di bilancio:

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

A differenza dell’unica relazione bidirezionale Conduction di Thermal Equilibrium, qui la parete divisoria è formata da due relazioni orientate separate che condividono la stessa conduttanza della parete (80 W/K) ma portano ciascuna la capacità termica della propria zona — lo stesso compromesso che incontra Ambient air in Battery Powered Joint con più relazioni di conduzione in ingresso, solo scritto qui due volte a mano invece di affidarsi una volta alla relazione bidirezionale. La temperatura di ogni zona riceve due contributi separati (la propria perdita attraverso l’involucro e il proprio lato dello scambio attraverso la parete) che si sommano.

**Stati**:

- $T_o$ (`sourceTemperature` in entrambe le relazioni di perdita dall’involucro) — la temperatura propria di Outdoor air
- $T_{living}$ (`targetTemperature` in Living room envelope loss e Heat transfer to living room; `sourceTemperature` in Heat transfer to bedroom) — la temperatura propria di Living room
- $T_{bed}$ (`targetTemperature` in Bedroom envelope loss e Heat transfer to bedroom; `sourceTemperature` in Heat transfer to living room) — la temperatura propria di Bedroom

**Parametri**:

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`) — Living room envelope loss
- $U_{env,bed}$ (un’istanza separata di `envelopeConductance`), $C_{bed}$ (un’istanza separata di `zoneThermalCapacitance`) — Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (un’istanza separata, uguale al valore di Living room envelope loss) — Heat transfer to living room
- $U_p$ (un’istanza separata, numericamente uguale), $C_{bed}$ (un’istanza separata, uguale al valore di Bedroom envelope loss) — Heat transfer to bedroom

## Comportamento atteso

Entrambe le stanze si raffreddano verso l’aria esterna avvicinandosi intanto l’una all’altra attraverso la parete divisoria. Il soggiorno parte più caldo (295,15 K contro 290,15 K) e resta più caldo per tutta la simulazione di riferimento di un’ora, arrivando alla fine a 287,52 K contro i 286,51 K della camera.

## Semplificazioni

Ogni zona è un’unica massa termica. Apporti solari, occupazione, infiltrazioni e impianti di riscaldamento, ventilazione e climatizzazione sono omessi.
