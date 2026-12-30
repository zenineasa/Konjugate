<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage

## Panoramica

Quattro punti nello spazio 3D, due fissi, uno azionato da una manovella a velocità regolabile in tempo reale, e uno il cui moto è interamente emergente — tenuto a distanze fisse dai suoi due vicini da nient’altro che molle-smorzatori rigidi che imitano aste rigide. È l’esempio più grande e meccanicamente più elaborato della serie: mostra la tecnica consueta dei motori fisici in tempo reale senza un risolutore di vincoli — l’approssimazione ad asta rigida per penalità — riusando un solo template di nodo (Free body) in tre ruoli diversi, solo tramite la scelta dei collegamenti. Four Bar Linkage Rigid, accanto a questo, mantiene le stesse aste in modo esatto con stati algebrici.

## Struttura del modello

Tutti e quattro i nodi usano lo stesso template **Free body** (posa completa a 6 gradi di libertà più velocità lineare), impiegato in modi diversi:

- **Ground pivot A, Ground pivot D:** nulla è collegato per azionarli, quindi restano semplicemente nella loro posizione iniziale — il caso degenere del «prescritto cinematicamente».
- **Crank pin B:** azionato cinematicamente da **Crank drive X/Y**, un moto circolare a velocità regolabile in tempo reale attorno al perno A (2 rad/s per impostazione predefinita), usando l’identità $\dot{x}=-\omega(y-y_0)$, $\dot{y}=\omega(x-x_0)$ — nessuno stato d’angolo separato necessario, e il raggio è semplicemente la distanza iniziale A–B, non un parametro impostato.
- **Coupler-rocker pin C:** azionato da **Rod X/Y** applicato due volte — una volta per tenerlo a 3 m da B (la biella), una volta per tenerlo a 2,5 m da D (il bilanciere) — una classica geometria manovella-bilanciere di Grashof, con telaio A–D = 3 m e manovella A–B = 1 m.

Ogni asta tira solo l’estremità davvero libera di muoversi: poiché il moto di B è già interamente determinato dall’azionamento della manovella e D non si muove mai, entrambe le coppie di aste sono applicate in un solo verso (correggendo solo C), non come la coppia speculare che si userebbe tra due corpi ugualmente liberi.

## Equazioni

### Le equazioni di bilancio

Un’asta rigida tiene due punti a distanza fissa — il vincolo che un vero risolutore di vincoli imporrebbe direttamente, e che Rod X/Rod Y si limitano ad *approssimare*:

$$|P_t - P_s| = L_0$$

Approssimato invece con una molla-smorzatore rigida lungo l’asse dell’asta — la legge di Hooke più uno smorzamento lineare, combinati tramite la seconda legge di Newton:

$$m\dot{\vec{v}} = k(L_0-d)\hat{u} - c(\vec{v}_t-\vec{v}_s), \qquad d = |P_t-P_s|, \quad \hat{u} = \frac{P_t-P_s}{d}$$

Il moto circolare uniforme attorno a un centro fisso, nella consueta forma parametrica:

$$x(t) = x_A + r\cos(\omega t+\phi), \qquad y(t) = y_A + r\sin(\omega t+\phi)$$

### Come contributi di relazioni e termini sorgente

Derivando direttamente le equazioni del moto circolare si ottiene la forma a tasso di variazione di Crank drive — nessuno stato d’angolo separato necessario, poiché $r\cos(\omega t+\phi)=x-x_A$ e $r\sin(\omega t+\phi)=y-y_A$ si sostituiscono direttamente:

$$\dot{x}_B=-\omega(y_B-y_A) \quad\text{— \textbf{Crank drive X}, Ground pivot A → Crank pin B}$$

$$\dot{y}_B=\omega(x_B-x_A) \quad\text{— \textbf{Crank drive Y}, Ground pivot A → Crank pin B}$$

Prendendo la componente X dell’equazione molla-smorzatore dell’asta (Rod Y è identica con X e Y scambiati) si ottiene la forma a tasso di variazione che calcola ogni relazione Rod:

$$\dot{v}_x=\frac{k(L_0-d)(x_t-x_s)}{dm}-\frac{c(v_{x,t}-v_{x,s})}{m} \quad\text{— \textbf{Rod X}, applied twice: Crank pin B → Coupler-rocker pin C (coupler), Ground pivot D → Coupler-rocker pin C (rocker)}$$

Gli stati di posizione e velocità sono integrati dai termini sorgente autoreferenziali propri di ogni Free body ($\dot{x}=v_x$, $\dot{y}=v_y$, $\dot{z}=v_z$) — non da relazioni, poiché hanno bisogno solo degli stati propri del nodo.

**Stati** — ogni relazione Rod ha bisogno della posizione completa (e, per lo smorzamento, della velocità) di entrambe le sue estremità; ogni relazione Crank drive ha bisogno delle posizioni di entrambi i punti:

- $x,y,z$ su entrambe le estremità di una relazione Rod (`sourceX/Y/Z`, `targetX/Y/Z`) — usati insieme per calcolare la distanza $d$ e la direzione $\hat{u}$
- $v_x$ (o $v_y$, per Rod Y) su entrambe le estremità (`sourceVx`/`targetVx`) — usata per il termine di smorzamento; la velocità dell’*altro* asse non viene letta, perché qui lo smorzamento è per asse, non strettamente lungo l’asta (vedere la descrizione del template Rod X)
- $x,y$ sia sul perno sia sul perno di manovella (`sourceX/Y`, `targetX/Y`) — Crank drive li legge entrambi per calcolare la posizione del perno di manovella rispetto al perno, e scrive nella $x$ o nella $y$ propria del perno di manovella

**Parametri**:

- $L_0$ (`restLength`), $k$ (`stiffness`), $c$ (`damping`), $m$ (`mass`) — ogni relazione Rod X/Rod Y (qui quattro istanze separate: biella X, biella Y, bilanciere X, bilanciere Y)
- $\omega$ (`angularVelocity`, in tempo reale) — ogni relazione Crank drive (due istanze separate, X e Y, sincronizzate a mano — questa applicazione non ha parametri condivisi o collegati tra relazioni)

## Comportamento atteso

Il perno di manovella B descrive un cerchio di raggio 1 m attorno ad A alla velocità angolare comandata. Il perno C segue la classica curva di biella del quadrilatero articolato, oscillando avanti e indietro mentre B ruota di continuo — il comportamento che definisce un meccanismo manovella-bilanciere, in cui una manovella che compie giri completi aziona un’uscita che oscilla (senza giri completi). Con la rigidezza e lo smorzamento delle aste forniti, entrambe le lunghezze delle aste restano entro circa il 2–3 % dei loro valori nominali di 3 m e 2,5 m per un intero giro di manovella — un errore di inseguimento reale e visibile dovuto all’approssimazione per penalità, non nullo, ma limitato e periodico invece di derivare o divergere.

## Semplificazioni

La distanza è mantenuta da una molla-smorzatore rigida, non da un vincolo esatto — vedere «Comportamento atteso» per la tolleranza che ne risulta, e Four Bar Linkage Rigid per la versione esatta. Lo smorzamento è applicato per asse invece che strettamente lungo la direzione istantanea di ogni asta, il che non cambia la forma a regime, solo quanto direttamente viene smorzata. Gli stati di orientamento (rollio, beccheggio, imbardata) esistono su ogni nodo ma qui non vengono mai azionati, perché un’asta vincola la distanza, non l’orientamento relativo; un’asta che resistesse anche alla rotazione (una saldatura rigida invece di un puntone con giunti sferici) richiederebbe un vero accoppiamento di coppia tra i due corpi, un passo davvero più grande di quello di questo esempio. Al momento non c’è alcuna visualizzazione che mostri queste posizioni muoversi in 3D — il cruscotto degli stati mostra l’evoluzione dei numeri, il che basta a confermare che il meccanismo fa la cosa giusta, ma vederlo muoversi sarebbe un naturale prossimo strumento da costruire.

Le aste rigide di questo esempio limitano il passo: la sua configurazione di simulazione usa 0,002 s, e le lunghezze delle aste restano entro circa il 3 % del valore nominale fino a circa 0,012 s, che è all’incirca il passo sicuro più grande. A 0,014 s le aste si discostano già di circa un terzo, e da 0,02 s in su divergono invece di stabilizzarsi, quindi se si copiano le sue relazioni in un modello con un passo più grande, aspettarsi questo. Il perno di manovella è integrato con Eulero semi-implicito (la sua scheda Numerica): un azionamento circolare integrato con Eulero esplicito deriva verso l’esterno, con il raggio troppo grande di circa il 4 % dopo 10 s, mentre Eulero semi-implicito lo tiene entro lo 0,1 % di 1 m.
