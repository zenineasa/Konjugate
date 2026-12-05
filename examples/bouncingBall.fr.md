<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Bouncing Ball

## Vue d’ensemble

Une balle lâchée d’1 m rebondit à 0,8 fois sa vitesse chaque fois qu’elle atteint le sol. Le rebond est une réinitialisation : à l’instant où la hauteur de la balle passe sous 0, sa vitesse reçoit une nouvelle valeur, −e fois ce qu’elle était. Rien d’autre ne saute dans le modèle, et aucun sol raide n’est nécessaire : le coefficient de restitution e est un nombre que vous indiquez, ajustez et pilotez en direct.

## Structure du modèle

- **Ball :** un nœud avec deux taux de variation, sa hauteur (partant de 1 m) et sa vitesse (partant du repos)
- **Ses termes propres :** la hauteur change à la vitesse ; la gravité agit sur la vitesse tant que la balle est au-dessus du sol ou monte, et rien n’agit tant qu’elle repose
- **Une réinitialisation de Velocity :** quand Height passe sous 0, Velocity devient −e fois ce qu’il était, ou 0 dès que c’est plus lent que la vitesse de repos
- **Configuration de simulation :** cinq secondes avec Runge–Kutta 4, qui localise chaque rebond à son instant exact

## Équations

### Entre les rebonds

La balle tombe librement, et la gravité cesse dès qu’elle repose sur le sol :

$$\frac{dh}{dt} = v \qquad \frac{dv}{dt} = \begin{cases} -g & h > 0 \lor v > 0 \\ 0 & \text{otherwise} \end{cases}$$

### Au rebond

La réinitialisation s’écrit sous l’équation de Velocity, dans la notation que Konjugate utilise pour une mise à jour : $v^{+}$ est la vitesse juste après l’instant, et le membre de droite lit les valeurs juste avant :

$$\text{when } h < 0: \quad v^{+} = \begin{cases} -e\,v & -e\,v > v_{\text{rest}} \\ 0 & \text{otherwise} \end{cases}$$

Dans l’onglet Équations du nœud, c’est la ligne marquée ↯ sous Velocity, avec la ligne en mots en dessous : « quand Height passe sous 0, Velocity devient −e·Velocity si −e·Velocity > restSpeed, sinon 0 ». **+ Ajouter une réinitialisation** sous un état en ajoute une autre ; sa condition part de celle de la première réinitialisation du nœud, si bien qu’une condition ne se saisit qu’une fois.

**États** :

- $h$ (`height`) — la hauteur de la balle au-dessus du sol, en m
- $v$ (`velocity`) — sa vitesse, positive vers le haut, en m/s, fixée par la réinitialisation à chaque rebond

**Paramètres** :

- $g$ (`gravity`), 9,81 m/s² — le terme propre de Velocity
- $e$ (`restitution`), 0,8, en direct — la réinitialisation : faites glisser son curseur pendant que le modèle tourne, et le rebond suivant prend la nouvelle valeur
- $v_{\text{rest}}$ (`restSpeed`), 0,1 m/s — la réinitialisation : un rebond plus lent que cela se termine par la balle au repos

## Comportement attendu

La balle atteint le sol à $t_1 = \sqrt{2h_0/g} = 0{,}4515$ s à 4,43 m/s et repart à 3,54 m/s ; chaque vol suivant dure $e$ fois le précédent, et chaque sommet vaut $e^2$ fois le précédent, 0,64 m après le premier rebond. Avec Runge–Kutta 4, chaque rebond est localisé à son instant exact, à environ $10^{-14}$ s près. Après 17 rebonds, le suivant serait plus lent que la vitesse de repos : à 3,962 s la vitesse passe à 0 et la balle repose sur le sol jusqu’à la fin de la simulation. Son graphique trace chaque rebond comme un saut vertical de la vitesse à son instant, avec un léger trait sur l’axe du temps.

L’instant est localisé là où la condition est déjà vraie : à chaque rebond, la balle est donc un arrondi sous le sol, environ $10^{-12}$ m ou moins, et elle y repose ; aucun graphique ne le montre. Si vous voulez qu’elle repose exactement à 0, ajoutez sous Height une seconde réinitialisation avec la même condition : quand $h < 0$ : $h^{+} = 0$.

Avec Euler, nœud par nœud, la méthode par laquelle commence la boîte de dialogue Exécuter, une réinitialisation est appliquée à la fin du sous-pas où sa condition est devenue vraie, avec jusqu’à un sous-pas de retard. Le résumé de la simulation le dit, et la boîte de dialogue Exécuter propose **Utiliser Runge–Kutta 4** en un clic.

## Sans vitesse de repos

Avec la réinitialisation écrite simplement, $v^{+} = -e\,v$, et la gravité toujours active, le modèle demande une infinité de rebonds avant $t_\infty = t_1\,(1+e)/(1-e) = 4{,}0637$ s. La simulation rebondit correctement jusqu’à ce que les rebonds s’accumulent, puis s’arrête et le dit : combien de rebonds, le rapport entre eux, l’instant où ils s’accumulent, et comment donner à la balle un moyen de s’arrêter, comme le fait cet exemple.

## Simplifications

La balle est un point qui se déplace sur une dimension, le sol est rigide, et chaque rebond est instantané et fait perdre une fraction fixe de la vitesse, quelle que soit cette vitesse.
