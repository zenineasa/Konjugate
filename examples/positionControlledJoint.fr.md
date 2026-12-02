<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Position Controlled Joint

## Vue d’ensemble

Une articulation qui suit un angle de consigne en direct, réglable au curseur : un régulateur lit l’angle et la vitesse angulaire propres de l’articulation et pilote la tension d’alimentation de son moteur, en fermant la boucle entièrement à travers la chaîne d’actionnement électrique au lieu de commander l’articulation directement. Ouvrez l’éditeur de la relation Position control (ou regardez-la simplement tourner) et déplacez le curseur de consigne — l’articulation se stabilise visiblement là où vous la placez, en douceur et sans dépassement.

## Structure du modèle

- **Voltage source :** part de 0 V au lieu d’une alimentation fixe, puisque Position control la pilote directement
- **Motor** et **Joint link :** la même paire actionneur/segment que dans Two Link Arm, avec Rotational drive — avec un ajout : Joint link porte un terme source supplémentaire, propre à cet exemple, pour le frottement visqueux de l’articulation ($\dot{\omega}_{link} = -10\,\omega_{link}$), nécessaire pour la raison expliquée dans Comportement attendu
- **Position control :** lit l’angle *et* la vitesse angulaire propres du segment, compare l’angle à un paramètre en direct `setpointAngle` (au départ 1,2 rad), et transmet à la source de tension à la fois l’erreur accumulée et un terme d’amortissement

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff, la deuxième loi de Newton pour le segment (entraîné directement, comme dans Two Link Arm), et la relation cinématique propre du segment :

$$V = L\dot{i} + Ri + k_e\omega_{motor} \qquad J\dot{\omega}_{link} = k_t i \qquad \dot{\theta} = \omega_{link}$$

Une loi de commande intégrale, la façon habituelle d’écrire « accumuler l’erreur au cours du temps » :

$$V = k_i\int(\theta^{*}-\theta)\,dt$$

### En contributions de relations et termes sources

Dériver la loi de commande intégrale donne exactement la forme en taux de variation de Konjugate — chaque relation calcule une dérivée, et $\frac{d}{dt}\!\left[k_i\int e\,dt\right] = k_ie$ n’a besoin d’aucun mécanisme supplémentaire pour s’y prêter :

$$\dot{V}=k_i(\theta^{*}-\theta) \quad\text{— \textbf{Position control}, Joint link → Voltage source}$$

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Voltage source → Motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link}$$

$$\dot{\omega}_{link}\mathrel{{-}{=}}k_d\omega_{link} \quad\text{— a second self-referencing source term on Joint link (see Expected behaviour)}$$

L’équation de taux de variation de Position control porte en fait un second terme en plus de la loi intégrale pure ci-dessus — voir Comportement attendu pour savoir pourquoi :

$$\dot{V}=k_i(\theta^{*}-\theta)-k_d'\omega_{link}$$

**États** :

- $\theta$ (`sourceAngle`) et $\omega_{link}$ (`sourceAngularVelocity`) — les états propres de Joint link, tous deux lus par Position control
- $i$ (`sourceCurrent` dans Rotational drive ; `targetCurrent` dans Armature dynamics) — le courant propre de Motor
- $\omega_{motor}$ (`targetAngularVelocity`) — la vitesse angulaire propre de Motor, lue par Armature dynamics pour la force contre-électromotrice mais jamais entraînée dans ce modèle (la même lacune que décrit Two Link Arm)
- $V$ (`targetVoltage`) — l’état propre de Voltage source : la sortie de Position control, et l’entrée que lit Armature dynamics

**Paramètres** :

- $k_i$ (`gain`), $k_d'$ (`rateGain`), $\theta^{*}$ (`setpointAngle`, en direct) — Position control
- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $J$ (`momentOfInertia`) — Rotational drive
- $k_d$, le coefficient propre du terme source de frottement de l’articulation (10), est un simple nombre écrit dans son LaTeX et non un paramètre nommé — les termes sources ne peuvent associer que les états propres d’un nœud, sans mécanisme de paramètres à eux (contrairement aux relations)

## Comportement attendu

La loi intégrale pure seule est instable ici — pas seulement « il faut un gain plus grand ou plus petit », mais structurellement instable pour *tout* gain positif. Enchaîner la tension (un intégrateur de l’erreur d’angle), le courant (un retard du premier ordre amorti), la vitesse angulaire (un intégrateur pur du courant) et l’angle (un intégrateur pur de la vitesse angulaire) forme une boucle du quatrième ordre avec un seul terme amorti. Son polynôme caractéristique s’écrit $\lambda^4+\frac{R}{L}\lambda^3+\frac{k_ik_t}{JL}=0$ — les coefficients de $\lambda^2$ et $\lambda^1$ sont exactement nuls, ce qui viole d’emblée la condition nécessaire de stabilité de Routh-Hurwitz. Cela a été confirmé directement, pas seulement dérivé : l’angle de la boucle non corrigée atteint des centaines de radians en 20 secondes, et simuler le même modèle avec un pas 20 fois plus petit reproduit presque exactement la même divergence — la preuve qu’il s’agit d’une vraie instabilité en temps continu, pas d’un artefact numérique qu’un pas plus fin pourrait corriger.

Deux termes d’amortissement comblent le manque : le frottement de l’articulation (le terme source supplémentaire sur Joint link) et le retour en vitesse (le terme `rateGain` de Position control, qui lit la vitesse angulaire propre du segment). Aucun des deux ne suffit seul — la même analyse du polynôme caractéristique montre que le frottement seul laisse le coefficient de $\lambda^1$ à zéro, et le retour en vitesse seul laisse $\lambda^2$ à zéro — mais ensemble ils rendent tous les coefficients positifs, et les valeurs fournies ici (coefficient de frottement 10, gain de vitesse 10) sont largement dans la plage stable que prédit cette même analyse. Avec les deux en place, la tension monte en douceur depuis zéro, le courant et la vitesse angulaire suivent, et l’angle monte sans dépassement pour se stabiliser exactement sur la consigne (1,2 rad par défaut), la vitesse angulaire décroissant vers zéro en même temps. Déplacer le curseur de consigne pendant une simulation rouvre l’erreur, et l’articulation se stabilise en douceur sur la nouvelle cible.

## Simplifications

Le retour en vitesse est une technique réelle et courante (le même rôle que joue un terme dérivé dans un régulateur PID), mais il faut être honnête en le présentant dans une histoire par ailleurs « purement intégrale » : ce n’est plus un régulateur intégral pur, c’est un régulateur intégral plus vitesse, car la forme pure ne fonctionne tout simplement pas pour un système de cet ordre. La valeur du frottement de l’articulation et le gain de vitesse ont été réglés en vérifiant qu’ils tombent dans la plage stable dérivée analytiquement, pas d’après l’amortissement mesuré d’une articulation réelle — le frottement d’une vraie articulation de robot serait mesuré, pas supposé.
