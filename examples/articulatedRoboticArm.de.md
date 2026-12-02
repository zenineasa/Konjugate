<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## Überblick

Drei unabhängig angetriebene Gelenke – Schulter, Ellbogen, Handgelenk –, auf dieselbe Weise verkettet wie die zwei in Two Link Arm, jedes aus demselben Muster der Vorlagen Motor, Rotational link, Armature dynamics und Rotational drive gebaut. Ging es in Two Link Arm darum, dass sich das Muster überhaupt zusammensetzen lässt, so geht es hier darum, was geschieht, wenn es dreifach mit einer physikalisch sinnvollen Abstufung zusammengesetzt wird: Die Spannung nimmt die Kette entlang ab (24 V, 18 V, 12 V), so wie die äußeren Gelenke eines echten Arms meist schwächere Antriebe haben, und das Trägheitsmoment nimmt noch schneller ab (0,02, 0,01, 0,005 kg·m²), so wie die äußeren Glieder eines echten Arms leichter sind als das, was sie trägt. Die beiden Abstufungen heben sich nicht auf – das leichtere, schwächere Handgelenk beschleunigt am Ende von allen dreien *am schnellsten*, nicht am langsamsten.

## Modellstruktur

- **Shoulder supply → Shoulder motor → Shoulder link:** 24 V, Trägheitsmoment 0,02 kg·m²
- **Elbow supply → Elbow motor → Elbow link:** 18 V, Trägheitsmoment 0,01 kg·m²
- **Wrist supply → Wrist motor → Wrist link:** 12 V, Trägheitsmoment 0,005 kg·m²

Alle drei Gelenke haben denselben Ankerwiderstand, dieselbe Induktivität, dieselbe Gegen-EMK-Konstante und dieselbe Drehmomentkonstante – nur Versorgungsspannung und Trägheitsmoment unterscheiden sich –, sodass die oben beschriebene Abstufung das Einzige ist, was das Verhalten eines Gelenks von dem eines anderen unterscheidet. Wie in Two Link Arm ist jedes Glied ein **Rotational link** (mit eigenem Winkel und eigener Winkelgeschwindigkeit sowie dem selbstbezogenen Quellterm, der das eine zum anderen integriert), angetrieben von **Rotational drive**, keine feste Torque load – es geht um den sich bewegenden Winkel jedes Gelenks, nicht um eine bekannte Störung.

## Gleichungen

### Die Bewegungsgleichungen

Die kirchhoffsche Maschenregel für den Ankerkreis jedes Gelenks:

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

Das zweite newtonsche Gesetz für jedes Glied, direkt angetrieben, ohne eigenen Reibungs- oder Lastterm:

$$J\dot{\omega}_{link} = k_t i$$

Die Kinematik jedes Glieds – der Winkel ist das Integral seiner Winkelgeschwindigkeit:

$$\dot{\theta} = \omega_{link}$$

### Als Beiträge von Beziehungen und Quelltermen

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— selbstbezogener Quellterm an Joint link (braucht nur den eigenen Zustand des Glieds, keine Beziehung)}$$

**Zustände** (je Gelenk):

- $V$ (`sourceVoltage`) – die eigene Spannung von Joint supply, gelesen von Armature dynamics
- $i$ (`targetCurrent` in Armature dynamics, `sourceCurrent` in Rotational drive) – der eigene Strom des Motors, von *beiden* Beziehungen gelesen, unter verschiedenen gebundenen Namen, da der Motor Ziel der einen und Quelle der anderen ist
- $\omega_{motor}$ (`targetAngularVelocity`) – die eigene Winkelgeschwindigkeit des Motors, von Armature dynamics für die Gegen-EMK gelesen – doch wie unter „Erwartetes Verhalten“ erklärt, schreibt nichts in diesem Modell sie je
- $\omega_{link}$ – die eigene Winkelgeschwindigkeit von Joint link: das Ergebnis von Rotational drive, direkt gelesen (ohne Rollenpräfix, da es ein Quellterm ist) vom kinematischen Quellterm des Glieds

**Parameter** (für alle drei Gelenke gleich):

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0,5 H, $k_e$ (`backEmfConstant`) = 0,1 V·s/rad – Armature dynamics
- $k_t$ (`torqueConstant`) = 0,1 N·m/A – Rotational drive; $J$ (`momentOfInertia`) unterscheidet sich je Gelenk (siehe Modellstruktur)

## Erwartetes Verhalten

Genau wie in Two Link Arm schreibt Rotational drive die Winkelgeschwindigkeit des *Glieds*, nie den Zustand `angularVelocity` des Motors – der Gegen-EMK-Term in Armature dynamics bleibt also über die ganze Simulation null, und der Strom jedes Gelenks pendelt sich sauber bei $V/R$ ein statt bei einem durch die Gegen-EMK begrenzten Wert: **12 A** (Schulter), **9 A** (Ellbogen), **6 A** (Handgelenk), durch Simulation des Modells bestätigt. Da sich der Strom eingependelt hat und ihm nichts entgegenwirkt, erfährt jedes Glied unbegrenzt eine konstante Winkelbeschleunigung $k_t i/J$ – ebenfalls durch Simulation bestätigt, abgelesen an der Steigung der Winkelgeschwindigkeit, nachdem sich der Strom eingependelt hat: **60 rad/s²** (Schulter), **90 rad/s²** (Ellbogen), **120 rad/s²** (Handgelenk).

Diese Reihenfolge ist der Grund, warum es dieses Beispiel gibt. Spannung und Strom fallen beide die Kette entlang monoton – das Handgelenk nimmt von den dreien den geringsten Strom auf, genau die Hälfte der Schulter –, also erzeugt das Handgelenk auch das geringste Moment ($k_t i$: 1,2 N·m an der Schulter bis 0,6 N·m am Handgelenk, wieder genau die Hälfte). Hätten alle Gelenke dasselbe Trägheitsmoment, wie sie jeden anderen Parameter teilen, entschiede allein das Moment die Reihenfolge, und das Handgelenk beschleunigte am langsamsten. Das tut es nicht, weil das Trägheitsmoment *schneller* fällt als das Moment – am Handgelenk auf ein Viertel der Schulter, das Moment nur auf die Hälfte –, also gewinnt der kleinere Nenner, und das Handgelenk hat am Ende von allen dreien die größte Winkelbeschleunigung. Dieselbe doppelte Abstufung gilt für jeden echten Arm mit hintereinandergeschalteten Gelenken: Was die Kette entlang schneller fällt, Antriebsstärke oder getragene Masse, entscheidet, welches Ende sich am schnellsten bewegt, und das ist nicht immer das Ende, das man allein nach der Spannung vermuten würde.

## Vereinfachungen

Genau wie in Two Link Arm: Die drei Gelenke sind vollständig entkoppelt (modelliert werden drei unabhängige Antriebe, nicht die gekoppelte Dynamik eines echten Arms, bei dem Gewicht und Lage eines äußeren Glieds jedes Gelenk davor belasten würden – diese Kopplung zu bauen bräuchte echte Mehrkörperdynamik, mehr als ein Vorlagenmuster ausdrücken kann), und jedes Gelenk hält die `angularVelocity` seines Motors und die `angularVelocity` seines Glieds als zwei getrennte, unverbundene Zustände, sodass die Gegen-EMK der Bewegung hier nie tatsächlich entgegenwirkt. Die drei Knoten jedes Gelenks zu einem Subsystem zu gruppieren ist ein sinnvoller Weg, drei davon beim Weiterbauen übersichtlich zu halten – mehr noch als bei zweien, da die Kette ohne das weniger unmittelbar als „ein Arm“ zu lesen ist.
