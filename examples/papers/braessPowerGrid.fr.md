<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Vue d’ensemble

Huit machines sur un petit réseau électrique, quatre générateurs et quatre consommateurs reliés par dix lignes : le réseau sur lequel Dirk Witthaut et Marc Timme (2012) ont montré le paradoxe de Braess dans un réseau électrique. Chaque machine tourne aux 50 Hz du réseau, et le réseau fonctionne tant qu’elles restent toutes synchronisées, chacune à sa propre phase fixe. Si chaque ligne peut porter 1,03 fois la puissance d’une machine, elles y parviennent. Construisez une deuxième ligne à côté de l’une d’elles, plus de capacité et rien de retiré, et le réseau ne peut plus rester synchronisé : il se scinde en deux moitiés qui tournent à des vitesses différentes, une panne générale sur un vrai réseau.

## Structure du modèle

- **Generator 2, 3, 4, 7 et Consumer 1, 5, 6, 8 :** un nœud par machine, numéroté comme dans l’article, chacun avec deux états : sa phase $\varphi$ en rad, mesurée par rapport aux 50 Hz du réseau, et son écart de fréquence $\omega$ en rad/s, nul tant qu’il tourne synchronisé. Un générateur injecte la puissance $P$ dans le réseau, un consommateur la prélève, et chaque machine est amortie par $\alpha$.
- **Dix lignes, vingt relations :** les lignes 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 et 6–1, chacune en deux relations, une vers la machine à chaque extrémité. Une ligne transporte de la puissance selon le sinus de la différence de phase à ses bornes, au plus sa capacité $K$.
- **Paramètres partagés :** chaque constante à un seul endroit dans le tableau des paramètres. La capacité des lignes et le renforcement de la ligne 3–4 sont **En direct**, si bien que dans l’application de bureau on peut les changer pendant la simulation. Le renforcement suit une programmation : 0, le réseau tel que l’article le démarre, jusqu’à 100 s, puis 1,03, une deuxième ligne à côté de la ligne 3–4. Retirez la programmation dans le tableau des paramètres pour garder le réseau tel que l’article le démarre.
- **Configuration de simulation « 200 seconds » :** Adaptive (Dormand–Prince) avec une tolérance relative de 1e-8, un pas global de 0,01 s et un échantillon toutes les 0,1 s, pendant 200 s. Les puissances et les capacités sont dans les unités de l’article, avec $P = 1$. Une simulation telle quelle montre le réseau se synchroniser, recevoir le renforcement à 100 s et se disloquer.

## Équations

### Les équations de bilan

Le modèle de réseau électrique de l’article (Witthaut et Timme 2012, éq. 1) : la phase de chaque machine $j$ par rapport à la référence du réseau est entraînée par sa puissance, amortie, et tirée par chaque ligne qui la relie,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

avec $P_j = +P$ pour un générateur et $-P$ pour un consommateur, $K_{ij} = K$ pour chaque ligne et $K_{34} = K + \Delta K$ pour la ligne 3–4. Le réseau tourne synchronisé quand chaque $\dot{\varphi}_j = 0$ : chaque ligne porte alors une puissance fixe $K_{ij}\sin(\varphi_i - \varphi_j)$ et les puissances s’équilibrent à chaque machine. Une ligne porte au plus $K_{ij}$, et autour de chaque boucle de lignes les différences de phase doivent faire un nombre entier de tours, car chaque machine n’a qu’une phase. Dans ce réseau, avec $\Delta K = 0$, un tel état n’existe que si

$$K \geq K_c = P$$

(l’éq. 2 de l’article). Pour un petit renforcement, l’article calcule la hausse de la capacité critique (éq. 8) : avec $K_c = (1 + \delta) P$ et $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### En contributions de relations et termes sources

- Les termes sources propres à chaque machine donnent $\dot{\varphi} = \omega$ et $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ pour un générateur et $-P$ pour un consommateur.
- Chaque ligne $i$–$j$ apporte $K \sin(\varphi_i - \varphi_j)$ à $\omega_j$ et $K \sin(\varphi_j - \varphi_i)$ à $\omega_i$ ; la ligne 3–4 apporte $(K + \Delta K)$ fois le sinus.

**Paramètres** : `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1,03 s⁻² et `upgrade` $\Delta K$ 0 s⁻², programmé à 1,03 s⁻² à partir de 100 s : la figure 1 de l’article, $K = 1{,}03\,P$ et $\alpha = P$, chaque machine partant de $\varphi = \omega = 0$.

## Comportement attendu

Depuis le repos, le réseau se synchronise : après 7,9 s, chaque écart de fréquence est à moins de 0,01 rad/s de zéro. Six lignes portent alors 1,0 chacune, 97 % de leur capacité : des générateurs 2 et 7 vers le consommateur 1 puis vers le consommateur 6, et du générateur 3 par le générateur 4 vers les consommateurs 5 et 8. Les lignes 2–3, 7–3, 5–6 et 8–6 ne portent rien. Les cinq machines de gauche, le consommateur 1 et les générateurs 2, 3, 4 et 7, produisent 3 de plus qu’elles ne consomment, et les consommateurs 5, 6 et 8 à droite le reçoivent par les lignes 1–6, 4–5 et 4–8, qui peuvent porter 3,09 ensemble.

Avec un renforcement de la ligne 3–4 de 1,03, comme si une deuxième ligne était construite à côté, il n’existe plus d’état synchronisé : la capacité critique passe de $K_c = P$ à $1{,}045\,P$, au-dessus du 1,03 du réseau. Quand la programmation fait ce changement à 100 s sur le réseau en marche, les machines commencent à dériver en une fraction de seconde et les écarts de fréquence dépassent 1 rad/s à 106,6 s. Le réseau se scinde en deux : les cinq machines de gauche tournent 0,223 rad/s trop vite, les consommateurs 5, 6 et 8 tournent 0,371 rad/s trop lentement, et les deux moitiés glissent d’un tour entier l’une par rapport à l’autre toutes les 10,6 s, avec des écarts allant jusqu’à 1,5 rad/s. Poursuivez la simulation avec le renforcement remis à 0 et le réseau se resynchronise : retiré à 200 s, chaque écart est revenu sous 0,01 rad/s 20,7 s plus tard.

Calculée à partir de l’état synchronisé du modèle, $K_c$ vaut 1,00045, 1,0042, 1,0144 et 1,0443 pour un renforcement $\Delta K$ de 0,005, 0,05, 0,2 et 1, contre 1,00045, 1,0043, 1,0166 et 1,0742 selon l’éq. 8 de l’article, valable seulement pour un petit renforcement.

## Simplifications

- Toutes les machines sont identiques : une inertie, un amortissement et une puissance. Un consommateur est lui aussi une machine qui tourne, comme un moteur.
- Rien ne régule le réseau : aucun générateur ne change sa puissance quand la fréquence baisse, si bien qu’un réseau désynchronisé le reste tant que la ligne n’est pas remise comme avant. Les protections d’un vrai réseau déclencheraient plutôt des lignes et des machines, et c’est la panne générale.
- Les lignes ne perdent rien en chemin, comme dans l’article.
- La figure 1 de l’article ajoute aussi une nouvelle ligne ailleurs dans le réseau ; cet exemple construit l’autre changement qu’elle montre, la ligne 3–4 rendue deux fois plus forte.
- La capacité critique avec le renforcement, la dérive et les vitesses des deux moitiés sont calculées à partir des équations de l’article, non citées de lui.

## Sources

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036 : le modèle, le réseau, ses paramètres, la capacité critique et sa hausse avec un renforcement.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268 : le paradoxe tel qu’il a été découvert, dans un réseau routier.
