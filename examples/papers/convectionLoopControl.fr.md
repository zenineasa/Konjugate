<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Convection Loop Control

## Vue d'ensemble

Un anneau d'eau dressé à la verticale, chauffé sur sa moitié inférieure et refroidi sur sa moitié supérieure, tel que Wang, Singer et Bau l'ont construit (1992) : un tube de verre de 3 cm de diamètre courbé en un anneau de 76 cm de diamètre. L'eau chaude monte, l'eau froide descend, et l'eau circule. Chauffée doucement, elle circule de façon stationnaire dans un sens ; chauffée plus fort, l'écoulement devient chaotique, accélère, ralentit et s'inverse au hasard. Un régulateur qui ajuste la puissance du chauffage en proportion de l'écart entre une différence de température et sa valeur stationnaire ramène l'écoulement stationnaire, à la même puissance moyenne. C'est le modèle de l'anneau donné par l'article, les équations de Lorenz, avec son régulateur mis en marche en cours de simulation, comme l'article l'a mis en marche au laboratoire 33 minutes après le début d'un essai.

## Structure du modèle

- **Loop :** un nœud portant les trois états de l'article : le débit $u$, positif dans le sens antihoraire ; $c$, proportionnel à la différence de température entre les positions 3 h et 9 h ; et $s$, proportionnel à la différence entre les positions 6 h et 12 h. Tous trois sont sans unité, comme dans l'article.
- **Heater :** un nœud portant un état Update, le chauffage $q$, le $-\mathrm{Ra}\,W_1$ de l'article : le nombre de Rayleigh que produit le chauffage, proportionnel à sa puissance. Il vaut $\mathrm{Ra}$ quand le régulateur ne fait rien.
- **Controller** (Loop → Heater) : fixe le chauffage à partir de $c$, une fois à chaque pas de temps.
- **Heating** (Heater → Loop) : la part du chauffage dans $\dot s$.
- **Paramètres partagés :** le nombre de Rayleigh `rayleigh` et le gain du régulateur `gain` sont **Live**, si bien que dans l'application de bureau ils peuvent être modifiés pendant la simulation. Le gain vaut 0 jusqu'à 9 unités de temps et $-35$ ensuite, selon un calendrier ; retirez le calendrier du gain dans le tableau des paramètres pour simuler avec le régulateur en marche dès le départ, ou mettez-le à 0 pour le laisser arrêté.
- **Configuration de simulation « Thirty time units » :** Runge–Kutta 4 avec un pas de temps de 0,0001 et un échantillon tous les 0,01. Le temps est dans les unités de l'article, celles de ses équations (6) à (8).

## Équations

### Les équations du système

Les équations (6) à (9) de l'article, avec $P$ le nombre de Prandtl de l'anneau, $\mathrm{Ra}$ son nombre de Rayleigh, $W_1$ le premier mode de Fourier de la température de paroi et $K$ le gain du régulateur :

$$\frac{du}{dt} = P\,(c - u), \qquad \frac{dc}{dt} = -u\,s - c, \qquad \frac{ds}{dt} = u\,c - s + \mathrm{Ra}\,W_1$$

$$W_1 = -1 - \frac{K}{\mathrm{Ra}}\,(c - \bar c), \qquad \bar c = \sqrt{\mathrm{Ra} - 1}$$

Sans le régulateur ($K = 0$), l'écoulement est stationnaire, $u = c = \pm\sqrt{\mathrm{Ra} - 1}$ et $s = -1$, pour $1 < \mathrm{Ra} < 16$ à $P = 4$, et chaotique au-delà. Le régulateur garde stable l'écoulement stationnaire antihoraire pour tout $\mathrm{Ra}$ inférieur à

$$\mathrm{Ra}_H(P, K) = 1 + \left(\frac{\sqrt{(P^2 - 4)(P + 1) + K^2} - K}{P - 2}\right)^2$$

qui vaut 16 à $K = 0$ et croît à mesure que $K$ devient plus négatif (la figure 5 de l'article). À $\mathrm{Ra} = 50$, l'écoulement stationnaire est stable pour $K < -4.857$.

### Comme contributions d'arêtes et de termes sources

- Les termes sources propres du Loop donnent $P\,(c - u)$ à $\dot u$, $-u\,s - c$ à $\dot c$ et $u\,c - s$ à $\dot s$.
- Le Controller fixe le $q = \min\left(\max\left(\mathrm{Ra} + K\,(c - \bar c),\ 0\right),\ q_{\max}\right)$ du Heater, qui est $-\mathrm{Ra}\,W_1$ entre les limites du chauffage.
- Heating donne $-q$ au $\dot s$ du Loop.

**Paramètres** : le nombre de Prandtl de l'anneau `prandtl` 4 et son nombre de Rayleigh `rayleigh` 50, comme dans la figure 10 de l'article, 3,125 fois le 16 auquel l'écoulement non régulé devient chaotique ; le gain du régulateur `gain` $-35$ une fois mis en marche, lui aussi celui de la figure ; la limite du chauffage `heaterLimit` 150, trois fois son chauffage quand le régulateur est inactif (notre choix). La simulation part de $u = c = 1$ et $s = 0$.

## Comportement attendu

Pendant les 9 premières unités de temps, le régulateur est arrêté et l'écoulement est chaotique : $c$ oscille entre $-27.2$ et $21.3$ et l'écoulement s'inverse 6 fois. Laissé arrêté, il s'inverse 76 fois en 100 unités de temps, $c$ entre $-31.3$ et $25.3$ : les oscillations irrégulières avec inversions des figures 3 et 10 de l'article. À 9, le régulateur se met en marche avec $K = -35$. Les oscillations commencent par grandir, $c$ atteignant $-53.4$ et $37.4$, tandis que le chauffage passe 2,5 unités de temps à sa limite et 1,9 à zéro, la dernière fois à 14,4 ; puis l'écoulement se stabilise dans son état stationnaire antihoraire, $c$ à moins de 0,1 de $\bar c = 7$ à partir de 18,7. À 30, l'anneau est à $u = 7.000$, $c = 7.000$, $s = -1.000$, et le chauffage est revenu à 50,00, $\mathrm{Ra}$ lui-même : l'anneau régulé fonctionne à la puissance de l'anneau non régulé, avec un autre écoulement, comme l'article le dit de sa figure 10.

Le temps que cela prend dépend de l'endroit où se trouve le chaos quand le régulateur se met en marche. Mis en marche à chaque demi-unité de temps de 4 à 16, il a rattrapé l'écoulement à chaque fois, 3,2 à 17,3 unités de temps plus tard. Sans la limite du chauffage, en laissant sa puissance monter sans borne, il ne l'a rattrapé que 12 fois sur ces 25 ; les autres simulations oscillent de plus en plus fort. L'article dit la même chose de ses expériences : le régulateur ne compense que de petites oscillations, il peut donc falloir attendre pour le mettre en marche que l'écoulement s'approche de l'état qu'il doit maintenir.

Près de l'état stationnaire, l'anneau oscille comme le dit l'analyse linéaire de l'article (son équation 10 et sa figure 11). Avec $K = -35$, $c$ oscille avec une période de 0,367 et son amplitude décroît au taux de 0,68 par unité de temps ; l'équation (10) donne 0,367 et 0,66. Parti à 0,05 de l'état stationnaire, l'amplitude de $c$ décroît au taux de 0,035 par unité de temps à $K = -5.5$ et de 0,009 à $K = -5$, reste constante à $K = -4.857$ et croît de 0,009 à $K = -4.7$ ; l'équation (10) donne $-0.035$, $-0.008$, 0 et $+0.009$, le gain marginal à $-4.857$. À $K = -4$, parti à 0,5, l'écoulement redevient chaotique.

Au laboratoire (la section 3 de l'article), l'anneau devenait chaotique au-dessus d'environ 215 W de chauffage avec un fluide de refroidissement à 20 °C. À 700 W, la différence de température entre 3 h et 9 h oscillait jusqu'à environ 23 °C (figure 13). Un régulateur de gain $-39$ W/°C, mis en marche 33 minutes après le début d'un essai, a rendu l'écoulement stationnaire et l'a maintenu ainsi plus de 15 heures, la puissance restant à moins de 8 % de 700 W (figures 16 et 17) ; le plus petit gain qui le maintenait stationnaire était d'environ $-27$ W/°C.

## Simplifications

- Le modèle est celui de l'article, qui suppose le frottement et le transfert de chaleur d'un écoulement laminaire stationnaire en conduite et un nombre de Prandtl constant. L'article le juge qualitativement juste et trop simple pour des prédictions quantitatives : il prédit un gain marginal qui change avec le chauffage, alors que les expériences ont trouvé environ $-27$ W/°C quel que soit le chauffage. Son temps et ses températures sont sans unité, si bien que le modèle n'est comparé aux expériences que dans leur allure.
- Les limites du chauffage, 0 et 3 Ra, sont les nôtres : le modèle de l'article laisse le chauffage prendre n'importe quelle valeur, négative comprise.
- Le chauffage est calculé une fois à chaque pas de temps et maintenu pendant ce pas, comme le ferait un régulateur numérique. Avec le pas de temps de 0,0001, cela change les taux d'amortissement ci-dessus de moins de 0,001 ; avec 0,001, l'anneau serait un peu moins stable, son gain marginal proche de $-5.0$.
- La figure 10 de l'article montre l'écoulement régulé dès $t = 0$ ; elle ne donne pas son état de départ, et ses courbes oscillent plus vite que ne le donnent l'équation (10) et la figure 11 pour les mêmes constantes (l'ondulation régulée environ toutes les 0,06 unité de temps, contre 0,367), si bien que le modèle est comparé à l'équation (10) et à la figure 11 plutôt qu'à l'axe des temps de la figure 10.
- Seul le régulateur qui stabilise l'écoulement antihoraire est écrit. L'article inverse aussi le signe du gain pour inverser l'écoulement (figure 18), et utilise $\mathrm{sgn}(c)$ dans le régulateur pour rendre l'écoulement chaotique à un chauffage où il serait stationnaire (figures 12 et 19).

## Sources

- Y. Wang, J. Singer et H. H. Bau (1992), [Controlling chaos in a thermal convection loop](https://doi.org/10.1017/S0022112092003501), Journal of Fluid Mechanics 237, 479–498 : l'anneau, son modèle et son régulateur, les limites de stabilité et les valeurs propres de l'écoulement régulé, et les expériences.
- J. Singer, Y.-Z. Wang et H. H. Bau (1991), [Controlling a chaotic system](https://doi.org/10.1103/PhysRevLett.66.1123), Physical Review Letters 66, 1123–1125 : le premier compte rendu de l'expérience.
