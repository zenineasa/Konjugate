<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Vue d’ensemble

Une pièce de 2,44 m de côté, d’après la section 4.2 de Zuo, Wetter, Tian, Li, Jin et Chen (2016) : de l’air à 22,2 °C entre par une fente sous le plafond d’un mur et sort par une fente au ras du sol du mur opposé, et un régulateur PI apporte de la chaleur à l’air pour maintenir la pièce à 30 °C. Le modèle contient deux pièces côte à côte, chacune avec sa propre copie du même régulateur. La première est la pièce parfaitement mélangée de la simulation des bâtiments, une seule température d’air pour toute la pièce, avec les chiffres de la pièce autonome de l’article. La seconde est la pièce calculée par OpenFOAM, son écoulement d’air et sa température dans 57 996 cellules, comme nœud de la suite OpenFOAM. La pièce mélangée a besoin de 614 W pour rester à 30 °C. La pièce OpenFOAM a besoin de 314 W, environ la moitié : la boîte chauffée posée sur son sol, que la pièce mélangée omet comme celle de l’article, lui donne environ 100 W, son plafond et ses murs prennent moins de chaleur que ne leur en fait prendre une seule température pour tout son air, et l’air qui sort au ras du sol est plus froid que la moyenne de la pièce et emporte moins de chaleur. Sa zone occupée, sous 1,22 m, est aussi plus froide que sa moyenne. Konjugate a calculé la pièce OpenFOAM à quatre puissances de chauffage et ajusté des équations sur l’état où elle se stabilisait ; l’exemple calcule les équations, il fonctionne donc partout, y compris dans l’édition web, avec ou sans la suite OpenFOAM. Avec la suite et OpenFOAM sur l’application de bureau, le nœud OpenFOAM exécute OpenFOAM lui-même.

## Structure du modèle

- **Well-mixed room :** un nœud à un état, la température de l’air `temperature`, qui part de 295,35 K (22,2 °C), la température de l’entrée. Sa partie propre est la chaleur que le débit d’air apporte et emporte et celle que son plafond, son sol et ses murs échangent avec lui.
- **OpenFOAM room :** un nœud exécuté par le programme de nœud de la suite OpenFOAM, avec le cas de l’exemple Ventilated room, paper's flow de la suite. Il lit `heating`, la chaleur apportée uniformément à l’air dans toutes ses cellules, en watts, et fixe trois états : `roomTemperature`, la température moyenne de l’air de la pièce, `occupiedTemperature`, la moyenne sous le dessus de la boîte posée au sol, à 1,22 m, et `outletTemperature`, la moyenne sur la sortie. Le nœud est utilisé dans sa version ajustée : une équation de `heating` pour chaque sortie, ajustée sur quatre calculs du cas, que le nœud conserve avec les équations. Les équations sont calculées, et ni la suite ni OpenFOAM ne sont chargés ni nécessaires.
- **Heating :** un nœud à un état, `heating`, la chaleur que reçoit la pièce OpenFOAM, fixée par son régulateur.
- **Deux régulateurs PI,** un pour chaque pièce, chacun de quatre nœuds : Error (la consigne moins la température de la pièce), Integral (l’intégrale de l’erreur), Demand (les actions proportionnelle et intégrale additionnées) et Heater (la demande bornée entre 0 et la limite du chauffage). Le Heater de chaque régulateur chauffe sa pièce par une relation appelée Heating.
- **Paramètres partagés :** chaque constante à un seul endroit, dans le tableau des paramètres. `Set point`, `Controller gain` et `Integral time` sont **Live**, si bien que dans l’application de bureau on peut les changer pendant la simulation, pour les deux pièces à la fois.
- **Configuration de simulation « Heating, 800 s » :** un pas et un échantillon toutes les 6 s, pendant 800 s. Les unités sont SI partout.

## Équations

### Les équations de bilan

La pièce mélangée, de volume $V$, où entre de l’air de masse volumique $\rho$ et de chaleur massique $c_p$ au débit $F$ et à la température $T_{in}$, avec la chaleur apportée $Q$ et son plafond, son sol et ses murs à températures fixes, qui échangent de la chaleur avec elle par un coefficient $h$ :

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

La version ajustée de la pièce OpenFOAM : les candidats que l’ajustement de Konjugate a présélectionnés, chacun un polynôme de la chaleur, la chaleur mise à l’échelle pour aller de −1 à 1 sur la plage ajustée, de 0 à 596 W :

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Chaque régulateur, avec l’erreur $e$ et son intégrale $I$ :

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

Le second terme de $dI/dt$ empêche l’intégrale de s’emballer tant que le chauffage est bloqué à 0 ou à sa limite ; il est nul sinon.

### En contributions de relations et termes sources

- Le terme source propre de la pièce mélangée apporte $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ à $\dot T$.
- Heater → Well-mixed room (Heating) apporte $Q/(\rho\, c_p V)$ à $\dot T$.
- Heater → Heating (Heating) fixe la chaleur reçue par la pièce OpenFOAM à $Q$.
- La version ajustée du nœud OpenFOAM en déduit $T_{room}$, $T_{occupied}$ et $T_{outlet}$ à chaque pas.
- Dans chaque régulateur : pièce → Error (Error) fixe $e$, Error → Integral (Integrating) apporte $e$ à $\dot I$, Demand → Integral (Anti-windup) y apporte $(Q - u_d)/K_p$, Error → Demand (Proportional) et Integral → Demand (Integral action) fixent $u_d$, et Demand → Heater (Limit) fixe $Q$.

**Paramètres** : de Zuo et al. (2016) : les 2,44 m de côté de la pièce, $V$ 14,53 m³ ; l’entrée à 22,2 °C, haute de 0,03 m le long du mur de 2,44 m, à 0,455 m/s, $F$ 0,0333 m³/s ; le plafond à 25,8 °C, le sol à 26,9 °C et les murs à 27,4 °C ; $h$ 3 W/(m² K), que donnent ses flux de chaleur à 30 °C (plus bas) ; et la consigne $T_{set}$ 30 °C. $A_c$ 5,954 m², $A_f$ 4,465 m² (le sol moins l’emprise de la boîte, de 1,22 m de côté) et $A_w$ 23,55 m² (les murs moins les deux fentes). $\rho$ 1,2 kg/m³ et $c_p$ 1006 J/(kg K). Les nôtres : le gain du régulateur $K_p$ 50 W/K et le temps d’intégration $T_i$ 60 s, que l’article ne donne pas, et la limite du chauffage $Q_{max}$ 4 kW, que suggère sa figure 14b ; les coefficients de la version ajustée, tirés de calculs de la pièce OpenFOAM, plus bas.

## Comportement attendu

La pièce mélangée part des 22,2 °C de l’entrée avec son chauffage à 390 W, se réchauffe avec une constante de temps d’environ deux minutes, atteint 30 °C à 312 s et culmine à 30,39 °C à 462 s, son chauffage au plus à 735 W, puis se stabilise à 30,08 °C avec 614 W vers 800 s. Sans chauffage, elle se stabiliserait à 25,7 °C, les 25,7 °C de l’article pour sa pièce autonome. À 30 °C, son mur est prend 45 W à l’air et son sol 42 W, les 45 W et 42 W de l’article (sa figure 14d), et l’air sortant 314 W.

La version ajustée de la pièce OpenFOAM est l’état où la pièce se stabilise pour une chaleur donnée ; elle répond donc en une fenêtre, sans les minutes que met l’air à se réchauffer : avec les premiers 390 W du régulateur, elle est tout de suite à 30,69 °C, le régulateur réduit, et elle oscille au-dessus et au-dessous de 30 °C pendant une demi-minute avant que l’intégrale ne la fasse monter régulièrement. Elle reste à moins de 0,1 °C de 30 °C dès 534 s et finit à 29,98 °C avec 314 W, sa zone occupée à 29,82 °C et sa sortie à 29,05 °C. Sans chauffage, elle se stabilise à 26,9 °C, contre les 26,8 °C de la simulation couplée de l’article.

La même pièce, maintenue à la même température par le même régulateur, demande donc environ la moitié de la chaleur dès que son air n’est plus supposé mélangé. Des 614 W de la pièce mélangée, l’air sortant emporte 314 W, et son plafond, son sol et ses murs en prennent 300 W. Dans la pièce OpenFOAM calculée en direct, de 600 à 800 s, la boîte donne 100 W, le plafond, le sol et les murs prennent 141 W, et l’air sort à 29,1 °C et emporte 278 W, pendant que la pièce, qui refroidit encore depuis plus de 30 °C, cède environ 40 W de la chaleur que contient son air.

Augmentez `Controller gain` et les deux pièces répondent plus vite, les oscillations de la pièce OpenFOAM grandissant. Au-delà d’environ 105 W/K, l’inverse de l’échauffement de sa version ajustée par watt, elle oscillerait davantage à chaque fenêtre au lieu de moins ; le réglage du gain s’arrête à 90 W/K. Réglez `Set point` entre 20 et 35 °C pour maintenir une autre température : en dessous des 25,7 °C et 26,9 °C où chaque pièce se stabilise sans chauffage, son chauffage reste éteint.

## Exécuter OpenFOAM en direct

La pièce OpenFOAM peut exécuter OpenFOAM lui-même au lieu de sa version ajustée, dans l’application de bureau :

1. Installez OpenFOAM (la v2512 d’openfoam.com est celle avec laquelle la suite a été vérifiée) et la suite OpenFOAM depuis Extensions.
2. Enregistrez l’exemple comme projet et placez à côté le dossier de l’exemple Ventilated room, paper's flow de la suite (`samples/ventilatedRoomPaper` dans la suite), nommé `ventilatedRoomPaper` ; ou choisissez ce dossier comme cas du nœud.
3. Sur la carte de la pièce OpenFOAM, choisissez Direct.

Chaque fenêtre de 6 s compte 60 pas de temps du cas de 0,1 s. Sur quatre cœurs d’un ordinateur portable de 2019, chaque fenêtre a pris environ 36 s, et les 800 s ont donc pris 82 minutes. En direct, la pièce se réchauffe en plusieurs minutes, ce que la version ajustée ne peut pas faire : elle atteint 30 °C à 210 s, dépasse jusqu’à 31,2 °C à 366 s, car son air se réchauffe encore quand le régulateur réduit, et elle est à 29,98 °C à 800 s avec 280 W, sa zone occupée à 29,68 °C, sans être encore stabilisée, sa chaleur remontant à mesure que s’épuise la chaleur de son dépassement. Réajuster… sur la carte recalcule la pièce à des puissances qu’il choisit et l’ajuste à nouveau, et Comparer direct et ajustée… montre ce que change la version ajustée.

## Simplifications

- **La régulation est la nôtre.** Zuo et al. relient un régulateur PI à la chaleur apportée à l’air de la pièce, comme ici, mais n’en donnent pas les gains. Les nôtres sont modestes parce que la pièce ajustée n’a pas de capacité thermique : elle est l’état où la pièce se stabilise pour une chaleur donnée, si bien qu’un gain supérieur à environ 105 W/K surcorrigerait à chaque fenêtre. Avec 50 W/K et 60 s, la pièce mélangée met cinq minutes à atteindre 30 °C, là où celle de l’article en met moins d’une ; la chaleur à laquelle chaque pièce se stabilise ne dépend pas des gains.
- **La version ajustée est l’état où la pièce se stabilise.** Créer une version ajustée… de Konjugate a calculé la pièce OpenFOAM à 0, 56, 394 et 596 W, chaque puissance maintenue 960 s, environ six constantes de temps de la pièce, et a pris la moyenne de chaque sortie sur les 120 dernières secondes, car les températures d’une pièce chauffée fluctuent jusqu’à un kelvin même une fois stabilisée. La température de la pièce suit une droite passant par les quatre calculs à 0,22 °C près, celle de la zone occupée une fonction quadratique à 0,04 °C près. À 30 °C, la droite est environ 0,1 °C sous les calculs, si bien que la pièce ajustée demande environ 10 W de plus qu’eux. La version ajustée omet comment la pièce y arrive : avec OpenFOAM en direct, la pièce se réchauffe en plusieurs minutes et dépasse (plus haut).
- **Deux pièces, un article.** L’article donne le débit d’air de la pièce comme 0,455 m/s à l’entrée, un tiers des 1,37 m/s de l’expérience de Wang et Chen (2009) dont elle s’inspire. Nous utilisons les 0,455 m/s de l’article. L’exemple Ventilated room de la suite, aux 1,37 m/s de l’expérience, se tient à 0,4 °C et 0,05 m/s des mesures de Wang et Chen.
- **La pièce chauffée de l’article ne s’équilibre pas.** La pièce autonome de l’article, à 30 °C, perd 45 W par son mur est et 42 W par son sol (sa figure 14d), ce qui, avec les températures des murs, donne $h$ 3 W/(m² K) et, avec le débit d’air de l’article, 614 W en tout, comme dans notre pièce mélangée. Sa figure 14b montre environ 1,0 kW, qui demanderait un débit d’air de 0,074 m³/s, plus du double de celui de l’article. Sa pièce couplée à 30 °C demande 1,8 kW, 3,2 °C au-dessus de ses 26,8 °C sans chauffage, environ 560 W par degré, là où notre pièce OpenFOAM demande environ 105 W par degré. Nous ne savons pas d’où vient l’écart.
- **La boîte est omise dans la pièce mélangée.** La pièce autonome de l’article omet la boîte chauffée posée au sol, et la nôtre aussi. La pièce OpenFOAM l’a, à 36,7 °C, et elle lui donne environ 100 W à 30 °C.
- **Chaleur apportée uniformément à l’air.** La chaleur entre dans chaque cellule de la pièce OpenFOAM en proportion de son volume, comme l’apporte le modèle couplé de l’article, et non depuis un radiateur placé en un endroit.
- **Les murs sont maintenus à températures fixes.** Leurs températures sont celles de l’expérience, et ils ne se réchauffent pas avec l’air. La turbulence de la pièce OpenFOAM est le modèle k-epsilon RNG avec lois de paroi ; la pièce couplée de l’article est calculée par un modèle de dynamique des fluides rapide (fast fluid dynamics), laminaire, sur 20 par 20 par 20 cellules.

## Sources

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381 : la pièce, ses modèles autonome et couplé, ses températures et flux de chaleur sans chauffage et maintenue à 30 °C (section 4), et la régulation PI de sa chaleur.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119 : l’expérience dont s’inspire la pièce, son écoulement d’air et ses températures mesurés.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631 : OpenFOAM, le code de notre pièce.
