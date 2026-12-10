<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Vue d’ensemble

Deux jambes droites articulées à la hanche, toute la masse à la hanche et un soupçon de masse à chaque pied, descendent une pente sans moteur ni commande : le modèle de marche le plus simple de Garcia, Chatterjee, Ruina et Coleman (1998). La gravité fait passer la jambe libre vers l’avant, et chaque pose du talon échange les jambes et retire un peu de vitesse. Sur une pente douce, le marcheur trouve une allure régulière. Plus raide, il boite, puis tombe dans un rythme de quatre pas, puis titube sans jamais se répéter, et plus raide encore il tombe. La simulation fait démarrer le marcheur en titubant sur une pente de 0,0189 rad et adoucit la pente jusqu’à 0,009 rad, si bien qu’il passe tour à tour par chacune de ces allures.

## Structure du modèle

- **Walker :** un nœud à cinq états de taux : l’angle de la jambe d’appui par rapport à la normale à la pente, l’angle entre les jambes, leurs deux taux, et l’angle de pas, qui retient l’angle d’appui juste après chaque pose du talon.
- **Ses parties propres :** la jambe d’appui est un pendule inversé, et la jambe libre un pendule suspendu à la hanche en mouvement (les équations 1 et 2 de l’article).
- **Pose du talon, cinq réinitialisations :** une sous chaque état, toutes avec une seule condition : le pied libre descend sur la pente alors que la jambe d’appui a dépassé la verticale. Quatre échangent les jambes et fixent les taux juste après la pose à partir des taux juste avant (équation 4) ; la cinquième retient l’angle de pas.
- **Paramètre partagé Slope :** la pente $\gamma$, le seul paramètre du modèle. Il suit un calendrier : 0,0189 rad pendant les 20 premières unités de temps, puis une baisse en ligne droite jusqu’à 0,009 rad à 900, et cette valeur jusqu’à la fin. Il est aussi **Live** : dans l’application de bureau, une valeur réglée à la main pendant la simulation prend le relais du calendrier.
- **Configuration de simulation « Easing slope » :** Adaptive avec une tolérance relative de 1e-8, un pas global de 0,1 et un échantillon à chacun, sur 1000 unités de temps, environ 256 pas.

## Équations

### Entre deux poses du talon

La masse du pied tendant vers zéro et le temps mesuré en unités de $\sqrt{l/g}$ (0,32 s pour une jambe de 1 m), l’angle d’appui $\theta$ et l’angle entre les jambes $\phi$ suivent

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

les équations 1 et 2 de l’article, la seconde résolue en $\ddot{\phi}$. Sur le nœud, ce sont quatre parties du premier ordre : $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ et $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### À la pose du talon

Le pied libre touche la pente quand $\phi - 2\theta = 0$ (équation 3). La pose du talon est cet instant, le pied descendant et la jambe d’appui ayant dépassé la verticale :

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

chaque membre de droite lisant les valeurs juste avant la pose, comme le font les réinitialisations de Konjugate. L’ancienne jambe libre devient la jambe d’appui, si bien que le nouvel angle d’appui est l’ancien changé de signe, et les taux sautent selon la conservation du moment cinétique pendant le choc (équation 4). Dans l’onglet Équations du nœud, chacune est la ligne marquée ↯ sous son état.

L’article laisse la jambe libre, droite, traverser la pente au milieu du pas, là où elle frotterait, et demande seulement que la jambe d’appui ait « suffisamment dépassé la verticale ». Ici, c’est le sens qui s’en charge : là où le pied traverse la pente, $\phi - 2\theta$ descend à travers 0, et il ne remonte à travers 0 qu’à une pose du talon.

**États** :

- $\theta$ (`theta`), angle d’appui, rad : l’angle de la jambe d’appui par rapport à la normale à la pente, positif juste après une pose du talon, tant que la hanche est encore derrière le pied d’appui, et négatif une fois que la hanche est passée au-dessus
- $\omega$ (`omega`), taux d’appui, rad par unité de temps
- $\phi$ (`phi`), angle des jambes, rad : l’angle entre la jambe d’appui et la jambe libre
- $\nu$ (`nu`), taux des jambes, rad par unité de temps
- $s$ (`s`), angle de pas, rad : l’angle d’appui juste après la dernière pose du talon, la valeur que tracent les figures 3, 6 et 7 de l’article

**Paramètre** : $\gamma$ (`gamma`), la pente, rad, commune aux deux équations, avec calendrier et en direct.

Le marcheur démarre juste après une pose du talon, à $\theta$ = 0,2433, $\omega$ = −0,2387, $\phi = 2\theta$ et $\nu = \omega\,(1 - \cos 2\theta)$, un état qu’une simulation Konjugate a atteint après 300 pas sur une pente de 0,0189.

## Comportement attendu

Tracez l’angle de pas, et la simulation est la figure 6 de l’article, lue de droite à gauche. Jusqu’à une pente d’environ 0,0184, l’angle de pas ne se répète jamais : le marcheur titube, chaque pas entre 0,239 et 0,265 rad. D’environ 0,0183 à 0,0174, il se répète tous les quatre pas, puis tous les deux, une boiterie, avec des pas d’environ 0,238 et 0,255 à 0,0171, qui se rapprochent à mesure que la pente s’adoucit, jusqu’à ce qu’en dessous d’environ 0,0142 tous les pas soient identiques. Pendant les 100 dernières unités de temps, la pente vaut 0,009 et chaque angle de pas vaut 0,200311, l’allure de période un de l’article à cette pente (sa figure 2), avec un pas qui dure 3,8825.

Adoucir la pente laisse chaque allure se résorber dans l’allure plus simple située en dessous dès que celle-ci devient stable, si bien que le marcheur suit la cascade. La boiterie se referme un peu en dessous de 0,0151, là où elle le doit, car près d’un doublement une allure n’attire que faiblement et la pente continue de changer pendant qu’elle s’installe. Sur une pente qui deviendrait au contraire plus raide, le marcheur garderait son allure régulière bien au-delà de 0,0151 : sur cette allure, toute perturbation s’est éteinte jusqu’à une erreur d’arrondi, et il lui faut plus de cent pas pour croître à nouveau.

Trouvé par la méthode de Newton sur l’application d’un pas au suivant, chaque évaluation étant une simulation Konjugate d’un pas avec une tolérance relative de 1e-12 :

- Sur une pente de 0,009, l’allure de période un démarre à $\theta^*$ = 0,2003109005, $\omega^*$ = −0,1998324730, et ses valeurs propres sont −0,1901 ± 0,5576i, à l’intérieur du cercle unité avec un module de 0,589 : une perturbation se réduit à 0,59 fois elle-même à chaque pas, donc l’allure est stable. L’allure de courte période sur la même pente, $\theta^*$ = 0,193937 avec un pas de 3,0961, a une valeur propre de 4,004 et est instable.
- L’angle d’appui croît comme la racine cubique de la pente : d’une pente de 10⁻⁶ à 10⁻⁵, $\theta^*$ croît comme $\gamma^{0.33330}$, et $\theta^*/\gamma^{1/3}$ tend vers 0,97094, contre 0,970956 dans l’article.
- L’allure régulière est stable sur des pentes jusqu’à 0,015088, où sa valeur propre passe par −1 et elle devient une boiterie. L’article donne 0,0151.
- Les deux valeurs propres se rejoignent et deviennent une paire complexe à une pente de 0,0001455, là où la figure 4 de l’article les montre se séparer vers 0,00014, et elles redeviennent réelles à partir de 0,013801.

La cascade, trouvée de la même façon, chaque doublement là où une valeur propre de l’allure passe par −1 : la boiterie devient un rythme de quatre pas à une pente de 0,017669, celui-ci huit pas à 0,018160, seize à 0,018265 et trente-deux à 0,018287. Les écarts entre eux se réduisent de 5,26, 4,69 et 4,66 de l’un au suivant, là où l’article donne 5,9, 5,2 et 4,6 et où la constante de Feigenbaum, 4,669, est la limite : les doublements s’accumulent donc vers 0,01829 et la marche devient chaotique. Suivi en remontant les pentes depuis sa marche chaotique, le marcheur marche encore à 0,01909, tombe à 0,01906 après 152 pas, et tombe sur toutes les pentes à partir de 0,01912 ; l’article n’a trouvé aucune marche au-delà de 0,019.

La croissance du modèle est marquée comme voulue, il s’ouvre donc comme valide : sa jambe d’appui, un pendule inversé, croît au taux de 0,987 par seconde en $\theta$ jusqu’à ce que chaque pose du talon la rattrape, et « Problèmes du modèle » l’indique comme une note avec la raison, et non comme un avertissement.

Démarré d’un état à partir duquel il ne peut pas marcher, le marcheur cale : ses pas se réduisent à rien, et la simulation s’arrête en indiquant que la réinitialisation de Stance angle s’est déclenchée plus vite que ses instants ne pouvaient être localisés. Le bassin d’attraction du marcheur est petit, et c’est le calendrier de la pente qui le garde en marche d’une allure à la suivante : si vous le pilotez à la main, changez la pente d’environ 0,0002, à une dizaine de pas d’intervalle.

## Simplifications

- La masse du pied est nulle ($\beta = 0$ dans l’article) : la jambe libre ne déplace pas la hanche, et la jambe d’appui se meut seule comme un pendule inversé.
- La jambe libre traverse la pente au milieu du pas, comme l’article le permet : un marcheur à jambes droites frotterait sinon du pied.
- La pose du talon est instantanée et plastique : le pied ne glisse ni ne rebondit, et le pied arrière quitte le sol aussitôt.
- Le temps est en unités de $\sqrt{l/g}$ et les taux en radians par cette unité, comme dans l’article ; les axes de Konjugate appellent cette unité de temps s.

## Sources

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288 : le modèle, ses équations du mouvement et la pose du talon, ses allures, leur stabilité et leurs lois d’échelle, et le doublement de période jusqu’au chaos.
