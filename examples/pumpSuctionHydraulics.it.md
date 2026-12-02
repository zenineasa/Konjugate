<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Hydraulics

## Panoramica

Un gemello digitale transitorio di una linea di aspirazione di pompa, che modella l’NPSHa (Net Positive Suction Head available, l’altezza netta di aspirazione disponibile) e il margine dalla cavitazione di una vera pompa dosatrice a volume controllato API 675. Invece di calcolare l’NPSHa con una formula statica, questo modello simula l’idraulica transitoria reale — l’inerzia del fluido, l’attrito nelle tubazioni e una domanda di aspirazione della pompa davvero pulsante — e lascia che il margine dalla cavitazione emerga dal funzionamento del sistema, come dovrebbe fare una vera validazione sperimentale. La portata di aspirazione pulsante di una pompa alternativa è spesso approssimata con un termine correttivo empirico; qui quella pulsazione è reale, calcolata direttamente dal tempo simulato, non approssimata.

## Struttura del modello

Pressione e portata sono modellate tramite la consueta analogia idraulico-elettrica (pressione↔tensione, portata↔corrente, attrito nella tubazione↔resistenza non lineare, inerzia del fluido↔induttanza, comprimibilità↔capacità) — lo stesso idioma a parametri concentrati che questo motore usa già per i domini termico ed elettrico, applicato qui a uno nuovo.

- **Tank**: uno stato `pressure` che rappresenta la pressione assoluta sulla superficie del liquido del serbatoio, con una capacità volutamente enorme perché si comporti come una condizione al contorno quasi fissa — un grande serbatoio si muove appena nei pochi secondi che questo modello impiega ad assestarsi.
- **Suction Line 1 / 2 / 3**: ciascuna uno stato `flowRate`, uno per tratto di tubazione (dall’uscita del serbatoio alla prima riduzione, tratto di aspirazione comune, ramo individuale della pompa). Governate dalla quantità di moto dovuta all’inertanza del fluido — letteralmente la seconda legge di Newton per la colonna di fluido — più un termine sorgente di attrito autoreferenziale.
- **Suction Manifold Junction / Branch Junction**: ciascuna uno stato `pressure` al confine di un tratto, governato dalla capacità (lo squilibrio netto delle portate la carica o la scarica). Branch Junction si trova nell’unica vera transizione di diametro di questo modello (da 2" a 1/2"), ed è per questo che solo essa — e non Suction Manifold Junction, i cui tratti vicini hanno la stessa dimensione nominale — usa la forma di riduzione concentrica.
- **Pump**: lo stato di pressione lato aspirazione, più tre stati in più solo per un risultato leggibile: `npshHead` (un inseguitore veloce del primo ordine del vero margine NPSH), `pressureAveraged` (un inseguitore lento che filtra la pulsazione propria della pompa), e `npshDesign` (`npshHead` meno un margine di sicurezza di progetto regolabile, per impostazione predefinita 1 m — una convenzione di margine comune per questo tipo di verifica di dimensionamento). Tutti e tre si assestano sulla stessa risposta stazionaria di `pressure`, solo senza l’ondulazione, quindi il margine a regime — con o senza margine di sicurezza — si legge direttamente sul grafico. `npshDesign` è solo una lettura per la fase di confronto: il margine di sicurezza che sottrae è una scelta di criterio, non una perdita fisica, quindi volutamente non è mai collegato alle equazioni di quantità di moto e di capacità qui sopra — non può retroagire e modificare l’idraulica simulata reale.

È modellato un solo ramo di aspirazione rappresentativo — una semplificazione del caso peggiore (il ramo con il margine minore) — non il secondo ramo di pompa in parallelo che avrebbe anche un vero skid a più teste.

## Equazioni

### Inertanza del fluido (per linea di aspirazione)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

I due termini di pressione arrivano come normali relazioni dai nodi vicini di giunzione o di serbatoio (in modo additivo, come ogni altro accoppiamento in questo motore). $\Delta P_{friction}(Q)$ è un termine sorgente autoreferenziale che usa l’equazione di Darcy-Weisbach con un’approssimazione esplicita di Colebrook per il fattore d’attrito (valida direttamente, senza iterare fino a convergenza come richiederebbe l’equazione implicita di Colebrook-White). Il termine sorgente di Suction Line 1 porta anche il guadagno di altezza statica (dalla superficie del serbatoio alla quota della pompa), applicato una sola volta invece che localizzato su un tratto specifico.

Un po’ di smorzamento lineare aggiuntivo è sommato all’attrito quadratico reale qui sopra — l’attrito reale è di gran lunga troppo debole, da solo, per contrastare l’instabilità intrinseca di Eulero esplicito sulla risonanza di questo tratto, altrimenti poco smorzata (un modo puramente oscillatorio non è mai stabile con Eulero esplicito, per nessun passo). Dimensionato rispetto alla resistenza di smorzamento critico propria di ciascun tratto.

### Capacità (per giunzione, serbatoio, e lo stato di aspirazione proprio della pompa)

$$\frac{dP}{dt}=\frac{Q_{in}-Q_{out}}{C}$$

$C$ qui è una cedevolezza artificiale e regolabile — non il vero modulo di comprimibilità (quasi incomprimibile) del liquido, che sarebbe numericamente brutale per un integratore esplicito. È il metodo della comprimibilità artificiale di Chorin: una tecnica consolidata per trasformare un problema incomprimibile, altrimenti stiff, in uno pseudo-transitorio numericamente trattabile.

### Prelievo della pompa (termine sorgente Python programmabile, nodo Pump)

$$Q_{pump}(t)=\mathrm{ramp}(t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

L’unico punto di questo modello che legge direttamente il tempo simulato, tramite un provider programmabile (`context.simulation_time`) invece che un’equazione — una vera domanda di aspirazione pulsante, un impulso per giro dell’albero ($f=$ giri/min della pompa / 60), invece di un termine correttivo statico. La forma d’onda è una sinusoide raddrizzata a semionda, non un’ondulazione morbida: uno stantuffo simplex a semplice effetto aspira portata solo per metà della corsa e non eroga nulla per il resto del ciclo, con un picco a $\pi\times$ la portata media invece di oscillarle dolcemente attorno — coerente con il consueto fattore di altezza d’accelerazione $2/\pi$ usato per le pompe simplex nei dimensionamenti di tipo API 675. `ramp(t)` porta su la domanda dolcemente nel primo secondo invece di passare istantaneamente al prelievo completo, come una pompa reale che non raggiunge subito la velocità.

### Stati e parametri

L’inertanza, i coefficienti del fattore d’attrito e la lunghezza equivalente di ogni tratto di tubazione provengono da dati reali di geometria di tubi e raccordi (diametro interno, rugosità, viscosità, densità, e una somma Le/D per tratto che copre curve, raccordi a T, valvole e riduzioni), convertiti in SI.

## Comportamento atteso

Partendo da fermo (tutte le portate a zero, tutte le pressioni al valore di riposo proprio del serbatoio), la portata di aspirazione cresce nei primi 1-2 secondi circa mentre l’inerzia del fluido accelera, poi si assesta in uno schema pulsante regolare attorno a una media convergente. In una simulazione di riferimento fino a 20 s (`globalTimeStep` 0,01 s, 120 sottopassi per nodo — la dinamica veloce pressione/portata di questo sistema richiede una risoluzione molto più fine del consueto valore predefinito degli esempi termici), campionata sulla finestra a regime (16-20 s):

| Grandezza | Intervallo | Media |
| --- | ---: | ---: |
| `npshHead` (m) | 3,58 – 3,95 | 3,76 |
| `npshDesign` (m, con 1 m di margine di sicurezza) | 2,61 – 2,93 | 2,76 |

`pressure` al nodo Pump pulsa visibilmente alla frequenza d’albero propria della pompa, ~1,65 Hz, una volta sviluppata la portata, mentre `pressureAveraged` e `npshHead` si assestano su valori stabili in circa 10-15 s.

**Sulla taratura numerica propria del modello** — i termini di stabilizzazione numerica di questo modello (la nota sullo smorzamento in Inertanza del fluido, e la capacità artificiale in Capacità) sono stati indagati direttamente invece di essere lasciati senza esame:

- Passare la forma d’onda della pompa da un’ondulazione morbida alla sinusoide raddrizzata a semionda fisicamente corretta (qui sopra) ha moltiplicato l’ampiezza della pulsazione per circa 3, ma ha lasciato il margine *medio* sostanzialmente invariato.
- Una stima a mano del contributo proprio dello smorzamento lineare aggiunto alle portate di esercizio lo colloca intorno a 2 m di perdita di carico — quasi 10 volte l’attrito reale di Darcy-Weisbach (0,159 m in totale). Gran parte della perdita di carico di questo modello oltre l’attrito reale è un costo di stabilizzazione numerica, non fisica.
- Dimezzare quello smorzamento è stato provato direttamente: il margine medio a regime è *salito* (a ~4,5 m) invece di scendere, confermando che il termine di smorzamento riduce davvero il margine, e non nasconde una risposta diversa al di sotto.
- Ridurre la capacità artificiale (che permetterebbe alla pressione di rispondere più nettamente agli squilibri di portata, una leva fisicamente più diretta) è stato tentato, ma ha incontrato un limite pratico: una capacità abbastanza piccola da cambiare in modo significativo la risposta richiede proporzionalmente più sottopassi per restare numericamente stabile, e ogni sottopasso fa un giro di andata e ritorno attraverso il processo del provider Python — una capacità ridotta di 10 volte con abbastanza sottopassi per restare stabile ha portato una simulazione di prova di 3 s a durare più di un minuto, rendendo impraticabile un’ulteriore taratura.

Ridurre ulteriormente questo divario numerico richiederebbe o un provider di prelievo della pompa in C++ (invece che in Python) per rendere praticabile una risoluzione numerica più fine, o uno schema di integrazione fondamentalmente diverso — entrambi fuori dall’ambito di questo esempio, segnalati come un vero limite invece di essere minimizzati.

## Semplificazioni

È modellato un solo ramo di aspirazione (una semplificazione del caso peggiore), non i rami di pompa in parallelo aggiuntivi di un vero skid a più teste. Ogni valore di capacità è una scelta artificiale di stabilità numerica (il metodo di Chorin), tarata per un tempo di assestamento pulito e facile da osservare invece che ricavata dalla cedevolezza reale del fluido o della tubazione — e, secondo l’indagine qui sopra, tarata a una risoluzione più grossolana di quella che servirebbe per separare del tutto lo smorzamento numerico dalla vera fisica inerziale. Il termine di smorzamento lineare aggiunto serve a mantenere ben educato l’integratore esplicito oltre all’attrito reale (e molto più debole) di Darcy-Weisbach, ed è stato confermato (non solo ipotizzato) come la fonte dominante della perdita di carico di questo modello oltre l’attrito reale — volutamente non è presentato come un effetto fisico, e la guida qui sopra ne riporta la dimensione stimata invece di nasconderla.
