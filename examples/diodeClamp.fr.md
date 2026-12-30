<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Diode Clamp

## Vue d’ensemble

Le plus petit modèle qui exige une condition vérifiée à chaque instant. Une source sinusoïdale de 5 V à 50 Hz alimente un point de jonction à travers une résistance R1 ; une diode relie la jonction à la masse, et une seconde résistance R2 relie la jonction à un condensateur. La jonction ne retient aucune charge, sa tension n’est donc pas une grandeur qui varie avec un certain taux : c’est la valeur pour laquelle la somme des courants qui y arrivent est nulle, à chaque instant. Le courant exponentiel de la diode empêche d’écrire cette valeur sous la forme « tension = … », la tension de la jonction est donc un bilan (noté **0 =** dans sa carte, « la somme de ce qui l’atteint est nulle ») que Konjugate détermine par la méthode de Newton à chaque pas. Le modèle s’ouvre prêt à être simulé.

## Structure du modèle

- **Junction** (dessiné comme un point) : un état, sa tension $V$, marqué **0 =**. Sa part propre est le courant de la branche source à travers R1 moins le courant de la diode.
- **Capacitor** : un état, sa charge $q$ en coulombs ; sa tension est $q/C$.
- **Resistor** (R2) : une relation bidirectionnelle de la jonction au condensateur, le courant $(V - q/C)/R_2$. Comme elle agit dans les deux sens, il s’ajoute à la charge du condensateur et se retranche du bilan de la jonction, ce qui est la loi des nœuds de Kirchhoff à la jonction.

La configuration de simulation est Raide (Rodas5P) sur cinq périodes (0,1 s), la charge ayant sa propre tolérance absolue parce qu’elle est de l’ordre de $10^{-5}$ C. **Amplitude** est un paramètre en direct, vous pouvez donc modifier la source pendant la simulation.

## Équations

### Les équations régissantes

La loi des nœuds de Kirchhoff à la jonction, avec l’équation de la diode de Shockley pour le courant de la diode :

$$0 = \frac{A\sin(2\pi f t) - V}{R_1} - I_s\left(e^{V/V_T} - 1\right) - \frac{V - q/C}{R_2}$$

Le condensateur se charge avec le courant qui traverse R2 :

$$\dot{q} = \frac{V - q/C}{R_2}$$

### En contributions de relations et termes sources

La part propre de la jonction est constituée des deux premiers termes (branche source moins diode), et la part de la relation Resistor, $(V - q/C)/R_2$, en est retranchée à la jonction et ajoutée à la charge du condensateur. Konjugate additionne ces parts dans l’équation de la jonction et la résout en $V$ à chaque évaluation ; la charge du condensateur est intégrée comme tout état de taux.

## Comportement attendu

À chaque alternance positive, la diode conduit et maintient la jonction près de 0,69 V, quelle que soit la hauteur à laquelle la source monte au-dessus ; à chaque alternance négative, la diode est bloquée et la jonction suit la source, à travers le diviseur formé par R1 et R2 avec le condensateur, jusqu’à environ −2,9 V. Le condensateur se charge négativement pendant les premières périodes, jusqu’à environ −1,4 V, de sorte que la sortie du circuit de clampage se stabilise plus bas qu’au départ. L’équation de la jonction est vérifiée à environ $10^{-11}$ A près à chaque échantillon, et la simulation concorde avec une référence indépendante (Runge–Kutta 4 au pas d’une microseconde avec Newton à chaque étage) à environ $10^{-8}$ V près. Augmentez **Amplitude** pendant la simulation : les crêtes positives bougent à peine, tandis que les négatives la suivent.

## Simplifications

La diode est l’équation idéale de Shockley avec une tension thermique fixe : pas de résistance série, pas de capacité de jonction, pas de claquage et aucune dépendance à la température. La source est idéale et les résistances sont linéaires. Le tutoriel « Une condition vraie à chaque instant » part de ce modèle, avec la tension de la jonction laissée en état de taux, et vous guide dans le choix de **0 =**.
