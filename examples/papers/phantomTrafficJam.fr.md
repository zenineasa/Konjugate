<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Phantom Traffic Jam

## Vue d’ensemble

Vingt-deux voitures roulent sur un anneau de 230 m sans rien sur la route pour les arrêter, et un bouchon apparaît quand même, puis se déplace vers l’arrière le long de l’anneau. Cet exemple reconstruit l’expérience de la route circulaire de Sugiyama et al. (2008) à partir d’équations de poursuite et de constantes publiées, et à 300 secondes place la voiture 1 sous le pilote automatique FollowerStopper de Stern et al. (2018), qui résorbe le bouchon.

## Structure du modèle

- **Car 1 (autopilot) … Car 22 :** un nœud par voiture, avec sa position $x$ (m, mesurée le long de l’anneau) et sa vitesse $v$ (m/s). Les voitures partent espacées de 10,45 m, à la vitesse stationnaire de l’anneau de 6,276 m/s (22,6 km/h) ; la voiture 1 part 1 m/s plus lentement, la petite perturbation à partir de laquelle le bouchon grandit.
- **Car $k+1$ → Car $k$ :** une relation de chaque voiture vers la voiture qui la suit, qui porte la loi de conduite. La dernière, Car 1 → Car 22, ajoute la longueur de l’anneau à la distance, pour que la voiture 22 suive la voiture 1 à travers la ligne de départ.
- **Paramètres partagés :** les cinq constantes de conduite (sensibilité $a$, poids de poursuite du meneur $b$, vitesse maximale, longueur de voiture, échelle d’espacement), la longueur de l’anneau et les réglages du pilote automatique, chacun défini à un seul endroit dans le tableau des paramètres. La vitesse de consigne du pilote automatique est **En direct** : dans l’application de bureau, elle peut être modifiée pendant la simulation, ou affectée à une manette de jeu.
- **Configuration de simulation « Ring road » :** Runge–Kutta 4 avec un pas de 0,02 s, un échantillon toutes les 0,1 s. Simulez-la sur 450 secondes pour voir le bouchon se former puis disparaître.

## Équations

### Les équations de bilan

Chaque conducteur humain suit la loi Bando-FtL, un modèle de vitesse optimale avec un terme de poursuite du meneur, où $s$ est l’écart avec la voiture de devant et $v_\ell$ sa vitesse :

$$\dot{x} = v \qquad \dot{v} = a\,(V(s) - v) + b\,\frac{v_\ell - v}{s^2}$$

$$s = x_\ell - x - \ell_{car} \qquad V(s) = v_{max}\,\frac{\tanh(s/d - 2) + \tanh 2}{1 + \tanh 2}$$

$V$ est la fonction de vitesse optimale de Bando et al. (1995, éq. 24), $\tanh(\Delta x - 2) + \tanh 2$ dans leurs unités, mise ici à l’échelle de la vitesse maximale $v_{max}$ et de l’échelle d’espacement $d$ ; ils mesurent l’écart $\Delta x$ d’une voiture à l’autre et négligent la longueur des voitures, alors qu’ici $s$ est l’espace entre pare-chocs. Avec $b = 0$ la loi est la leur, et ils montrent que le flux régulier est instable quand $V'(s) > a/2$ (leur éq. 12) ; avec le terme de suivi du meneur, le même calcul donne $V'(s) > a/2 + b/s^2$. Sur cet anneau, $V'(s)$ vaut 1,64 par seconde contre 0,81 : le flux régulier ne peut pas durer, et avec 22 voitures il faudrait une sensibilité $a$ supérieure à 2,05 par seconde pour le maintenir.

À partir de 300 secondes, la voiture 1 suit à la place la commande FollowerStopper $u$ avec une réponse du premier ordre, $\dot{v} = (u - v)/\tau$. La commande vaut 0 quand l’écart est en deçà de la limite d’arrêt, la vitesse de consigne $U$ quand il est au-delà de la limite de sécurité, et entre les deux elle passe linéairement vers $\bar{v} = \min(\max(v_\ell, 0), U)$ puis vers $U$, à travers trois limites qui s’élargissent quand la voiture se rapproche :

$$\Delta x_j = \Delta x_j^0 + \frac{\min(v_\ell - v, 0)^2}{2\,d_j}, \qquad j = 1, 2, 3$$

### En contributions de relations et termes sources

- Le terme source propre de chaque voiture donne $\dot{x} = v$.
- Chaque relation Car $k+1$ → Car $k$ donne le $\dot{v}$ de la voiture $k$, en lisant les positions et vitesses des deux voitures ; Car 1 → Car 22 lit aussi la longueur de l’anneau. Car 2 → Car 1 contient les deux lois, choisies selon le temps de simulation : la loi humaine avant `tOn`, le pilote automatique après.

**Paramètres** : $a$ = 0,5 par seconde (`a`), $b$ = 20 m²/s (`b`), $v_{max}$ = 9,28 m/s (`vMax`), $\ell_{car}$ = 4,5 m (`carLength`), $d$ = 2,5 m (`spacingScale`), longueur de l’anneau 230 m (`ringLength`) ; pour le pilote automatique $U$ = 6 m/s (`setSpeed`), mise en marche à 300 s (`tOn`), $\tau$ = 0,73 s (`tau`), $\Delta x^0$ = 4,5, 5,25, 6,0 m (`xa`, `xb`, `xc`) et $d_j$ = 1,5, 1,0, 0,5 m/s² (`da`, `db`, `dc`).

## Comportement attendu

Le flux régulier est instable : la dispersion des vitesses des voitures (leur écart type) dépasse 1 m/s après 39 secondes, et une bande de voitures lentes et serrées se forme et se déplace vers l’arrière le long de l’anneau. Une fois établi, entre 400 et 600 secondes d’une simulation sans pilote automatique (réglez `tOn` au-delà de la fin de la simulation), le bouchon recule à 23,4 km/h, les vitesses des voitures vont de 6,1 à 31,3 km/h et l’anneau écoule 1 934 voitures par heure. Sugiyama et al. ont filmé un bouchon qui reculait à environ 20 km/h, avec des voitures qui s’arrêtaient complètement et atteignaient environ 40 km/h en dehors.

Konjugate signale le modèle par un avertissement, qu’il croît « quel que soit le pas » : une amplification de 1,00173 par pas de 0,02 s, soit 0,0865 par seconde. C’est l’instabilité du trafic elle-même, pas une instabilité numérique. La linéarisation de l’anneau donne un taux de croissance de 0,0879 par seconde, et une simulation partant d’une perturbation bien plus petite croît à 0,0869 par seconde. Sur 600 secondes, les vitesses diffèrent d’au plus 0,0000095 m/s d’une solution indépendante obtenue avec DOP853 de SciPy à une tolérance de 1e-10.

Quand la voiture 1 passe au pilote automatique à 300 secondes, la dispersion des vitesses passe sous 1 m/s 29 secondes plus tard et sous 0,01 m/s 83 secondes après la bascule ; chaque voiture roule alors à 6 m/s et l’anneau écoule 2 066 voitures par heure. Toute vitesse de consigne jusqu’à 6 m/s supprime l’onde ; à partir de 6,5 m/s, au-dessus de la vitesse stationnaire propre de l’anneau, l’onde subsiste. Stern et al. ont mesuré la même allure sur leur anneau réel : la dispersion des vitesses est tombée de 3,31 m/s à 0,67 et 0,64 m/s pour des vitesses de consigne de 7,0 et 7,5 m/s, et est remontée à 1,56 m/s à 8,0 m/s. Leur anneau comptait 21 voitures sur 260 m : les nombres ne peuvent donc pas être comparés un à un.

## Simplifications

- Les conducteurs sont identiques et parfaitement constants, sans erreurs aléatoires : les voitures les plus lentes du modèle ralentissent donc à 6,1 km/h là où les vraies s’arrêtaient, et une fois que le pilote automatique a lissé le flux, la dispersion des vitesses tombe à zéro, ce qui n’est jamais arrivé sur un anneau réel.
- Les constantes $a$, $b$, $\ell_{car}$ et $d$ sont celles que Kardous et al. indiquent pour ce modèle, typiques des étalonnages sur des expériences en anneau. Aucun des deux articles n’indique $v_{max}$ : 9,28 m/s est déduit des marges de stabilité que Hayat, Piccoli et Xiang donnent pour ce modèle à un espacement de 10,4 m, une déduction plutôt qu’une valeur publiée. La vitesse stationnaire du modèle, 22,6 km/h, est inférieure aux 30 km/h que les conducteurs devaient tenir.
- Avec les mêmes constantes, l’anneau de Stern et al. (21 voitures sur 260 m) n’est que tout juste instable : aucune onde visible ne se forme en dix minutes, alors que la vraie s’est formée après 79 secondes.
- L’accélérateur et le frein de la voiture sous pilote automatique sont un seul retard du premier ordre de 0,73 s, choisi pour correspondre au temps de montée de 1,6 s que Stern et al. indiquent pour son régulateur de vitesse.
- Un anneau n’a ni voies, ni bretelles, ni changements de voie : il est utilisé justement parce qu’il élimine toute autre cause de bouchon.

## Sources

- Y. Sugiyama et al. (2008), [Traffic jams without bottlenecks—experimental evidence for the physical mechanism of the formation of a jam](https://doi.org/10.1088/1367-2630/10/3/033001), New Journal of Physics 10, 033001 : l’expérience.
- R. E. Stern et al. (2018), [Dissipation of stop-and-go waves via control of autonomous vehicles: Field experiments](https://doi.org/10.1016/j.trc.2018.02.005), Transportation Research Part C 89, 205–221 : le FollowerStopper et ses résultats mesurés.
- M. Bando et al. (1995), [Dynamical model of traffic congestion and numerical simulation](https://doi.org/10.1103/PhysRevE.51.1035 : le modèle de vitesse optimale, sa fonction de vitesse (éq. 24) et quand le flux régulier est instable (éq. 12).
- N. Kardous et al. (2022), [A rigorous multi-population multi-lane hybrid traffic model and its mean-field limit for dissipation of waves via autonomous vehicles](https://arxiv.org/abs/2205.06913) : le modèle Bando-FtL et ses constantes.
- A. Hayat, B. Piccoli, S. Xiang (2022), [Stability of multi-population traffic flows](https://arxiv.org/abs/2201.00381) : les marges de stabilité dont la vitesse maximale est déduite.
