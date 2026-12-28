<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Vue d’ensemble

La marche libre à 15 cents de KRUSTY, le réacteur à uranium que la NASA et Los Alamos ont testé au Nevada en 2018, telle que Poston, Gibson, McClure et Sanchez (2020) la décrivent. L’opérateur a relevé le réflecteur jusqu’à ce que le réacteur soit surcritique de 15,7 cents, puis l’a laissé faire. La puissance est montée d’un centième de watt avec une période de 51 s, a chauffé les 32 kg de combustible, et le combustible, en s’échauffant, s’est dilaté et a ramené le réacteur : la puissance a culminé à 3,77 kW au bout d’environ 12 minutes et demie puis est retombée, et le combustible s’est stabilisé vers 218 °C sans que personne n’intervienne. Le modèle a cinq parties : la cinétique ponctuelle avec six groupes de neutrons retardés, une température globale pour le combustible, une pour la structure qu’il chauffe (ses colliers et les parois des caloducs), le seul thermocouple qui était bien lié au combustible, et un modèle Monte-Carlo du cœur dans OpenMC, qui donne le k effectif du réacteur à la température du combustible. Konjugate a exécuté ce modèle OpenMC à huit températures du combustible et ajusté une équation à ce qu’il a donné ; l’exemple utilise l’équation, et fonctionne donc partout, édition web comprise, avec ou sans OpenMC, et avec elle le modèle culmine 5 % au-dessus de la puissance mesurée et 2 °C au-dessus de la température mesurée. Un nombre vient de la mesure elle-même : la vitesse à laquelle la structure prend la chaleur du combustible.

## Structure du modèle

- **Core neutronics :** un nœud à sept états : la puissance de fission `power`, en watts, et six groupes de précurseurs `c1` à `c6`, chacun écrit comme la puissance que donneront ses neutrons retardés, en watts aussi. La puissance part de 0,0098 W, les précurseurs en phase avec elle sur la période de 51 s, comme pour un réacteur surcritique depuis longtemps.
- **Fuel :** un nœud à un état, la température du combustible `temperature`, partant de 292,15 K (19 °C), avec sa propre petite perte de chaleur vers la salle.
- **Structure :** un nœud à un état, la température `temperature` des colliers et des parois des caloducs que le combustible chauffe, partant de 292,15 K ; elle ne reçoit de chaleur que du combustible.
- **Thermocouple :** un nœud à un état, la lecture `reading` du thermocouple bien lié, qui suit le combustible avec un retard de 60 s.
- **OpenMC :** un nœud exécuté par le programme de nœud de la suite OpenMC, qui lit la température du combustible comme `fuelTemperature` et fixe deux états : `keff`, le k effectif du réacteur, et `keffStdDev`, son écart type Monte-Carlo. À chaque calcul, le programme reconstruit le cœur à partir du `build.py` de son dossier de modèle, avec le combustible dilaté comme il l’est à cette température. Le nœud utilise sa version ajustée : une équation de `fuelTemperature` ajustée à huit exécutions du programme, que le nœud garde avec l’équation. C’est l’équation qui est calculée, et OpenMC n’est ni chargé ni nécessaire.
- **Cinq relations :** Temperature feedback (le k effectif d’OpenMC fixe la réactivité du cœur), Fission heating (la puissance chauffe le combustible), Thermocouple contact (le combustible chauffe le thermocouple), et Heat into the structure et Heat out of the fuel (le combustible et la structure échangent de la chaleur par une conductance, une relation pour chaque bout).
- **Paramètres partagés :** chaque constante en un seul endroit, dans le tableau Paramètres. `Reactivity inserted (dollars)` est **Live**, de 0 à 0,6, et peut donc être modifié pendant la simulation dans l’application de bureau.
- **Configuration de simulation « Free run, 34 minutes » :** Raide (Rosenbrock, cinquième ordre ; Rodas5P) avec une tolérance relative de 1e-8, un échantillon par seconde, sur 2040 s. Les unités sont SI partout, la réactivité insérée en dollars.

## Équations

### Les équations de bilan

La cinétique ponctuelle, avec $\rho_{in}$ insérée, en dollars, et $\rho_{fb}$ la contre-réaction du combustible :

$$\frac{dP}{dt} = \frac{(\rho_{in} - 1)\,\beta + \rho_{fb}}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La contre-réaction du combustible, à partir du k effectif à sa température $T$ et à la température ambiante :

$$\rho_{fb} = \frac{1}{k_{room}} - \frac{1}{k(T)}$$

Le k effectif, la version ajustée du nœud OpenMC : le candidat que l’ajustement de Konjugate a présélectionné, le logarithme de k comme une quadratique en $\sqrt{T}$, la racine mise à l’échelle pour aller de −1 à 1 sur les températures ajustées, de 290 à 1200 K :

$$k(T) = \exp\left(c_0 + c_1 u + c_2 u^2\right), \qquad u = \frac{2\sqrt{T} - \sqrt{290} - \sqrt{1200}}{\sqrt{1200} - \sqrt{290}}$$

Le combustible, chauffé par la fraction $f$ de la puissance de fission qu’il reçoit, perdant un peu vers la salle et la chaleur $G (T - T_s)$ vers sa structure, avec une chaleur spécifique qui croît avec la température :

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

La structure, de masse $m_s$, avec la chaleur spécifique du combustible :

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

Le thermocouple :

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### En contributions de relations et termes sources

- Les termes sources propres du cœur donnent $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ à $\dot P$ et $a_i \beta P/\Lambda - \lambda_i C_i$ à chaque $\dot C_i$.
- La version ajustée du nœud OpenMC fixe $k$ à $k(T)$ à chaque pas.
- OpenMC → Core (Temperature feedback) donne $(1/k_{room} - 1/k)\,P/\Lambda$ à $\dot P$.
- Core → Fuel (Fission heating) donne $f P/(m\, c_p(T))$ à $\dot T$ ; le terme source propre du combustible donne $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) donne $(T - T_{tc})/\tau$ à $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) donne $G (T - T_s)/(m_s\, c_p(T_s))$ à $\dot T_s$, et Structure → Fuel (Heat out of the fuel) donne $G (T_s - T)/(m\, c_p(T))$ à $\dot T$.

**Paramètres** : de Stolte et al. (2021), le benchmark des configurations critiques de KRUSTY : `betaEff` β 0,0069 et `generationTime` Λ 5,2 µs, et les 32,2 kg du combustible. Les six groupes de Keepin pour la fission rapide de l’U-235 : rendements 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 et constantes de décroissance 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, les 15,7 cents que donne la période mesurée. La chaleur spécifique de l’U-10Mo selon Burkes, Mickum et Wachs (2010), leur éq. 1 : 137, 0,0512 et 1,99e-5 en J/(kg K), ce qui donne 6,1 kJ/K pour le combustible à 800 °C (l’article de l’essai du système dit 6,0). `fuelFraction` 0,968 : 94 % de l’énergie de fission est déposée dans le combustible (article de l’essai du système), et la chaleur résiduelle ajoute environ 3 %. `lossCoefficient` 0,167 W/K, environ 30 W vers 200 °C (article des expériences critiques à chaud), `surroundings` 292,15 K et `timeConstant` 60 s pour le thermocouple. Les nôtres : `structureMass` 6,118 kg (19 % des 32,2 kg du combustible) et `conductance` 1,935 W/K (la structure suit le combustible en 450 s à 100 °C), tous deux expliqués plus bas ; $c_0$ −0,037594, $c_1$ −0,0068242 et $c_2$ −0,0023408 de la version ajustée ; et `keffRoom` 0,9674165, le k effectif ajusté à 292,15 K, pour que la contre-réaction soit nulle au départ.

## Comportement attendu

La puissance monte avec une période de 51,4 s (51,1 s mesurée) depuis 0,0098 W et dépasse 1 kW au bout de 10 minutes, le combustible étant encore à 31 °C. La puissance culmine à 3,97 kW à 12,45 min (3,77 kW mesurés, au même moment), quand le combustible, vers 111 °C, a repris 12,2 des 15,7 cents, puis retombe à 100 W vers 21 minutes et à une fraction de watt à la fin. Le combustible culmine à 220,3 °C au bout de 19 minutes, le thermocouple 0,8 °C en dessous une minute et demie plus tard, contre 218 °C mesurés à 24 minutes (le texte de l’article dit 220 °C) ; ensuite les deux refroidissent lentement, le combustible jusqu’à 207 °C à la fin (212 °C mesurés), la structure, qui chauffe encore, prenant sa chaleur et la salle 30 W. Combustible et thermocouple sont si proches au maximum parce que la température du combustible varie alors lentement, bien plus lentement que le retard de 60 s du thermocouple.

La puissance de pointe est fixée par la contre-réaction et par la vitesse à laquelle le combustible lui-même chauffe ; la température ensuite, aussi par la structure. Chauffez la structure d’un seul bloc avec le combustible et le modèle culmine à 4,60 kW et 233 °C ; retirez-la et il culmine à 3,87 kW et 233 °C. La masse de la structure fixe la température, et la lenteur avec laquelle elle prend sa chaleur laisse la puissance culminer presque comme si elle n’était pas là. Avec la contre-réaction du combustible donnée par l’article, numérisée depuis la figure 14 de l’article de l’essai du système et ajustée comme une quadratique en dollars ($a_1$ −0,0013714 par K, $a_2$ −3,046e-7 par K²), le modèle culmine à 3,63 kW et 220,5 °C, plus près de la puissance mesurée qu’avec la nôtre ; le modèle de Los Alamos, qui traite à part les colliers et les caloducs, était à 1 °C près.

Augmentez `Reactivity inserted (dollars)` pour voir une bouffée plus forte : les marches à 30 et 60 cents de l’article des expériences critiques à chaud ont culminé à des puissances plus élevées et, pour la marche à 60 cents, à 467 °C, où la cuve à vide et le réflecteur, que ce modèle laisse de côté, s’échauffent aussi et compensent sur des heures. La version ajustée couvre le combustible de 290 à 1200 K, et une simulation qui le chauffe au-delà le signale.

## Exécuter OpenMC en direct

Le nœud OpenMC peut exécuter OpenMC lui-même au lieu de sa version ajustée, dans l’application de bureau :

1. Installez la suite OpenMC depuis Extensions, et donnez à Konjugate un Python avec OpenMC et ses données nucléaires (Réglages › Fournisseurs), ou indiquez le `cross_sections.xml` des données dans le réglage Cross sections du nœud.
2. Enregistrez l’exemple comme projet, et placez à côté le dossier d’exemple `krusty` de la suite (`samples/krusty` dans la suite, qui contient `build.py`), sous le nom `krusty` ; ou choisissez ce dossier comme Model folder du nœud.
3. Sur la carte du nœud OpenMC, choisissez Direct.

Sur le bureau, le tutoriel « Exécuter OpenMC dans un modèle », sous Tutoriels sur cet exemple à la fin de ce guide, vous fait suivre ces étapes avec des calculs plus rapides, une courte simulation en direct et Comparer direct et ajustée.

Avec la précision de l’ajustement (300 000 neutrons pour chacun de 100 lots actifs), un calcul prend environ 11 minutes avec 8 fils d’exécution, et le nœud calcule une fois par minute de temps simulé, si bien que la marche libre prend environ 6 heures. Moins de particules la rendent plus rapide et chaque k effectif plus bruité : 15,7 cents ne font qu’environ 108 pcm, si bien qu’avec beaucoup de bruit la simulation suit le bruit. Réajuster… sur la carte exécute de nouveau le nœud sur une plage de températures et l’ajuste de nouveau, et Comparer direct et ajustée… montre ce que la version ajustée change.

## Simplifications

- **La contre-réaction est la nôtre.** Nous avons construit un modèle simple du cœur dans OpenMC 0.16 avec les données ENDF/B-VIII.0, le `build.py` de la suite : l’anneau de combustible, les bouchons de BeO au-dessus et en dessous, le réflecteur radial en BeO et le blindage en acier, avec les dimensions et masses de Stolte et al., sans cuve à vide, colliers, caloducs ni air. À chaque température, le combustible se dilate selon la dilatation thermique de Burkes, Mickum et Wachs (leur éq. 2, le coefficient moyen depuis la température ambiante), vers le haut depuis sa base, et ses sections efficaces sont élargies. Créer une version ajustée… de Konjugate l’a exécuté à huit températures qu’il a choisies entre 290 et 1200 K, avec 300 000 neutrons pour chacun de 100 lots actifs à chacune, environ ±16 pcm, et a ajusté des équations pondérées par ce bruit ; chaque exécution est à moins de 1,4 écart type de l’équation retenue. Elle donne −0,11 cent par K à 300 K, jusqu’à −0,25 cent par K à 800 K, et 1,70 dollar de la température ambiante à 800 °C (l’article de l’essai du système donne 0,2 cent par °C à 800 °C et 1,42 dollar). La dilatation en fait presque tout : à 600 K, la dilatation seule donne −0,43 dollar et l’élargissement Doppler seul +0,02 dollar, rien au-delà du bruit, comme on l’attend d’un réacteur rapide.
- **Le choix de l’équation compte.** La simulation part seulement 15,7 cents, environ 108 pcm, au-dessus du critique, et la valeur de l’équation à la température ambiante fixe le point de départ de la contre-réaction ; des équations qui suivent toutes les huit exécutions à leur bruit près donnent donc des simulations différentes : celles que l’ajustement de Konjugate juge presque aussi bonnes que la meilleure culminent de 3,28 à 3,97 kW et de 199 à 220 °C, et une quadratique en $T$ essayée d’abord, qui suit moins bien les exécutions, à 3,19 kW et 194 °C. Nous avons gardé celle que Konjugate a présélectionnée. Davantage d’exécutions près de la température ambiante réduiraient l’écart.
- **La façon dont le combustible se dilate compte autant que tout le reste.** Nous laissons le combustible croître vers le haut depuis sa base. Qu’il croisse plutôt vers le bas depuis son sommet, et la contre-réaction est 18 à 31 % plus faible, le modèle culminant à 272 °C ; qu’on relève le réflecteur radial de 2 cm, au ras du sommet du combustible, et elle est 17 % plus forte, le modèle culminant à 196 °C. Le vrai combustible est tenu par des colliers et repose sur un support, et aucun des deux choix n’est exactement lui ; les 218 °C mesurés sont dans cette plage et notre choix tombe 2 °C au-dessus, et la plage, large d’environ 75 °C, est la mesure honnête de ce qu’un modèle aussi simple peut dire.
- **La structure vient de la mesure.** La puissance mesurée, intégrée sur la bouffée, apporte environ 1090 kJ au cœur, ce qui chaufferait le combustible nu à environ 250 °C et non 218 °C ; environ 19 % de masse en plus de celle du combustible (ses colliers et les parois des caloducs) chauffe donc avec lui. Nous lui donnons la chaleur spécifique du combustible et la laissons prendre la chaleur du combustible par une conductance, réglée pour qu’elle le suive en 450 s. Ce temps est choisi, non calculé : nous l’avons choisi d’après la puissance mesurée et le thermocouple avec un calcul antérieur de la contre-réaction, et avec celui-ci, 300 à 600 s donnent des pointes de 3,95 à 4,02 kW et de 219 à 222 °C, si bien que le choix dans cette plage compte peu. Chauffée d’un seul bloc avec le combustible, la structure ralentit son échauffement pendant la bouffée, la contre-réaction arrive tard, et le modèle culmine 22 % au-dessus de la puissance mesurée.
- **Une seule température pour le combustible.** Le combustible est un bloc ; son centre et son bord, son haut et son bas sont à une même température. Le thermocouple est un retard sur elle, pas un modèle de son emplacement.
- **Seul le combustible contre-réagit.** La cuve à vide et le réflecteur radial changent aussi la réactivité en s’échauffant, mais ils mettent des heures à chauffer (article de l’essai du système, figure 14), et la simulation dure 34 minutes.
- **Le point de départ.** La figure 6 de l’article montre la puissance depuis 0,0098 W à −3,88 min sur son axe ; notre simulation commence là, à 0 s, si bien que les temps de l’article sont les nôtres moins 3,88 min. Les précurseurs partent en phase avec la puissance sur la période, comme le donne l’équation de l’inhour pour 15,7 cents.

## Sources

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88 : la marche libre à 15 cents, sa puissance mesurée (figures 6 et 7) et ses températures de thermocouple, sa période, et la perte de chaleur.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117 : la part de l’énergie de fission prise par le combustible, sa masse thermique, et la réactivité en fonction de la température du combustible, de la cuve à vide et du réflecteur (figure 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology : β, Λ, et la géométrie et les masses de notre modèle OpenMC.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory : la chaleur spécifique et la dilatation thermique du combustible.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley : les six groupes de neutrons retardés pour la fission rapide de U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97 : le code de notre calcul de contre-réaction.
