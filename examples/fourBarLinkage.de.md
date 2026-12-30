<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage

## Überblick

Vier Punkte im 3D-Raum, zwei davon fest, einer von einer Kurbel mit live einstellbarer Drehzahl angetrieben und einer, dessen Bewegung sich ganz von selbst ergibt – in festen Abständen zu seinen beiden Nachbarn gehalten von nichts als steifen Feder-Dämpfern, die starre Stäbe annähern. Dies ist das größte und mechanisch anspruchsvollste Beispiel der Reihe: Es zeigt die übliche Technik, die Echtzeit-Physik-Engines ohne Zwangsbedingungslöser verwenden – die Annäherung starrer Stäbe durch Straffunktionen –, wobei es genau eine Knotenvorlage (Free body) in drei verschiedenen Rollen verwendet, allein durch die Wahl der Verbindungen. Four Bar Linkage Rigid daneben hält dieselben Stäbe stattdessen mit algebraischen Zuständen exakt.

## Modellstruktur

Alle vier Knoten sind dieselbe Vorlage **Free body** (volle Pose mit 6 Freiheitsgraden plus Lineargeschwindigkeit), unterschiedlich verwendet:

- **Ground pivot A, Ground pivot D:** Nichts ist angeschlossen, das sie antreibt, also bleiben sie einfach an ihrer Anfangsposition – der Grenzfall „kinematisch vorgegeben“.
- **Crank pin B:** kinematisch angetrieben von **Crank drive X/Y**, einer Kreisbewegung um den Drehpunkt A mit live einstellbarer Drehzahl (standardmäßig 2 rad/s), nach der Identität $\dot{x}=-\omega(y-y_0)$, $\dot{y}=\omega(x-x_0)$ – kein eigener Winkelzustand nötig, und der Radius ist einfach der anfängliche Abstand A–B, kein gesetzter Parameter.
- **Coupler-rocker pin C:** angetrieben von **Rod X/Y**, zweimal angewendet – einmal hält es ihn 3 m von B (die Koppel), einmal 2,5 m von D (die Schwinge) – eine übliche Kurbelschwinge nach Grashof mit Steg A–D = 3 m und Kurbel A–B = 1 m.

Jeder Stab zieht nur an dem Ende, das sich wirklich frei bewegen kann: Da die Bewegung von B schon ganz vom Kurbelantrieb bestimmt ist und D sich nie bewegt, sind beide Stabpaare in nur einer Richtung angewendet (sie korrigieren nur C), nicht als gespiegeltes Paar, wie man es zwischen zwei gleich freien Körpern verwenden würde.

## Gleichungen

### Die Bewegungsgleichungen

Ein starrer Stab hält zwei Punkte in festem Abstand – die Zwangsbedingung, die ein echter Zwangsbedingungslöser direkt durchsetzen würde und die Rod X/Rod Y nur *annähern*:

$$|P_t - P_s| = L_0$$

Stattdessen angenähert als steifer Feder-Dämpfer entlang der Stabachse – das hookesche Gesetz plus lineare Dämpfung, über das zweite newtonsche Gesetz verbunden:

$$m\dot{\vec{v}} = k(L_0-d)\hat{u} - c(\vec{v}_t-\vec{v}_s), \qquad d = |P_t-P_s|, \quad \hat{u} = \frac{P_t-P_s}{d}$$

Gleichförmige Kreisbewegung um einen festen Mittelpunkt, in der üblichen Parameterform:

$$x(t) = x_A + r\cos(\omega t+\phi), \qquad y(t) = y_A + r\sin(\omega t+\phi)$$

### Als Beiträge von Beziehungen und Quelltermen

Leitet man die Gleichungen der Kreisbewegung direkt ab, erhält man die Ratenform von Crank drive – kein eigener Winkelzustand nötig, da sich $r\cos(\omega t+\phi)=x-x_A$ und $r\sin(\omega t+\phi)=y-y_A$ direkt wieder einsetzen lassen:

$$\dot{x}_B=-\omega(y_B-y_A) \quad\text{— \textbf{Crank drive X}, Ground pivot A → Crank pin B}$$

$$\dot{y}_B=\omega(x_B-x_A) \quad\text{— \textbf{Crank drive Y}, Ground pivot A → Crank pin B}$$

Die X-Komponente der Feder-Dämpfer-Gleichung des Stabs (Rod Y ist gleich, mit X und Y vertauscht) ergibt die Ratenform, die jede Rod-Beziehung berechnet:

$$\dot{v}_x=\frac{k(L_0-d)(x_t-x_s)}{dm}-\frac{c(v_{x,t}-v_{x,s})}{m} \quad\text{— \textbf{Rod X}, zweimal angewendet: Crank pin B → Coupler-rocker pin C (Koppel), Ground pivot D → Coupler-rocker pin C (Schwinge)}$$

Die Positions- und Geschwindigkeitszustände selbst integrieren die selbstbezogenen Quellterme jedes Free body ($\dot{x}=v_x$, $\dot{y}=v_y$, $\dot{z}=v_z$) – keine Beziehungen, da sie immer nur die eigenen Zustände des Knotens brauchen.

**Zustände** – jede Rod-Beziehung braucht die volle Position (und für die Dämpfung die Geschwindigkeit) ihrer beiden Endpunkte; jede Crank-drive-Beziehung die Positionen beider Drehpunkte:

- $x,y,z$ an beiden Endpunkten einer Rod-Beziehung (`sourceX/Y/Z`, `targetX/Y/Z`) – zusammen verwendet, um Abstand $d$ und Richtung $\hat{u}$ zu berechnen
- $v_x$ (bzw. $v_y$ für Rod Y) an beiden Endpunkten (`sourceVx`/`targetVx`) – für den Dämpfungsterm; die Geschwindigkeit der *anderen* Achse wird nicht gelesen, da die Dämpfung hier je Achse wirkt, nicht streng entlang des Stabs (siehe die Beschreibung der Vorlage Rod X)
- $x,y$ an Drehpunkt und Kurbelzapfen (`sourceX/Y`, `targetX/Y`) – Crank drive liest beide, um die Position des Zapfens relativ zum Drehpunkt zu berechnen, und schreibt in dessen eigenes $x$ bzw. $y$ zurück

**Parameter**:

- $L_0$ (`restLength`), $k$ (`stiffness`), $c$ (`damping`), $m$ (`mass`) – jede Beziehung Rod X/Rod Y (hier vier eigene Instanzen: Koppel X, Koppel Y, Schwinge X, Schwinge Y)
- $\omega$ (`angularVelocity`, live) – jede Crank-drive-Beziehung (zwei eigene Instanzen, X und Y, von Hand gleich gehalten – diese App hat keine über Beziehungen hinweg gemeinsamen oder verknüpften Parameter)

## Erwartetes Verhalten

Zapfen B beschreibt mit der vorgegebenen Winkelgeschwindigkeit einen Kreis mit Radius 1 m um A. Zapfen C folgt der klassischen Koppelkurve des Viergelenks und schwingt hin und her, während B sich fortwährend dreht – das kennzeichnende Verhalten einer Kurbelschwinge, bei der eine voll umlaufende Kurbel einen schwingenden (nicht voll umlaufenden) Abtrieb antreibt. Mit der ausgelieferten Steifigkeit und Dämpfung der Stäbe bleiben beide Stablängen über eine volle Kurbelumdrehung innerhalb von etwa 2–3 % ihrer Nennlängen von 3 m und 2,5 m – ein echter, sichtbarer Folgefehler der Annäherung durch Straffunktionen, nicht null, aber beschränkt und periodisch statt driftend oder divergierend.

## Vereinfachungen

Der Abstand wird von einem steifen Feder-Dämpfer gehalten, nicht von einer exakten Zwangsbedingung – die daraus folgende Toleranz steht unter „Erwartetes Verhalten“, die exakte Variante ist Four Bar Linkage Rigid. Die Dämpfung wirkt je Achse statt streng entlang der momentanen Richtung jedes Stabs, was die eingeschwungene Form nicht ändert, nur wie direkt sie gedämpft wird. Orientierungszustände (Rollen, Nicken, Gieren) gibt es an jedem Knoten, sie werden hier aber nie angetrieben, da ein Stab den Abstand festlegt, nicht die relative Orientierung; ein Stab, der auch der Drehung widerstünde (eine starre Schweißverbindung statt einer Strebe mit Kugelgelenken), bräuchte eine echte Momentenkopplung zwischen den beiden Körpern, ein wirklich größerer Schritt, als dieses Beispiel geht. Derzeit gibt es keine Visualisierung, die diese Positionen in 3D in Bewegung zeigt – das Zustands-Dashboard zeigt die Zahlen, wie sie sich entwickeln, was genügt, um zu bestätigen, dass das Getriebe das Richtige tut, doch es sich bewegen zu sehen ist ein naheliegendes nächstes Werkzeug.

Die steifen Stäbe dieses Beispiels begrenzen den Zeitschritt: Seine eigenen Simulationseinstellungen verwenden 0,002 s, und die Stablängen bleiben bis etwa 0,012 s innerhalb von etwa 3 % der Nennlänge, was etwa der größte sichere Schritt ist. Bei 0,014 s weichen die Stäbe schon um etwa ein Drittel ab, und ab 0,02 s explodieren sie, statt sich einzupendeln; wer ihre Beziehungen in ein Modell mit größerem Zeitschritt kopiert, sollte das erwarten. Der Kurbelzapfen wird mit dem halbimpliziten Euler-Verfahren integriert (sein Tab „Numerik“): Ein mit dem expliziten Euler-Verfahren integrierter Kreisantrieb driftet nach außen, sein Radius ist nach 10 s etwa 4 % zu groß, während das halbimplizite Verfahren ihn auf 0,1 % genau bei 1 m hält.
