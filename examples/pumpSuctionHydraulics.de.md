<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Hydraulics

## Überblick

Ein instationärer digitaler Zwilling einer Pumpen-Saugleitung, der den NPSHa-Wert (Net Positive Suction Head available, die vorhandene Haltedruckhöhe) und die Kavitationsreserve einer echten Dosierpumpe nach API 675 modelliert. Statt NPSHa mit einer statischen Formel zu berechnen, simuliert dieses Modell die tatsächliche instationäre Hydraulik – Trägheit des Fluids, Rohrreibung und einen wirklich pulsierenden Saugbedarf der Pumpe – und lässt die Kavitationsreserve aus dem Lauf des Systems hervorgehen, so wie es eine echte experimentelle Überprüfung auch müsste. Der pulsierende Saugstrom einer oszillierenden Verdrängerpumpe wird oft mit einem empirischen Korrekturterm angenähert; hier ist diese Pulsation echt, direkt aus der simulierten Zeit berechnet, nicht angenähert.

## Modellstruktur

Druck und Durchfluss werden über die übliche hydraulisch-elektrische Analogie modelliert (Druck↔Spannung, Durchfluss↔Strom, Rohrreibung↔nichtlinearer Widerstand, Trägheit des Fluids↔Induktivität, Kompressibilität↔Kapazität) – dieselbe Form konzentrierter Parameter, die diese Engine schon für thermische und elektrische Bereiche verwendet, hier auf einen neuen angewendet.

- **Tank**: ein Zustand `pressure` für den absoluten Druck an der Flüssigkeitsoberfläche des Tanks, mit einer absichtlich riesigen Kapazität, sodass er wie eine nahezu feste Randbedingung wirkt – ein großer Vorratsbehälter bewegt sich in den wenigen Sekunden, die dieses Modell zum Einschwingen braucht, kaum.
- **Suction Line 1 / 2 / 3**: jede ein Zustand `flowRate`, einer je Rohrabschnitt (Tankauslauf bis zum ersten Reduzierstück, gemeinsame Saugstrecke, einzelner Pumpenzweig). Bestimmt durch den Impuls der Fluidträgheit – buchstäblich das zweite newtonsche Gesetz für die Fluidsäule – plus einen selbstbezogenen Quellterm für die Reibung.
- **Suction Manifold Junction / Branch Junction**: jede ein Zustand `pressure` an einer Abschnittsgrenze, bestimmt durch die Kapazität (ein Ungleichgewicht der Durchflüsse lädt sie auf oder entlädt sie). Branch Junction liegt am einzigen echten Durchmesserübergang in diesem Modell (2" auf 1/2"), weshalb nur sie – nicht Suction Manifold Junction, deren angrenzende Abschnitte dieselbe Nennweite haben – die Form eines konzentrischen Reduzierstücks verwendet.
- **Pump**: der Druckzustand auf der Saugseite, plus drei zusätzliche Zustände allein für ein gut lesbares Ergebnis: `npshHead` (ein schneller Nachlauf erster Ordnung der echten NPSH-Reserve), `pressureAveraged` (ein langsamer Nachlauf, der die Pulsation der Pumpe herausfiltert) und `npshDesign` (`npshHead` minus eine einstellbare Sicherheitsreserve für die Auslegung, standardmäßig 1 m – eine verbreitete Konvention für diese Art der Auslegungsprüfung). Alle drei pendeln sich auf dieselbe stationäre Antwort ein wie `pressure`, nur ohne die Welligkeit, sodass die eingeschwungene Reserve – mit oder ohne Sicherheitszuschlag – direkt im Diagramm abzulesen ist. `npshDesign` ist nur eine Anzeige für den Vergleich: Die abgezogene Sicherheitsreserve ist eine Festlegung, kein physikalischer Verlust, und ist deshalb bewusst nie in die obigen Impuls- und Kapazitätsgleichungen eingebunden – sie kann nicht zurückwirken und die tatsächlich simulierte Hydraulik verändern.

Modelliert ist nur ein repräsentativer Saugzweig – eine Vereinfachung für den ungünstigsten Fall (den Zweig mit der geringsten Reserve) –, nicht der zweite parallele Pumpenzweig, den ein echtes mehrköpfiges Skid ebenfalls hätte.

## Gleichungen

### Trägheit des Fluids (je Saugleitung)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

Die beiden Druckterme kommen als gewöhnliche Beziehungen von den angrenzenden Knoten für Verzweigung bzw. Tank (additiv, wie jede andere Kopplung in dieser Engine). $\Delta P_{friction}(Q)$ ist ein selbstbezogener Quellterm nach der Darcy-Weisbach-Gleichung mit einer expliziten Colebrook-Näherung für die Rohrreibungszahl (direkt gültig, ohne die Iteration bis zur Konvergenz, die die implizite Colebrook-White-Gleichung bräuchte). Der Quellterm von Suction Line 1 trägt außerdem den einmaligen Gewinn an statischer Höhe (Tankoberfläche bis Höhe der Pumpe), einmal angewendet statt einem bestimmten Abschnitt zugeordnet.

Zusätzlich zur echten quadratischen Reibung oben wird eine kleine lineare Dämpfung hinzugefügt – die echte Reibung allein ist viel zu schwach, um der Instabilität, die das explizite Euler-Verfahren bei der sonst schwach gedämpften Resonanz dieses Abschnitts mit sich bringt, entgegenzuwirken (eine rein oszillierende Mode ist unter dem expliziten Euler-Verfahren bei keinem Zeitschritt stabil). Bemessen ist sie am Widerstand für kritische Dämpfung jedes Abschnitts.

### Kapazität (je Verzweigung, Tank und Saugzustand der Pumpe)

$$\frac{dP}{dt}=\frac{Q_{in}-Q_{out}}{C}$$

$C$ ist hier eine künstliche, einstellbare Nachgiebigkeit – nicht der echte (nahezu inkompressible) Kompressionsmodul der Flüssigkeit, der für ein explizites Integrationsverfahren numerisch brutal wäre. Das ist Chorins Methode der künstlichen Kompressibilität: eine bewährte Technik, ein sonst steifes inkompressibles Problem in ein numerisch handhabbares pseudoinstationäres zu verwandeln.

### Entnahme der Pumpe (programmierbarer Python-Quellterm, Knoten Pump)

$$Q_{pump}(t)=\mathrm{ramp}(t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Die einzige Stelle in diesem Modell, die die simulierte Zeit direkt liest, über einen programmierbaren Provider (`context.simulation_time`) statt einer Gleichung – ein echter pulsierender Saugbedarf, ein Puls je Wellenumdrehung ($f=$ Pumpendrehzahl in 1/min / 60), statt eines statischen Korrekturterms. Die Kurvenform ist ein einweggleichgerichteter Sinus, keine sanfte Welligkeit: Ein einfachwirkender Simplex-Plunger saugt nur während der Hälfte seines Hubs und fördert den Rest des Zyklus nichts, mit Spitzen beim $\pi$-Fachen des mittleren Durchflusses statt einer sanften Schwingung um ihn – im Einklang mit dem üblichen Faktor $2/\pi$ für die Beschleunigungshöhe von Simplexpumpen in der Auslegung nach Art von API 675. `ramp(t)` fährt den Bedarf über die erste Sekunde sanft hoch, statt sofort auf die volle Entnahme zu springen, so wie eine echte Pumpe nicht sofort ihre Drehzahl erreicht.

### Zustände und Parameter

Trägheit, Koeffizienten der Rohrreibungszahl und äquivalente Länge jedes Rohrabschnitts stammen aus echten Daten zur Rohrgeometrie und zu den Formstücken (Innendurchmesser, Rauheit, Viskosität, Dichte und eine Summe Le/D je Abschnitt für Bögen, T-Stücke, Ventile und Reduzierstücke), in SI-Einheiten umgerechnet.

## Erwartetes Verhalten

Aus der Ruhe (jeder Durchfluss null, jeder Druck auf dem Ruhewert des Tanks) baut sich der Saugstrom über etwa die ersten 1–2 Sekunden auf, während die Trägheit des Fluids beschleunigt wird, und geht dann in ein stetiges Pulsationsmuster über einem konvergierten Mittelwert über. In einem Referenzlauf bis 20 s (`globalTimeStep` 0,01 s, 120 Teilschritte je Knoten – die schnelle Druck- und Durchflussdynamik dieses Systems braucht eine viel feinere Auflösung als die übliche Voreinstellung der thermischen Beispiele), ausgewertet über das eingeschwungene Fenster (16–20 s):

| Größe | Bereich | Mittelwert |
| --- | ---: | ---: |
| `npshHead` (m) | 3,58 – 3,95 | 3,76 |
| `npshDesign` (m, mit 1 m Sicherheitsreserve) | 2,61 – 2,93 | 2,76 |

`pressure` am Knoten Pump pulsiert sichtbar mit der Wellenfrequenz der Pumpe von etwa 1,65 Hz, sobald sich der Durchfluss entwickelt hat, während sich `pressureAveraged` und `npshHead` innerhalb von etwa 10–15 s auf stabile Werte einpendeln.

**Zur numerischen Abstimmung des Modells** – die numerischen Stabilisierungsterme dieses Modells (der Hinweis zur Dämpfung unter „Trägheit des Fluids“ und die künstliche Kapazität unter „Kapazität“) wurden direkt untersucht, statt sie ungeprüft zu lassen:

- Der Wechsel der Pumpenkurve von einer sanften Welligkeit zum physikalisch richtigen einweggleichgerichteten Sinus (oben) vergrößerte die Pulsationsamplitude etwa um das Dreifache, ließ die *mittlere* Reserve aber im Wesentlichen unverändert.
- Eine Abschätzung von Hand des Beitrags der zusätzlichen linearen Dämpfung bei den Betriebsdurchflüssen ergibt etwa 2 m Druckhöhenverlust – fast das Zehnfache der echten Darcy-Weisbach-Reibung (0,159 m insgesamt). Der größte Teil des Druckhöhenverlusts dieses Modells über die echte Reibung hinaus ist Aufwand der numerischen Stabilisierung, keine Physik.
- Eine halbierte Dämpfung wurde direkt getestet: Die eingeschwungene mittlere Reserve *stieg* (auf etwa 4,5 m), statt zu fallen, was bestätigt, dass der Dämpfungsterm die Reserve tatsächlich drückt und nicht eine andere Antwort darunter verbirgt.
- Eine kleinere künstliche Kapazität (die den Druck schärfer auf Ungleichgewichte des Durchflusses reagieren ließe, ein physikalisch direkterer Hebel) wurde versucht, stieß aber an eine praktische Grenze: Eine Kapazität, die klein genug ist, um die Antwort spürbar zu ändern, braucht entsprechend mehr Teilschritte, um numerisch stabil zu bleiben, und jeder Teilschritt geht einmal durch den Prozess des Python-Providers – eine zehnfach kleinere Kapazität mit genug Teilschritten für Stabilität ließ einen Testlauf von 3 s über eine Minute dauern, zu unpraktisch für weitere Abstimmung.

Diese numerische Lücke weiter zu schließen bräuchte entweder einen Provider für die Entnahme der Pumpe in C++ (statt Python), der eine feinere numerische Auflösung praktikabel machte, oder ein grundlegend anderes Integrationsverfahren – beides außerhalb dieses Rahmens und hier als echte Einschränkung genannt, nicht geglättet.

## Vereinfachungen

Modelliert ist nur ein Saugzweig (eine Vereinfachung für den ungünstigsten Fall), nicht die weiteren parallelen Pumpenzweige eines echten mehrköpfigen Skids. Jeder Kapazitätswert ist eine künstliche Wahl für die numerische Stabilität (Chorins Methode), abgestimmt auf eine saubere, gut zu beobachtende Einschwingzeit statt aus der echten Nachgiebigkeit von Fluid und Rohr hergeleitet – und, nach der Untersuchung oben, auf eine gröbere Auflösung abgestimmt, als nötig wäre, um numerische Dämpfung ganz von echter Trägheitsphysik zu trennen. Der zusätzliche lineare Dämpfungsterm hält das explizite Integrationsverfahren zusätzlich zur echten (und viel schwächeren) Darcy-Weisbach-Reibung gutmütig und wurde als größte Quelle des Druckhöhenverlusts dieses Modells über die echte Reibung hinaus bestätigt (nicht nur angenommen) – er ist bewusst kein behaupteter physikalischer Effekt, und der Leitfaden oben nennt seine geschätzte Größe, statt sie zu verbergen.
