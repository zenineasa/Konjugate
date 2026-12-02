<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Excavator

## Überblick

Die vier Funktionen eines kleinen Baggers, gemacht, um von Hand mit zwei Joysticks gefahren zu werden, so wie ein Fahrer ihn fährt: das Schwenken des Oberwagens, der Ausleger, der Stiel und der Löffel. Jede ist ein Gelenk, dessen Geschwindigkeit über die Verzögerung seiner Hydraulik einem Live-Befehl von −1 bis 1 folgt; ein ausgelenkter Stick bewegt sein Gelenk also gleichmäßig, ein losgelassener hält es an. Wo die Löffelspitze ist, ihre Höhe über dem Boden und ihre Reichweite von der Schwenkachse, wird in jedem Schritt exakt aus den vier Winkeln berechnet. Ordnen Sie jedem Befehl eine Joystick-Achse zu (Einstellungen › Controller, oder „Zuordnen…“ in den Live-Steuerungen während einer Online-Simulation) und graben Sie. Mit dem Add-on Pose Visualizer (1.0.7 oder neuer) drücken Sie während der Simulation auf Pose in der linken Leiste, um die Maschine beim Fahren in 3D zu sehen.

## Modellstruktur

- **Cab:** der Schwenkwinkel und seine Geschwindigkeit, folgt dem *Swing command*
- **Boom:** der Winkel des Auslegers über der Waagerechten und seine Geschwindigkeit, folgt dem *Boom command*
- **Stick:** der Gelenkwinkel des Stiels (relativ zum Ausleger) und seine Geschwindigkeit, folgt dem *Stick command*, sowie sein absoluter Winkel
- **Bucket:** der Gelenkwinkel des Löffels (relativ zum Stiel) und seine Geschwindigkeit, folgt dem *Bucket command*, sowie sein absoluter Winkel
- **Stick on boom / Bucket on stick:** Beziehungen, die den absoluten Winkel jedes Teils setzen: den Winkel seines Gelenks plus den absoluten Winkel des Teils, an dem es hängt
- **Boom reach / Stick reach / Bucket reach:** Beziehungen, die Höhe und Reichweite der Löffelspitze setzen, jede mit dem Anteil ihres Teils
- **Bucket tip:** ihre Höhe (m, 0 ist der Boden) und ihre Reichweite (m)
- **Machine pose:** wo Oberwagen, Ausleger, Stiel und Löffel im Raum sind, je sechs Zustände (`boomX`, `boomY`, `boomZ`, `boomRoll`, `boomPitch`, `boomYaw` usw.), und für jedes Teil ein Quader in seiner wahren Größe, den das Add-on Pose Visualizer zeichnet
- **Cab pose / Boom pose / Stick pose / Bucket pose:** Beziehungen, die die Pose jedes Teils setzen: den Oberwagen vom Schwenken gedreht, den Ausleger an seinem Drehpunkt auf dem Oberwagen, den Stiel am fernen Ende des Auslegers, den Löffel an dem des Stiels

Die übliche Belegung für den Fahrer ist: linker Joystick links und rechts zum Schwenken, vor und zurück für den Stiel; rechter Joystick vor und zurück für den Ausleger, links und rechts für den Löffel.

## Gleichungen

Die Geschwindigkeit $\omega$ jedes Gelenks folgt seinem Befehl $u$ (von −1 bis 1) zu seiner Höchstgeschwindigkeit $\omega_{max}$ hin, mit der Verzögerung $\tau$ der Hydraulik von 0,3 s, und bewegt seinen Winkel $\theta$:

$$\dot{\omega} = \frac{\omega_{max}\,u - \omega}{\tau} \qquad \dot{\theta} = \omega$$

Die Höchstgeschwindigkeiten sind 0,5 rad/s für das Schwenken, 0,3 für den Ausleger, 0,4 für den Stiel und 0,6 für den Löffel. Der absolute Winkel jedes Teils wird gesetzt, nicht integriert:

$$\phi_{boom} = \theta_{boom} \qquad \phi_{stick} = \phi_{boom} + \theta_{stick} \qquad \phi_{bucket} = \phi_{stick} + \theta_{bucket}$$

Und Höhe $h$ und Reichweite $r$ der Spitze, mit dem Drehpunkt des Auslegers 1,8 m hoch und 0,8 m außen, einem Ausleger von 5,7 m, einem Stiel von 2,9 m und einem Löffel von 1,5 m, sind die Summe der Anteile der drei Teile, jeder von seiner eigenen Beziehung gesetzt:

$$h = 1.8 + 5.7\sin\phi_{boom} + 2.9\sin\phi_{stick} + 1.5\sin\phi_{bucket}$$

$$r = 0.8 + 5.7\cos\phi_{boom} + 2.9\cos\phi_{stick} + 1.5\cos\phi_{bucket}$$

In 3D (x und y der Boden, z nach oben) wird jedes Teil am fernen Ende des vorigen gehalten und vom Schwenkwinkel $s$ gedreht; sein Nickwinkel ist minus sein absoluter Winkel, da der Pose Visualizer einen Körper erst um seinen Gierwinkel, dann um seinen Nickwinkel dreht:

$$\mathbf{p}_{boom} = (0.8\cos s,\; 0.8\sin s,\; 1.8) \qquad \mathbf{p}_{stick} = \mathbf{p}_{boom} + 5.7\,(\cos\phi_{boom}\cos s,\; \cos\phi_{boom}\sin s,\; \sin\phi_{boom})$$

und der des Löffels ebenso aus dem des Stiels. Das ferne Ende des Löffels ist die Spitze.

## Erwartetes Verhalten

Stehen alle Befehle in der Mitte, bewegt sich nichts: Die Spitze wartet 0,93 m über dem Boden, 5,52 m weit draußen. Ganz nach unten gehalten, senkt sich der Ausleger mit 0,3 rad/s, erreicht die volle Geschwindigkeit in etwa einer Sekunde, und die Spitze berührt etwa eine Sekunde später den Boden, noch immer nach außen wandernd. Jedes Teil behält seinen Winkel relativ zu dem, an dem es hängt, sodass das Senken des Auslegers Stiel und Löffel mit nach unten nimmt.

## Vereinfachungen

Die Gelenke haben keine Endanschläge; eine Funktion, die lange genug ausgelenkt bleibt, dreht also über den Punkt hinaus, an dem die Zylinder einer echten Maschine anhalten würden, und der Boden drückt nicht zurück: Eine Spitze unter 0 m hat sich hineingegraben. Die Geschwindigkeit jeder Funktion hängt nur von ihrem eigenen Befehl ab, als hätte die Pumpe Förderstrom für alle vier zugleich übrig; eine echte Maschine wird langsamer, wenn sich mehrere Funktionen ihre Pumpe teilen. Das Schwenken dreht den ganzen Arm, aber Höhe und Reichweite hängen nicht davon ab. Die Quader der 3D-Ansicht zeigen nur, wo jedes Teil ist: Sie kollidieren weder miteinander noch mit dem Boden.
