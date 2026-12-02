<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Excavator

## Vue d’ensemble

Les quatre fonctions d’une petite pelleteuse, faites pour être pilotées à la main avec deux joysticks, comme le fait un conducteur : l’orientation de la cabine, la flèche, le balancier et le godet. Chacune est une articulation dont la vitesse suit une commande en direct de −1 à 1 à travers le retard de son hydraulique : un joystick maintenu incliné déplace son articulation régulièrement, et un joystick relâché l’arrête. La position de la pointe du godet, sa hauteur au-dessus du sol et sa portée depuis l’axe d’orientation, est calculée exactement à chaque pas à partir des quatre angles. Affectez un axe de joystick à chaque commande (Réglages › Manettes, ou Affecter… dans les commandes en direct pendant une simulation en ligne) et creusez. Avec le module complémentaire Pose Visualizer (1.0.7 ou plus récent), appuyez sur Pose dans la barre latérale gauche pendant la simulation pour voir la machine en 3D pendant que vous la pilotez.

## Structure du modèle

- **Cab :** l’angle d’orientation et sa vitesse, qui suit la *Swing command*
- **Boom :** l’angle de la flèche au-dessus de l’horizontale et sa vitesse, qui suit la *Boom command*
- **Stick :** l’angle d’articulation du balancier (par rapport à la flèche) et sa vitesse, qui suit la *Stick command*, ainsi que son angle absolu
- **Bucket :** l’angle d’articulation du godet (par rapport au balancier) et sa vitesse, qui suit la *Bucket command*, ainsi que son angle absolu
- **Stick on boom / Bucket on stick :** des relations qui fixent l’angle absolu de chaque partie, l’angle de son articulation plus l’angle absolu de la partie à laquelle elle est suspendue
- **Boom reach / Stick reach / Bucket reach :** des relations qui fixent la hauteur et la portée de la pointe du godet, chacune ajoutant la part de sa partie
- **Bucket tip :** sa hauteur (m, 0 est le sol) et sa portée (m)
- **Machine pose :** où se trouvent la cabine, la flèche, le balancier et le godet dans l’espace, six états chacun (`boomX`, `boomY`, `boomZ`, `boomRoll`, `boomPitch`, `boomYaw`, etc.), et une boîte pour chacun à sa taille réelle, que le module complémentaire Pose Visualizer dessine
- **Cab pose / Boom pose / Stick pose / Bucket pose :** des relations qui fixent la pose de chaque partie : la cabine tournée par l’orientation, la flèche posée sur la cabine à son pivot, le balancier au bout de la flèche, le godet au bout du balancier

La disposition habituelle des commandes est : joystick gauche, gauche et droite pour l’orientation, avant et arrière pour le balancier ; joystick droit, avant et arrière pour la flèche, gauche et droite pour le godet.

## Équations

La vitesse $\omega$ de chaque articulation suit sa commande $u$ (de −1 à 1) vers sa vitesse maximale $\omega_{max}$, avec le retard $\tau$ de l’hydraulique de 0,3 s, et fait varier son angle $\theta$ :

$$\dot{\omega} = \frac{\omega_{max}\,u - \omega}{\tau} \qquad \dot{\theta} = \omega$$

Les vitesses maximales sont 0,5 rad/s pour l’orientation, 0,3 pour la flèche, 0,4 pour le balancier et 0,6 pour le godet. L’angle absolu de chaque partie est fixé, pas intégré :

$$\phi_{boom} = \theta_{boom} \qquad \phi_{stick} = \phi_{boom} + \theta_{stick} \qquad \phi_{bucket} = \phi_{stick} + \theta_{bucket}$$

Et la hauteur $h$ et la portée $r$ de la pointe, avec le pivot de la flèche à 1,8 m de haut et 0,8 m vers l’avant, une flèche de 5,7 m, un balancier de 2,9 m et un godet de 1,5 m, sont la somme des parts des trois parties, chacune fixée par sa propre relation :

$$h = 1.8 + 5.7\sin\phi_{boom} + 2.9\sin\phi_{stick} + 1.5\sin\phi_{bucket}$$

$$r = 0.8 + 5.7\cos\phi_{boom} + 2.9\cos\phi_{stick} + 1.5\cos\phi_{bucket}$$

En 3D (x et y au sol, z vers le haut), chaque partie est tenue au bout de la précédente et tournée par l’orientation $s$ ; son tangage est l’opposé de son angle absolu, car Pose Visualizer tourne un corps selon son lacet, puis selon son tangage :

$$\mathbf{p}_{boom} = (0.8\cos s,\; 0.8\sin s,\; 1.8) \qquad \mathbf{p}_{stick} = \mathbf{p}_{boom} + 5.7\,(\cos\phi_{boom}\cos s,\; \cos\phi_{boom}\sin s,\; \sin\phi_{boom})$$

et de même pour le godet à partir du balancier. Le bout du godet est la pointe.

## Comportement attendu

Avec toutes les commandes au centre, rien ne bouge : la pointe attend à 0,93 m au-dessus du sol, à 5,52 m vers l’avant. Commande maintenue à fond vers le bas, la flèche descend à 0,3 rad/s, atteint sa pleine vitesse en une seconde environ, et la pointe touche le sol environ une seconde plus tard, en continuant d’avancer. Chaque partie garde son angle par rapport à celle à laquelle elle est suspendue : abaisser la flèche entraîne donc le balancier et le godet avec elle.

## Simplifications

Les articulations n’ont pas de butées : une fonction maintenue assez longtemps tourne au-delà de l’endroit où les vérins d’une vraie machine l’arrêteraient, et le sol ne résiste pas : une pointe sous 0 m s’y est enfoncée. La vitesse de chaque fonction ne dépend que de sa propre commande, comme si la pompe avait assez de débit pour les quatre à la fois ; une vraie machine ralentit quand plusieurs fonctions partagent sa pompe. L’orientation fait tourner tout le bras, mais la hauteur et la portée n’en dépendent pas. Les boîtes que dessine la vue 3D servent seulement à montrer où se trouve chaque partie : elles n’entrent pas en collision entre elles ni avec le sol.
