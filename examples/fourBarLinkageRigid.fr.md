<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Vue d’ensemble

La version rigide de Four Bar Linkage, à côté de sa version à ressorts. La même géométrie manivelle-balancier, la même manivelle à vitesse réglable en direct, mais les deux tiges sont exactes : le point C entre bielle et balancier est placé à chaque instant là où les longueurs des deux tiges sont respectées, au lieu d’y être tiré par des ressorts-amortisseurs raides. La position de C est formée de deux états algébriques (notés **0 =** dans sa carte), et chaque tige est une relation dont la part est l’erreur de longueur de la tige, que Konjugate annule par la méthode de Newton à chaque pas. Ouvrez les deux et comparez les tiges : celles de la version à ressorts s’écartent de quelques pour cent ; celles-ci tiennent à la tolérance de la résolution.

## Structure du modèle

- **Ground pivot A, Ground pivot D :** fixes, comme dans la version à ressorts.
- **Crank pin B :** entraîné par **Crank drive X/Y** autour de A à la vitesse angulaire réglable en direct (2 rad/s par défaut), comme dans la version à ressorts.
- **Coupler-rocker pin C :** ses $x$ et $y$ sont des états algébriques, sans parts propres ; ses états de vitesse restent sur la carte mais ne sont pas utilisés.
- **Coupler rod :** de B à C, vers le $x$ de C : l’erreur $(x_C-x_B)^2+(y_C-y_B)^2-L_c^2$ avec $L_c$ = 3 m.
- **Rocker rod :** de D à C, vers le $y$ de C : l’erreur $(x_C-x_D)^2+(y_C-y_D)^2-L_r^2$ avec $L_r$ = 2,5 m.

Les deux tiges forment ensemble un bloc à deux inconnues, résolu à chaque évaluation. La configuration de simulation est celle de la version à ressorts (Euler explicite, 0,002 s), la comparaison se fait donc à conditions égales.

## Équations

### Les équations régissantes

Une tige rigide maintient deux points à une distance fixe, ce qui est la contrainte que la version à ressorts ne fait qu’approcher :

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Élevée au carré, pour n’avoir besoin d’aucune racine carrée :

$$0 = (x_C-x_B)^2+(y_C-y_B)^2-L_c^2, \qquad 0 = (x_C-x_D)^2+(y_C-y_D)^2-L_r^2$$

### En contributions de relations et termes sources

Chaque relation de tige apporte son erreur comme part de l’une des coordonnées de C : celle de Coupler rod à $x_C$, celle de Rocker rod à $y_C$. Peu importe pour la résolution quelle coordonnée reçoit quelle équation, puisque la méthode de Newton détermine les deux ensemble. La manivelle est comme dans la version à ressorts :

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Comportement attendu

Le maneton B décrit son cercle autour de A, et C suit la courbe de bielle classique, en oscillant d’avant en arrière, comme dans la version à ressorts. Sur une simulation de 5 s, la bielle reste à environ $3\times10^{-10}$ et le balancier à environ $1.4\times10^{-10}$ de leurs longueurs (en relatif), et C est à environ $10^{-9}$ m de l’intersection des cercles centrés en B et D, sur la branche supérieure où il démarre. Dans la version à ressorts, avec la même configuration de simulation, la bielle s’écarte jusqu’à 2,66 % et le balancier jusqu’à 2,40 %. La version rigide n’a pas de ressorts raides, elle n’a donc pas non plus de limite de pas due à eux.

## Simplifications

Le mécanisme se déplace dans le plan ; $z$ et les états d’orientation sont conservés mais non utilisés, comme dans la version à ressorts. C n’a pas de masse dans la version rigide : il est là où les tiges le placent, le modèle est donc cinématique, sans efforts dans les tiges. La méthode de Newton suit la branche sur laquelle C démarre ; un mécanisme entraîné à travers une position où les tiges s’alignent n’y aurait pas de solution unique, et celui-ci ne l’atteint jamais. La légère dérive vers l’extérieur de la manivelle avec Euler explicite, signalée dans la version à ressorts, est présente ici aussi, mais les tiges elles-mêmes restent exactes.
