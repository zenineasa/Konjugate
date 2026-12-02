<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spring–Mass–Damper

## Vue d’ensemble

Une masse écartée de 0,1 m de l’équilibre est fixée à un support fixe par des relations ressort et amortisseur en parallèle — l’oscillateur mécanique type, et le seul exemple de cette série où un terme source et des relations coopèrent sur le même nœud : la cinématique propre de la masse n’a besoin de rien venant de l’extérieur, mais les deux forces qui agissent sur elle, si.

## Structure du modèle

- **Suspended mass :** le déplacement et la vitesse, au départ écartée de 0,1 m et au repos
- **Fixed support :** une frontière à déplacement nul et vitesse nulle
- **Spring force :** la force de rappel, à partir du déplacement propre (fixe) du support
- **Damper force :** la force dissipative visqueuse, à partir de la vitesse propre (fixe) du support
- **Kinematic source term :** le taux de variation du déplacement propre de la masse, calculé à partir de sa propre vitesse

## Équations

### Les équations de bilan

La deuxième loi de Newton pour la masse — les forces du ressort et de l’amortisseur, rapportées au support fixe, l’accélèrent — avec la relation cinématique ordinaire entre vitesse et déplacement :

$$\dot{x}=v \qquad m\dot{v} = k(x_s-x) + c(v_s-v)$$

### En contributions de relations et termes sources

Le taux de variation du déplacement ne dépend que de la vitesse, un état déjà présent sur le même nœud : c’est donc un terme source. Les deux forces ont aussi besoin du déplacement ou de la vitesse propre du support : chacune doit donc être une relation :

$$\dot{x} = v \quad\text{— \textbf{Kinematic source term}, Suspended mass's own velocity}$$

$$\dot{v} = \frac{k(x_s-x)}{m} \quad\text{— \textbf{Spring force}, Fixed support → Suspended mass}$$

$$\dot{v} = \frac{c(v_s-v)}{m} \quad\text{— \textbf{Damper force}, Fixed support → Suspended mass}$$

La vitesse de Suspended mass reçoit deux contributions distinctes (Spring force et Damper force) qui s’additionnent, la même règle d’addition sur laquelle repose chaque autre exemple de cette série — le déplacement, lui, n’est écrit que par le terme source, il n’y a donc rien à additionner.

**États** :

- $x$ (`displacement`, lu directement — un terme source n’a pas de préfixe source/target, car il ne lit jamais que son propre nœud) — le déplacement propre de Suspended mass, écrit par Kinematic source term
- $v$ (`velocity`, lu directement par le terme source ; `targetVelocity` dans les deux relations) — la vitesse propre de Suspended mass, écrite par Spring force et Damper force
- $x_s$ (`sourceDisplacement`) — le déplacement propre (fixe) de Fixed support, lu par Spring force
- $v_s$ (`sourceVelocity`) — la vitesse propre (fixe) de Fixed support, lue par Damper force

**Paramètres** :

- $k$ (`stiffness`), $m$ (`mass`) — Spring force
- $c$ (`dampingCoefficient`), $m$ (une instance distincte de `mass`, numériquement égale ici, mais rien ne les garde synchronisées automatiquement) — Damper force

## Comportement attendu

La masse oscille autour du support fixe tandis que l’amortisseur dissipe l’énergie mécanique — l’énergie cinétique plus l’énergie potentielle du ressort décroît strictement au cours de la simulation. Quatre sous-pas locaux sont utilisés par pas global. Le déplacement décroît depuis ses 0,1 m initiaux, en passant par -0,034 m à 5 s, jusqu’à 0,008 m à 10 s dans la simulation de référence — il oscille encore et se réduit vers zéro.

## Simplifications

Le ressort est linéaire, l’amortissement est visqueux, et le mouvement est limité à une dimension.
