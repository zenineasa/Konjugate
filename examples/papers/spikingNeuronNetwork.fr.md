<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Vue d’ensemble

Mille neurones modèles, dont chaque impulsion atteint tous les autres avec un poids propre, et un peu de bruit venu du thalamus : le réseau du modèle simple de neurones à impulsions d’Eugene Izhikevich (2003), sa figure 3, construit exactement comme le construit le programme imprimé dans l’article. Quatre neurones sur cinq sont excitateurs, du régulier au chattering ; les autres sont inhibiteurs, du rapide au bas seuil ; chacun tire ses quatre nombres au hasard, et chacune des 999 000 connexions son propre poids, comme les tire le programme de l’article. Rien dans le câblage n’est rythmique et aucun neurone n’est un stimulateur, et pourtant le réseau décharge en salves : presque tous les neurones à la fois au départ, puis encore et encore, environ neuf fois par seconde, le rythme alpha, et en paires rapides espacées d’environ 20 à 35 ms, le rythme gamma, comme le fait le cortex d’une personne éveillée. Chaque neurone décharge entre 7 et 8 fois dans la seconde que couvre le calcul. Exécuté à côté du propre programme de l’article avec les mêmes neurones, poids et bruit, le modèle donne chaque impulsion à la même milliseconde et, ses sommes faites dans le même ordre, chaque potentiel de membrane jusqu’au dernier bit.

## Structure du modèle

- **Mille neurones, un nœud chacun :** Neuron 1 à Neuron 800 sont excitateurs et Neuron 801 à Neuron 1000 inhibiteurs, numérotés comme dans le raster de l’article et disposés sur une grille, 40 par rangée, les inhibiteurs dans les rangées du haut. Chacun a les équations de l’article avec ses propres a, b, c et d, et quatre états : le potentiel de membrane v en mV, la variable de récupération u, le compte de ses impulsions n et son entrée synaptique s, ce que les impulsions de la dernière milliseconde ajoutent à son courant. Le temps est en millisecondes, une milliseconde écrite comme une seconde.
- **Synapses, un tableau de relations :** une relation écrite une fois pour chaque paire ordonnée de neurones, 999 000 membres, chacun avec son propre poids $S_{ij}$, une colonne des valeurs du tableau (docs/relationshipArrays.md). Quand le neurone j décharge, le s du neurone i gagne $S_{ij}$. Sa carte montre la définition une fois et liste les membres, et **Trouver un membre** en trouve un par ses deux neurones (« 17 42 »).
- **Thalamus, un nœud avec un programme :** chaque milliseconde, il tire le courant de chaque neurone d’une loi normale, d’écart 5 pour un neurone excitateur et 2 pour un inhibiteur, et le garde jusqu’à la suivante. Son programme est en Python, avec un flux aléatoire à graine, si bien que chaque calcul, sur chaque ordinateur, tire les mêmes nombres. « Thalamic input to neuron k » ajoute le courant au v du neurone.
- **Network et Spike count :** l’unique état de Network, **All spikes** N, compte chaque impulsion de chaque neurone depuis le départ, par un second petit tableau, Spike count, un membre par neurone. Il lit les neurones et n’en change rien : il est là pour être tracé.
- **Paramètres partagés, Live :** **Excitatory input spread** $\sigma_E$ = 5 et **Inhibitory input spread** $\sigma_I$ = 2, le bruit thalamique. Dans l’application de bureau, chacun peut être changé pendant le calcul.
- **Configuration de calcul « One second, as in figure 3 » :** Euler, node by node, avec un pas global de 1 ms, la milliseconde de l’article, chaque neurone en deux sous-pas de 0,5 ms, les demi-pas de l’article, échantillonné chaque milliseconde, sur 1000 ms. Le calcul prend environ deux minutes, dans l’application de bureau comme dans un navigateur ; le résultat fait environ 110 Mo.

## Équations

### Chaque neurone

Les équations (1) et (2) de l’article, sa réinitialisation (3), son entrée thalamique $I$ et son entrée synaptique $s$ :

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ est vrai sur la milliseconde et non à sa moitié, si bien que ces réinitialisations sont lues une fois par milliseconde, à la fin du second sous-pas d’un neurone, là où le programme de l’article fait son travail d’une fois par milliseconde. La borne de 100 000 mV ne se déclenche jamais au pas de l’article, où les deux demi-pas portent v à au plus environ 1650 mV ; à un pas plus fin, $0.04\,v^2$ porterait v au-delà de 30 jusqu’à l’infini dans la milliseconde, et la borne en fait aussitôt une impulsion. u n’a pas de taux : il bouge une fois par milliseconde, de $a\,(b\,v - u)$ à partir du v atteint par les deux demi-pas, comme dans le programme de l’article, et une impulsion y ajoute d. L’impulsion propre d’un neurone lui donne son propre poids $S_{ii}$, car la S de l’article a une diagonale : un tableau n’a pas de membre d’un nœud vers lui-même, c’est donc une réinitialisation propre du neurone. Quand une affectation et un coup (kick) d’un même état se déclenchent au même instant, le coup s’ajoute à la valeur affectée, donc $u^{+} = u + a\,(b\,v - u) + d$ lors d’une impulsion et $s^{+} = 0 + S_{ii}$.

Le programme de l’article tire au hasard un $r$ entre 0 et 1 pour chaque neurone. Un neurone excitateur a $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ et $d = 8 - 6\,r^2$ : $r = 0$ est régulier et $r = 1$ chattering, et $r^2$ rend la plupart réguliers. Un neurone inhibiteur a $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ et $d = 2$ : du bas seuil en $r = 0$ au rapide en $r = 1$. Chaque neurone part de $v = -65$ et $u = b\,v$, comme dans l’article. La carte d’un neurone indique son $r$.

### Une impulsion qui atteint chaque neurone

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

pour chaque membre de Synapses, du neurone j au neurone i. Les poids sont la $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$ de l’article : entre 0 et 0,5 depuis un neurone excitateur, entre −1 et 0 depuis un inhibiteur, tirés colonne par colonne après les $r$ des neurones, d’un même flux à graine, à quatre chiffres significatifs. Sous Euler, node by node, les réinitialisations d’une relation sont lues à la fin de chaque pas global, après celles des neurones eux-mêmes : le franchissement compare v au début du pas à v tel que l’a laissé le second sous-pas du neurone, avant sa propre réinitialisation, et voit donc chaque impulsion une fois, et chaque impulsion d’une milliseconde ajoute son poids au s de tous les autres neurones après que s est revenu à 0. s est ensuite gardé pendant la milliseconde suivante, comme le programme de l’article garde son courant I.

## Le programme de l’article, ligne par ligne

Le programme MATLAB de l’article fait, chaque milliseconde :

| Le programme de l’article | Dans le modèle |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, son courant gardé pendant la milliseconde |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | les réinitialisations de chaque neurone sur la milliseconde |
| `I = I+sum(S(:,fired),2);` | Synapses et le $S_{ii}$ propre du neurone, dans s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` deux fois | l’équation de v, Euler explicite, deux sous-pas de 0,5 ms |
| `u = u+a.*(b.*v-u);` | la réinitialisation de u sur la milliseconde |

Écrit en JavaScript et nourri des neurones et des poids du modèle et des courants qu’a tirés son Thalamus, le programme de l’article donne les mêmes impulsions que le modèle, les mêmes neurones aux mêmes millisecondes, 7555 avant la dernière milliseconde, et le même potentiel de membrane pour chaque neurone à chaque milliseconde, jusqu’au dernier bit, dès que sa somme de l’entrée synaptique est faite dans l’ordre où le modèle l’additionne (d’abord le poids propre du neurone, puis les autres dans l’ordre du tableau). Additionnés dans l’ordre propre du programme, les potentiels diffèrent d’un arrondi et les impulsions restent les mêmes. `tests/engine/spikingNeuronNetwork.mjs` le vérifie à 72 neurones à chaque construction du moteur.

## Comportement attendu

La figure 3 de l’article montre les impulsions des mille neurones sur une seconde, et une « dynamique asynchrone de type cortical » : chaque neurone décharge irrégulièrement, environ 8 fois par seconde, et les lignes verticales sombres de décharge synchronisée vont et viennent, vers 10 Hz (alpha) et 40 Hz (gamma). Le calcul :

- **La première salve.** Tous les neurones partent ensemble de −65 mV, si bien que le bruit thalamique les porte ensemble au-delà du seuil : 948 neurones déchargent dans les 60 premières ms, 237 impulsions dans les 5 ms autour de 35 ms, une bande sombre à gauche du raster, comme dans la figure.
- **Alpha.** Ensuite, les salves reviennent à 149, 292, 385, 501, 719 et 906 ms, espacées de 93 à 218 ms, les plus fortes à 149 et 292 ms.
- **Gamma.** Les salves viennent par paires espacées de 19 à 36 ms : à 149 et 168 ms, 385 et 415 ms, 501 et 534 ms, 719 et 754 ms, et 906 et 942 ms.
- **Le spectre de puissance** du nombre d’impulsions à chaque milliseconde, à partir de 100 ms, culmine à 8,9 Hz et 36,7 Hz, 157 et 68 fois son niveau entre 60 et 200 Hz.
- **Fréquences.** 7567 impulsions, 7,57 par seconde pour chaque neurone : 7,66 pour les excitateurs et 7,18 pour les inhibiteurs. Les neurones déchargent de 0 à 17 fois, 7 en médiane ; 3 ne déchargent jamais.

Pour le voir, tracez **All spikes** sur Network : chaque salve est une marche, la première la plus haute. **Spikes** n d’un neurone monte d’une marche à chacune de ses impulsions. Le potentiel de membrane de n’importe quel neurone, tel que la figure de l’article trace celui de Neuron 1, montre le bruit et chaque montée ; un échantillon est pris chaque milliseconde, après les réinitialisations, si bien que le sommet d’une impulsion à 30 mV n’est jamais échantillonné, alors que la figure trace chaque impulsion jusqu’à 30 mV. Le résumé du calcul dit combien de fois les poids de plusieurs impulsions ont été ajoutés en même temps au s d’un neurone.

**Seul Euler, node by node, est le programme de l’article.** Ses deux demi-pas et ses réinitialisations une fois par milliseconde sont ce que dit la configuration de calcul. Une autre méthode fait bouger v et u autrement et trouve une réinitialisation à son propre instant, et un pas global autre que 1 ms change les sous-pas : à 0,5 ms les réinitialisations se déclenchent toujours une fois par milliseconde, mais chaque sous-pas dure 0,25 ms, et un neurone qui dépasse 100 000 mV décharge aussitôt, là où le programme de l’article attendrait la milliseconde. Le pas d’Euler du premier ordre est le choix de l’article ; les impulsions qu’il donne sont celles du réseau de l’article.

## Simplifications

- **Le bruit et les poids sont ceux de l’article, pas ses nombres.** Les courants thalamiques viennent du générateur à graine propre à Konjugate, pas du randn de MATLAB, et les $r$ des neurones et les poids d’un générateur à graine propre à l’exemple, pas du rand de MATLAB, si bien que le raster est le réseau de l’article, pas les impulsions de la figure elle-même ; seules ses statistiques se comparent à la figure. Le programme de l’article ne fixe lui-même aucune graine : chaque exécution tire à nouveau les poids, les paramètres des neurones et le bruit de chaque milliseconde, si bien que personne ne peut reconstruire le réseau et les impulsions de la figure elle-même. Ce qui est exact, c’est que le modèle, avec les mêmes tirages, donne les impulsions et les potentiels de ce programme jusqu’au dernier bit (Comportement attendu). Le programme de l’article, sur d’autres tirages du réseau, décharge de 7,2 à 7,7 fois par seconde par neurone, avec ses pics à 8 et 32 à 33 Hz.
- **Des poids à quatre chiffres significatifs.** Un million de poids en pleine précision rendraient le fichier moitié plus gros ; une différence de 0,01 % d’un poids est bien en dessous de tout ce que montre le réseau, et la comparaison ci-dessus utilise les mêmes valeurs.
- **v fois v.** L’équation s’écrit $0.04\,(v \cdot v)$ plutôt que $0.04\,v^2$ : le `v.^2` de l’article élève au carré exactement, et Konjugate calcule une puissance avec le `pow` du système, qui peut en différer au dernier bit.
- **La dernière milliseconde.** Un neurone qui atteint 30 à 1000 ms y est réinitialisé ; le programme de l’article le trouverait à une 1001ᵉ milliseconde qu’il ne calcule pas. Les 12 impulsions que le modèle a de plus que le programme sont celles-là.
- **Ni délais, ni plasticité.** Comme dans l’article : les connexions sont aléatoires et fixes, et rien n’en est appris.

## Sources

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572 : le modèle, le réseau de 1000 neurones, son programme et la figure 3.
- Le programme de l’article, tel que l’auteur le publie aussi : [net.m](https://www.izhikevich.org/publications/net.m).
- L’exemple Spiking Neuron Gallery : le même modèle, un neurone de chaque type de l’article, sa figure 2.
