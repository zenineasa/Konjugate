<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Incompressible

## Vue d’ensemble

La version incompressible de Pump Suction Hydraulics, à côté de sa version compressible. Le même réservoir, les mêmes tuyaux, raccords, plongeur pulsatoire et affichages de NPSH, mais sans la compressibilité artificielle et sans l’amortissement linéaire supplémentaire dont la version compressible avait besoin pour rester stable avec Euler explicite. La pression de chaque jonction, et la pression d’aspiration de la pompe, est déterminée à chaque instant pour que ce qui entre soit égal à ce qui sort : l’eau n’est pas stockée aux jonctions, et les trois débits dans les tuyaux ne font qu’un seul débit, la demande du plongeur. La continuité ne lit que les débits, qui varient par leurs taux de variation, Konjugate la dérive donc une fois pour atteindre les pressions (indice 2).

## Structure du modèle

- **Tank :** la pression à la surface du liquide, une condition aux limites presque fixe comme dans la version compressible.
- **Suction Line 1 / 2 / 3 :** chacune un `flowRate`, accéléré par la différence de pression à ses bornes moins son frottement de Darcy–Weisbach, comme dans la version compressible mais sans son amortissement ajouté.
- **Suction Manifold Junction / Branch Junction :** chacune une `pressure`, un état algébrique : 0 = le débit entrant moins le débit sortant.
- **Pump :** sa `pressure` d’aspiration, un état algébrique qui fait délivrer à Suction Line 3 exactement la demande du plongeur, plus les affichages `npshHead`, `pressureAveraged` et `npshDesign` comme dans la version compressible. La demande, un sinus redressé demi-onde à la fréquence de l’arbre, mis en rampe sur la première seconde, est ici une équation plutôt qu’un programme.

La configuration de simulation est Adaptatif avec une tolérance relative de $10^{-9}$, 20 s, sans sous-pas.

## Équations

### Inertance du fluide (par ligne d’aspiration)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

### Continuité (par jonction et à la pompe)

$$0 = Q_{in} - Q_{out}, \qquad 0 = Q_3 - Q_{pump}(t)$$

$$Q_{pump}(t)=\min(1, t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

Dérivée une fois, la continuité dit que les taux de variation des débits sont égaux, ce qui, avec les équations d’inertance, donne chaque pression à chaque instant. Les points anguleux de la demande, où le sinus s’annule et où la rampe se termine, sont localisés comme des événements.

## Comportement attendu

Le débit suit la demande dès le départ : les trois débits concordent à environ $10^{-12}$ du débit de pointe près et suivent la demande à environ $10^{-11}$ de celui-ci. Chaque débit, pression et affichage est à environ $10^{-9}$ (relativement à son étendue) d’une solution indépendante SciPy Radau, et la suite de benchmarks le compare également à OpenModelica. Sur la fenêtre établie (16–20 s) :

| Grandeur | Étendue | Moyenne |
| --- | ---: | ---: |
| `npshHead` (m) | 4,10 – 6,60 | 5,35 |
| `npshDesign` (m, avec une marge de sécurité de 1 m) | 3,32 – 5,10 | 4,34 |
| `pressure` de Pump (kPa) | 77,6 – 128,6 | 102,0 |

La marge est supérieure d’environ 1,6 m aux 3,76 m de la version compressible : l’amortissement ajouté de cette version, dimensionné pour les besoins d’Euler explicite, coûte de la charge que le frottement réel ne coûte pas. Sa pulsation est ici plus forte, parce que rien aux jonctions n’adoucit les impulsions du plongeur.

## Simplifications

L’eau est incompressible et les tuyaux rigides, une onde de pression traverse donc la ligne instantanément ; les pressions de la version compressible sont en retard là où celles-ci ne le sont pas. Comme dans la version compressible, une seule branche représentative est modélisée, et le coefficient de frottement est l’approximation explicite de Colebrook.
