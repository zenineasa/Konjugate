<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Überblick

Ein Pendel, so geschrieben, wie man einen Mechanismus zeichnet, nicht wie ein Lehrbuch ihn löst: Die Pendelmasse ist eine Punktmasse mit einem $x$, einem $y$ und zwei Geschwindigkeiten, der Stab ist eine Bedingung, die zu jedem Zeitpunkt gilt, $x^2+y^2=L^2$, und die Stabkraft ist ein bestimmter Zustand. In den Gleichungen der Pendelmasse kommt kein Winkel vor. Die Bedingung liest nur die Position der Pendelmasse, die sich über ihre Änderungsraten ändert, daher leitet Konjugate sie ab, bis sie die Stabkraft erreicht (zweimal bis zur Geschwindigkeit längs des Stabs, noch einmal bis zur Kraft: Index 3), integriert das reduzierte Modell und schiebt nach jedem angenommenen Schritt die Pendelmasse auf den Kreis und ihre Geschwindigkeit auf die Tangente zurück. Daneben zeigt dasselbe Pendel, in seinem Winkel geschrieben, wo die Pendelmasse sein sollte.

## Modellstruktur

- **Bob:** $x$ und $y$ (m), die Geschwindigkeiten $v_x$ und $v_y$ (m/s) und die **Tension** des Stabs (N), ein bestimmter Zustand. Seine eigenen Anteile sind die Schwerkraft und die Stabkraft längs des Stabs; seine Bedingung **rod** hält die Länge des Stabs. Losgelassen wird 2 rad vom tiefsten Punkt entfernt, oberhalb der Waagerechten, aus der Ruhe. Die Geschwindigkeiten sind als **Beginnt nahe** markiert: Ein Startwert, dessen Geschwindigkeit einen Anteil längs des Stabs hat, wird um die kleinste Strecke auf die Tangente des Kreises verschoben, und die Zusammenfassung der Simulation sagt, um wie viel.
- **Pendulum in its angle:** $\theta$ und $\omega$, dasselbe Pendel in einer Gleichung, $\ddot\theta = -\frac{g}{L}\sin\theta$, beim selben Winkel gestartet.

Die Simulationseinstellung ist Adaptiv (Dormand–Prince 5(4)) mit einer relativen Toleranz von $10^{-9}$, 10 s. Die Liste **Bedingungen** in der oberen Leiste zeigt den reduzierten Stab: eine Gleichung, Index 3.

## Gleichungen

### Die Pendelmasse

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### Der Stab und was aus ihm folgt

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

Die letzte Zeile ist die erste, die $T$ liest: Sie liefert die Stabkraft zu jedem Zeitpunkt, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. Die ersten beiden gelten bei jedem angenommenen Schritt, weil die Simulation $x$, $y$, $v_x$ und $v_y$ auf sie zurückschiebt.

## Erwartetes Verhalten

Die Pendelmasse fällt von oberhalb der Waagerechten herab und schwingt zwischen $\pm 2$ rad mit einer Periode von etwa 2,67 s. Über die Simulation von 10 s bleibt der Stab auf etwa $10^{-11}$ m bei 1 m und die Geschwindigkeit längs des Stabs auf etwa $4\times10^{-11}$ m/s genau; die Pendelmasse liegt innerhalb von etwa $2\times10^{-8}$ m bei der des Winkelpendels und bei der exakten (elliptischen) Bewegung. Die Stabkraft ist $m g\,(3\cos\theta - 2\cos\theta_0)$ auf etwa $4\times10^{-8}$ N genau: Sie drückt beim Loslassen, wo die Pendelmasse oberhalb der Waagerechten liegt, mit 4,08 N und zieht am tiefsten Punkt mit 37,6 N. Mit einer engeren Toleranz schrumpft der Fehler entsprechend.

## Vereinfachungen

Der Stab ist masselos und starr, das Lager reibungsfrei; es gibt keinen Luftwiderstand, sodass die Schwingung weder wächst noch abklingt. Die Bewegung findet in der Ebene statt. Die losgelassene Pendelmasse startet dort, wo ein Pendel instabil ist, was die Modellprüfung als vom Modell beabsichtigtes Wachstum vermerkt.
