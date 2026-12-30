<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Überblick

Andrews’ Quetschmechanismus, ein klassisches Testproblem für mechanische Systeme mit Zwangsbedingungen: sieben starre Körper in einer Ebene, ein Motor, der einen davon antreibt, und eine Feder, die an einem anderen zieht, zu geschlossenen Schleifen verbunden. Er stammt aus dem IVP Test Set von Mazzia und Magherini, mit dessen Referenzlösung, und das Beispiel reproduziert sie zum Zeitpunkt des Testsatzes. Die Körper sind in ihren sieben Winkeln geschrieben, die Bewegungsgleichungen sind die des Testsatzes selbst, und die Schleifen schließen sich zu jedem Zeitpunkt durch sechs Bedingungen, deren sechs Multiplikatoren, die Gelenkkräfte, bestimmt werden. Die Bedingungen lesen nur die Winkel, die sich über ihre Änderungsraten ändern, daher leitet Konjugate sie zweimal ab, um die Multiplikatoren zu erreichen (Index 3).

## Modellstruktur

Ein Knoten, **Squeezer**, enthält den gesamten Mechanismus:

- **Die Winkel** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), bei den konsistenten Werten des Testsatzes gestartet.
- **Ihre Änderungsraten** (rad/s), bei null gestartet.
- **Ihre Beschleunigungen**, algebraische Zustände: jede durch ihre Zeile der Bewegungsgleichungen bestimmt, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **Die Multiplikatoren** $\lambda_1, \dots, \lambda_6$, bestimmt.
- **Sechs Bedingungen**, Schleife 1 bis Schleife 3, jede in $x$ und in $y$: die Schließbedingung $g(q) = 0$.

Das Drehmoment des Motors, 0,033 N m, ist ein Parameter; die Massen, Trägheiten, Längen und die Feder sind die des Testsatzes, in die Gleichungen geschrieben. Die Simulationseinstellung ist Adaptiv mit einer relativen Toleranz von $10^{-10}$ über das Intervall des Testsatzes, 0,03 s.

## Gleichungen

### Bewegungsgleichungen

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

Die Beschleunigungen und die Multiplikatoren werden gemeinsam bestimmt, ein Block von 13, aus den sieben Zeilen oben und aus den zweimal abgeleiteten Schließbedingungen.

## Erwartetes Verhalten

Der Motor dreht die Kurbel $\beta$ in 0,03 s um etwa zweieinhalb Umdrehungen. Bei $t$ = 0,03 s stimmen die sieben Winkel mit der Referenz des Testsatzes auf etwa 9,5 signifikante Stellen überein (die größte relative Abweichung etwa $3\times10^{-10}$), und die Schleifen bleiben an jedem Abtastpunkt auf etwa $10^{-13}$ m geschlossen. Die Benchmark-Suite führt denselben Vergleich unter Adaptiv, Steif und Runge–Kutta 4 durch.

## Vereinfachungen

Keine eigenen: Das Modell ist das des Testsatzes, einschließlich seiner Konstanten. Der Mechanismus beschleunigt unter seinem Motor immer weiter, ohne dass ihn etwas begrenzt, was die Modellprüfung als vom Modell beabsichtigtes Wachstum vermerkt; das Intervall des Testsatzes von 0,03 s ist der Vergleich, auf den es ankommt.
