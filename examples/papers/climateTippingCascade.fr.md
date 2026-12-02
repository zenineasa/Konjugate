<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Vue d’ensemble

Quatre parties du climat qui peuvent basculer dans un autre état, les calottes glaciaires du Groenland et de l’Antarctique de l’Ouest, la circulation méridienne de retournement de l’Atlantique (AMOC) et la forêt amazonienne, s’entraînent les unes les autres à mesure qu’elles changent. Cet exemple reconstruit le réseau conceptuel de Wunderling et al. (2021) avec les paramètres de leur exemple publié : à 1,6 °C de réchauffement, le Groenland bascule, et son eau de fonte et la montée du niveau de la mer entraînent l’Antarctique de l’Ouest à sa suite.

## Structure du modèle

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest :** un nœud par élément de basculement, chacun avec un état $x$ : −1 est l’état actuel (couvert de glace, une circulation forte, la forêt tropicale), +1 l’état basculé (presque sans glace, effondrée, la savane). Chaque élément part de −1.
- **Sept relations :** une par interaction modélisée dans l’article, chacune poussant l’élément vers lequel elle pointe d’une quantité qui augmente à mesure que l’élément d’où elle part change. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland et AMOC → West Antarctica déstabilisent ; AMOC → Greenland stabilise ; AMOC → Amazon et West Antarctica → AMOC, dont le signe est incertain, valent 0, comme dans l’exemple de l’article.
- **Paramètres partagés :** le réchauffement global et la force d’interaction $d$, tous deux **En direct**, si bien que dans l’application de bureau ils peuvent être modifiés pendant la simulation, ainsi que la température critique et l’échelle de temps de chaque élément et la force de chaque lien, chacun défini à un seul endroit dans le tableau des paramètres.
- **Configuration de simulation « 150,000 years » :** Adaptatif (Dormand–Prince) avec une tolérance relative de 1e-8, un échantillon tous les 100 ans. Konjugate compte le temps en secondes : ici, chaque seconde représente une année. Simulez-la sur 150 000 secondes.

## Équations

### Les équations de bilan

Chaque élément suit une fronce, un pli qui a deux états stables entre ses deux seuils, poussé par le réchauffement $\Delta T$ et par les autres éléments (éq. 3 de l’article) :

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

À lui seul, un élément quitte son état inférieur quand $\Delta T$ dépasse sa température critique $T_{limit,i}$. Un couplage est nul tant que l’élément d’où il part est dans son état de départ, $x_j = -1$, et augmente à mesure que cet élément bascule.

### En contributions de relations et termes sources

- Le terme source propre de chaque élément donne $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Chaque relation $j \to i$ donne $d\,s_{ij}\,(x_j + 1)/\tau_i$ à l’élément vers lequel elle pointe.

**Paramètres** : réchauffement global $\Delta T$ = 1,6 K au-dessus du niveau préindustriel (`warming`), force d’interaction $d$ = 0,16 (`d`). Températures critiques (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`) : 1,55, 5,0, 5,5 et 3,8 K. Échelles de temps (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`) : 1 865,5, 913,7, 114,2 et 19,0 ans, dans le rapport de l’article de 4 900 : 2 400 : 300 : 50 ans, mises à l’échelle pour que le Groenland seul, avec une température critique de 1,8 °C, passe de −1 à +1 en 4 900 ans pour 4 °C de réchauffement. Forces des liens $s_{ij}$ (`sGreenlandAmoc`, etc.) : Greenland → AMOC 0,64, AMOC → Greenland −0,57, Greenland → West Antarctica 0,77, West Antarctica → Greenland 0,13, AMOC → West Antarctica 0,12, les deux liens incertains 0.

## Comportement attendu

À 1,6 °C avec $d$ = 0,16, le Groenland passe le milieu de son pli ($x$ = 0) après 51 700 ans, et l’Antarctique de l’Ouest, entraîné par lui, après 75 200 ans ; tous deux se stabilisent près de +1,16. L’AMOC s’affaiblit jusqu’à −0,74 sans basculer, et l’Amazonie reste à −0,91. Un élément est considéré comme basculé une fois stabilisé au-dessus de $1/\sqrt{3}$, comme dans l’article.

Simulé à 1,4, 1,5, 1,6 et 1,7 °C et avec des forces d’interaction de 0,08, 0,16 et 0,24, le modèle donne chaque panneau de la fig. 3 de l’article : rien ne bascule à 1,4 ou 1,5 °C ; à 1,6 et 1,7 °C, le Groenland bascule seul à 0,08, entraîne l’Antarctique de l’Ouest à 0,16, et l’Antarctique de l’Ouest et l’AMOC à 0,24. Avec l’interaction plus forte, le Groenland bascule plus tard, après 95 300 ans au lieu de 51 700 à 1,6 °C, car l’AMOC qui s’affaiblit le refroidit davantage, mais il entraîne alors deux éléments avec lui. Sur toutes ces simulations, les états diffèrent d’au plus 0,000027 d’une solution indépendante obtenue avec DOP853 de SciPy à une tolérance de 1e-10.

## Simplifications

- C’est un modèle conceptuel, pas une projection : chaque élément est un seul nombre à deux états, et l’article lui-même avertit que les durées absolues ne doivent pas être prises au pied de la lettre ; seule leur comparaison a un sens.
- La température critique du Groenland est de 1,55 °C. Le supplément de l’article l’imprime comme 1,6 °C, mais à exactement 1,6 °C de réchauffement le Groenland se trouve alors au bord de son pli et ne bascule pas, là où la fig. 3 le montre basculer. Toute valeur de 1,49 à 1,555 °C donne l’ensemble de la fig. 3 ; 1,55 est celle d’entre elles qui s’arrondit au 1,6 imprimé.
- Les paramètres sont un seul tirage de l’ensemble de l’article, pas des meilleures estimations : l’article tire chaque température critique dans une plage publiée (Groenland 0,8 à 3,2 °C, Antarctique de l’Ouest 0,8 à 5,5 °C, AMOC 3,5 à 6,0 °C, Amazonie 3,5 à 4,5 °C) et chaque force de lien d’une consultation d’experts, des millions de fois.
- Le réchauffement est maintenu constant pendant une simulation, comme dans les expériences d’équilibre de l’article. Ce qui a basculé reste basculé : en repartant de la fin de la simulation ci-dessus avec le réchauffement ramené à 0 °C, le Groenland et l’Antarctique de l’Ouest se stabilisent à +1,02 et +1,11, toujours basculés, car l’état supérieur d’un pli dure tant que le réchauffement est au-dessus de zéro.
- Les deux liens dont le signe est incertain sont laissés à zéro : l’Amazonie ne peut donc pas suivre l’AMOC. Si AMOC → Amazon reçoit sa plus grande valeur, 0,4 (`sAmocAmazon`), l’Amazonie bascule à 2,0 °C avec $d$ = 0,24, après l’AMOC, bien que sa propre température critique soit de 3,8 °C.

## Sources

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619 : le modèle, ses plages de paramètres et le tableau S1 de son supplément.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176 : le logiciel avec lequel les résultats de l’article ont été calculés.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046 : la consultation d’experts dont viennent les forces des liens.
