<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two Link Arm

## Vue d’ensemble

Deux articulations actionnées indépendamment, chacune un moteur qui entraîne son propre segment en rotation, construites en appliquant deux fois les mêmes gabarits Motor/Rotational link/Armature dynamics/Rotational drive. Le propos n’est pas une physique nouvelle — c’est de prouver que ces gabarits se combinent : exactement le même motif de quatre gabarits qui construit une articulation en construit une deuxième tout aussi facilement, sans rien écrire de plus que le choix des valeurs.

## Structure du modèle

- **Joint 1 supply → Joint 1 motor → Joint 1 link :** une alimentation de 24 V qui entraîne la première articulation
- **Joint 2 supply → Joint 2 motor → Joint 2 link :** une alimentation de 12 V qui entraîne la seconde, à la moitié de la tension, si bien que les deux articulations tournent visiblement à des vitesses différentes
- Contrairement à Single Joint Actuator, chaque segment est ici un **Rotational link** (son propre angle et sa propre vitesse angulaire, avec le terme source auto-référencé qui intègre l’un à partir de l’autre), et non un Torque load fixe — car le but est de suivre l’angle en mouvement propre de chaque articulation, pas de lutter contre une perturbation connue. C’est à cela que sert **Rotational drive** : relier un moteur directement à l’inertie d’un segment, au lieu de **Shaft dynamics**, qu’utilise à la place l’exemple Single Joint Actuator.

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff pour le circuit d’induit :

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La deuxième loi de Newton pour le segment, entraîné directement sans terme distinct de frottement ou de charge :

$$J\dot{\omega}_{link} = k_t i$$

La relation cinématique propre du segment — l’angle est l’intégrale de sa propre vitesse angulaire :

$$\dot{\theta} = \omega_{link}$$

### En contributions de relations et termes sources

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**États** :

- $V$ (`sourceVoltage`) — la tension propre de Joint supply, lue par Armature dynamics
- $i$ (`targetCurrent` dans Armature dynamics, `sourceCurrent` dans Rotational drive) — le courant propre de Motor, lu par les *deux* relations sous des noms associés différents, puisque Motor est la cible de l’une et la source de l’autre
- $\omega_{motor}$ (`targetAngularVelocity`) — la vitesse angulaire propre de Motor, lue par Armature dynamics pour la force contre-électromotrice — mais, comme l’explique le Comportement attendu ci-dessous, rien dans ce modèle ne l’écrit jamais
- $\omega_{link}$ — la vitesse angulaire propre de Joint link : la sortie de Rotational drive, lue directement (sans préfixe de rôle, puisque c’est un terme source) par le terme source cinématique propre du segment

**Paramètres** :

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive

## Comportement attendu

Le courant monte vite et se stabilise à $V/R$ — 12 A pour Joint 1, 6 A pour Joint 2 — au lieu d’une valeur limitée par la force contre-électromotrice. C’est parce que Rotational drive écrit la vitesse angulaire sur le *segment*, et non sur l’état `angularVelocity` propre du moteur : le terme de force contre-électromotrice d’Armature dynamics (qui lit la vitesse angulaire propre du moteur) ne voit donc jamais aucun mouvement, et reste exactement à zéro pendant toute la simulation. Le courant étant stabilisé et rien ne s’y opposant, le segment ne converge pas non plus vers une vitesse angulaire stationnaire — il subit indéfiniment une accélération angulaire constante ($k_t i/J$ : 120 rad/s² pour Joint 1, 60 rad/s² pour Joint 2), si bien que son angle croît sans limite. Les deux effets ont la même cause : Rotational drive est volontairement une relation moteur → segment sans chemin de retour vers l’état de vitesse propre du moteur.

## Simplifications

Les deux articulations sont entièrement découplées — ce modèle représente deux actionneurs indépendants, pas la dynamique couplée d’un vrai bras à deux segments, où l’inertie et l’orientation propres du second segment chargeraient le moteur de la première articulation. Construire ce couplage demanderait une véritable dynamique multicorps (termes d’inertie partagés, charge dépendant de la gravité), au-delà de ce qu’une paire de gabarits peut exprimer ; regrouper les trois nœuds de chaque articulation dans un sous-système est un bon moyen de garder les deux visuellement organisées si vous développez ce modèle.

La séparation des états du moteur et du segment décrite plus haut est elle-même une simplification qui mérite d’être nommée : une vraie articulation à entraînement direct a une seule masse physique en rotation, mais ce modèle garde l’`angularVelocity` propre du moteur et l’`angularVelocity` du segment comme deux états distincts, sans équation qui les relie. Ce n’est pas gênant ici, puisque rien dans cet exemple n’a besoin de la vitesse propre du moteur — mais c’est exactement le genre de lacune que Position Controlled Joint a dû combler (avec un terme explicite de retour en vitesse) dès qu’une boucle fermée a rendu ce couplage manquant important pour la stabilité, et pas seulement pour la précision.
