<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Vue d’ensemble

Dix lucioles, chacune clignotant à son propre rythme, et aucune pour mener les autres : chaque fois que l’une clignote, toutes les autres sont rapprochées d’un pas du clignotement, et celle qui est poussée jusqu’à son seuil rejoint celle qui a clignoté et clignote avec elle désormais. Renato Mirollo et Steven Strogatz (1990) ont démontré que de tels oscillateurs, identiques et chacun couplé à tous les autres, finissent par clignoter à l’unisson depuis presque n’importe quel départ, comme le font les lucioles d’Asie du Sud-Est et les cellules pacemaker du cœur. La simulation lance les dix en des points dispersés de leur cycle ; des groupes se forment, fusionnent, et à partir de 1,71 s, deux périodes et demie plus tard, les dix clignotent ensemble.

## Structure du modèle

- **Dix lucioles, un nœud chacune :** chacune a un état, son excitation $x$, qui monte vers un seuil de 1 selon l’équation 1.1 de l’article, le modèle de Peskin d’une cellule pacemaker. Leurs valeurs de départ ont été tirées au hasard entre 0 et 1 puis ordonnées, de 0,114032 pour Firefly 1 à 0,875288 pour Firefly 10, comme dans la simulation de l’article.
- **Son clignotement, une réinitialisation propre :** quand $x$ vaut 1 ou plus, $x^{+} = 0$. Le ↯ à côté de chaque nom sur le canevas la liste.
- **Impulsions, une relation entre chaque paire :** 45 relations, chacune avec deux réinitialisations, une pour chaque extrémité. Quand le $x$ de l’une des deux lucioles monte à travers 1, le $x$ de l’autre saute de $\varepsilon$ vers le haut, sauf si elle clignote elle aussi à cet instant. Les impulsions de lucioles qui clignotent ensemble s’additionnent. Une luciole qu’une impulsion porte à 1 ou au-delà est absorbée : sa propre réinitialisation la ramène à 0 avec celles qui ont clignoté, et elle n’envoie pas d’impulsion, puisqu’elle a sauté à 1 sans le traverser en montant. Chacune lit les valeurs juste avant l’instant. Sur le canevas, les relations dessinent le graphe complet, chaque étiquette marquée ↯.
- **Paramètres partagés :** **Drive** $S_0$ = 2 et **Leak** $\gamma$ = 1, les valeurs de la figure 5 de l’article, utilisés par chaque luciole, et **Pulse strength** $\varepsilon$ = 0,1, utilisé par chaque relation. L’intensité d’impulsion est **Live** : dans l’application de bureau, elle peut être modifiée pendant la simulation, entre 0 et 1.
- **Configuration de simulation « Fifteen periods » :** Adaptive avec une tolérance relative de 1e-10, un pas global de 0,01 s et un échantillon à chacun, pendant 10,4 s, quinze périodes propres d’une luciole. Chaque clignotement est localisé dans son pas et ses réinitialisations sont appliquées à cet instant.

## Équations

### Entre les clignotements

L’excitation de chaque luciole monte comme un condensateur se charge à travers une fuite :

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Depuis 0 elle suit $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, montant vite d’abord puis plus lentement : croissante et concave, la seule chose que la démonstration de l’article exige d’elle. Elle atteint 1 au bout de $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, soit ici $\ln 2$ = 0,6931 s, la période d’une luciole seule. L’article écrit la même courbe en fonction de la phase $\phi = t/T$ comme $x = f(\phi)$.

### Un clignotement

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

la première est la réinitialisation propre d’une luciole, la seconde celle de chaque relation, écrite une fois pour chaque sens. $x_A \nearrow 1$ se lit « $x_A$ monte à travers 1 » : c’est vrai à l’instant où le flot porte $x_A$ vers le haut à travers 1, et jamais quand une réinitialisation l’y fait sauter. Chaque impulsion ajoute $\varepsilon$ (sa réinitialisation est sur **ajoute**, et la carte d’une luciole réunit les neuf en une seule puce, « +ε de 9 relations »), si bien qu’un groupe de $k$ lucioles qui clignotent ensemble élève chacune des autres de $k\varepsilon$, comme le faisaient les simulations de l’article (p. 1654). La condition $x_B < 1$, lue juste avant l’instant, laisse de côté une luciole qui clignote au même instant : elle revient à 0 avec les autres et leurs impulsions ne l’élèvent pas, si bien qu’un groupe qui clignote ensemble reste ensemble. Ensemble, elles sont la règle 1.2 de l’article, $x_j^{+} = \min(1, x_j + \varepsilon)$, avec son absorption : une luciole amenée au seuil « was not allowed to fire until the next time it reached threshold » (p. 1654), et dès lors les deux « act as one » (p. 1653). Une luciole que les impulsions portent à 1 ou au-delà a $x \ge 1$ après elles, si bien qu’au tour suivant du même instant sa propre réinitialisation la ramène à 0, avec le groupe ; elle a sauté à 1, donc ses impulsions n’agissent pas. Elle a alors l’état du groupe, au bit près, et clignote avec lui à chaque instant suivant.

**État** : $x$ (`x`), excitation, de 0 à 1.

**Paramètres** : $S_0$ (`drive`), $\gamma$ (`leak`) et $\varepsilon$ (`epsilon`), tous trois partagés.

## Comportement attendu

L’excitation de chaque luciole, dans l’onglet Résultats de sa carte, est une dent de scie, et les lucioles fusionnent en groupes : dix groupes deviennent neuf à 0,118 s, huit à 0,143 s, sept à 0,210 s et cinq à 0,256 s, où un clignotement en absorbe deux à la fois. Dès lors le clignotement de chaque groupe élève les autres de $\varepsilon$ pour chacun de ses membres, si bien que les plus grands groupes attirent vite le reste : cinq deviennent quatre à 0,554 s, trois à 0,616 s, deux à 1,066 s, et à 1,705 s, 2,46 périodes après le début, un clignotement absorbe le dernier groupe et les dix clignotent ensemble jusqu’à la fin de la simulation.

Des groupes répartis régulièrement sur le cycle forment l’état répulsif de l’article : pour des impulsions faibles, son point fixe a les oscillateurs régulièrement espacés en phase (p. 1658), et un départ proche en est repoussé, lentement d’abord.

Konjugate dit dans le résumé de la simulation : « 2 impulsions ajoutées d’un coup à Firefly 1 · Excitation à 0,554436 s ; en tout, des impulsions ont été additionnées 23 fois. » Dès lors les impulsions des membres d’un groupe atteignent chacune des autres lucioles au même instant et sont additionnées, comme les additionnaient les propres simulations de l’article (p. 1654).

Deux lucioles, la section 2 de l’article, à partir de simulations Konjugate du même modèle à deux nœuds :

- Observez la paire juste après le clignotement de A et relevez la phase $\phi$ de B : l’observation suivante donne l’application de retour $R(\phi)$. Les valeurs de Konjugate concordent avec la formule de l’article, $R = h(h(\phi))$ avec $h(\phi) = g(\varepsilon + f(1 - \phi))$, à 4e-14 près à chaque phase.
- Avec $\varepsilon$ = 0,1, $R$ a un point fixe, $\phi^*$ = 0,550996, et sa pente y vaut 1,151876 : plus que 1, donc il repousse, comme le dit la proposition 2.2 de l’article. Lancée à un millionième de $\phi^*$, la paire se synchronise après 92 clignotements de A.
- Avec la famille de courbes 2.15 de l’article, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ à la place de l’équation ci-dessus, $R$ est une droite de pente $\lambda^2 = e^{2 b \varepsilon}$ (équation 2.13), et son point fixe est l’équation 2.17. Pour b = 1, 3 et 10 avec $\varepsilon$ de 0,02 à 0,9, les simulations Konjugate donnent le point fixe à 4e-13 près, la figure 4 de l’article, et la pente à 2e-11 près partout où elle est inférieure à 1000 ; à b = 10 et pour les impulsions les plus fortes, la pente atteint 7e7 et, mesurée à partir de deux départs voisins, ne garde que trois chiffres.
- Le nombre de clignotements avant la synchronisation, depuis 0,001 du point fixe, multiplié par $\varepsilon b$, reste entre 3,0 et 3,3 dans ces simulations : le temps de synchronisation est inversement proportionnel à $\varepsilon b$, l’équation 2.16 de l’article.

De nombreuses lucioles : depuis 20 départs aléatoires pour chacun des cas de 2, 5, 10, 20 et 30 lucioles et des intensités d’impulsion de 0,1, 0,2 et 0,3, chacune des 300 simulations Konjugate se synchronise. Des impulsions plus fortes les synchronisent plus tôt et, puisque les impulsions d’un groupe s’additionnent, davantage de lucioles aussi : à 0,1 la médiane est de 6,75 périodes pour deux lucioles, 2,08 pour dix et 0,97 pour trente.

La figure 5 de l’article est une simulation de 100 oscillateurs avec $S_0$ = 2, $\gamma$ = 1 et $\varepsilon$ = 0,3, « synchronised by 9 periods ». Des simulations Konjugate de ce montage, 100 lucioles et 4950 relations, avec des impulsions qui s’additionnent : avec $\varepsilon$ = 0,3 pour chaque luciole, comme le dit la légende, les dix départs aléatoires se synchronisent dès la première période, après entre 0,12 et 0,17 de période, puisque le premier clignotement absorbe toute luciole à moins de 0,3 du seuil et qu’un groupe de quatre envoie déjà 1,2, assez pour absorber toutes les autres. Avec 0,003 pour chacune, 0,3 partagé entre les cent, elles se rassemblent comme sur la figure, des groupes fusionnant au fil de plusieurs périodes : après la première période il reste de 60 à 72 groupes, et de 30 à 42 après la troisième, et neuf des dix départs aléatoires se synchronisent après 9,3 à 11,5 périodes, le dixième après 19,7 ; la médiane est de 10,4 périodes, contre les 9 de la figure.

## Simplifications

- Les lucioles sont identiques et chacune voit toutes les autres, comme dans l’article. Avec des rythmes différents ou seulement quelques voisines en vue, la synchronisation n’est pas garantie.
- Une impulsion est instantanée : aucun délai entre le clignotement d’une luciole et la réponse des autres, et aucun temps après un clignotement pendant lequel une luciole ignore les autres.
- Une luciole absorbée par une impulsion ne clignote pas à cet instant, la convention de l’article. Écrit avec un niveau, $x_A > 1$, au lieu du franchissement $x_A \nearrow 1$, une luciole absorbée enverrait une impulsion au tour suivant du même instant, poussant le groupe qui vient de clignoter et de revenir à 0, et les deux quitteraient cet instant séparées. Sans la condition $x_B < 1$, les membres d’un groupe qui clignote ensemble s’élèveraient les uns les autres juste après être revenus à 0, tandis qu’une luciole qu’ils absorbent reste à 0 : elle serait absorbée de nouveau à chaque clignotement et ne les rejoindrait jamais. Les dix lucioles ne se synchronisent alors pas : écrites avec des niveaux, elles forment encore six groupes après 30 périodes, et sans la condition deux groupes après 15.
- $x$ n’a pas d’unité, et le temps est en secondes avec une période de $\ln 2$ s, comme dans la figure 5 de l’article.

## Sources

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662 : le modèle et son couplage par impulsions, l’absorption, l’application de retour de deux oscillateurs et son point fixe, la famille de courbes soluble, et la démonstration que presque tout départ aboutit à la synchronisation.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278 : le modèle intègre-et-tire du pacemaker cardiaque sur lequel s’appuie l’article, équation 1.1.
