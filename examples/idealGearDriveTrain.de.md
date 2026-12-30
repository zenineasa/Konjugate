<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Überblick

Das Antriebsstrang-Beispiel der Modelica Standard Library (Modelica.Mechanics.Rotational.Examples.First), mit seinem idealen Getriebe starr. Der Rotor eines Motors, angetrieben von einem sinusförmigen Drehmoment, dreht inertia2 über ein Getriebe mit der Übersetzung 10, und inertia2 dreht eine Last über eine steife Feder. Das Getriebe hält das Verhältnis der beiden Drehzahlen zu jedem Zeitpunkt, eine Bedingung, die unter **Gilt zu jedem Zeitpunkt** aufgeführt ist, und sein Drehmoment ist ein bestimmter Zustand: Nichts wird von Hand über das Getriebe hinweg umgerechnet. Die Bedingung liest nur die Drehzahlen, die sich über ihre Änderungsraten ändern, daher leitet Konjugate sie einmal ab, um das Drehmoment zu erreichen (Index 2).

## Modellstruktur

- **Motor inertia:** $\varphi$ und $\omega$, $J$ = 0,1 kg m², angetrieben von **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m; die Amplitude ist eine Live-Steuerung.
- **Ideal gear:** kein Zustand außer seinem **Torque** (N m), bestimmt. **Gear torque on the motor** nimmt dem Motor $\tau/i$ ab; **Gear torque on inertia 2** gibt $\tau$ an inertia2 weiter.
- **Ideal gear ratio:** eine Beziehung vom Motor zu inertia2, die nichts hinzufügt und $\omega_1 = i\,\omega_2$ mit $i$ = 10 hält.
- **Inertia 2:** $J$ = 2 kg m², mit einem Lagerdämpfer von 10 N m s/rad.
- **Load inertia:** $J$ = 2 kg m², mit inertia2 durch eine Feder von $10^4$ N m/rad verbunden.

Die Simulationseinstellung ist Adaptiv mit einer relativen Toleranz von $10^{-9}$, 1 s, wie im Modelica-Beispiel.

## Gleichungen

### Die Trägheiten

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### Das Getriebe

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

Die zweite Form liest $\tau$, sie liefert also das Drehmoment des Getriebes zu jedem Zeitpunkt. Die Zwangsbedingung ist linear, daher hält der Integrator sie bis auf Rundungsfehler ein, und eine Projektion ist nicht nötig.

## Erwartetes Verhalten

Die Schwingung des Motors treibt inertia2 und die Last an, deren Feder zusätzlich zur Anregung mit ihrer eigenen Frequenz nachschwingt. Über die Simulation von 1 s liegt jeder Winkel und jede Drehzahl von inertia2 und der Last innerhalb von etwa $10^{-8}$ (relativ zum jeweiligen Wertebereich) bei der exakten Lösung und innerhalb der Genauigkeit des veröffentlichten Modelica-Referenzergebnisses selbst, etwa $3\times10^{-4}$, bei diesem. Der Motor dreht auf $10^{-14}$ rad/s genau zehnmal so schnell wie inertia2, und sein Winkel bleibt das Zehnfache desjenigen von inertia2. Das Drehmoment des Getriebes erreicht etwa 37,7 N m. Die Benchmark-Suite vergleicht dieses Beispiel mit demselben Antriebsstrang, dessen Getriebe von Hand entfernt wurde.

## Vereinfachungen

Das Getriebe ist ideal: kein Spiel, keine Reibung und keine eigene Trägheit. Der Lagerdämpfer ist der einzige Verlust. Der Flansch von inertia2 zeigt im Modelica-Modell entgegengesetzt zu dem der Last, weshalb die Benchmarks inertia2 mit umgekehrtem Vorzeichen lesen.
