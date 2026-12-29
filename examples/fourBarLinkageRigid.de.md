<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Überblick

Die starre Version von Four Bar Linkage, neben der Federversion. Dieselbe Geometrie der Kurbelschwinge, dieselbe Kurbel mit live einstellbarer Drehzahl, aber die beiden Stäbe sind exakt: Der Koppel-Schwingen-Zapfen C wird zu jedem Zeitpunkt dort platziert, wo beide Stablängen gelten, statt von steifen Feder-Dämpfern dorthin gezogen zu werden. Die Position von C besteht aus zwei algebraischen Zuständen (in seiner Karte als **0 =** geschrieben), und jeder Stab ist eine Beziehung, deren Anteil der Längenfehler des Stabs ist, den Konjugate in jedem Schritt mit dem Newton-Verfahren auf null bringt. Öffnen Sie beide und vergleichen Sie die Stäbe: Die der Federversion weichen um einige Prozent ab; diese halten auf die Toleranz der Lösung genau.

## Modellstruktur

- **Ground pivot A, Ground pivot D:** fest, wie in der Federversion.
- **Crank pin B:** angetrieben von **Crank drive X/Y** um A mit der live einstellbaren Winkelgeschwindigkeit (standardmäßig 2 rad/s), wie in der Federversion.
- **Coupler-rocker pin C:** seine $x$ und $y$ sind algebraische Zustände ohne eigene Anteile; seine Geschwindigkeitszustände bleiben auf der Karte, werden aber nicht verwendet.
- **Coupler rod:** von B nach C, in das $x$ von C: der Fehler $(x_C-x_B)^2+(y_C-y_B)^2-L_c^2$ mit $L_c$ = 3 m.
- **Rocker rod:** von D nach C, in das $y$ von C: der Fehler $(x_C-x_D)^2+(y_C-y_D)^2-L_r^2$ mit $L_r$ = 2,5 m.

Die beiden Stäbe bilden zusammen einen Block mit zwei Unbekannten, der bei jeder Auswertung gelöst wird. Die Simulationseinstellung ist die der Federversion (Explizites Euler-Verfahren, 0,002 s), sodass der Vergleich unter gleichen Bedingungen stattfindet.

## Gleichungen

### Die maßgebenden Gleichungen

Ein starrer Stab hält zwei Punkte in festem Abstand, was die Zwangsbedingung ist, die die Federversion nur annähert:

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Quadriert, sodass keine Wurzel nötig ist:

$$0 = (x_C-x_B)^2+(y_C-y_B)^2-L_c^2, \qquad 0 = (x_C-x_D)^2+(y_C-y_D)^2-L_r^2$$

### Als Beiträge von Beziehungen und Quelltermen

Jede Stab-Beziehung trägt ihren Fehler als Anteil einer Koordinate von C bei: die des Coupler rod zu $x_C$, die des Rocker rod zu $y_C$. Welche Koordinate welche Gleichung erhält, spielt für die Lösung keine Rolle, da das Newton-Verfahren beide gemeinsam bestimmt. Die Kurbel ist wie in der Federversion:

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Erwartetes Verhalten

Zapfen B beschreibt seinen Kreis um A, und C folgt der klassischen Koppelkurve, hin und her schwingend, wie in der Federversion. Über eine Simulation von 5 s bleiben die Koppel innerhalb von etwa $3\times10^{-10}$ und die Schwinge innerhalb von etwa $1.4\times10^{-10}$ ihrer Längen (relativ), und C liegt auf etwa $10^{-9}$ m dort, wo sich die Kreise um B und D schneiden, auf dem oberen Ast, auf dem es startet. In der Federversion weicht unter derselben Simulationseinstellung die Koppel um bis zu 2,66 % und die Schwinge um bis zu 2,40 % ab. Die starre Version hat keine steifen Federn und deshalb auch keine Schrittweitengrenze durch sie.

## Vereinfachungen

Das Getriebe bewegt sich in der Ebene; $z$ und die Orientierungszustände werden mitgeführt, aber nicht verwendet, wie in der Federversion. C hat in der starren Version keine Masse: Es ist dort, wo die Stäbe es hinsetzen, das Modell ist also kinematisch, ohne Kräfte in den Stäben. Das Newton-Verfahren folgt dem Ast, auf dem C startet; ein Getriebe, das durch eine Stellung getrieben wird, in der die Stäbe in einer Linie liegen, hätte dort keine eindeutige Lösung, und dieses erreicht sie nie. Die leichte Auswärtsdrift der Kurbel beim expliziten Euler-Verfahren, die in der Federversion beschrieben ist, tritt auch hier auf, aber die Stäbe selbst bleiben exakt.
