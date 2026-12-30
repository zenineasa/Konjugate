<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage

## Vue d’ensemble

Quatre points dans l’espace 3D, dont deux fixes, un entraîné par une manivelle à vitesse réglable en direct, et un dont le mouvement est entièrement émergent — maintenu à des distances fixes de ses deux voisins par rien d’autre que des ressorts-amortisseurs raides qui imitent des tiges rigides. C’est l’exemple le plus grand et le plus mécaniquement élaboré de la série : il montre la technique habituelle des moteurs physiques temps réel sans solveur de contraintes — l’approximation de tige rigide par pénalité — tout en réutilisant un seul gabarit de nœud (Free body) dans trois rôles différents, uniquement par le choix des connexions. Four Bar Linkage Rigid, à côté, maintient exactement les mêmes tiges à l’aide d’états algébriques.

## Structure du modèle

Les quatre nœuds utilisent le même gabarit **Free body** (pose complète à 6 degrés de liberté plus vitesse linéaire), employé différemment :

- **Ground pivot A, Ground pivot D :** rien n’est relié pour les entraîner, ils restent donc simplement à leur position initiale — le cas dégénéré du « prescrit cinématiquement ».
- **Crank pin B :** entraîné cinématiquement par **Crank drive X/Y**, un mouvement circulaire à vitesse réglable en direct autour du pivot A (2 rad/s par défaut), qui utilise l’identité $\dot{x}=-\omega(y-y_0)$, $\dot{y}=\omega(x-x_0)$ — pas besoin d’un état d’angle séparé, et le rayon est simplement la distance initiale A–B, pas un paramètre réglé.
- **Coupler-rocker pin C :** entraîné par **Rod X/Y** appliqué deux fois — une fois pour le tenir à 3 m de B (la bielle), une fois pour le tenir à 2,5 m de D (le balancier) — une géométrie manivelle-balancier de Grashof classique, avec un bâti A–D = 3 m et une manivelle A–B = 1 m.

Chaque tige ne tire que l’extrémité réellement libre de bouger : comme le mouvement de B est déjà entièrement déterminé par l’entraînement de la manivelle et que D ne bouge jamais, les deux paires de tiges sont appliquées dans un seul sens (en corrigeant seulement C), et non en paire symétrique comme on le ferait entre deux corps également libres.

## Équations

### Les équations de bilan

Une tige rigide maintient deux points à une distance fixe — la contrainte qu’un vrai solveur de contraintes imposerait directement, et que Rod X/Rod Y ne font qu’*approcher* :

$$|P_t - P_s| = L_0$$

Approchée à la place par un ressort-amortisseur raide le long de l’axe de la tige — la loi de Hooke plus un amortissement linéaire, combinés par la deuxième loi de Newton :

$$m\dot{\vec{v}} = k(L_0-d)\hat{u} - c(\vec{v}_t-\vec{v}_s), \qquad d = |P_t-P_s|, \quad \hat{u} = \frac{P_t-P_s}{d}$$

Le mouvement circulaire uniforme autour d’un centre fixe, sous sa forme paramétrique habituelle :

$$x(t) = x_A + r\cos(\omega t+\phi), \qquad y(t) = y_A + r\sin(\omega t+\phi)$$

### En contributions de relations et termes sources

Dériver directement les équations du mouvement circulaire donne la forme en taux de variation de Crank drive — pas besoin d’un état d’angle séparé, puisque $r\cos(\omega t+\phi)=x-x_A$ et $r\sin(\omega t+\phi)=y-y_A$ se substituent directement :

$$\dot{x}_B=-\omega(y_B-y_A) \quad\text{— \textbf{Crank drive X}, Ground pivot A → Crank pin B}$$

$$\dot{y}_B=\omega(x_B-x_A) \quad\text{— \textbf{Crank drive Y}, Ground pivot A → Crank pin B}$$

Prendre la composante X de l’équation ressort-amortisseur de la tige (Rod Y est identique, X et Y échangés) donne la forme en taux de variation que calcule chaque relation Rod :

$$\dot{v}_x=\frac{k(L_0-d)(x_t-x_s)}{dm}-\frac{c(v_{x,t}-v_{x,s})}{m} \quad\text{— \textbf{Rod X}, applied twice: Crank pin B → Coupler-rocker pin C (coupler), Ground pivot D → Coupler-rocker pin C (rocker)}$$

Les états de position et de vitesse eux-mêmes sont intégrés par les termes sources auto-référencés propres à chaque Free body ($\dot{x}=v_x$, $\dot{y}=v_y$, $\dot{z}=v_z$) — pas par des relations, puisqu’ils n’ont jamais besoin que des états propres du nœud.

**États** — chaque relation Rod a besoin de la position complète (et, pour l’amortissement, de la vitesse) de ses deux extrémités ; chaque relation Crank drive a besoin des positions des deux points :

- $x,y,z$ aux deux extrémités d’une relation Rod (`sourceX/Y/Z`, `targetX/Y/Z`) — utilisés ensemble pour calculer la distance $d$ et la direction $\hat{u}$
- $v_x$ (ou $v_y$, pour Rod Y) aux deux extrémités (`sourceVx`/`targetVx`) — utilisée pour le terme d’amortissement ; la vitesse de l’*autre* axe n’est pas lue, car l’amortissement est ici appliqué axe par axe, et non strictement le long de la tige (voir la description du gabarit Rod X)
- $x,y$ sur le pivot et sur le maneton (`sourceX/Y`, `targetX/Y`) — Crank drive lit les deux pour calculer la position du maneton par rapport au pivot, et écrit dans le $x$ ou le $y$ propre du maneton

**Paramètres** :

- $L_0$ (`restLength`), $k$ (`stiffness`), $c$ (`damping`), $m$ (`mass`) — chaque relation Rod X/Rod Y (quatre instances distinctes ici : bielle X, bielle Y, balancier X, balancier Y)
- $\omega$ (`angularVelocity`, en direct) — chaque relation Crank drive (deux instances distinctes, X et Y, synchronisées à la main — cette application n’a pas de paramètres partagés ou liés entre relations)

## Comportement attendu

Le maneton B décrit un cercle de 1 m de rayon autour de A à la vitesse angulaire commandée. Le point C suit la courbe de bielle classique du quadrilatère articulé, en oscillant d’avant en arrière pendant que B tourne en continu — le comportement qui définit un mécanisme manivelle-balancier, où une manivelle qui fait des tours complets entraîne une sortie qui oscille (sans faire de tours complets). Avec la raideur et l’amortissement de tige fournis, les deux longueurs de tige restent à environ 2–3 % de leurs valeurs nominales de 3 m et 2,5 m pendant un tour complet de manivelle — une erreur de suivi réelle et visible due à l’approximation par pénalité, pas nulle, mais bornée et périodique au lieu de dériver ou de diverger.

## Simplifications

La distance est maintenue par un ressort-amortisseur raide, pas par une contrainte exacte — voir « Comportement attendu » pour la tolérance qui en résulte, et Four Bar Linkage Rigid pour la version exacte. L’amortissement est appliqué axe par axe au lieu de strictement le long de la direction instantanée de chaque tige, ce qui ne change pas la forme stabilisée, seulement la façon dont elle est amortie. Les états d’orientation (roulis, tangage, lacet) existent sur chaque nœud mais ne sont jamais entraînés ici, car une tige contraint la distance, pas l’orientation relative ; une tige qui résisterait aussi à la rotation (une soudure rigide plutôt qu’une entretoise à rotules) aurait besoin d’un vrai couplage en couple entre les deux corps, une étape bien plus grande que celle de cet exemple. Il n’y a pour l’instant aucune visualisation qui montrerait ces positions bouger en 3D — le tableau de bord des états montre l’évolution des nombres, ce qui suffit à confirmer que le mécanisme fait ce qu’il faut, mais le voir bouger serait un prochain outil naturel à construire.

Les tiges raides de cet exemple limitent le pas : sa propre configuration de simulation utilise 0,002 s, et les longueurs de tige restent à environ 3 % de leur valeur nominale jusqu’à environ 0,012 s, qui est à peu près le plus grand pas sûr. À 0,014 s, les tiges s’écartent déjà d’environ un tiers, et à 0,02 s et au-delà elles divergent au lieu de se stabiliser : si vous copiez ses relations dans un modèle avec un pas plus grand, attendez-vous à cela. Le maneton est intégré avec Euler semi-implicite (son onglet Numérique) : un entraînement circulaire intégré avec Euler explicite dérive vers l’extérieur, son rayon trop grand d’environ 4 % après 10 s, alors qu’Euler semi-implicite le garde à 0,1 % près de 1 m.
