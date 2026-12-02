<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Single Joint Actuator

## Vue d’ensemble

Un moteur à courant continu qui entraîne une seule articulation rotoïde contre une charge extérieure fixe — la brique électromécanique de base à partir de laquelle chaque autre exemple de robotique de cette série est assemblé. Il est entièrement construit à partir de trois gabarits de la bibliothèque de composants (Voltage source, Motor, Torque load) reliés par deux autres (Armature dynamics, Shaft dynamics) : c’est donc aussi la démonstration la plus simple possible de la bibliothèque, puisque rien n’y a été écrit à la main en dehors du choix des valeurs.

## Structure du modèle

- **DC supply :** une source de tension fixe de 24 V
- **Motor :** les états courant d’induit et vitesse angulaire, au départ au repos
- **Load torque :** un couple résistant extérieur fixe de 0,1 N·m (frottement des paliers, une charge tenue, la gravité sur un bras — selon l’application)
- **Armature dynamics :** la relation électrique, de l’alimentation vers le moteur
- **Shaft dynamics :** la relation mécanique, de la charge vers le rotor propre du moteur

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff pour le circuit d’induit — la tension d’alimentation se répartit entre la chute résistive, la force contre-électromotrice et l’inductance :

$$V = L\dot{i} + Ri + k_e\omega$$

La deuxième loi de Newton pour le rotor — le couple net (couple moteur moins frottement visqueux moins la charge) accélère son inertie :

$$J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

### En contributions de relations et termes sources

Résoudre chacune pour sa propre dérivée donne exactement les deux relations qu’utilise ce modèle — une relation par équation, car chacune a besoin d’un état de l’*autre* nœud (la tension, ou le couple de charge) en plus de ceux du moteur. Aucune n’est un terme source : un terme source ne peut référencer que des états déjà présents sur son propre nœud, et ces deux-là en ont besoin d’un qui se trouve ailleurs.

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

**États** — lus sur un nœud relié, associés automatiquement par leur nom (`sourceX`/`targetX`) :

- $V$ (`sourceVoltage`) — la tension propre de DC supply, lue par Armature dynamics
- $i$ (`targetCurrent`) — le courant propre de Motor, lu par les deux relations
- $\omega$ (`targetAngularVelocity`) — la vitesse angulaire propre de Motor, lue par les deux relations
- $\tau_{load}$ (`sourceTorque`) — l’état propre de Load torque, lu par Shaft dynamics

**Paramètres** — des constantes définies directement sur la relation, lues sur aucun nœud :

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics

## Comportement attendu

Le courant monte vite vers sa limite électrique stationnaire tandis que la vitesse angulaire augmente plus lentement contre l’inertie propre du rotor, et se stabilise une fois que le couple moteur équilibre exactement le frottement visqueux plus le couple de charge. Les deux états sont couplés dans les deux sens — la force contre-électromotrice (le terme $k_e\omega$) agit en retour sur l’équation du courant, si bien que la vitesse propre du moteur limite le courant qu’il absorbe en prenant de la vitesse.

## Simplifications

Le couple de charge est fixe au lieu de dépendre du mouvement propre de l’articulation (pas de dépendance en $\sin(\theta)$ comme pour la gravité), il n’y a pas de rapport de réduction entre moteur et articulation, et les constantes de temps électrique et mécanique du moteur sont des valeurs simplifiées, typiques des manuels, et non les chiffres de la fiche technique d’un moteur réel précis.
