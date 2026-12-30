<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Überblick

Die inkompressible Version von Pump Suction Hydraulics, neben der kompressiblen. Derselbe Tank, dieselben Rohre, Formstücke, derselbe pulsierende Plunger und dieselben NPSH-Anzeigen, aber ohne die künstliche Kompressibilität und ohne die zusätzliche lineare Dämpfung, die die kompressible Version brauchte, um unter dem expliziten Euler-Verfahren stabil zu bleiben. Der Druck an jedem Verzweigungspunkt und der Saugdruck der Pumpe werden zu jedem Zeitpunkt so bestimmt, dass der Zufluss dem Abfluss gleicht: Das Wasser speichert an den Verzweigungspunkten nichts, und die drei Rohrdurchflüsse sind ein einziger Durchfluss, der Bedarf des Plungers. Die Kontinuität liest nur die Durchflüsse, die sich über ihre Änderungsraten ändern, daher leitet Konjugate sie einmal ab, um die Drücke zu erreichen (Index 2).

## Modellstruktur

- **Tank:** der Druck an der Flüssigkeitsoberfläche, eine nahezu feste Randbedingung wie in der kompressiblen Version.
- **Suction Line 1 / 2 / 3:** jede eine `flowRate`, beschleunigt durch die Druckdifferenz über ihr abzüglich ihrer Darcy-Weisbach-Reibung, wie in der kompressiblen Version, aber ohne deren zusätzliche Dämpfung.
- **Suction Manifold Junction / Branch Junction:** jede ein `pressure`, ein algebraischer Zustand: 0 = Zufluss minus Abfluss.
- **Pump:** ihr saugseitiger `pressure`, ein algebraischer Zustand, der bewirkt, dass Suction Line 3 genau den Bedarf des Plungers liefert, plus die Anzeigen `npshHead`, `pressureAveraged` und `npshDesign` wie in der kompressiblen Version. Der Bedarf, ein einweggleichgerichteter Sinus mit der Wellenfrequenz, über die erste Sekunde hochgefahren, ist hier eine Gleichung statt eines Programms.

Die Simulationseinstellung ist Adaptiv mit einer relativen Toleranz von $10^{-9}$, 20 s, ohne Teilschritte.

## Gleichungen

### Trägheit des Fluids (je Saugleitung)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Kontinuität (je Verzweigungspunkt und an der Pumpe)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Einmal abgeleitet besagt die Kontinuität, dass die Änderungsraten der Durchflüsse gleich sind, was zusammen mit den Trägheitsgleichungen jeden Druck zu jedem Zeitpunkt liefert. Die Knicke des Bedarfs, wo der Sinus aussetzt und wo die Rampe endet, werden als Ereignisse lokalisiert.

## Erwartetes Verhalten

Der Durchfluss folgt dem Bedarf von Beginn an: Die drei Durchflüsse stimmen auf etwa $10^{-12}$ des Spitzendurchflusses überein und folgen dem Bedarf auf etwa $10^{-11}$ davon. Jeder Durchfluss, Druck und Anzeigewert liegt innerhalb von etwa $10^{-9}$ (relativ zu seinem Wertebereich) bei einer unabhängigen Lösung mit SciPy Radau, und die Benchmark-Suite vergleicht ihn außerdem mit OpenModelica. Über das eingeschwungene Fenster (16–20 s):

| Größe | Bereich | Mittelwert |
| --- | ---: | ---: |
| `npshHead` (m) | 4,10 – 6,60 | 5,35 |
| `npshDesign` (m, mit 1 m Sicherheitsreserve) | 3,32 – 5,10 | 4,34 |
| Pump `pressure` (kPa) | 77,6 – 128,6 | 102,0 |

Die Reserve ist etwa 1,6 m höher als die 3,76 m der kompressiblen Version: Deren zusätzliche Dämpfung, um des expliziten Euler-Verfahrens willen bemessen, kostet Druckhöhe, die die echte Reibung nicht kostet. Die Pulsation ist hier größer, weil an den Verzweigungspunkten nichts die Pulse des Plungers abschwächt.

## Vereinfachungen

Das Wasser ist inkompressibel und die Rohre sind starr, eine Druckwelle durchquert die Leitung also augenblicklich; die Drücke der kompressiblen Version hinken dort nach, wo diese es nicht tun. Wie in der kompressiblen Version ist nur ein repräsentativer Zweig modelliert, und die Rohrreibungszahl ist die explizite Colebrook-Näherung.
