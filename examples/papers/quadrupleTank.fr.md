<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quadruple Tank

## Vue d’ensemble

Quatre réservoirs d’eau et deux pompes, un banc de laboratoire construit par Karl Henrik Johansson (2000) pour enseigner la commande multivariable. Chaque pompe remplit directement un réservoir inférieur et, par sa vanne, le réservoir supérieur de l’autre côté, qui se vide dans l’autre réservoir inférieur. Deux régulateurs PI maintiennent les deux niveaux inférieurs. Réglez les vannes dans un sens et le banc est facile à commander ; réglez-les dans l’autre et le même banc a un zéro dans le demi-plan droit : poussez davantage une pompe et le niveau qu’elle alimente en premier monte, puis baisse, et un régulateur réglé pour le cas facile abandonne.

## Structure du modèle

- **Tank 1, Tank 2 (lower), Tank 3, Tank 4 (upper) :** un nœud par réservoir, chacun avec un état, son niveau $h$ en cm. Chacun se vide par le trou de son fond.
- **Pump 1, Pump 2 :** un nœud par pompe avec son régulateur PI. Chacune garde deux états : le niveau que lit son régulateur ($m$, à travers un capteur de niveau avec un retard de 1 s) et l’intégrale de son erreur (`integral`).
- **Huit relations :** chaque pompe vers son réservoir inférieur (la part $\gamma$ de son débit fixée par la vanne) et vers le réservoir supérieur de l’autre côté (le reste, $1-\gamma$) ; Tank 3 qui se vide dans Tank 1 et Tank 4 dans Tank 2 ; et chaque capteur de niveau, Tank 1 → Pump 1 et Tank 2 → Pump 2.
- **Paramètres partagés :** chaque constante à un seul endroit dans le tableau des paramètres. Les deux vannes, les tensions manuelles des deux pompes, les deux consignes et les interrupteurs de marche des deux régulateurs sont **En direct** : dans l’application de bureau, ils peuvent être modifiés pendant la simulation. La consigne de Tank 1 monte de 2 cm après 100 s. À 300 s, les deux vannes passent de 0,70 et 0,60 à 0,43 et 0,34, elles aussi selon une programmation ; retirez les programmations des vannes dans le tableau des paramètres pour garder le montage en P−, ou pour le régler en P+ dès le départ.
- **Configuration de simulation « 2000 seconds » :** Adaptatif (Dormand–Prince) avec une tolérance relative de 1e-8, un échantillon chaque seconde. Simulez-la sur 2000 s. Les unités sont le cm, la s et le V, comme dans l’article.

## Équations

### Les équations de bilan

Les équations du banc, telles que Johansson les écrit (2000, éq. 1), avec $q_i = a_i\sqrt{2 g h_i}$ le débit sortant du réservoir $i$ et $v_1$, $v_2$ les tensions des pompes :

$$A_1\dot{h}_1 = -q_1 + q_3 + \gamma_1 k_1 v_1, \qquad A_2\dot{h}_2 = -q_2 + q_4 + \gamma_2 k_2 v_2$$

$$A_3\dot{h}_3 = -q_3 + (1-\gamma_2) k_2 v_2, \qquad A_4\dot{h}_4 = -q_4 + (1-\gamma_1) k_1 v_1$$

La tension de chaque pompe est sa valeur manuelle plus un régulateur PI sur le niveau de son réservoir inférieur, mesuré en volts par un capteur de gain $k_c$ :

$$v_i = \max\left(0,\ v_{0,i} + K_i k_c \left(r_i - m_i + \frac{1}{T_{i,i}}\int (r_i - m_i)\,dt\right)\right)$$

Linéarisé autour d’un point de fonctionnement, les deux zéros finis de la matrice de transfert du banc sont les racines de

$$(1 + sT_3)(1 + sT_4) - \frac{(1-\gamma_1)(1-\gamma_2)}{\gamma_1 \gamma_2} = 0$$

avec $T_i = (A_i/a_i)\sqrt{2h_i/g}$. L’un d’eux est dans le demi-plan droit, et le banc à non-minimum de phase, quand $\gamma_1 + \gamma_2 < 1$ (section III de l’article).

### En contributions de relations et termes sources

- Le terme source propre de chaque réservoir donne $-a_i\sqrt{2 g \max(h_i, 0)}/A_i$.
- Pump $i$ → son réservoir inférieur donne $\gamma_i k_i v_i / A$, et → le réservoir supérieur de l’autre côté $(1-\gamma_i) k_i v_i / A$, avec $v_i$ calculé à partir des états propres de la pompe comme ci-dessus.
- Tank 3 → Tank 1 et Tank 4 → Tank 2 donnent $a\sqrt{2 g \max(h, 0)}/A$ du réservoir du dessus au réservoir du dessous.
- Chaque capteur donne $(h - m)/\tau_s$ au niveau mesuré de sa pompe, et le terme source propre de chaque pompe intègre $r - m$ tant que son régulateur est en marche.

**Paramètres** : surfaces des réservoirs (`area1` à `area4`) 28, 32, 28 et 32 cm² ; surfaces des orifices (`a1` à `a4`) 0,071, 0,057, 0,071 et 0,057 cm² ; `g` 981 cm/s² ; gain du capteur `kc` 0,5 V/cm, retard du capteur `tauS` 1 s. Au point de fonctionnement à minimum de phase P− : gains des pompes `k1`, `k2` 3,33 et 3,35 cm³/(V s), vannes `gamma1`, `gamma2` 0,70 et 0,60, tensions des pompes `v1`, `v2` 3,00 V, régulateurs `kp1` 3,0 avec `ti1` 30 s et `kp2` 2,7 avec `ti2` 40 s. Au point à non-minimum de phase P+, les réglages de l’article sont `k1`, `k2` 3,14 et 3,29, `gamma1`, `gamma2` 0,43 et 0,34, `v1`, `v2` 3,15 V, et `kp1` 1,5 avec `ti1` 110 s et `kp2` −0,12 avec `ti2` 220 s.

## Comportement attendu

L’exemple démarre en P− avec les deux régulateurs en marche : à 3,00 V sur les deux pompes, les niveaux reposent à 12,26, 12,78, 1,63 et 1,41 cm (le point de fonctionnement de l’article : 12,4, 12,7, 1,8 et 1,4 cm). Après 100 s, la consigne de Tank 1 monte de 2 cm, soit 1 V au capteur. Tank 1 la suit avec un léger dépassement, avec un pic à 7,19 V, et les deux niveaux sont à 0,05 V de leurs consignes 46 s après l’échelon et à 0,02 V après 70 s ; Tank 2 bouge d’au plus 0,15 cm. La pompe 1 saute de 3,00 à 6,00 V et se stabilise à 3,52 V, et la pompe 2 descend à 2,74 V. La figure 10 de l’article montre le même échelon dans sa propre simulation du banc : Tank 2 monte d’environ 0,08 V et revient, la pompe 1 passe de 3 à 6 V puis revient vers 3,5 V, et la pompe 2 descend vers 2,7 V.

En P+ avec les réglages P+ de l’article, le même échelon met environ 2 400 s à se stabiliser à 0,05 V près, et Tank 2 oscille de 3 cm en chemin. Cela fait 1,50 V au capteur, au plus haut 265 s après l’échelon ; la pompe 1 saute de 3,15 à 4,65 V puis redescend lentement à 2,75 V, et la pompe 2 monte à 3,79 V. La figure 11 de l’article montre Tank 2 monter d’environ 1,5 V et ne revenir qu’au bout de la plus grande partie des 4 000 s tracées, la pompe 1 passer d’environ 3,1 à 4,5 V puis redescendre vers 2,65 V, et la pompe 2 monter vers 3,8 V ; l’article donne un temps de stabilisation environ dix fois celui de P−. Sans les régulateurs, en P+, augmenter la pompe 1 de 0,5 V et baisser la pompe 2 de 0,5 V fait monter Tank 1 de 0,27 cm pendant les 27 premières secondes, puis le fait descendre sous son niveau de départ après 70 s et se stabiliser 0,90 cm plus bas : le zéro dans le demi-plan droit en $s = +0.013$ s⁻¹. En P−, le même changement fait monter Tank 1 régulièrement de 1,13 cm.

À 300 s, les programmations règlent Valve 1 sur 0,43 et Valve 2 sur 0,34 pendant que les régulateurs P− tournent, et ceux-ci abandonnent : environ trois minutes plus tard, la pompe 2 est à 0 V et y reste, Tank 3 est vide, et Tank 2, alimenté par la pompe 1 à travers Tank 4, dépasse 20 cm et se stabilise à 38,9 cm, tandis que Tank 1 tient sa consigne. Avec les régulateurs réglés au même moment sur les réglages P+ de l’article, les deux niveaux tiennent, Tank 2 oscillant de 3,9 cm, et se stabilisent à 0,05 V près après environ 2 500 s. Linéarisé aux niveaux de l’article, les constantes de temps du modèle sont 62,7, 90,3, 23,9 et 30,0 s en P− et 63,2, 91,4, 39,0 et 56,1 s en P+ (l’article : 62, 90, 23, 30 et 63, 91, 39, 56 s), ses gains statiques 2,6, 1,5, 1,4 et 2,8 en P− et 1,5, 2,5, 2,6 et 1,6 en P+ (l’article : 2,6, 1,5, 1,4, 2,8 et 1,5, 2,5, 2,5, 1,6), ses zéros −0,058 et −0,017 s⁻¹ en P− et −0,056 et +0,013 s⁻¹ en P+ (l’article : −0,060, −0,018 et −0,057, 0,013) et son gain relatif 1,40 en P− et −0,64 en P+ (l’article : 1,40 et −0,64).

## Simplifications

- Les constantes sont celles du banc de l’article lui-même. Les niveaux où le modèle se stabilise, calculés à partir d’elles, diffèrent des points de fonctionnement de l’article d’au plus 0,17 cm.
- Une pompe ne peut pas tourner à l’envers et un réservoir ne peut pas contenir moins que rien, mais rien n’empêche un réservoir de trop se remplir : les réservoirs de l’article font 20 cm de haut et déborderaient bien avant 38,9 cm.
- Les régulateurs n’ont aucune protection contre l’emballement de l’intégrateur : un régulateur saturé continue donc d’accumuler son intégrale.
- Le retard de 1 s des capteurs de niveau est le nôtre ; l’article n’en donne aucun.
- Les figures 10 et 11 de l’article sont lues à l’œil, à environ 0,05 V près ; le modèle est comparé à la simulation de l’article lui-même (en tirets), et non à son modèle linéaire identifié ni au banc mesuré.

## Sources

- K. H. Johansson (2000), [The quadruple-tank process: a multivariable laboratory process with an adjustable zero](https://doi.org/10.1109/87.845876), IEEE Transactions on Control Systems Technology 8, 456–465 : le banc, son modèle, ses constantes et points de fonctionnement, ses constantes de temps, matrices de transfert, zéros et gains relatifs, ses régulateurs PI et leurs réponses indicielles.
