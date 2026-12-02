<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## Panoramica

Un modulo batteria genera calore attraverso le perdite elettriche e scambia calore per convezione con un volume d’aria chiuso finito.

## Struttura del modello

- **Battery module:** la temperatura e lo stato di carica
- **Enclosed air:** la temperatura dell’aria
- **Electrical losses:** un flusso di calore imposto
- **Air convection gain / Battery convection loss:** relazioni di trasferimento di energia complementari

## Equazioni

### Le equazioni di bilancio

La legge di raffreddamento di Newton per lo scambio termico convettivo tra la batteria e l’aria chiusa:

$$Q_{conv} = hA(T_b-T_a)$$

Il bilancio energetico di ciascun corpo — calore in entrata meno calore in uscita, diviso per la capacità termica:

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### Come contributi di relazioni e termini sorgente

Questo esempio è precedente alla relazione *bidirezionale* della libreria dei componenti (usata altrove in questa serie, ad es. Conduction in Battery Powered Joint), quindi la stessa legge di convezione vi è scritta due volte a mano — una per verso, ciascuna libera di usare la propria capacità termica invece di doverne condividere una:

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

La temperatura di Battery module riceve due contributi separati (Battery convection loss e Heat source) che si sommano, la stessa regola additiva su cui si basa ogni altro esempio di questa serie.

**Stati**:

- $T_b$ (`sourceTemperature` in Air convection gain; `targetTemperature` in Battery convection loss e Heat source) — la temperatura propria di Battery module
- $T_a$ (`targetTemperature` in Air convection gain; `sourceTemperature` in Battery convection loss) — la temperatura propria di Enclosed air
- $Q_{loss}$ (`sourceQDot`) — lo stato proprio di Electrical losses, letto da Heat source

**Parametri**:

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`) — Air convection gain
- $h$, $A$ (istanze separate, numericamente uguali qui ma non collegate), $C_b$ (`batteryThermalCapacitance`) — Battery convection loss
- $C_b$ (`heatCapacity`, un’istanza di parametro separata da quella di Battery convection loss — numericamente uguale qui, ma nulla le mantiene sincronizzate automaticamente) — Heat source

## Comportamento atteso

La batteria, inizialmente calda, si raffredda, l’aria chiusa si scalda e la loro energia complessiva aumenta solo dell’apporto delle perdite elettriche. La simulazione di regressione numerica dura 1 s con un passo globale di 0,01 s.

## Semplificazioni

Le temperature sono uniformi nello spazio, le proprietà dei materiali sono costanti, e irraggiamento e conduzione attraverso i supporti strutturali sono omessi.
