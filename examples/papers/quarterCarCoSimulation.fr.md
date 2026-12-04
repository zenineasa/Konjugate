<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Vue d’ensemble

Un quart de voiture, la caisse sur sa suspension et la roue sur son pneu, passant sur une marche de 10 cm dans la route et partagé en deux simulateurs qui n’échangent des valeurs qu’à chaque macro-pas : le cas test de co-simulation de Sadjina, Kyllingstad, Skjong et Pedersen (2017). Chaque simulateur avance seul entre deux échanges, si bien que les deux ne s’accordent jamais exactement sur l’énergie qui passe de l’un à l’autre, et le couplage ajoute une énergie qu’aucune partie de la voiture ne contient. L’exemple mesure cette énergie pendant le calcul, à partir des quatre valeurs que les deux simulateurs échangent et de rien d’autre.

## Structure du modèle

- **Chassis (S1) :** la masse de la caisse seule, avec sa position et sa vitesse. Son entrée est la force de suspension, maintenue sur chaque macro-pas ; sa sortie est sa vitesse.
- **Suspension and wheel (S2) :** le ressort et l’amortisseur de la suspension, la roue et le pneu sur la route, avec la position de la caisse qu’il intègre lui-même, la position et la vitesse de la roue, la vitesse de caisse qu’il a reçue et la force de suspension qu’il transmet. Il avance en 10 sous-pas par macro-pas, comme l’Euler explicite de l’article avec un micro-pas d’un dixième du macro-pas.
- **Coupling energy :** l’énergie que le couplage a ajoutée, avec les deux valeurs de couplage du pas précédent.
- **Quatre relations :** la force de suspension vers la caisse, la vitesse de la caisse vers S2, et les valeurs de couplage vers le contrôle d’énergie.
- **Paramètres partagés :** chaque constante à un seul endroit, dans la table des paramètres. La hauteur de la route est **En direct** : dans l’application de bureau, on peut la changer pendant le calcul, et chaque changement de hauteur est une nouvelle marche sur laquelle le couplage peut se tromper.
- **Configuration de simulation « Macro step 1 ms » :** Euler, node by node, avec un pas global de 1 ms, le macro-pas, et un échantillon à chaque macro-pas. Lancez-la sur 4 s. Chaque nœud lit les autres tels qu’ils étaient au début du pas global, ce qui est exactement une co-simulation dont les entrées restent constantes sur chaque macro-pas ; changez le pas global pour changer le macro-pas.

## Équations

### Les équations de bilan

Le quart de voiture (l’éq. 18 de l’article), avec $z_c$ et $z_w$ les hauteurs de la caisse et de la roue et $z$ celle de la route :

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 reçoit $F_c$ et renvoie $\dot{z}_c$ ; S2 reçoit $\dot{z}_c$ et renvoie $F_c$ (éq. 20). Chacun maintient ce qu’il a reçu de $t_i$ à $t_{i+1}$. L’énergie que le couplage ajoute sur le macro-pas est

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

l’énergie résiduelle de l’article (son éq. 10) avec le signe d’une énergie ajoutée : nulle quand le couplage transmet exactement ce qu’il reçoit.

### En contributions de relations et termes sources

- Le terme source propre de la caisse donne $\dot{z}_c = v_c$ ; la relation venant de S2 donne $\dot{v}_c = -F_c/m_c$, avec $F_c$ tel que S2 l’a transmis au début du pas.
- Les termes sources propres de S2 donnent $\dot{z}_c = u$, $\dot{z}_w = v_w$ et $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, avec $F$ la force du ressort et de l’amortisseur tirée de ses propres états et de la vitesse reçue $u$, et fixent la force transmise par la même formule à la fin de chaque pas.
- La relation venant de la caisse fixe $u$, la vitesse que S2 maintient sur le pas suivant.
- Le contrôle d’énergie garde $u$ et $F$ du pas précédent et ajoute $u_{\text{before}}\,F - F_{\text{before}}\,u$ comme taux, il cumule donc l’énergie avec un macro-pas de retard.

**Paramètres** : `mc` 400 kg, `mw` 40 kg, `kc` 15 000 N/m, `kw` 150 000 N/m, `dc` 1 000 N s/m, `nd` 0,5 (amortissement linéaire) et la hauteur de la route `road` 0,1 m, la table II de l’article. Tout part du repos à la hauteur 0, si bien que le ressort du pneu contient 750 J au départ.

## Comportement attendu

La caisse monte à 16,2 cm après 0,48 s et revient à moins de 1 mm des 10 cm de la marche à 3,94 s. Sur ces 4 s avec un macro-pas de 1 ms, l’énergie du couplage atteint 6,35 J, contre 750 J stockés dans le pneu au départ. L’article donne 6,4 J. 5,48 J en sont ajoutés pendant la première demi-seconde, tant que l’essentiel de l’énergie passe entre les deux simulateurs.

Comparée au même quart de voiture en un seul modèle, calculé avec Adaptive à une tolérance relative de 1e-12, la puissance que la caisse transmet à la suspension, $\dot{z}_c F_c$, est fausse de 1,23 W en moyenne sur les 4 s, et vaut 0,39 W en moyenne là où le modèle unique n’en donne aucune. L’article donne 1,3 W et 0,4 W. La moitié de la puissance par pas du contrôle d’énergie, que l’article utilise pour estimer la première erreur à partir des seules valeurs de couplage, vaut 1,15 W en moyenne. Avec l’amortisseur non linéaire de l’article ($d_c$ = 900, $n_d$ = 1,5), calculé sur 2 s, les trois valent 0,60 W, 3,6 W et 4,8 J ; l’article donne 1, 4 et 5 à un chiffre près.

L’erreur croît au rythme du macro-pas : à 0,1 ms la puissance est fausse de 0,121 W en moyenne, à 1 ms de 1,23 W et à 10 ms de 14,5 W, comme le montre la figure 4 de l’article. Calculée assez longtemps, la co-simulation s’amortit avec un macro-pas de 53,0 ms et croît sans fin avec 53,5 ms. L’article dit qu’elle devient instable vers 58,5 ms ; sur un calcul de 4 s, la plus grande force de la dernière seconde dépasse pour la première fois la plus grande de la première seconde entre 58,5 et 59 ms.

## Simplifications

- La route est une seule marche au départ, comme dans l’article ; la voiture ne roule pas le long de la route.
- La sortie de S1, la vitesse de la caisse sous une force maintenue, est exacte : l’Euler explicite intègre exactement une accélération constante. Seul S2 commet une erreur propre, avec ses 10 sous-pas d’Euler.
- Le contrôle d’énergie utilise la méthode des rectangles de l’article, une valeur par macro-pas, et l’ajoute avec un macro-pas de retard.
- L’éq. 10 de l’article prise à la lettre, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ avec l’entrée $-F_c$ de S1, donne les mêmes 6,35 J avec le signe opposé ; l’énergie que l’article donne comme ajoutée est celle-ci.
- L’article ne dit pas combien de temps dure le cas linéaire ; 4 s, la durée de sa figure 6, donnent ses valeurs.
- Le macro-pas adaptatif de l’article, la méthode qu’il propose, ne fait pas partie de cet exemple : ici tous les macro-pas sont égaux.

## Sources

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([prépublication](https://arxiv.org/abs/1602.06434)) : le cas test, son partage en deux simulateurs, ses paramètres, l’énergie résiduelle et ses résultats avec un macro-pas constant.
