<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Vue d’ensemble

Dix lucioles, chacune clignotant à son propre rythme, et aucune pour mener les autres : chaque fois que l’une clignote, toutes les autres sont rapprochées d’un pas du clignotement, et celle qui est poussée jusqu’à son seuil rejoint celle qui a clignoté et clignote avec elle désormais. Renato Mirollo et Steven Strogatz (1990) ont démontré que de tels oscillateurs, identiques et chacun couplé à tous les autres, finissent par clignoter à l’unisson depuis presque n’importe quel départ, comme le font les lucioles d’Asie du Sud-Est et les cellules pacemaker du cœur. La simulation lance les dix en des points dispersés de leur cycle ; des groupes se forment, fusionnent, et à partir de 6,24 s, neuf périodes plus tard, les dix clignotent ensemble.

## Structure du modèle

- **Dix lucioles, un nœud chacune :** chacune a un état, son excitation $x$, qui monte vers un seuil de 1 selon l’équation 1.1 de l’article, le modèle de Peskin d’une cellule pacemaker. Leurs valeurs de départ ont été tirées au hasard entre 0 et 1 puis ordonnées, de 0,114032 pour Firefly 1 à 0,875288 pour Firefly 10, comme dans la simulation de l’article.
- **Son clignotement, une réinitialisation propre :** quand $x$ dépasse 1, $x^{+} = 0$. Le ↯ à côté de chaque nom sur le canevas la liste.
- **Impulsions, une relation entre chaque paire :** 45 relations, chacune avec deux réinitialisations, une pour chaque extrémité. Quand l’une des deux lucioles clignote, le $x$ de l’autre saute de $\varepsilon$ vers le haut ou, si cela l’amenait à 1 ou au-delà, elle est absorbée : elle passe à 0 avec celle qui a clignoté. Chacune lit les valeurs juste avant l’instant. Sur le canevas, les relations dessinent le graphe complet, chaque étiquette marquée ↯.
- **Paramètres partagés :** **Drive** $S_0$ = 2 et **Leak** $\gamma$ = 1, les valeurs de la figure 5 de l’article, utilisés par chaque luciole, et **Pulse strength** $\varepsilon$ = 0,1, utilisé par chaque relation. L’intensité d’impulsion est **Live** : dans l’application de bureau, elle peut être modifiée pendant la simulation, entre 0 et 1.
- **Configuration de simulation « Fifteen periods » :** Adaptive avec une tolérance relative de 1e-10, un pas global de 0,01 s et un échantillon à chacun, pendant 10,4 s, quinze périodes propres d’une luciole. Chaque clignotement est localisé dans son pas et ses réinitialisations sont appliquées à cet instant.

## Équations

### Entre les clignotements

L’excitation de chaque luciole monte comme un condensateur se charge à travers une fuite :

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

Depuis 0 elle suit $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, montant vite d’abord puis plus lentement : croissante et concave, la seule chose que la démonstration de l’article exige d’elle. Elle atteint 1 au bout de $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, soit ici $\ln 2$ = 0,6931 s, la période d’une luciole seule. L’article écrit la même courbe en fonction de la phase $\phi = t/T$ comme $x = f(\phi)$.

### Un clignotement

$$\text{when } x > 1: \qquad x^{+} = 0$$

$$\text{when } x_A > 1: \qquad x_B^{+} = \begin{cases} x_B + \varepsilon & x_B + \varepsilon < 1 \\ 0 & \text{otherwise} \end{cases}$$

la première est la réinitialisation propre d’une luciole, la seconde celle de chaque relation, écrite une fois pour chaque sens. Ce sont la règle 1.2 de l’article, $x_j^{+} = \min(1, x_j + \varepsilon)$, avec son absorption : une luciole amenée au seuil « n’était pas autorisée à tirer avant la prochaine fois qu’elle atteindrait le seuil » (p. 1654), et dès lors les deux « agissent comme une seule » (p. 1653). Konjugate la met à 0 au même instant que celle qui a clignoté, de sorte que les deux ont le même état, au bit près, et clignotent ensemble à chaque instant suivant. Chaque membre de droite lit les valeurs juste avant l’instant, comme le font les réinitialisations de Konjugate.

**État** : $x$ (`x`), excitation, de 0 à 1.

**Paramètres** : $S_0$ (`drive`), $\gamma$ (`leak`) et $\varepsilon$ (`epsilon`), tous trois partagés.

## Comportement attendu

L’excitation de chaque luciole, dans l’onglet des résultats de sa carte, est une dent de scie, et les lucioles fusionnent en groupes : dix groupes deviennent neuf à 0,118 s, huit à 0,143 s, sept à 0,210 s et cinq à 0,256 s, où un clignotement en absorbe deux à la fois. Cinq deviennent quatre à 0,554 s et trois à 1,204 s : Firefly 1 seule, Firefly 2 à 6 et Firefly 7 à 10, d’abord à environ un tiers de période les unes des autres. Elles gardent leurs distances pendant six périodes, mais l’espacement devient moins régulier d’un cycle à l’autre, Firefly 1 se rapprochant du groupe devant elle, jusqu’à ce qu’un clignotement de Firefly 2 à 6 l’absorbe à 5,603 s. À 6,2354 s, 8,996 périodes après le départ et après 103 clignotements, un clignotement de Firefly 7 à 10 absorbe les six autres, et les dix clignotent ensemble jusqu’à la fin de la simulation.

Des groupes répartis régulièrement sur le cycle forment l’état répulsif de l’article : pour des impulsions faibles, son point fixe a les oscillateurs régulièrement espacés en phase (p. 1658), et un départ proche en est repoussé, lentement d’abord, comme les trois groupes ici.

Konjugate signale une fois : « Excitation a eu deux réinitialisations à 0.554436311 s ; la première de la liste a été prise. » À partir de cet instant, un groupe de lucioles clignote ensemble, et les impulsions de tous ses membres atteignent chaque autre luciole au même instant. Konjugate en prend une, donc le clignotement d’un groupe élève les autres de $\varepsilon$, quelle que soit sa taille. Les propres simulations de l’article les additionnaient (p. 1654), et il démontre la synchronisation dans les deux cas : « il semble improbable que 10 lucioles clignotant simultanément aient 10 fois l’effet d’une seule » (p. 1655).

Deux lucioles, la section 2 de l’article, à partir de simulations Konjugate du même modèle à deux nœuds :

- Observez la paire juste après le clignotement de A et relevez la phase $\phi$ de B : l’observation suivante donne l’application de retour $R(\phi)$. Les valeurs de Konjugate concordent avec la formule de l’article, $R = h(h(\phi))$ avec $h(\phi) = g(\varepsilon + f(1 - \phi))$, à 4e-14 près à chaque phase.
- Avec $\varepsilon$ = 0,1, $R$ a un point fixe, $\phi^*$ = 0,550996, et sa pente y vaut 1,151876 : plus que 1, donc il repousse, comme le dit la proposition 2.2 de l’article. Lancée à un millionième de $\phi^*$, la paire se synchronise après 83 clignotements de A.
- Avec la famille de courbes 2.15 de l’article, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ à la place de l’équation ci-dessus, $R$ est une droite de pente $\lambda^2 = e^{2 b \varepsilon}$ (équation 2.13), et son point fixe est l’équation 2.17. Pour b = 1, 3 et 10 avec $\varepsilon$ de 0,02 à 0,9, les simulations Konjugate donnent le point fixe à 4e-13 près, la figure 4 de l’article, et la pente à 2e-11 près partout où elle est inférieure à 1000 ; à b = 10 et pour les impulsions les plus fortes, la pente atteint 7e7 et, mesurée à partir de deux départs voisins, ne garde que trois chiffres.
- Le nombre de clignotements avant la synchronisation, depuis 0,001 du point fixe, multiplié par $\varepsilon b$, reste entre 3,0 et 3,3 dans ces simulations : le temps de synchronisation est inversement proportionnel à $\varepsilon b$, l’équation 2.16 de l’article.

De nombreuses lucioles : depuis 20 départs aléatoires pour chacun des cas de 2, 5, 10, 20 et 30 lucioles et des intensités d’impulsion de 0,1, 0,2 et 0,3, chacune des 300 simulations Konjugate se synchronise. Doubler l’intensité d’impulsion divise à peu près le temps par deux, et davantage de lucioles ne prennent qu’un peu plus longtemps : à 0,1 la médiane est de 10,4 périodes pour dix lucioles et de 11,5 pour trente.

La figure 5 de l’article est une simulation de 100 oscillateurs avec $S_0$ = 2, $\gamma$ = 1 et $\varepsilon$ = 0,3, synchronisés au bout de 9 périodes. Les simulations Konjugate de ce cas, 100 lucioles et 4950 relations, se synchronisent après 1,28 à 10,39 périodes depuis dix départs aléatoires, médiane 5,17. Elles y arrivent autrement : chaque clignotement élevant les autres de 0,3, toute luciole à moins de 0,3 de son seuil est absorbée, si bien que chaque simulation est réduite à deux grands groupes à la fin de la première période, 58 et 42 lucioles pour le premier départ. Comme le clignotement d’un groupe compte une fois, deux groupes sont les deux lucioles ci-dessus, avec $\varepsilon$ = 0,3, jusqu’à ce que l’un absorbe l’autre. La construction progressive de la figure ne découle pas non plus de sa légende : avec 0,3 par oscillateur et des impulsions additionnées, le tout premier clignotement absorberait la trentaine d’oscillateurs à moins de 0,3 du seuil, et tout groupe de quatre clignotant ensemble envoie une impulsion de 1,2, de quoi absorber tous les autres, si bien que les cent clignoteraient ensemble dès la première période. Sa lente construction ressemble à des impulsions additionnées de 0,003 par oscillateur, 0,3 partagé entre les cent. Konjugate ne peut pas additionner des impulsions qui arrivent au même instant, aussi la figure elle-même n’est-elle pas reproduite ici.

## Simplifications

- Les lucioles sont identiques et chacune voit toutes les autres, comme dans l’article. Avec des rythmes différents ou seulement quelques voisines en vue, la synchronisation n’est pas garantie.
- Une impulsion est instantanée : aucun délai entre le clignotement d’une luciole et la réponse des autres, et aucun temps après un clignotement pendant lequel une luciole ignore les autres.
- Le clignotement d’un groupe compte une fois : les impulsions de lucioles clignotant au même instant ne s’additionnent pas (voir Comportement attendu).
- Une luciole absorbée par une impulsion ne clignote pas à cet instant, la convention de l’article. Écrit comme le simple saut $x_B^{+} = x_B + \varepsilon$, une luciole absorbée dépasserait 1 et clignoterait au tour suivant du même instant, et ses impulsions atteindraient aussi la luciole qui vient de clignoter et est revenue à 0, si bien que les deux quitteraient cet instant à $\varepsilon$ l’une de l’autre. Les dix lucioles ne se synchronisent alors jamais : après 30 périodes elles forment encore trois groupes.
- $x$ n’a pas d’unité, et le temps est en secondes avec une période de $\ln 2$ s, comme dans la figure 5 de l’article.

## Sources

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662 : le modèle et son couplage par impulsions, l’absorption, l’application de retour de deux oscillateurs et son point fixe, la famille de courbes soluble, et la démonstration que presque tout départ aboutit à la synchronisation.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278 : le modèle intègre-et-tire du pacemaker cardiaque sur lequel s’appuie l’article, équation 1.1.
