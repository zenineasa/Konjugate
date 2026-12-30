<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Panoramica

L’esempio di catena cinematica della Modelica Standard Library (Modelica.Mechanics.Rotational.Examples.First), con il suo ingranaggio ideale rigido. Il rotore di un motore, azionato da una coppia sinusoidale, fa girare inertia2 attraverso un ingranaggio di rapporto 10, e inertia2 fa girare un carico attraverso una molla rigida. L’ingranaggio mantiene il rapporto tra le due velocità a ogni istante, una condizione elencata sotto **Vale a ogni istante**, e la sua coppia è uno stato determinato: nulla viene riportato a mano attraverso l’ingranaggio. La condizione legge solo le velocità, che cambiano attraverso i loro tassi, quindi Konjugate la deriva una volta per raggiungere la coppia (indice 2).

## Struttura del modello

- **Motor inertia:** $\varphi$ e $\omega$, $J$ = 0,1 kg m², azionata da **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m; l’ampiezza è un comando in tempo reale.
- **Ideal gear:** nessuno stato oltre alla sua **Torque** (N m), determinata. **Gear torque on the motor** sottrae $\tau/i$ al motore; **Gear torque on inertia 2** trasmette $\tau$ a inertia2.
- **Ideal gear ratio:** una relazione dal motore a inertia2 che non aggiunge nulla e mantiene $\omega_1 = i\,\omega_2$ con $i$ = 10.
- **Inertia 2:** $J$ = 2 kg m², con uno smorzatore sul cuscinetto di 10 N m s/rad.
- **Load inertia:** $J$ = 2 kg m², collegata a inertia2 da una molla di $10^4$ N m/rad.

La configurazione di simulazione è Adattivo con una tolleranza relativa di $10^{-9}$, 1 s, come nell’esempio Modelica.

## Equazioni

### Le inerzie

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### L’ingranaggio

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

La seconda forma legge $\tau$, quindi dà la coppia dell’ingranaggio a ogni istante. Il vincolo è lineare, quindi l’integratore lo mantiene a meno dell’arrotondamento e non serve alcuna proiezione.

## Comportamento atteso

L’oscillazione del motore aziona inertia2 e il carico, la cui molla vibra alla propria frequenza in aggiunta all’azionamento. Nella simulazione di 1 s, ogni angolo e velocità di inertia2 e del carico è entro circa $10^{-8}$ (rispetto al suo intervallo) dalla soluzione esatta, ed entro la precisione propria del risultato di riferimento Modelica pubblicato, circa $3\times10^{-4}$, rispetto a questo. Il motore gira dieci volte più veloce di inertia2 entro $10^{-14}$ rad/s, e il suo angolo resta dieci volte quello di inertia2. La coppia dell’ingranaggio raggiunge circa 37,7 N m. La suite di benchmark confronta questo esempio con la stessa catena cinematica con l’ingranaggio eliminato a mano.

## Semplificazioni

L’ingranaggio è ideale: nessun gioco, nessun attrito e nessuna inerzia propria. Lo smorzatore sul cuscinetto è l’unica perdita. Nel modello Modelica la flangia di inertia2 è orientata in senso opposto a quella del carico, ed è per questo che i benchmark leggono inertia2 con il segno cambiato.
