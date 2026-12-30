<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ideal Gear Drive Train

## Vue d’ensemble

L’exemple de chaîne de transmission de la Modelica Standard Library (Modelica.Mechanics.Rotational.Examples.First), avec son engrenage idéal rigide. Le rotor d’un moteur, entraîné par un couple sinusoïdal, fait tourner inertia2 à travers un engrenage de rapport 10, et inertia2 fait tourner une charge à travers un ressort raide. L’engrenage maintient le rapport des deux vitesses à chaque instant, une condition listée sous **Vérifié à chaque instant**, et son couple est un état déterminé : rien n’est ramené à la main à travers l’engrenage. La condition ne lit que les vitesses, qui varient par leurs taux de variation, Konjugate la dérive donc une fois pour atteindre le couple (indice 2).

## Structure du modèle

- **Motor inertia :** $\varphi$ et $\omega$, $J$ = 0,1 kg m², entraînée par **Drive torque**, $10\sin(2\pi\cdot 5\,t)$ N m ; l’amplitude est une commande en direct.
- **Ideal gear :** aucun état hormis son **Torque** (N m), déterminé. **Gear torque on the motor** prend $\tau/i$ au moteur ; **Gear torque on inertia 2** transmet $\tau$ à inertia2.
- **Ideal gear ratio :** une relation du moteur vers inertia2 qui n’ajoute rien et maintient $\omega_1 = i\,\omega_2$ avec $i$ = 10.
- **Inertia 2 :** $J$ = 2 kg m², avec un amortisseur de palier de 10 N m s/rad.
- **Load inertia :** $J$ = 2 kg m², reliée à inertia2 par un ressort de $10^4$ N m/rad.

La configuration de simulation est Adaptatif avec une tolérance relative de $10^{-9}$, 1 s, comme dans l’exemple Modelica.

## Équations

### Les inerties

$$J_1\dot\omega_1 = M(t) - \frac{\tau}{i}, \qquad J_2\dot\omega_2 = \tau - d\,\omega_2 + c\,(\varphi_3-\varphi_2), \qquad J_3\dot\omega_3 = c\,(\varphi_2-\varphi_3)$$

### L’engrenage

$$\omega_1 = i\,\omega_2 \quad\Rightarrow\quad \dot\omega_1 = i\,\dot\omega_2$$

La seconde forme lit $\tau$, elle donne donc le couple de l’engrenage à chaque instant. La contrainte est linéaire, l’intégrateur la maintient donc à l’arrondi près et aucune projection n’est nécessaire.

## Comportement attendu

L’oscillation du moteur entraîne inertia2 et la charge, dont le ressort vibre à sa propre fréquence par-dessus l’entraînement. Sur la simulation de 1 s, chaque angle et chaque vitesse d’inertia2 et de la charge est à environ $10^{-8}$ (relativement à son étendue) de la solution exacte, et à l’intérieur de la précision propre du résultat de référence Modelica publié, environ $3\times10^{-4}$, par rapport à celui-ci. Le moteur tourne dix fois plus vite qu’inertia2 à $10^{-14}$ rad/s près, et son angle reste dix fois celui d’inertia2. Le couple de l’engrenage atteint environ 37,7 N m. La suite de benchmarks compare cet exemple à la même chaîne de transmission dont l’engrenage a été éliminé à la main.

## Simplifications

L’engrenage est idéal : ni jeu, ni frottement, ni inertie propre. L’amortisseur de palier est la seule perte. Dans le modèle Modelica, la bride d’inertia2 est orientée à l’opposé de celle de la charge, c’est pourquoi les benchmarks lisent inertia2 avec son signe inversé.
