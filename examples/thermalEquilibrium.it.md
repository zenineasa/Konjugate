<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## Panoramica

Due masse termiche isolate a temperature diverse, collegate da un’unica relazione di conduzione bidirezionale — la dimostrazione più semplice possibile della relazione bidirezionale di Konjugate: una sola equazione, valutata una sola volta, applica contributi uguali e opposti a entrambi i nodi collegati. Battery Powered Joint usa la stessa funzionalità due volte, ciascuna affiancata ad altri contributi sul proprio nodo; è questo il modello da controllare per primo quando è in dubbio la legge di conduzione stessa.

## Struttura del modello

- **Hot body:** la temperatura, all’inizio 350 K
- **Cold body:** la temperatura, all’inizio 290 K
- **Conduction:** l’unica relazione bidirezionale che li collega — l’unico percorso del calore in questo modello

## Equazioni

### Le equazioni di bilancio

La legge di raffreddamento di Newton per la conduzione tra i due corpi, con effetti uguali e opposti su ciascuno:

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### Come contributi di relazioni e termini sorgente

È l’unica relazione del modello, e deve essere una relazione tra nodi — una relazione bidirezionale, scritta e valutata una sola volta invece di due relazioni orientate indipendenti:

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirectional), Hot body ↔ Cold body}$$

Nessuna delle due temperature riceve un secondo contributo da altrove — l’illustrazione più pulita possibile della relazione bidirezionale, senza nient’altro da sommare.

**Stati**:

- $T_{hot}$ (`sourceTemperature`) — la temperatura propria di Hot body
- $T_{cold}$ (`targetTemperature`) — la temperatura propria di Cold body

**Parametri**:

- $k$ (`conductance`), $C$ (`thermalCapacitance`) — Conduction, un unico insieme di parametri condiviso dai due versi, perché una relazione bidirezionale ha una sola equazione e non due

## Comportamento atteso

La differenza di temperatura decade esponenzialmente verso zero mentre la somma delle due temperature resta costante, poiché i due corpi hanno la stessa capacità termica: il calore perso dal corpo caldo è esattamente quello guadagnato dal corpo freddo. Alla fine della simulazione di riferimento di 60 s (passo globale di 0,01 s) le due temperature sono a una frazione di kelvin dal loro valore di equilibrio comune — 320,07 K e 319,93 K, ai due lati di 320 K, la media delle due temperature iniziali.

## Semplificazioni

I due corpi hanno la stessa capacità termica, quindi la temperatura di equilibrio è una semplice media; la conduzione è istantanea e lineare nella differenza di temperatura, e nessun altro percorso del calore (irraggiamento, ambiente) è modellato.
