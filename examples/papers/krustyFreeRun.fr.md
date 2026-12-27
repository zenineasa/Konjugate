<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Vue d’ensemble

La marche libre à 15 cents de KRUSTY, le réacteur à uranium que la NASA et Los Alamos ont testé au Nevada en 2018, telle que Poston, Gibson, McClure et Sanchez (2020) la décrivent. L’opérateur a relevé le réflecteur jusqu’à ce que le réacteur soit surcritique de 15,7 cents, puis l’a laissé faire. La puissance est montée d’un centième de watt avec une période de 51 s, a chauffé les 32 kg de combustible, et le combustible, en s’échauffant, s’est dilaté et a ramené le réacteur : la puissance a culminé à 3,77 kW au bout d’environ 12 minutes et demie puis est retombée, et le combustible s’est stabilisé vers 218 °C sans que personne n’intervienne. Le modèle a trois parties : la cinétique ponctuelle avec six groupes de neutrons retardés, une température globale pour le combustible, et le seul thermocouple qui lui était bien lié. La contre-réaction qui ramène le réacteur, c’est-à-dire la réactivité que perd le combustible en chauffant, vient de notre propre calcul Monte-Carlo avec OpenMC et non de l’article, et avec elle le modèle culmine 17 % au-dessus de la puissance mesurée et 19 °C au-dessus de la température mesurée, à peu près là où la contre-réaction de l’article lui-même le place.

## Structure du modèle

- **Core neutronics :** un nœud à sept états : la puissance de fission `power`, en watts, et six groupes de précurseurs `c1` à `c6`, chacun écrit comme la puissance que donneront ses neutrons retardés, en watts aussi. La puissance part de 0,0098 W, les précurseurs en phase avec elle sur la période de 51 s, comme pour un réacteur surcritique depuis longtemps.
- **Fuel :** un nœud à un état, la température du combustible `temperature`, partant de 292,15 K (19 °C), avec sa propre petite perte de chaleur vers la salle.
- **Thermocouple :** un nœud à un état, la lecture `reading` du thermocouple bien lié, qui suit le combustible avec un retard de 60 s.
- **Trois relations :** Temperature feedback (la température du combustible retire de la réactivité au cœur), Fission heating (la puissance chauffe le combustible) et Thermocouple contact (le combustible chauffe le thermocouple).
- **Paramètres partagés :** chaque constante en un seul endroit, dans le tableau Paramètres. `Reactivity inserted (dollars)` est **Live**, de 0 à 0,6, et peut donc être modifié pendant la simulation dans l’application de bureau.
- **Configuration de simulation « Free run, 34 minutes » :** Raide (Rosenbrock, cinquième ordre ; Rodas5P) avec une tolérance relative de 1e-8, un échantillon par seconde, sur 2040 s. Les unités sont SI partout, la réactivité en dollars.

## Équations

### Les équations de bilan

La cinétique ponctuelle, avec la réactivité en dollars, $\rho_{in}$ insérée et $\rho_{fb}(T)$ la contre-réaction du combustible :

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

La contre-réaction du combustible, quadratique en sa température :

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

Le combustible, chauffé par la fraction $f$ de la puissance de fission qu’il reçoit et perdant un peu vers la salle, avec une chaleur spécifique qui croît avec la température :

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

Le thermocouple :

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### En contributions de relations et termes sources

- Les termes sources propres du cœur donnent $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ à $\dot P$ et $a_i \beta P/\Lambda - \lambda_i C_i$ à chaque $\dot C_i$.
- Fuel → Core (Temperature feedback) donne $\rho_{fb}(T)\,\beta P/\Lambda$ à $\dot P$.
- Core → Fuel (Fission heating) donne $f P/(m\, c_p(T))$ à $\dot T$ ; le terme source propre du combustible donne $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) donne $(T - T_{tc})/\tau$ à $\dot T_{tc}$.

**Paramètres** : de Stolte et al. (2021), le benchmark des configurations critiques de KRUSTY : `betaEff` β 0,0069 et `generationTime` Λ 5,2 µs, et les 32,2 kg du combustible. Les six groupes de Keepin pour la fission rapide de U-235 : rendements 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 et constantes de décroissance 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, les 15,7 cents que donne la période mesurée. La chaleur spécifique de U-10Mo selon Burkes, Mickum et Wachs (2010), leur éq. 1 : 137, 0,0512 et 1,99e-5 en J/(kg K), soit 6,1 kJ/K pour le combustible à 800 °C (l’article de l’essai du système dit 6,0). `fuelFraction` 0,968 : 94 % de l’énergie de fission est déposée dans le combustible (article de l’essai du système), et la chaleur résiduelle ajoute environ 3 %. `lossCoefficient` 0,167 W/K, environ 30 W vers 200 °C (article des expériences critiques à chaud), `surroundings` 292,15 K, et `timeConstant` 60 s pour le thermocouple. Les nôtres : `fuelMass` vaut les 32,2 kg du combustible multipliés par 1,19, et `feedbackLinear` −0,00123636 et `feedbackQuadratic` −1,0915e-6 (en dollars par K et par K²) à partir de `referenceTemperature` 292,15 K, tous deux expliqués plus bas.

## Comportement attendu

La puissance monte avec une période de 51,5 s (51,1 s mesurée) depuis 0,0098 W et dépasse 1 kW au bout de 10 minutes, le combustible étant encore à 29 °C. La puissance culmine à 4,43 kW à 12,65 min (3,77 kW mesurés, 0,2 min plus tôt), quand le combustible, vers 110 °C, a repris 12,4 des 15,7 cents, puis retombe à 100 W vers 21 minutes et à une fraction de watt à la fin. Le combustible culmine à 236,8 °C au bout de 23 minutes, le thermocouple 0,1 °C en dessous une minute plus tard, contre 218 °C mesurés (le texte de l’article dit 220 °C) ; ensuite les deux refroidissent très lentement, la salle prenant 30 W et la puissance tombant en dessous. Combustible et thermocouple sont si proches au maximum parce que la température du combustible varie alors lentement, bien plus lentement que le retard de 60 s du thermocouple.

La température de pointe est fixée par la contre-réaction, la puissance de pointe par la masse chauffée. Avec la seule masse du combustible, 32,2 kg, le modèle culmine à 3,72 kW et toujours à 236 °C. Avec la contre-réaction du combustible donnée par l’article, numérisée depuis la figure 14 de l’article de l’essai du système et ajustée de la même façon ($a_1$ −0,0013714, $a_2$ −3,046e-7), il culmine à 4,18 kW et 234 °C, 16 °C au-dessus de la mesure et 3 °C en dessous du nôtre ; le modèle de Los Alamos, qui traite à part les colliers et les caloducs, était à 1 °C près.

Augmentez `Reactivity inserted (dollars)` pour voir une bouffée plus forte : les marches à 30 et 60 cents de l’article des expériences critiques à chaud ont culminé à des puissances plus élevées et, pour la marche à 60 cents, à 467 °C, où la cuve à vide et le réflecteur, que ce modèle laisse de côté, s’échauffent aussi et compensent sur des heures.

## Simplifications

- **La contre-réaction est la nôtre.** Nous avons construit un modèle simple du cœur dans OpenMC 0.16 avec les données ENDF/B-VIII.0 : l’anneau de combustible, les bouchons de BeO au-dessus et en dessous, le réflecteur radial en BeO et le blindage en acier, avec les dimensions et masses de Stolte et al., sans cuve à vide, colliers, caloducs ni air. Nous avons porté le combustible à 293, 400, 500, 600, 800, 1000 et 1200 K, en le laissant se dilater selon la dilatation thermique de Burkes, Mickum et Wachs (leur éq. 2, le coefficient moyen depuis la température ambiante) et en élargissant ses sections efficaces, et simulé 300 000 neutrons pour chacun de 100 lots actifs à chaque température, environ ±15 pcm. Une quadratique nulle à la température ambiante, ajustée aux sept points par l’ajusteur de Konjugate lui-même et pondérée par leur bruit, donne `feedbackLinear` et `feedbackQuadratic` : −0,13 cent par K à 300 K, jusqu’à −0,23 cent par K à 800 K, et 1,63 dollar de la température ambiante à 800 °C (l’article de l’essai du système donne 0,2 cent par °C à 800 °C et 1,42 dollar). La quadratique ne suit pas les points de près : la contre-réaction d’OpenMC change peu de 293 à 400 K puis chute plus vite, et la quadratique est trop forte de 0,05 dollar à 400 et 500 K, plus du double du bruit, et un peu trop faible à 800 et 1000 K. La dilatation en fait presque tout : à 600 K, la dilatation seule donne −0,43 dollar et l’élargissement Doppler seul +0,02 dollar, rien au-delà du bruit, comme on l’attend d’un réacteur rapide.
- **La façon dont le combustible se dilate compte autant que tout le reste.** Nous laissons le combustible croître vers le haut depuis sa base. Qu’il croisse plutôt vers le bas depuis son sommet, et la contre-réaction est 18 à 31 % plus faible, le modèle culminant à 297 °C ; qu’on relève le réflecteur radial de 2 cm, au ras du sommet du combustible, et elle est 17 % plus forte, le modèle culminant à 209 °C. Le vrai combustible est tenu par des colliers et repose sur un support, et aucun des deux choix n’est exactement lui ; les 218 °C mesurés sont dans cette plage et notre choix tombe 19 °C au-dessus, et la plage, large d’environ 90 °C, est la mesure honnête de ce qu’un modèle aussi simple peut dire.
- **La masse chauffée dépasse de 19 % celle du combustible.** La puissance mesurée, intégrée sur la bouffée, apporte environ 1090 kJ au cœur, ce qui chaufferait le combustible nu à environ 250 °C et non 218 °C ; environ 19 % de masse en plus de celle du combustible (ses colliers et les parois des caloducs) chauffe donc avec lui. Nous le tirons de la mesure et l’ajoutons au combustible, avec la chaleur spécifique du combustible. Cela change la puissance de pointe et laisse la température de pointe où elle était.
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
