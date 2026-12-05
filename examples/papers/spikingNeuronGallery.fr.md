<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Vue d’ensemble

Huit neurones modèles côte à côte, chacun avec les deux mêmes équations et ses propres quatre nombres : le modèle simple de neurones à impulsions d’Eugene Izhikevich (2003), disposé comme la galerie de sa figure 2. Ils sont rangés deux par deux, dans l’ordre de la figure : neurones du cortex à décharge régulière et à bouffées intrinsèques, « chattering » et à décharge rapide, un neurone thalamo-cortical deux fois, puis un résonateur et un neurone à seuil bas. À 10 ms, chacun reçoit un échelon de courant, et chacun répond selon son propre motif : des impulsions qui ralentissent, une bouffée puis des impulsions isolées, des bouffées encore et encore, un train rapide et régulier, une bouffée de rebond, un train d’impulsions qu’une brève impulsion de courant déclenche et qui continue ensuite. Une impulsion est une réinitialisation : quand le potentiel de membrane atteint 30 mV, il est ramené à c et la variable de récupération augmente de d au même instant, toutes deux à partir des valeurs juste avant.

## Structure du modèle

- **Huit neurones, un nœud chacun :** nommés d’après leur type, dans l’ordre de la figure. Chacun porte les équations de l’article avec ses propres a, b, c et d, et trois états : le potentiel de membrane v en mV, la variable de récupération u et le nombre de ses impulsions n. Le temps est en millisecondes, une milliseconde écrite comme une seconde.
- **Trois réinitialisations sur chaque neurone, toutes sur une même condition :** quand v ≥ 30, v⁺ = c, u⁺ = u + d et n⁺ = n + 1. Chacune lit les valeurs juste avant l’instant, si bien que u augmente à partir de la valeur qu’il avait quand v a atteint 30, comme le dit le « v ← c, u ← u + d » de l’article. Le ↯ à côté de chaque nom sur le canevas les énumère.
- **Le courant d’entrée :** chaque neurone part au repos sous son **Holding current** $I_0$ et reçoit son **Input current** $I$ à partir du **Step time** $t_{\mathrm{on}}$ = 10 ms. Le courant d’entrée est **Live** sur chaque neurone : dans l’application de bureau, il peut être changé pendant la simulation, un neurone à la fois. Le résonateur a aussi un **Pulse current**, 5 pendant 5 ms à partir de 122 ms.
- **Intégration :** chaque neurone est semi-implicite : à chaque pas, v avance d’abord, puis u à partir du nouveau v. Sous Runge–Kutta 4, ce choix n’est pas utilisé.
- **Configuration de simulation « As drawn in figure 2 » :** Euler, node by node, avec un pas de 0,25 ms et un échantillon à chaque pas, pendant 220 ms. Chaque réinitialisation est appliquée à la fin du pas où v a atteint 30. C’est ainsi que la figure a été tracée, et c’est la configuration avec laquelle l’exemple s’ouvre.
- **Temps d’impulsion exacts :** dans la boîte de dialogue Exécuter, choisissez Runge–Kutta 4 comme méthode, avec un pas global de 0,1 et un échantillon tous les 0,1. L’instant où v atteint 30 est alors localisé dans chaque pas, et les trois réinitialisations y sont appliquées.

## Équations

### Le modèle

Les équations (1) et (2) de l’article, avec sa réinitialisation (3) :

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a est la vitesse à laquelle u récupère, b la force avec laquelle u suit v sous le seuil, c le potentiel auquel v est ramené et d le saut de u à chaque impulsion. Le potentiel de repos sous un courant constant est la plus petite racine de $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, avec $u = b\,v$ : −70 mV pour b = 0,2 à I = 0.

### Les neurones

| Neurone | a | b | c | d | $I_0$ | $I$ dès 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0,02 | 0,2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0,02 | 0,2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0,02 | 0,2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0,1 | 0,2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | 0,49 | 1,1 |
| Thalamo-cortical, from −87 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | −29,51 | 0 |
| Resonator (RZ) | 0,1 | 0,26 | −65 | 2 | 0 | 0,2 et une impulsion de 5 |
| Low-threshold spiking (LTS) | 0,02 | 0,25 | −65 | 2 | 0 | 10 |

Les valeurs de a, b, c et d sont celles de l’article, de sa figure 2 et de son texte. $I = 10$ est celui de sa légende. Chaque neurone part au repos sous $I_0$ : v à son potentiel de repos et $u = b\,v$.

### En termes sources et réinitialisations

- Les termes sources propres du nœud donnent $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, avec $I(t) = I_0$ avant $t_{\mathrm{on}}$ et $I$ ensuite (plus l’impulsion sur le résonateur), et $\dot u = a\,(b\,v - u)$. Le nombre d’impulsions n n’a pas de taux : il ne change qu’à sa réinitialisation.
- Les trois réinitialisations partagent la condition $v \ge 30$ et se déclenchent donc au même instant.

## Comportement attendu

**As drawn in figure 2.** Chaque neurone donne le motif que montre la figure, avec le même nombre d’impulsions dans la durée que couvre chaque vignette. Les temps ci-dessous comptent depuis l’échelon à 10 ms. Le neurone à décharge régulière décharge à 4,0, 23,5, 69,5, 115,8 et 161,8 ms, contre 4,0, 23,4, 69,1, 115,1 et 160,7 ms mesurés sur la figure ; son intervalle passe de 19,5 à 46 ms stables. Le neurone à bouffées intrinsèques émet une bouffée de trois impulsions puis une toutes les 32,25 ms, 8 impulsions comme dans la figure, chacune à moins de 1,2 ms. Le neurone « chattering » émet des bouffées de 7, 4, 4 et 4 impulsions toutes les 55,5 ms, comme la figure, chaque impulsion à moins de 2,0 ms. Le neurone à décharge rapide émet 22 impulsions en 192 ms, environ toutes les 9,25 ms une fois établi, chacune à moins de 1,4 ms des 22 de la figure. Le neurone thalamo-cortical maintenu à −63 mV décharge à 11,8, 46,0, 96,5 et 147,5 ms (13,1, 44,0, 99,7 et 152,6 ms dans la figure). Relâché depuis −87 mV, il émet une bouffée de rebond de 6 impulsions dans les 53 premières ms puis se repose près de −64 mV ; la figure en montre 5. Le résonateur répond à l’échelon par des oscillations qui s’amortissent, espacées d’environ 47 ms, et reste au repos ; l’impulsion de courant, 112 ms après l’échelon, le fait décharger à 115,8, 161,5 et 206,5 ms (119,7, 161,1 et 202,9 ms dans la figure), et il continue de décharger une fois l’impulsion terminée. Le neurone à seuil bas émet un train rapide qui ralentit jusqu’à environ une impulsion toutes les 14,8 ms : 16 impulsions dans les 200 ms de la vignette, là où la figure en a 17.

**Temps d’impulsion exacts.** Les équations elles-mêmes donnent les mêmes motifs, mais pas les nombres de la figure. Le neurone à décharge régulière décharge à 3,5, 20,6, 65,5, 110,3 et 155,1 ms, son intervalle se stabilisant à 44,8 ms. Les bouffées du neurone « chattering » comptent 8, 5, 5 et 5 impulsions, toutes les 59,3 ms. Le neurone à décharge rapide décharge toutes les 7,34 ms, 28 impulsions en 196 ms contre les 22 de la figure. Le neurone thalamo-cortical émet 5 impulsions depuis −63 mV et une bouffée de rebond de 8 depuis −87 mV. Chaque impulsion culmine à 30 mV, comme la figure la dessine ; dans la simulation telle que tracée, chaque impulsion atteint la valeur que v avait à la fin de son pas, entre 35 et 116 mV, avant d’être réinitialisée.

**Quelle méthode reproduit la figure.** La figure est l’image d’une méthode numérique, non de la solution exacte des équations. Euler, node by node, semi-implicite, à 0,25 ms la reproduit, comme ci-dessus. C’est la méthode du code MATLAB que l’auteur a publié avec son article de 2004 : des pas de 0,25 ms, v avancé d’abord, puis u à partir du nouveau v, puis la réinitialisation. Euler explicite au même pas, qui avance u à partir de l’ancien v, ne la reproduit pas : les bouffées du neurone « chattering » s’écartent jusqu’à 41 ms de celles de la figure et le neurone à décharge rapide émet 3 impulsions de trop. Pas davantage Euler semi-implicite à 0,1 ms, la résolution temporelle que donne la légende : 2 impulsions de trop pour le neurone « chattering » et 4 pour celui à décharge rapide. À 0,5 ms, le pas du programme de réseau de l’article, Euler semi-implicite perd des impulsions sur chaque neurone, 9 des 29 du neurone à décharge rapide.

**Localiser l’instant.** Runge–Kutta 4 à 0,1 ms, avec l’instant de chaque impulsion localisé, donne chaque temps d’impulsion à moins de 0,05 ms de celui d’Adaptatif (Dormand–Prince) à une tolérance relative de 1e-10 sur les 220 ms, et chaque compte identique. À 0,05 ms, les deux concordent à moins de 0,005 ms. La localisation compte : le même Runge–Kutta 4 à 0,1 ms, avec chaque réinitialisation appliquée à la fin du pas où v a atteint 30, comme l’applique un programme à pas fixe, déplace les impulsions du neurone à décharge rapide jusqu’à 4,4 ms en 200 ms. À 0,5 ms, Runge–Kutta 4 est trop grossier pour la montée d’une impulsion, localisée ou non : le neurone « chattering » perd 4 de ses 23 impulsions et celui à décharge rapide 8 de ses 29.

**Constats de stabilité.** Les constats de stabilité numérique de la simulation marquent chaque neurone : en montant vers chaque impulsion, v croît plus vite à chaque pas, ce que la surveillance guette chez un modèle qui s’emballe. Ici, cet emballement est l’impulsion elle-même, et la réinitialisation y met fin ; ces constats ne signalent donc aucune erreur.

## Simplifications

- L’article ne donne le courant que comme « un échelon de courant continu I = 10 ». Le neurone thalamo-cortical et le résonateur ne supportent pas cet échelon : un échelon de 10 fait décharger le neurone thalamo-cortical environ toutes les 3 ms, et le résonateur n’a pas d’état de repos au-dessus d’un courant de 0,42. Leurs courants sont ici choisis pour donner les niveaux que la figure indique et les motifs qu’elle dessine : le neurone thalamo-cortical maintenu à −63 mV par 0,49 et porté à 1,1, maintenu à −87 mV par −29,51 et relâché à 0, et le résonateur porté à 0,2 avec une impulsion de 5 pendant 5 ms. Les tracés de courant de la figure ne sont pas dessinés à une même échelle, on ne peut donc pas y lire ces valeurs. À I = 0, le neurone thalamo-cortical se repose à −64,4 mV, et non aux −63 mV qu’indique la figure.
- Le neurone thalamo-cortical relâché depuis −87 mV émet 6 impulsions dans la simulation telle que tracée et 8 exactement, là où la figure en montre 5. Son rebond dépend de la mesure dans laquelle u s’était établi pendant qu’il était maintenu, ce que l’article ne dit pas : ici, il part complètement établi.
- Les temps d’impulsion ont été mesurés sur la figure publiée, à 3,5 pixels par milliseconde d’après sa barre d’échelle de 40 ms, à environ 0,3 ms près, et sont comptés depuis l’échelon de chaque vignette, qui tombe à un endroit différent dans chaque vignette. Ici, l’échelon de chaque neurone tombe à 10 ms, et les simulations couvrent 210 ms après lui, un peu plus que la plus longue vignette.
- Le réseau de 1000 neurones de l’article, où l’impulsion d’un neurone change à cet instant le potentiel des neurones auxquels il est connecté, ne fait pas partie de cet exemple.

## Sources

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572 : le modèle, sa réinitialisation, les valeurs de a, b, c et d pour chaque type de neurone et la figure 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([son code MATLAB](https://www.izhikevich.org/publications/figure1.m)) : l’Euler semi-implicite à 0,25 ms avec lequel l’auteur trace les motifs de décharge du modèle.
