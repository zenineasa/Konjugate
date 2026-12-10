<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Überblick

Zwei gerade Beine, an der Hüfte gelenkig verbunden, mit der ganzen Masse in der Hüfte und einem Hauch Masse an jedem Fuß, gehen ohne Motor und ohne Regelung einen Hang hinab: das einfachste Gehmodell von Garcia, Chatterjee, Ruina und Coleman (1998). Die Schwerkraft schwingt das freie Bein nach vorn, und jedes Aufsetzen der Ferse tauscht die Beine und nimmt etwas Geschwindigkeit weg. Auf einem flachen Hang findet der Geher einen gleichmäßigen Gang. Steiler hinkt er, dann fällt er in einen Rhythmus aus vier Schritten, dann torkelt er, ohne sich je zu wiederholen, und noch steiler stürzt er. Der Lauf lässt den Geher auf einem Hang von 0,0189 rad torkelnd beginnen und flacht den Hang auf 0,009 rad ab, sodass er nacheinander jeden dieser Gänge durchläuft.

## Modellstruktur

- **Walker:** ein Knoten mit fünf Änderungsraten: dem Winkel des Standbeins zur Normalen des Hangs, dem Winkel zwischen den Beinen, ihren beiden Raten und dem Schrittwinkel, der den Winkel des Standbeins direkt nach jedem Fersenaufsetzen festhält.
- **Seine eigenen Anteile:** Das Standbein ist ein umgekehrtes Pendel, das Schwungbein ein Pendel, das an der sich bewegenden Hüfte hängt (Gleichungen 1 und 2 des Papers).
- **Fersenaufsetzen, fünf Rücksetzungen:** eine unter jedem Zustand, alle mit einer Bedingung: Der Schwungfuß kommt auf den Hang herab, während das Standbein über die Senkrechte hinaus ist. Vier tauschen die Beine und setzen die Raten direkt nach dem Aufsetzen aus den Raten direkt davor (Gleichung 4); die fünfte hält den Schrittwinkel fest.
- **Gemeinsamer Parameter Slope:** die Neigung $\gamma$, der einzige Parameter des Modells. Er trägt einen Zeitplan: 0,0189 rad für die ersten 20 Zeiteinheiten, dann geradlinig abnehmend auf 0,009 rad bei 900 und so bis zum Ende. Er ist auch **Live**: In der Desktop-App übernimmt ein von Hand gesetzter Wert während des Laufs vom Zeitplan.
- **Laufkonfiguration „Easing slope“:** Adaptive mit einer relativen Toleranz von 1e-8, einem globalen Schritt von 0,1 und einem Messpunkt bei jedem, für 1000 Zeiteinheiten, etwa 256 Schritte.

## Gleichungen

### Zwischen den Fersenaufsetzern

Mit der Fußmasse gegen null und der Zeit in Einheiten von $\sqrt{l/g}$ (0,32 s für ein Bein von 1 m) folgen der Winkel des Standbeins $\theta$ und der Winkel zwischen den Beinen $\phi$

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

den Gleichungen 1 und 2 des Papers, die zweite nach $\ddot{\phi}$ aufgelöst. Im Knoten sind es vier Anteile erster Ordnung: $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ und $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### Beim Fersenaufsetzen

Der Schwungfuß berührt den Hang, wenn $\phi - 2\theta = 0$ (Gleichung 3). Das Fersenaufsetzen ist dieser Moment, wenn der Fuß herabkommt und das Standbein über die Senkrechte hinaus ist:

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

Jede rechte Seite liest die Werte direkt vor dem Aufsetzen, wie es Konjugates Rücksetzungen tun. Das alte Schwungbein wird zum Standbein, daher ist der neue Winkel des Standbeins der alte mit umgekehrtem Vorzeichen, und die Raten springen nach der Erhaltung des Drehimpulses über den Stoß hinweg (Gleichung 4). Auf dem Gleichungen-Tab des Knotens ist jede die mit ↯ markierte Zeile unter ihrem Zustand.

Das Paper lässt das gerade Schwungbein in der Mitte des Schritts durch den Hang hindurchgehen, wo es schleifen würde, und verlangt nur, dass das Standbein „ausreichend über die Senkrechte hinaus“ ist. Das leistet hier die Richtung: Wo der Fuß durch den Hang geht, fällt $\phi - 2\theta$ durch 0, und es steigt nur beim Fersenaufsetzen durch 0.

**Zustände**:

- $\theta$ (`theta`), Winkel des Standbeins, rad: der Winkel des Standbeins zur Normalen des Hangs, positiv direkt nach einem Fersenaufsetzen, solange die Hüfte noch hinter dem Standfuß ist, und negativ, sobald die Hüfte über ihn hinweg ist
- $\omega$ (`omega`), Rate des Standbeins, rad pro Zeiteinheit
- $\phi$ (`phi`), Beinwinkel, rad: der Winkel zwischen Standbein und Schwungbein
- $\nu$ (`nu`), Rate des Beinwinkels, rad pro Zeiteinheit
- $s$ (`s`), Schrittwinkel, rad: der Winkel des Standbeins direkt nach dem letzten Fersenaufsetzen, der Wert, den die Abbildungen 3, 6 und 7 des Papers zeigen

**Parameter**: $\gamma$ (`gamma`), die Neigung, rad, beiden Gleichungen gemeinsam, mit Zeitplan und live.

Der Geher beginnt direkt nach einem Fersenaufsetzen, bei $\theta$ = 0,2433, $\omega$ = −0,2387, $\phi = 2\theta$ und $\nu = \omega\,(1 - \cos 2\theta)$, einem Zustand, den ein Konjugate-Lauf nach 300 Schritten auf einem Hang von 0,0189 erreichte.

## Erwartetes Verhalten

Zeichnen Sie den Schrittwinkel, und der Lauf ist Abbildung 6 des Papers, von rechts nach links gelesen. Bis zu einer Neigung von etwa 0,0184 wiederholt sich der Schrittwinkel nie: Der Geher torkelt, jeder Schritt zwischen 0,239 und 0,265 rad. Von etwa 0,0183 bis 0,0174 wiederholt er sich alle vier Schritte, dann alle zwei, ein Hinken, mit Schritten von etwa 0,238 und 0,255 bei 0,0171, die sich angleichen, während der Hang flacher wird, bis unterhalb von etwa 0,0142 jeder Schritt gleich ist. In den letzten 100 Zeiteinheiten ist die Neigung 0,009, und jeder Schrittwinkel ist 0,200311, der Gang der Periode eins des Papers bei dieser Neigung (seine Abbildung 2), mit einem Schritt von 3,8825.

Das Abflachen lässt jeden Gang in den einfacheren darunter schrumpfen, sobald dieser stabil wird, daher folgt der Geher der Kaskade. Das Hinken schließt sich etwas unterhalb von 0,0151, wo es sollte, denn nahe einer Verdopplung zieht ein Gang nur schwach an, und die Neigung ändert sich weiter, während er sich einstellt. Auf einem Hang, der stattdessen steiler würde, bliebe der Geher weit über 0,0151 hinaus bei seinem gleichmäßigen Gang: Auf diesem Gang ist jede Störung bis auf einen Rundungsfehler abgeklungen, und sie braucht über hundert Schritte, um wieder anzuwachsen.

Gefunden mit dem Newton-Verfahren auf der Abbildung von Schritt zu Schritt, jede Auswertung ein Konjugate-Lauf über einen Schritt bei einer relativen Toleranz von 1e-12:

- Auf einem Hang von 0,009 beginnt der Gang der Periode eins bei $\theta^*$ = 0,2003109005, $\omega^*$ = −0,1998324730, und seine Eigenwerte sind −0,1901 ± 0,5576i, innerhalb des Einheitskreises mit einem Betrag von 0,589: Eine Störung schrumpft bei jedem Schritt auf das 0,59-Fache, also ist der Gang stabil. Der Gang mit kurzer Periode auf demselben Hang, $\theta^*$ = 0,193937 mit einem Schritt von 3,0961, hat einen Eigenwert von 4,004 und ist instabil.
- Der Winkel des Standbeins wächst mit der Kubikwurzel der Neigung: Von einer Neigung von 10⁻⁶ bis 10⁻⁵ wächst $\theta^*$ wie $\gamma^{0.33330}$, und $\theta^*/\gamma^{1/3}$ strebt gegen 0,97094, gegenüber 0,970956 im Paper.
- Der gleichmäßige Gang ist auf Hängen bis 0,015088 stabil, wo sein Eigenwert durch −1 geht und er zu einem Hinken wird. Das Paper gibt 0,0151 an.
- Die beiden Eigenwerte treffen sich und werden bei einer Neigung von 0,0001455 zu einem komplexen Paar, wo Abbildung 4 des Papers sie bei etwa 0,00014 auseinandergehen zeigt, und ab 0,013801 sind sie wieder reell.

Die Kaskade, auf dieselbe Weise gefunden, jede Verdopplung dort, wo ein Eigenwert des Gangs durch −1 geht: Das Hinken wird bei einer Neigung von 0,017669 zu einem Rhythmus aus vier Schritten, dieser bei 0,018160 zu acht Schritten, bei 0,018265 zu sechzehn und bei 0,018287 zu zweiunddreißig. Die Abstände zwischen ihnen schrumpfen von einem zum nächsten um 5,26, 4,69 und 4,66, wo das Paper 5,9, 5,2 und 4,6 angibt und Feigenbaums Konstante, 4,669, der Grenzwert ist; die Verdopplungen häufen sich also bei etwa 0,01829, und der Gang wird chaotisch. Vom chaotischen Gang aus die Hänge hinauf verfolgt, geht der Geher bei 0,01909 noch, stürzt bei 0,01906 nach 152 Schritten und stürzt auf jedem Hang ab 0,01912; das Paper fand oberhalb von 0,019 kein Gehen.

Das Wachstum des Modells ist als beabsichtigt markiert, daher öffnet es sich als gültig: Sein Standbein, ein umgekehrtes Pendel, wächst in $\theta$ mit 0,987 pro Sekunde, bis jeder Fersenaufsatz es auffängt, und „Probleme im Modell“ führt das als Hinweis mit der Begründung auf, nicht als Warnung.

Aus einem Zustand gestartet, von dem aus er nicht gehen kann, bleibt der Geher stecken: Seine Schritte schrumpfen auf nichts, und der Lauf hält an und meldet, dass die Rücksetzung von Stance angle schneller auslöste, als ihre Zeitpunkte bestimmt werden konnten. Das Einzugsgebiet des Gehers ist klein, und der Zeitplan der Neigung hält ihn von einem Gang zum nächsten im Gehen: Wenn Sie ihn von Hand steuern, ändern Sie die Neigung um etwa 0,0002, etwa zehn Schritte auseinander.

## Vereinfachungen

- Die Fußmasse ist null ($\beta = 0$ im Paper): Das Schwungbein bewegt die Hüfte nicht, und das Standbein bewegt sich allein als umgekehrtes Pendel.
- Das Schwungbein geht in der Mitte des Schritts durch den Hang hindurch, wie das Paper es zulässt: Ein Geher mit geraden Beinen würde sonst mit dem Fuß schleifen.
- Das Fersenaufsetzen ist augenblicklich und plastisch: Der Fuß rutscht nicht und prallt nicht ab, und der hintere Fuß verlässt den Boden sofort.
- Die Zeit ist in Einheiten von $\sqrt{l/g}$ und die Raten in Radiant pro dieser Einheit, wie im Paper; Konjugates Achsen nennen die Zeiteinheit s.

## Quellen

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288: das Modell, seine Bewegungsgleichungen und das Fersenaufsetzen, seine Gänge, ihre Stabilität und Skalierung und die Periodenverdopplung bis ins Chaos.
