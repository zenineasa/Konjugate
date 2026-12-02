<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## Panoramica

Una massa spostata di 0,1 m dall’equilibrio è collegata a un supporto fisso tramite relazioni molla e smorzatore in parallelo — l’oscillatore meccanico per eccellenza, e l’unico esempio di questa serie in cui un termine sorgente e delle relazioni cooperano sullo stesso nodo: la cinematica propria della massa non ha bisogno di nulla dall’esterno, ma le due forze che agiscono su di essa sì.

## Struttura del modello

- **Suspended mass:** spostamento e velocità, all’inizio spostata di 0,1 m e ferma
- **Fixed support:** un contorno a spostamento nullo e velocità nulla
- **Spring force:** la forza di richiamo, dallo spostamento proprio (fisso) del supporto
- **Damper force:** la forza dissipativa viscosa, dalla velocità propria (fissa) del supporto
- **Kinematic source term:** il tasso di variazione dello spostamento proprio della massa, calcolato dalla sua velocità

## Equazioni

### Le equazioni di bilancio

La seconda legge di Newton per la massa — le forze della molla e dello smorzatore, riferite al supporto fisso, la accelerano — insieme alla consueta relazione cinematica tra velocità e spostamento:

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### Come contributi di relazioni e termini sorgente

Il tasso di variazione dello spostamento dipende solo dalla velocità, uno stato già presente sullo stesso nodo, quindi è un termine sorgente. Entrambe le forze hanno bisogno anche dello spostamento o della velocità propri del supporto, quindi ciascuna deve essere una relazione:

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

La velocità di Suspended mass riceve due contributi separati (Spring force e Damper force) che si sommano, la stessa regola additiva su cui si basa ogni altro esempio di questa serie — lo spostamento, invece, è scritto solo dal termine sorgente, quindi lì non c’è nulla da sommare.

**Stati**:

- $x$ (`displacement`, letto direttamente — un termine sorgente non ha prefisso source/target, perché legge solo il proprio nodo) — lo spostamento proprio di Suspended mass, scritto da Kinematic source term
- $v$ (`velocity`, letto direttamente dal termine sorgente; `targetVelocity` in entrambe le relazioni) — la velocità propria di Suspended mass, scritta da Spring force e Damper force
- $x_s$ (`sourceDisplacement`) — lo spostamento proprio (fisso) di Fixed support, letto da Spring force
- $v_s$ (`sourceVelocity`) — la velocità propria (fissa) di Fixed support, letta da Damper force

**Parametri**:

- $k$ (`stiffness`), $m$ (`mass`) — Spring force
- $c$ (`dampingCoefficient`), $m$ (un’istanza separata di `mass`, numericamente uguale qui, ma nulla le mantiene sincronizzate automaticamente) — Damper force

## Comportamento atteso

La massa oscilla attorno al supporto fisso mentre lo smorzatore dissipa energia meccanica — l’energia cinetica più l’energia potenziale della molla decresce strettamente durante la simulazione. Si usano quattro sottopassi locali per ogni passo globale. Lo spostamento decade dai 0,1 m iniziali, passando per -0,034 m a 5 s, fino a 0,008 m a 10 s nella simulazione di riferimento — sta ancora oscillando e riducendosi verso zero.

## Semplificazioni

La molla è lineare, lo smorzamento è viscoso, e il moto è limitato a una dimensione.
