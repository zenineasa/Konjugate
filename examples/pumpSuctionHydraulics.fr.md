<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Hydraulics

## Vue d’ensemble

Un jumeau numérique transitoire d’une ligne d’aspiration de pompe, qui modélise le NPSHa (Net Positive Suction Head available, la hauteur nette d’aspiration disponible) et la marge à la cavitation d’une vraie pompe doseuse à volume contrôlé API 675. Au lieu de calculer le NPSHa avec une formule statique, ce modèle simule l’hydraulique transitoire réelle — l’inertie du fluide, le frottement dans les tuyaux et une demande d’aspiration de la pompe réellement pulsée — et laisse la marge à la cavitation émerger du fonctionnement du système, comme devrait le faire une vraie validation expérimentale. Le débit d’aspiration pulsé d’une pompe alternative est souvent approché par un terme correctif empirique ; ici, cette pulsation est réelle, calculée directement à partir du temps simulé, et non approchée.

## Structure du modèle

La pression et le débit sont modélisés par l’analogie hydraulique-électrique habituelle (pression↔tension, débit↔courant, frottement dans le tuyau↔résistance non linéaire, inertie du fluide↔inductance, compressibilité↔capacité) — le même idiome à paramètres concentrés que ce moteur utilise déjà pour les domaines thermique et électrique, appliqué ici à un nouveau domaine.

- **Tank** : un état `pressure` qui représente la pression absolue à la surface du liquide du réservoir, avec une capacité volontairement énorme pour qu’il se comporte comme une condition aux limites presque fixe — un grand réservoir bouge à peine pendant les quelques secondes que ce modèle met à se stabiliser.
- **Suction Line 1 / 2 / 3** : chacune un état `flowRate`, un par tronçon de tuyau (sortie du réservoir jusqu’à la première réduction, tronçon d’aspiration commun, branche individuelle de la pompe). Régies par la quantité de mouvement due à l’inertance du fluide — littéralement la deuxième loi de Newton pour la colonne de fluide — plus un terme source de frottement auto-référencé.
- **Suction Manifold Junction / Branch Junction** : chacune un état `pressure` à la limite d’un tronçon, régi par la capacité (le déséquilibre net des débits la charge ou la décharge). Branch Junction se trouve à la seule vraie transition de diamètre de ce modèle (de 2" à 1/2"), c’est pourquoi elle seule — et non Suction Manifold Junction, dont les tronçons voisins ont la même taille nominale — utilise la forme de réduction concentrique.
- **Pump** : l’état de pression côté aspiration, plus trois états supplémentaires uniquement pour un résultat lisible : `npshHead` (un suiveur rapide du premier ordre de la vraie marge NPSH), `pressureAveraged` (un suiveur lent qui filtre la pulsation propre de la pompe), et `npshDesign` (`npshHead` moins une marge de sécurité de conception ajustable, de 1 m par défaut — une convention de marge courante pour ce type de vérification de dimensionnement). Les trois se stabilisent sur la même réponse stationnaire que `pressure`, simplement sans l’ondulation, si bien que la marge stabilisée — avec ou sans marge de sécurité — se lit directement sur le graphique. `npshDesign` n’est qu’une lecture pour l’étape de comparaison : la marge de sécurité qu’elle soustrait est un choix de règle, pas une perte physique, elle n’est donc volontairement jamais reliée aux équations de quantité de mouvement et de capacité ci-dessus — elle ne peut pas rétroagir et modifier l’hydraulique simulée réelle.

Une seule branche d’aspiration représentative est modélisée — une simplification du pire cas (la branche avec la plus petite marge) — et non la seconde branche de pompe parallèle qu’aurait aussi un vrai skid multi-têtes.

## Équations

### Inertance du fluide (par ligne d’aspiration)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

Les deux termes de pression arrivent comme des relations ordinaires depuis les nœuds voisins de jonction ou de réservoir (de façon additive, comme tout autre couplage dans ce moteur). $\Delta P_{friction}(Q)$ est un terme source auto-référencé qui utilise l’équation de Darcy-Weisbach avec une approximation explicite de Colebrook pour le coefficient de frottement (valable directement, sans itérer jusqu’à convergence comme l’exigerait l’équation implicite de Colebrook-White). Le terme source de Suction Line 1 porte aussi le gain de hauteur statique (de la surface du réservoir à l’altitude de la pompe), appliqué une seule fois au lieu d’être localisé sur un tronçon précis.

Un peu d’amortissement linéaire supplémentaire est ajouté au frottement quadratique réel ci-dessus — le frottement réel est bien trop faible, à lui seul, pour contrer l’instabilité propre d’Euler explicite sur la résonance de ce tronçon, sinon faiblement amortie (un mode purement oscillant n’est jamais stable avec Euler explicite, quel que soit le pas). Dimensionné par rapport à la résistance d’amortissement critique propre à chaque tronçon.

### Capacité (par jonction, réservoir, et l’état d’aspiration propre de la pompe)

$$\frac{dP}{dt}=\frac{Q_{in}-Q_{out}}{C}$$

$C$ est ici une compliance artificielle et ajustable — et non le vrai module de compressibilité (presque incompressible) du liquide, qui serait numériquement brutal pour un intégrateur explicite. C’est la méthode de compressibilité artificielle de Chorin : une technique bien établie pour transformer un problème incompressible, sinon raide, en un problème pseudo-transitoire numériquement traitable.

### Soutirage de la pompe (terme source Python programmable, nœud Pump)

$$Q_{pump}(t)=\mathrm{ramp}(t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Le seul endroit de ce modèle qui lit directement le temps simulé, via un fournisseur programmable (`context.simulation_time`) plutôt qu’une équation — une vraie demande d’aspiration pulsée, une impulsion par tour d’arbre ($f=$ tr/min de la pompe / 60), au lieu d’un terme correctif statique. La forme d’onde est une sinusoïde redressée simple alternance, pas une ondulation douce : un piston simplex à simple effet n’aspire du débit que pendant la moitié de sa course et ne fournit rien le reste du cycle, avec un pic à $\pi\times$ le débit moyen au lieu d’osciller doucement autour — en cohérence avec le facteur de hauteur d’accélération habituel de $2/\pi$ utilisé pour les pompes simplex dans un dimensionnement de type API 675. `ramp(t)` fait monter la demande en douceur pendant la première seconde au lieu de passer instantanément au soutirage complet, comme une vraie pompe qui n’atteint pas sa vitesse immédiatement.

### États et paramètres

L’inertance, les coefficients de frottement et la longueur équivalente de chaque tronçon de tuyau proviennent de données réelles de géométrie de tuyaux et de raccords (diamètre intérieur, rugosité, viscosité, masse volumique, et une somme Le/D par tronçon couvrant coudes, tés, vannes et réductions), convertis en SI.

## Comportement attendu

En partant du repos (tous les débits à zéro, toutes les pressions à la valeur de repos propre du réservoir), le débit d’aspiration s’établit pendant environ les 1-2 premières secondes à mesure que l’inertie du fluide accélère, puis se stabilise en un motif pulsé régulier autour d’une moyenne convergée. Dans une simulation de référence jusqu’à 20 s (`globalTimeStep` 0,01 s, 120 sous-pas par nœud — la dynamique rapide pression/débit de ce système demande une résolution bien plus fine que la valeur par défaut habituelle des exemples thermiques), échantillonnée sur la fenêtre stabilisée (16-20 s) :

| Grandeur | Plage | Moyenne |
| --- | ---: | ---: |
| `npshHead` (m) | 3,58 – 3,95 | 3,76 |
| `npshDesign` (m, avec 1 m de marge de sécurité) | 2,61 – 2,93 | 2,76 |

`pressure` au nœud Pump pulse visiblement à la fréquence d’arbre propre de la pompe, ~1,65 Hz, une fois le débit établi, tandis que `pressureAveraged` et `npshHead` se stabilisent sur des valeurs stables en environ 10-15 s.

**Sur le réglage numérique propre du modèle** — les termes de stabilisation numérique de ce modèle (la note sur l’amortissement sous Inertance du fluide, et la capacité artificielle sous Capacité) ont été étudiés directement au lieu d’être laissés sans examen :

- Passer la forme d’onde de la pompe d’une ondulation douce à la sinusoïde redressée simple alternance, physiquement correcte (ci-dessus), a multiplié l’amplitude de la pulsation par environ 3, mais a laissé la marge *moyenne* pratiquement inchangée.
- Une estimation à la main de la contribution propre de l’amortissement linéaire ajouté aux débits de fonctionnement la situe autour de 2 m de perte de charge — près de 10 fois le frottement réel de Darcy-Weisbach (0,159 m au total). L’essentiel de la perte de charge de ce modèle au-delà du frottement réel est un surcoût de stabilisation numérique, pas de la physique.
- Diviser cet amortissement par deux a été testé directement : la marge moyenne stabilisée a *augmenté* (à ~4,5 m) au lieu de baisser, ce qui confirme que le terme d’amortissement réduit réellement la marge, et ne cache pas une réponse différente en dessous.
- Réduire la capacité artificielle (ce qui permettrait à la pression de réagir plus nettement aux déséquilibres de débit, un levier physiquement plus direct) a été tenté, mais s’est heurté à un mur pratique : une capacité assez petite pour changer sensiblement la réponse demande proportionnellement plus de sous-pas pour rester numériquement stable, et chaque sous-pas fait un aller-retour par le processus du fournisseur Python — une capacité divisée par 10 avec assez de sous-pas pour rester stable a fait durer une simulation de test de 3 s plus d’une minute, ce qui rend tout réglage supplémentaire peu pratique.

Réduire davantage cet écart numérique demanderait soit un fournisseur de soutirage de pompe en C++ (plutôt qu’en Python) pour rendre praticable une résolution numérique plus fine, soit un schéma d’intégration fondamentalement différent — deux choses hors du champ de cet exemple, signalées comme une vraie limite au lieu d’être passées sous silence.

## Simplifications

Une seule branche d’aspiration est modélisée (une simplification du pire cas), et non les branches de pompe parallèles supplémentaires d’un vrai skid multi-têtes. Chaque valeur de capacité est un choix artificiel de stabilité numérique (la méthode de Chorin), réglé pour un temps de stabilisation net et facile à observer plutôt que tiré de la compliance réelle du fluide ou du tuyau — et, d’après l’étude ci-dessus, réglé à une résolution plus grossière que celle qu’il faudrait pour séparer entièrement l’amortissement numérique de la vraie physique inertielle. Le terme d’amortissement linéaire ajouté sert à garder l’intégrateur explicite bien élevé en plus du frottement réel (et bien plus faible) de Darcy-Weisbach, et il a été confirmé (et pas seulement supposé) comme la source dominante de la perte de charge de ce modèle au-delà du frottement réel — ce n’est volontairement pas un effet physique revendiqué, et le guide ci-dessus indique sa taille estimée au lieu de la cacher.
