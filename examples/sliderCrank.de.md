<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Überblick

Ein Schubkurbelgetriebe, von einem Drehmoment angetrieben, bei dem jeder Stab starr ist und jede Kraft darin bestimmt wird. Der Kurbelzapfen und der Gleitstein sind Punktmassen, in $x$ und $y$ geschrieben; die Kurbel und die Pleuelstange sind Beziehungen, die nur ihre Längen halten (die Vorlage **Rigid rod**), und die Führung des Gleitsteins hält ihn auf der $x$-Achse. Die Kraft der Kurbel, die Kraft der Stange und die Normalkraft der Führung sind bestimmte Zustände, die als gewöhnliche Beziehungen wieder mit den Massen verbunden sind. Anders als beim starren Viergelenk, dessen Zapfen keine Masse hat und dort platziert wird, wo sich die Stäbe treffen, bewegen sich die Massen hier unter Kräften, die Längen sind also Bedingungen an Positionen, die sich über ihre Änderungsraten ändern: Konjugate leitet sie zweimal ab, um die Kräfte zu erreichen (Index 3), und schiebt die Massen nach jedem angenommenen Schritt auf die Zwangsbedingungen zurück.

## Modellstruktur

- **Ground pivot A:** das feste Lager der Kurbel im Ursprung; seine Position bewegt sich nie.
- **Crank pin B:** 0,5 kg, startet aus der Ruhe am obersten Punkt der Kurbel; die **Crank force** (N) der Kurbel wird bestimmt.
- **Slider C:** 1 kg auf seiner Führung, von einem Dämpfer mit 5 N s/m gebremst; die **Rod force** der Pleuelstange und die **Normal force** der Führung (N) werden bestimmt. Sein $x$ beginnt nahe: Die Simulation setzt ihn dorthin, wo die Stange auf die Führung trifft.
- **Crank:** ein starrer Stab von 0,1 m von A nach B. **Connecting rod:** ein starrer Stab von 0,3 m von B nach C.
- **Crank force, Drive torque, Rod force on B, Rod force on C:** jeweils in $x$ und in $y$. Das Antriebsmoment von 1 N m wirkt als $\tau/r$ quer zur Kurbel auf den Zapfen und ist eine Live-Steuerung.

Die Simulationseinstellung ist Adaptiv mit einer relativen Toleranz von $10^{-9}$, 5 s. Die Liste **Bedingungen** zeigt drei Gleichungen, die bei Index 3 reduziert sind.

## Gleichungen

### Die Massen

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

Die Kraft jedes Stabs wirkt längs des Stabs, seine bestimmte Zugkraft mal dem Einheitsvektor zwischen seinen Enden.

### Die Bedingungen

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Erwartetes Verhalten

Die Kurbel läuft unter dem Drehmoment hoch, während der gedämpfte Gleitstein sie bremst, und die Drehzahl nähert sich dem Wert, bei dem der Dämpfer die gesamte Antriebsleistung aufnimmt. Nach 5 s dreht die Kurbel mit etwa 39,5 rad/s (377 1/min) und hat etwa 32 Umdrehungen gemacht. Die Stäbe halten ihre Längen auf etwa $5\times10^{-12}$ m genau, und der Gleitstein bleibt auf $10^{-14}$ m auf seiner Führung. Gegenüber demselben Mechanismus, der allein in seinem Kurbelwinkel geschrieben ist (eine Bewegungsgleichung), liegt der Kurbelwinkel über die gesamte Simulation innerhalb von etwa $10^{-7}$ rad und der Gleitstein innerhalb von etwa $6\times10^{-9}$ m, und die bestimmte Kraft der Pleuelstange, die etwa 507 N erreicht, innerhalb von etwa $10^{-4}$ N bei dem, was diese Bewegung erfordert.

## Vereinfachungen

Die Stäbe sind masselos, die Gelenke reibungsfrei und die Führung glatt; der Zapfen und der Gleitstein sind Punktmassen. Der Mechanismus bewegt sich in der Ebene. Die Kurbel kommt nie in eine Stellung, in der Stange und Kurbel so mit der Führung in einer Linie liegen, dass die Position des Gleitsteins unbestimmt wäre; bei einer Pleuelstange vom Dreifachen der Kurbel ist das gar nicht möglich. Dass die Kurbel aus der Ruhe hochläuft, ist vom Modell beabsichtigtes Wachstum, was die Modellprüfung als solches vermerkt.
