<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Vue d’ensemble

Quarante valeurs autour d’un anneau, chacune poussée par un forçage constant, amortie et entraînée par ses voisines : la petite « atmosphère » qu’Edward Lorenz a écrite en 1995 pour étudier à quelle vitesse les prévisions météorologiques perdent leur qualité. Avec un forçage de 8 elle est chaotique, une petite erreur doublant en environ 0,42 unité de temps (Sakov et Oke ; 2,1 jours avec les 5 jours par unité de Lorenz), et elle est devenue le test de référence des méthodes qu’emploient les centres météorologiques pour garder une prévision au pas des observations. Lancez-la telle quelle pour voir des ondes naître d’un anneau au repos ; suivez un enregistrement de mesures bruitées avec l’estimateur du jumeau en direct pour voir une prévision tenue sur sa trajectoire, y compris aux sites que personne ne mesure.

## Structure du modèle

- **Site 1 à Site 40 :** un nœud par site de l’anneau, chacun portant sa valeur $x$ et une copie de la valeur de son voisin de gauche (`left`).
- **Trois relations vers chaque site :** depuis le voisin de droite, $x_{k+1}$ fois la copie que le site garde de $x_{k-1}$ ; depuis le voisin de gauche, moins $x_{k-1}$ fois la propre copie de ce voisin, $x_{k-2}$ ; et une qui fixe la copie du site à la valeur de son voisin de gauche. 120 en tout.
- **Terme propre de chaque site :** le forçage moins sa valeur, $F - x_k$.
- **Paramètre partagé :** le forçage `forcing`, 8, **Live**, de sorte que dans l’application de bureau on peut le changer pendant le calcul (de 0 à 16).
- **Configuration de calcul « 30 time units » :** Adaptatif (Dormand–Prince) avec une tolérance relative de 1e-8, un pas global de 0,001 et un échantillon toutes les 0,01. Lancez-la sur 30. Les valeurs n’ont pas d’unité ; une unité de temps correspond aux 5 jours que Lorenz lui donnait, écrite comme une seconde.
- **État initial :** chaque site à 8, l’état stationnaire de l’anneau, et Site 1 (en rouge) à 8,01.
- **Configuration du jumeau en direct :** conservée avec l’exemple pour l’enregistrement `lorenz96Readings.csv` (ci-dessous) : la mesure de chaque site, de `site1` à `site40`, associée à sa valeur et estimée, de sorte que **Jumeau en direct** s’ouvre avec elle prête.

## Équations

### Les équations de bilan

Le modèle de Lorenz, pour $k = 1, \dots, 40$ autour de l’anneau ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$) :

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

Les termes quadratiques transportent les valeurs autour de l’anneau, comme une advection, et conservent l’énergie totale $\tfrac{1}{2}\sum x_k^2$ ; le terme linéaire l’amortit et le forçage l’alimente.

### En contributions de relations et termes sources

Une relation dans Konjugate relie deux nœuds, et le terme quadratique multiplie des valeurs de trois sites autres que celui de $k$. Chaque site garde donc une copie de la valeur de son voisin de gauche, $\ell_k = x_{k-1}$, et le terme est réparti entre les deux voisins :

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{depuis le site } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{depuis le site } k-1} \; \underbrace{-\,x_k + F}_{\text{terme propre}}$$

La copie est une Update : elle est fixée à la fin de chaque pas global, donc au sein d’un pas elle garde la valeur du début du pas, et un voisin est lu jusqu’à un pas en retard. Au pas global de 0,001, cela écarte l’anneau du Lorenz-96 exact de 0,002 (moyenne quadratique sur les sites) après 0,05, le temps entre deux mesures dans le jumeau ci-dessous, et de 0,09 après une unité de temps ; un calcul exact parti à 0,002 de distance s’est écarté de 0,035 après une unité de temps. Un pas global plus grand rend l’écart plus grand en proportion. Chaque site laisse ses Updates se stabiliser, de sorte qu’une valeur mise de l’extérieur (l’estimateur du jumeau qui déplace ses copies) voit sa copie fixée de nouveau aussitôt.

## Comportement attendu

Depuis le repos à 8 avec Site 1 poussé, la poussée grandit autour de l’anneau : à $t = 1$ les valeurs s’étalent entre 4,4 et 10,9 et à $t = 2$ entre −7,8 et 10,2, et dès lors il est chaotique. Après $t = 10$ les valeurs ont pour moyenne 2,46 et pour écart type 3,69 (Sakov et Oke : 2,34 et 3,66, sur un calcul bien plus long). Baissez le forçage pendant le calcul pour voir ce que décrit Lorenz : pour de très petits forçages chaque site décroît vers la valeur stationnaire $F$, pour d’un peu plus grands la plupart des calculs se répètent, et pour de plus grands encore l’anneau est chaotique.

L’expérience jumelle de Sakov et Oke : un calcul « vrai » de l’anneau, depuis un état sur son attracteur, mesuré à chaque site toutes les 0,05 avec un bruit de 1 pendant 50 unités de temps, est `examples/dataSources/lorenz96Readings.csv`. L’exemple conserve pour lui la configuration d’un jumeau en direct : **Estimer** sur chaque site avec ce bruit, 40 membres, un pas à chaque mesure, et chaque site autorisé à dériver de 0,06 par pas au-delà de ce que dit le modèle (16,1 par heure, comme l’écrit la vue ingénieur). Dans la fenêtre du jumeau, **Démonstrations** › **Un anneau chaotique** ouvre l’exemple et lui joue l’enregistrement aussi vite que le jumeau peut suivre, environ trois minutes, car chaque pas prend plus longtemps que les 0,05 de données qu’il couvre. Son alerte de dérive est désactivée : sur un anneau chaotique, le modèle seul s’écarte des mesures en une ou deux secondes quoi que fasse le jumeau, si bien que l’alerte serait toujours allumée. Ce qui dit que le jumeau fonctionne, c’est à quel point son estimation reste proche de la vérité, et le mesurer demande une vérité connue ; dans la salle, le saut de chaque site à chaque pas reste dans la dispersion de ses mesures. Un site apparaît tout de même de temps en temps comme penchant au-dessus ou au-dessous de ses mesures, pour la même raison, puis revient ; l’estimation reste au pas. En moyenne sur les pas après 20 unités de temps, l’estimation du jumeau est à 0,30 de la vérité (moyenne quadratique sur les sites), un tiers de l’erreur propre des mesures, 1,0 ; une estimation par la moyenne à long terme serait à 3,6. Un filtre de Kalman d’ensemble indépendant en NumPy, avec la même dérive, donne 0,290 ± 0,017 sur cinq calculs avec les mêmes mesures. Le filtre de Sakov et Oke, qui multiplie la dispersion des membres par 1,06 après chaque pas au lieu de la dérive, donne 0,22 (0,217 sur ces mesures). Avec une dérive de 0,03 le calcul du jumeau a gardé la trace (0,34), mais l’un des cinq calculs NumPy l’a perdue ; avec plus de dérive l’erreur du jumeau croît (0,33 à 0,1, 0,44 à 0,25). Avec 28 membres une dérive de 0,06 perd la trace et 0,1 donne 0,47, contre 0,24 avec l’inflation de 1,08 de Sakov et Oke. En ne mesurant qu’un site sur deux, une dérive de 0,06 perd la trace ; à 0,1 le jumeau est à 0,43 de la vérité sur les sites qu’il mesure et à 0,51 sur ceux qu’il ne mesure jamais (une inflation de 1,10 donne 0,36 et 0,43).

## Simplifications

- Un voisin est lu jusqu’à un pas global en retard (ci-dessus). L’exemple utilise un pas de 0,001 ; un pas de 0,01 rendrait l’écart dix fois plus grand.
- Les valeurs de Lorenz sont sans dimension et ne représentent aucune grandeur précise ; l’anneau est un banc d’essai, pas un modèle météorologique.
- L’estimateur du jumeau est un filtre de Kalman d’ensemble stochastique, comme dans la littérature à laquelle il est comparé, mais il élargit son ensemble en ajoutant une dérive aléatoire à chaque membre, non en multipliant la dispersion (inflation), et il n’a pas de localisation. Ses chiffres sont comparés aux chiffres publiés pour le même nombre de membres et de mesures, sans prétendre qu’il s’agit de la même méthode.

## Sources

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4–8 septembre 1995, ECMWF, 1–18 : le modèle et son unité de temps de 5 jours.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414 : l’anneau de 40 avec un forçage de 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371 : l’expérience jumelle avec chaque site mesuré toutes les 0,05, et les erreurs du filtre de Kalman d’ensemble dans celle-ci (ses fig. 4 et 5) ; le temps de doublement du modèle, et la moyenne et l’écart type sur un long calcul.
- P. N. Raanes et d’autres, [DAPPER](https://github.com/nansencenter/DAPPER) (licence MIT) : les réglages et les erreurs de Sakov et Oke, mis en place dans `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724 : le filtre à observations perturbées qu’utilise le jumeau.
