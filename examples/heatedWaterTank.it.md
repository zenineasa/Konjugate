<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## Panoramica

Un volume d’acqua concentrato di 100 kg viene scaldato da un riscaldatore elettrico costante da 2 kW mentre cede calore all’aria ambiente — l’esempio termico più semplice di questa serie, senza relazioni bidirezionali né catene di più nodi, solo due contributi indipendenti che arrivano sullo stesso stato.

## Struttura del modello

- **Water tank:** la temperatura dell’acqua, all’inizio 293,15 K
- **Electric heater:** un flusso di calore imposto fisso di 2 kW
- **Ambient air:** un contorno a temperatura fissa di 293,15 K
- **Heater input / Ambient heat loss:** due relazioni termiche indipendenti, che scrivono entrambe la temperatura propria del serbatoio

## Equazioni

### Le equazioni di bilancio

Un apporto di calore imposto dal riscaldatore, e la legge di raffreddamento di Newton per la perdita propria del serbatoio verso l’ambiente:

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### Come contributi di relazioni e termini sorgente

Entrambe le relazioni hanno bisogno di uno stato dell’*altro* nodo (il flusso di calore proprio del riscaldatore, o la temperatura propria dell’ambiente), quindi nessuna può essere un termine sorgente — ciascuna è una relazione a sé:

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

La temperatura di Water tank riceve due contributi separati (Heater input e Ambient heat loss) che si sommano, la stessa regola additiva su cui si basa ogni altro esempio di questa serie.

**Stati**:

- $Q_{heater}$ (`sourceQDot`) — lo stato proprio di Electric heater, letto da Heater input
- $T$ (`targetTemperature` in entrambe le relazioni) — la temperatura propria di Water tank, scritta da entrambe
- $T_{ambient}$ (`sourceTemperature`) — la temperatura propria di Ambient air, letta da Ambient heat loss

**Parametri**:

- $C_{water}$ (`waterThermalCapacitance`) — Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (un’istanza separata di `waterThermalCapacitance`, numericamente uguale qui, ma nulla le mantiene sincronizzate automaticamente) — Ambient heat loss

## Comportamento atteso

La temperatura dell’acqua sale in modo monotono verso il valore stazionario fissato dalla potenza del riscaldatore e dalla perdita verso l’ambiente, e raggiunge 309,31 K alla fine della simulazione di riferimento di un’ora (passo globale di 1 s) — sta ancora salendo verso lo stato stazionario teorico di circa 426 K, che questa simulazione è troppo breve per raggiungere.

## Semplificazioni

Il serbatoio è perfettamente miscelato, e massa d’acqua, capacità termica e coefficiente globale di perdita di calore restano costanti.
