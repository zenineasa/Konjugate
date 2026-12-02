<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tank Calibration

## Vue d’ensemble

Un réservoir de 50 kg d’eau est chauffé par une résistance électrique de 1 kW et perd de la chaleur vers la pièce, mais les deux nombres qui décident de son comportement (la quantité de chaleur qu’il faut pour réchauffer le réservoir, et la vitesse à laquelle il perd sa chaleur) sont mal connus. Cet exemple sert à essayer l’Identification de paramètres : le modèle part de valeurs fausses pour les deux, et huit heures de températures d’eau mesurées sont fournies pour que l’identification retrouve les bonnes valeurs.

## Structure du modèle

- **Water tank :** la température de l’eau, au départ celle de la pièce, 293,15 K
- **Electric heater :** un flux de chaleur fixe de 1 kW
- **Ambient air :** une frontière à température fixe de 293,15 K
- **Heater input / Ambient heat loss :** les deux relations thermiques, qui modifient toutes deux la température du réservoir
- **Water thermal capacitance :** un *paramètre partagé*, utilisé par les deux relations : l’ajuster les modifie donc toutes deux à la fois
- **Heat loss coefficient :** un paramètre de la relation Ambient heat loss

Les deux inconnues sont déjà marquées **Ajustable**, avec la plage que chacune peut prendre : la capacité entre 100 000 et 600 000 J/K, le coefficient de perte de chaleur entre 2 et 60 W/K. Le modèle part des valeurs 300 000 J/K et 10 W/K.

## Équations

Le réservoir est réchauffé par la résistance et échange de la chaleur avec la pièce :

$$C\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

En deux relations, chacune s’ajoutant à la température du réservoir :

$$\dot{T} = \frac{Q_{heater}}{C} \quad\text{— \textbf{Heater input}}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C} \quad\text{— \textbf{Ambient heat loss}}$$

Le réservoir se réchauffe d’abord à $Q/C$, quelle que soit la perte, et se stabilise à $T_{ambient} + Q/UA$. Le début des mesures dit donc ce que vaut $C$ et la fin ce que vaut $UA$ : c’est pourquoi les deux peuvent être trouvés à partir d’une seule simulation.

## L’étalonner

1. **Enregistrez les mesures.** Copiez le tableau ci-dessous dans un fichier texte et enregistrez-le sous le nom `tank.csv`. Une ligne correspond à une mesure toutes les 10 minutes pendant huit heures.
2. **Ouvrez Identification de paramètres** depuis la barre d’outils et choisissez `tank.csv`. La colonne `tankTemperature` est associée à la *Water temperature* du réservoir par son nom, et les deux inconnues apparaissent comme paramètres ajustables avec leurs plages.
3. **Lancer l’ajustement.** Avant de commencer, la carte chronomètre une simulation et indique combien de temps l’ajustement complet devrait prendre. Pendant qu’il tourne, le graphique montre l’erreur de chaque simulation essayée et la meilleure jusqu’ici, avec à côté les meilleures valeurs trouvées. Ce modèle est petit : l’optimiseur par défaut termine en une fraction de seconde.
4. **Vérifiez.** Les valeurs ajustées devraient être proches de **209 000 J/K** et **20 W/K**, celles avec lesquelles les mesures ont été produites ; le graphique compare les températures mesurées à celles du modèle. Appuyez sur **Appliquer les valeurs ajustées** pour les mettre dans le modèle, et lancez-le pour le voir suivre les données.
5. **Pour observer une recherche plus longue,** choisissez l’optimiseur global (ISRES) et autorisez 20 000 simulations. Le graphique se remplit alors au fil de la recherche et les nombres à côté continuent de bouger. Appuyez sur **Arrêter et utiliser le meilleur jusqu’ici** quand vous voulez : les meilleures valeurs trouvées sont conservées et peuvent être appliquées, même si la recherche a été interrompue.

```csv
time,tankTemperature
0,292.99
600,296.12
1200,298.58
1800,301.30
2400,303.96
3000,306.03
3600,308.22
4200,310.14
4800,311.93
5400,313.77
6000,315.47
6600,317.18
7200,318.41
7800,320.03
8400,321.32
9000,322.45
9600,323.76
10200,324.87
10800,325.97
11400,326.92
12000,327.88
12600,328.69
13200,329.57
13800,330.36
14400,330.98
15000,331.67
15600,332.31
16200,332.99
16800,333.68
17400,334.23
18000,334.51
18600,335.34
19200,335.71
19800,336.24
20400,336.61
21000,336.91
21600,337.06
22200,337.65
22800,337.88
23400,338.14
24000,338.79
24600,338.79
25200,339.00
25800,339.36
26400,339.47
27000,339.52
27600,339.97
28200,339.94
28800,340.30
```

## Comportement attendu

À partir des valeurs de départ, le modèle se réchauffe trop lentement et se stabilise trop haut, bien loin des mesures. Après l’identification, il passe par elles à moins du bruit des mesures, environ 0,15 K, en se réchauffant de 293 K à environ 340 K à la fin des huit heures, et monte encore lentement vers 343 K.

## Essayer plutôt un objectif

La même carte peut ajuster vers un but plutôt que vers des données. Choisissez **Optimiser un objectif**, réglez le but sur **Maximiser**, et écrivez l’objectif dans l’éditeur, qui fonctionne comme l’équation d’une relation : cliquez sur **final** sous Résumés sur la simulation, puis sur Water tank · Water temperature sous États, pour qu’il se lise comme la valeur finale de la température de l’eau. Réglez chaque simulation sur 28800 s avec un pas de 600 s et lancez-la : la recherche pousse les deux paramètres à leurs bornes inférieures, car une masse thermique plus petite se réchauffe plus vite et un coefficient de perte plus petit perd moins de chaleur, et le graphique de progression montre la température finale qui monte au lieu d’une erreur qui baisse. Ajoutez une limite avec le plus à côté de Limites, par exemple le max de la température de l’eau qui reste au plus à 340, et relancez pour voir la recherche se stabiliser juste en dessous. N’appliquez un résultat que si vous voulez le garder ; c’est le modèle étalonné qu’il faut garder.

## Écrire l’objectif comme un programme

Certains buts ne sont pas une formule : le temps que met l’eau à se stabiliser près d’une température, ou de combien elle la dépasse. Sous **Optimiser un objectif**, choisissez **Programme Python** (ou **Programme C++**) et partez de l’un des modèles. **Erreur quadratique par rapport aux données mesurées** reprend l’étalonnage, écrit comme un programme : ajoutez les données mesurées, gardez ses deux clés associées à Water tank · Water temperature et à la colonne mesurée, et lancez-le : il trouve les mêmes 209000 J/K et 20 W/K. **Temps d’établissement vers une cible** lit une clé, la réponse, et renvoie au bout de combien de temps après le départ elle reste à moins de 2 % de la cible ; fixez la cible dans le programme, associez la clé à la température de l’eau, choisissez **Minimiser** et lancez-le pour voir quel réservoir se stabilise le plus tôt. Le programme s’exécute dans un processus à part, démarré une seule fois pour toute l’identification : une erreur dans le programme fait donc échouer un essai, avec son message affiché, et jamais l’application.

## Simplifications

L’eau est parfaitement mélangée, la température de la pièce et la puissance de la résistance restent fixes, et les mesures sont synthétiques : la sortie du modèle lui-même avec les vraies valeurs, plus un peu de bruit aléatoire.
