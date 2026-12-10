<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Panoramica

Due gambe dritte incernierate all’anca, con tutta la massa nell’anca e un pizzico di massa a ogni piede, scendono un pendio senza motore e senza controllo: il modello di camminata più semplice di Garcia, Chatterjee, Ruina e Coleman (1998). La gravità fa oscillare in avanti la gamba libera, e ogni appoggio del tallone scambia le gambe e toglie un po’ di velocità. Su un pendio dolce il camminatore trova un’andatura regolare. Più ripido, zoppica, poi cade in un ritmo di quattro passi, poi barcolla senza ripetersi mai, e ancora più ripido cade. La simulazione fa partire il camminatore barcollante su un pendio di 0,0189 rad e addolcisce il pendio fino a 0,009 rad, così passa una dopo l’altra per ciascuna di queste andature.

## Struttura del modello

- **Walker:** un nodo con cinque stati di tasso: l’angolo della gamba d’appoggio rispetto alla normale al pendio, l’angolo tra le gambe, i loro due tassi e l’angolo del passo, che registra l’angolo d’appoggio subito dopo ogni appoggio del tallone.
- **Le sue parti proprie:** la gamba d’appoggio è un pendolo inverso, e la gamba libera un pendolo appeso all’anca in movimento (le equazioni 1 e 2 dell’articolo).
- **Appoggio del tallone, cinque reset:** uno sotto ogni stato, tutti con una sola condizione: il piede libero scende sul pendio mentre la gamba d’appoggio ha superato la verticale. Quattro scambiano le gambe e fissano i tassi subito dopo l’appoggio a partire dai tassi subito prima (equazione 4); il quinto registra l’angolo del passo.
- **Parametro condiviso Slope:** la pendenza $\gamma$, l’unico parametro del modello. Segue un calendario: 0,0189 rad per le prime 20 unità di tempo, poi in calo lineare fino a 0,009 rad a 900, e così fino alla fine. È anche **Live**: nell’app desktop, un valore impostato a mano durante la simulazione prende il posto del calendario.
- **Configurazione di simulazione «Easing slope»:** Adaptive con una tolleranza relativa di 1e-8, un passo globale di 0,1 e un campione a ogni passo, per 1000 unità di tempo, circa 256 passi.

## Equazioni

### Tra un appoggio del tallone e l’altro

Con la massa del piede che tende a zero e il tempo in unità di $\sqrt{l/g}$ (0,32 s per una gamba di 1 m), l’angolo d’appoggio $\theta$ e l’angolo tra le gambe $\phi$ seguono

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

le equazioni 1 e 2 dell’articolo, la seconda risolta per $\ddot{\phi}$. Sul nodo sono quattro parti del primo ordine: $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ e $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### All’appoggio del tallone

Il piede libero tocca il pendio quando $\phi - 2\theta = 0$ (equazione 3). L’appoggio del tallone è quell’istante, con il piede che scende e la gamba d’appoggio oltre la verticale:

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

ogni membro di destra legge i valori subito prima dell’appoggio, come fanno i reset di Konjugate. La vecchia gamba libera diventa quella d’appoggio, quindi il nuovo angolo d’appoggio è il vecchio con il segno cambiato, e i tassi saltano per la conservazione del momento angolare durante l’urto (equazione 4). Nella scheda Equazioni del nodo, ciascuno è la riga segnata con ↯ sotto il suo stato.

L’articolo lascia che la gamba libera, dritta, attraversi il pendio a metà passo, dove striscerebbe, e chiede solo che la gamba d’appoggio abbia «superato a sufficienza la verticale». Qui lo fa il verso: dove il piede attraversa il pendio, $\phi - 2\theta$ scende attraverso 0, e risale attraverso 0 solo a un appoggio del tallone.

**Stati**:

- $\theta$ (`theta`), angolo d’appoggio, rad: l’angolo della gamba d’appoggio rispetto alla normale al pendio, positivo subito dopo un appoggio del tallone, finché l’anca è ancora dietro il piede d’appoggio, e negativo una volta che l’anca vi è passata sopra
- $\omega$ (`omega`), tasso d’appoggio, rad per unità di tempo
- $\phi$ (`phi`), angolo delle gambe, rad: l’angolo tra la gamba d’appoggio e la gamba libera
- $\nu$ (`nu`), tasso delle gambe, rad per unità di tempo
- $s$ (`s`), angolo del passo, rad: l’angolo d’appoggio subito dopo l’ultimo appoggio del tallone, il valore che le figure 3, 6 e 7 dell’articolo riportano

**Parametro**: $\gamma$ (`gamma`), la pendenza, rad, comune alle due equazioni, con calendario e in diretta.

Il camminatore parte subito dopo un appoggio del tallone, a $\theta$ = 0,2433, $\omega$ = −0,2387, $\phi = 2\theta$ e $\nu = \omega\,(1 - \cos 2\theta)$, uno stato che una simulazione di Konjugate ha raggiunto dopo 300 passi su un pendio di 0,0189.

## Comportamento atteso

Tracciate l’angolo del passo e la simulazione è la figura 6 dell’articolo, letta da destra a sinistra. Fino a una pendenza di circa 0,0184 l’angolo del passo non si ripete mai: il camminatore barcolla, ogni passo tra 0,239 e 0,265 rad. Da circa 0,0183 a 0,0174 si ripete ogni quattro passi, poi ogni due, una zoppia, con passi di circa 0,238 e 0,255 a 0,0171, che si avvicinano man mano che il pendio si addolcisce, finché sotto circa 0,0142 ogni passo è uguale. Nelle ultime 100 unità di tempo la pendenza è 0,009 e ogni angolo del passo è 0,200311, l’andatura di periodo uno dell’articolo a quella pendenza (la sua figura 2), con un passo che dura 3,8825.

Addolcire il pendio lascia che ogni andatura si riduca a quella più semplice sotto di essa non appena questa diventa stabile, così il camminatore segue la cascata. La zoppia si chiude poco sotto 0,0151, dove deve, perché vicino a un raddoppio un’andatura attrae solo debolmente e la pendenza continua a cambiare mentre si assesta. Su un pendio che invece diventasse più ripido, il camminatore manterrebbe la sua andatura regolare ben oltre 0,0151: su quell’andatura ogni perturbazione si è spenta fino a un errore di arrotondamento, e le servono più di cento passi per tornare a crescere.

Trovato con il metodo di Newton sulla mappa da un passo al successivo, ogni valutazione una simulazione di Konjugate di un passo con una tolleranza relativa di 1e-12:

- Su un pendio di 0,009 l’andatura di periodo uno parte da $\theta^*$ = 0,2003109005, $\omega^*$ = −0,1998324730, e i suoi autovalori sono −0,1901 ± 0,5576i, dentro il cerchio unitario con un modulo di 0,589: una perturbazione si riduce a 0,59 volte sé stessa a ogni passo, quindi l’andatura è stabile. L’andatura di periodo breve sullo stesso pendio, $\theta^*$ = 0,193937 con un passo di 3,0961, ha un autovalore di 4,004 ed è instabile.
- L’angolo d’appoggio cresce come la radice cubica della pendenza: da una pendenza di 10⁻⁶ a 10⁻⁵, $\theta^*$ cresce come $\gamma^{0.33330}$, e $\theta^*/\gamma^{1/3}$ tende a 0,97094, contro lo 0,970956 dell’articolo.
- L’andatura regolare è stabile su pendii fino a 0,015088, dove il suo autovalore passa per −1 e diventa una zoppia. L’articolo dà 0,0151.
- I due autovalori si incontrano e diventano una coppia complessa a una pendenza di 0,0001455, dove la figura 4 dell’articolo li mostra separarsi verso 0,00014, e tornano reali da 0,013801.

La cascata, trovata allo stesso modo, ogni raddoppio dove un autovalore dell’andatura passa per −1: la zoppia diventa un ritmo di quattro passi a una pendenza di 0,017669, questo otto passi a 0,018160, sedici a 0,018265 e trentadue a 0,018287. Le distanze tra loro si riducono di 5,26, 4,69 e 4,66 volte dall’una alla successiva, dove l’articolo dà 5,9, 5,2 e 4,6 e la costante di Feigenbaum, 4,669, è il limite, quindi i raddoppi si accumulano verso 0,01829 e la camminata diventa caotica. Seguito risalendo i pendii dalla sua camminata caotica, il camminatore cammina ancora a 0,01909, cade a 0,01906 dopo 152 passi e cade su ogni pendio da 0,01912; l’articolo non ha trovato camminata oltre 0,019.

La crescita del modello è contrassegnata come voluta, quindi si apre come valido: la sua gamba d’appoggio, un pendolo inverso, cresce al ritmo di 0,987 al secondo in $\theta$ finché ogni appoggio del tallone non la ferma, e «Problemi del modello» la elenca come nota con il motivo, non come avviso.

Partito da uno stato da cui non riesce a camminare, il camminatore si blocca: i suoi passi si riducono a nulla, e la simulazione si ferma indicando che il reset di Stance angle è scattato più in fretta di quanto i suoi istanti potessero essere localizzati. Il bacino di attrazione del camminatore è piccolo, ed è il calendario della pendenza a tenerlo in cammino da un’andatura alla successiva: se lo guidate a mano, spostate la pendenza di circa 0,0002, a una decina di passi di distanza.

## Semplificazioni

- La massa del piede è zero ($\beta = 0$ nell’articolo): la gamba libera non sposta l’anca, e la gamba d’appoggio si muove da sola come un pendolo inverso.
- La gamba libera attraversa il pendio a metà passo, come l’articolo consente: un camminatore a gambe dritte altrimenti striscerebbe il piede.
- L’appoggio del tallone è istantaneo e plastico: il piede non scivola né rimbalza, e il piede posteriore lascia subito il suolo.
- Il tempo è in unità di $\sqrt{l/g}$ e i tassi in radianti per quell’unità, come nell’articolo; gli assi di Konjugate chiamano s quell’unità di tempo.

## Fonti

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288: il modello, le sue equazioni del moto e l’appoggio del tallone, le sue andature, la loro stabilità e le leggi di scala, e il raddoppio del periodo fino al caos.
