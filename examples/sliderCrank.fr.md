<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Vue d’ensemble

Un système bielle-manivelle entraîné par un couple, avec toutes les tiges rigides et tous leurs efforts déterminés. Le maneton et le coulisseau sont des points matériels écrits en $x$ et $y$ ; la manivelle et la bielle sont des relations qui ne font que maintenir leur longueur (le modèle de composant **Rigid rod**), et la glissière du coulisseau le maintient sur l’axe $x$. L’effort de la manivelle, l’effort de la bielle et l’effort normal de la glissière sont des états déterminés, renvoyés aux masses comme des relations ordinaires. Contrairement au quadrilatère rigide, dont le point de liaison n’a pas de masse et se place là où les tiges se rejoignent, les masses se déplacent ici sous l’effet des efforts, les longueurs sont donc des conditions sur des positions qui varient par leurs taux de variation : Konjugate les dérive deux fois pour atteindre les efforts (indice 3) et ramène les masses sur les contraintes après chaque pas accepté.

## Structure du modèle

- **Ground pivot A :** le pivot fixe de la manivelle à l’origine ; sa position ne bouge jamais.
- **Crank pin B :** 0,5 kg, partant du haut de la manivelle, au repos ; la **Crank force** (N) de la manivelle est déterminée.
- **Slider C :** 1 kg sur sa glissière, freiné par un amortisseur de 5 N s/m ; la **Rod force** de la bielle et la **Normal force** (N) de la glissière sont déterminées. Son $x$ part d’environ : la simulation le place là où la bielle rencontre la glissière.
- **Crank :** une tige rigide de 0,1 m de A à B. **Connecting rod :** une tige rigide de 0,3 m de B à C.
- **Crank force, Drive torque, Rod force on B, Rod force on C :** chacun en $x$ et en $y$. Le couple moteur de 1 N m agit sur le maneton sous forme de $\tau/r$ perpendiculairement à la manivelle, et c’est une commande en direct.

La configuration de simulation est Adaptatif avec une tolérance relative de $10^{-9}$, 5 s. La liste **Conditions** montre trois équations réduites à l’indice 3.

## Équations

### Les masses

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

L’effort de chaque tige agit le long de la tige : sa tension déterminée multipliée par le vecteur unitaire entre ses extrémités.

### Les conditions

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Comportement attendu

La manivelle accélère sous le couple tandis que le coulisseau amorti la freine, et la vitesse se stabilise vers le point où l’amortisseur absorbe toute la puissance fournie. Après 5 s, la manivelle tourne à environ 39,5 rad/s (377 tr/min), après avoir fait environ 32 tours. Les tiges maintiennent leur longueur à environ $5\times10^{-12}$ m près et le coulisseau reste sur sa glissière à $10^{-14}$ m près. Comparé au même mécanisme écrit avec le seul angle de la manivelle (une équation du mouvement), l’angle de la manivelle est à environ $10^{-7}$ rad et le coulisseau à environ $6\times10^{-9}$ m sur toute la simulation, et l’effort déterminé de la bielle, qui atteint environ 507 N, à environ $10^{-4}$ N de ce que ce mouvement exige.

## Simplifications

Les tiges sont sans masse, les articulations sans frottement et la glissière lisse ; le maneton et le coulisseau sont des points matériels. Le mécanisme se déplace dans le plan. La manivelle n’est jamais dans une position où la bielle et la manivelle s’alignent avec la glissière de sorte que la position du coulisseau serait indéterminée ; avec une bielle trois fois plus longue que la manivelle, cela ne peut jamais arriver. La mise en rotation de la manivelle à partir du repos est une croissance voulue par le modèle, que la validation signale comme telle.
