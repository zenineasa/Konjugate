<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## Panoramica

Un giunto che segue un angolo di riferimento in tempo reale, regolabile con il cursore: un regolatore legge l’angolo e la velocità angolare propri del giunto e pilota la tensione di alimentazione del suo motore, chiudendo l’anello interamente attraverso la catena di attuazione elettrica invece di comandare direttamente il giunto. Aprire l’editor della relazione Position control (o semplicemente guardarla in esecuzione) e spostare il cursore del riferimento — il giunto si assesta visibilmente dove lo si mette, dolcemente e senza sovraelongazione.

## Struttura del modello

- **Voltage source:** parte da 0 V invece che da un’alimentazione fissa, poiché Position control la pilota direttamente
- **Motor** e **Joint link:** la stessa coppia attuatore/segmento di Two Link Arm, con Rotational drive — più un’aggiunta: Joint link porta un termine sorgente in più, specifico di questo esempio, per l’attrito viscoso del giunto ($\dot{\omega}_{link} = -10\,\omega_{link}$), necessario per il motivo spiegato in Comportamento atteso
- **Position control:** legge l’angolo *e* la velocità angolare propri del segmento, confronta l’angolo con un parametro in tempo reale `setpointAngle` (all’inizio 1,2 rad), e porta alla sorgente di tensione sia l’errore accumulato sia un termine di smorzamento

## Equazioni

### Le equazioni di bilancio

La legge di Kirchhoff delle tensioni, la seconda legge di Newton per il segmento (azionato direttamente, come in Two Link Arm), e la relazione cinematica propria del segmento:

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

Una legge di controllo integrale, il modo consueto di scrivere «accumulare l’errore nel tempo»:

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### Come contributi di relazioni e termini sorgente

Derivando la legge di controllo integrale si arriva esattamente alla forma a tasso di variazione di Konjugate — ogni relazione calcola una derivata, e $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ non ha bisogno di alcun meccanismo in più per adattarvisi:

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

L’equazione del tasso di variazione di Position control ha in realtà un secondo termine oltre alla pura legge integrale qui sopra — vedere Comportamento atteso per il perché:

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**Stati**:

- $\theta$ (`sourceAngle`) e $\omega_{link}$ (`sourceAngularVelocity`) — gli stati propri di Joint link, entrambi letti da Position control
- $i$ (`sourceCurrent` in Rotational drive; `targetCurrent` in Armature dynamics) — la corrente propria di Motor
- $\omega_{motor}$ (`targetAngularVelocity`) — la velocità angolare propria di Motor, letta da Armature dynamics per la forza controelettromotrice ma mai pilotata in questo modello (la stessa lacuna descritta da Two Link Arm)
- $V$ (`targetVoltage`) — lo stato proprio di Voltage source: l’uscita di Position control, e l’ingresso che legge Armature dynamics

**Parametri**:

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, in tempo reale) — Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive
- $k_d$, il coefficiente proprio del termine sorgente di attrito del giunto (10), è un semplice numero scritto nel suo LaTeX e non un parametro con nome — i termini sorgente possono associare solo gli stati propri di un nodo, senza un meccanismo di parametri proprio (a differenza delle relazioni)

## Comportamento atteso

La pura legge integrale da sola qui è instabile — non solo «serve un guadagno più grande o più piccolo», ma strutturalmente instabile per *qualsiasi* guadagno positivo. Concatenando la tensione (un integratore dell’errore d’angolo), la corrente (un ritardo del primo ordine smorzato), la velocità angolare (un integratore puro della corrente) e l’angolo (un integratore puro della velocità angolare) si ottiene un anello del quarto ordine con un solo termine smorzato. Il suo polinomio caratteristico è $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$ — i coefficienti di $\lambda^2$ e $\lambda^1$ sono esattamente zero, il che viola subito la condizione necessaria di stabilità di Routh-Hurwitz. Questo è stato confermato direttamente, non solo derivato: l’angolo dell’anello non corretto arriva a centinaia di radianti entro 20 secondi, e simulando lo stesso modello con un passo 20 volte più piccolo si riproduce quasi esattamente la stessa divergenza — la prova che si tratta di una vera instabilità a tempo continuo, non di un artefatto numerico che un passo più fine potrebbe correggere.

Due termini di smorzamento colmano la lacuna: l’attrito del giunto (il termine sorgente in più su Joint link) e la retroazione in velocità (il termine `rateGain` di Position control, che legge la velocità angolare propria del segmento). Nessuno dei due basta da solo — la stessa analisi del polinomio caratteristico mostra che l’attrito da solo lascia a zero il coefficiente di $\lambda^1$, e la retroazione in velocità da sola lascia a zero $\lambda^2$ — ma insieme rendono positivi tutti i coefficienti, e i valori forniti qui (coefficiente d’attrito 10, guadagno di velocità 10) stanno comodamente dentro l’intervallo stabile previsto da quella stessa analisi. Con entrambi presenti, la tensione sale dolcemente da zero, corrente e velocità angolare seguono, e l’angolo sale senza sovraelongazione fino ad assestarsi esattamente sul riferimento (1,2 rad per impostazione predefinita), mentre la velocità angolare decade a zero. Spostare il cursore del riferimento durante una simulazione riapre l’errore, e il giunto si assesta dolcemente sul nuovo obiettivo.

## Semplificazioni

La retroazione in velocità è una tecnica reale e comune (lo stesso ruolo che ha un termine derivativo in un regolatore PID), ma presentarla dentro una storia altrimenti «puramente integrale» richiede onestà: questo non è più un regolatore integrale puro, è un regolatore integrale più velocità, perché la forma pura non funziona affatto per un sistema di quest’ordine. Il valore dell’attrito del giunto e il guadagno di velocità sono stati regolati controllando che cadano nell’intervallo stabile ricavato analiticamente, non in base allo smorzamento misurato di un giunto reale — l’attrito di un vero giunto di robot verrebbe misurato, non ipotizzato.
