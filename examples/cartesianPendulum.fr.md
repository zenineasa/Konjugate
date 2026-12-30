<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Cartesian Pendulum

## Vue d’ensemble

Un pendule écrit comme on dessine un mécanisme, et non comme un manuel le résout : la masse est un point matériel avec un $x$, un $y$ et deux vitesses, la tige est une condition vérifiée à chaque instant, $x^2+y^2=L^2$, et l’effort de la tige est un état déterminé. Aucun angle n’apparaît dans les équations de la masse. La condition ne lit que la position de la masse, qui varie par ses taux de variation, Konjugate la dérive donc jusqu’à atteindre l’effort de la tige (deux fois pour la vitesse le long de la tige, une fois de plus pour l’effort : indice 3), intègre le modèle réduit et ramène, après chaque pas accepté, la masse sur le cercle et sa vitesse sur la tangente. À côté, le même pendule écrit avec son angle montre où la masse devrait se trouver.

## Structure du modèle

- **Bob :** $x$ et $y$ (m), les vitesses $v_x$ et $v_y$ (m/s), et la **Tension** de la tige (N), un état déterminé. Ses parts propres sont la pesanteur et l’effort de la tige le long de la tige ; sa condition **rod** maintient la longueur de la tige. Le départ est un lâcher à 2 rad du point bas, au-dessus de l’horizontale, au repos. Les vitesses sont marquées **Part d’environ** : un départ dont la vitesse a une composante le long de la tige est déplacé de la plus petite distance sur la tangente au cercle, et le résumé de la simulation indique de combien.
- **Pendulum in its angle :** $\theta$ et $\omega$, le même pendule en une seule équation, $\ddot\theta = -\frac{g}{L}\sin\theta$, lâché au même angle.

La configuration de simulation est Adaptatif (Dormand–Prince 5(4)) avec une tolérance relative de $10^{-9}$, 10 s. La liste **Conditions** de la barre supérieure montre la tige réduite : une équation, indice 3.

## Équations

### La masse

$$\dot v_x = -\frac{T\,x}{m L}, \qquad \dot v_y = -g - \frac{T\,y}{m L}, \qquad \dot x = v_x, \qquad \dot y = v_y$$

### La tige, et ce qu’elle implique

$$x^2+y^2 = L^2 \quad\Rightarrow\quad x\,v_x + y\,v_y = 0 \quad\Rightarrow\quad v_x^2+v_y^2 + x\,\dot v_x + y\,\dot v_y = 0$$

La dernière ligne est la première qui lit $T$ : elle donne l’effort de la tige à chaque instant, $T = m\,(v_x^2+v_y^2)/L - m g\,y/L$. Les deux premières sont vérifiées à chaque pas accepté parce que la simulation ramène $x$, $y$, $v_x$ et $v_y$ sur elles.

## Comportement attendu

La masse tombe depuis une position au-dessus de l’horizontale et oscille entre $\pm 2$ rad avec une période d’environ 2,67 s. Sur la simulation de 10 s, la tige reste à environ $10^{-11}$ m de 1 m et la vitesse le long de la tige à environ $4\times10^{-11}$ m/s ; la masse est à environ $2\times10^{-8}$ m de celle du pendule en angle et du mouvement exact (elliptique). L’effort de la tige vaut $m g\,(3\cos\theta - 2\cos\theta_0)$ à environ $4\times10^{-8}$ N près : elle pousse avec 4,08 N au lâcher, où la masse est au-dessus de l’horizontale, et tire avec 37,6 N au point bas. Resserrer la tolérance réduit l’erreur en proportion.

## Simplifications

La tige est sans masse et rigide, et le pivot sans frottement ; il n’y a pas de traînée de l’air, l’oscillation ne croît donc ni ne s’amortit. Le mouvement est plan. La masse lâchée démarre là où un pendule est instable, ce que la validation signale comme une croissance voulue par le modèle.
