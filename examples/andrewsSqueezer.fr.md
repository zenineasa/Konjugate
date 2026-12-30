<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Vue d’ensemble

Le mécanisme de compression d’Andrews, un problème test classique pour les systèmes mécaniques contraints : sept corps rigides dans un plan, un moteur entraînant l’un d’eux et un ressort en tirant un autre, assemblés en boucles fermées. Il vient de l’IVP Test Set de Mazzia et Magherini, avec sa solution de référence, et l’exemple la reproduit à l’instant du jeu de tests. Les corps sont écrits avec leurs sept angles, les équations du mouvement sont celles du jeu de tests, et les boucles se ferment à chaque instant grâce à six conditions dont les six multiplicateurs, les efforts aux articulations, sont déterminés. Les conditions ne lisent que les angles, qui varient par leurs taux de variation, Konjugate les dérive donc deux fois pour atteindre les multiplicateurs (indice 3).

## Structure du modèle

Un seul nœud, **Squeezer**, contient tout le mécanisme :

- **Les angles** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), initialisés aux valeurs cohérentes du jeu de tests.
- **Leurs taux de variation** (rad/s), initialisés à zéro.
- **Leurs accélérations**, des états algébriques : chacune déterminée par sa ligne des équations du mouvement, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **Les multiplicateurs** $\lambda_1, \dots, \lambda_6$, déterminés.
- **Six conditions**, les boucles 1 à 3, chacune en $x$ et en $y$ : la fermeture $g(q) = 0$.

Le couple du moteur, 0,033 N m, est un paramètre ; les masses, les inerties, les longueurs et le ressort sont ceux du jeu de tests, écrits dans les équations. La configuration de simulation est Adaptatif avec une tolérance relative de $10^{-10}$ sur l’intervalle du jeu de tests, 0,03 s.

## Équations

### Équations du mouvement

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

Les accélérations et les multiplicateurs sont déterminés ensemble, en un bloc de 13, à partir des sept lignes ci-dessus et des fermetures dérivées deux fois.

## Comportement attendu

Le moteur fait tourner la manivelle $\beta$ d’environ deux tours et demi en 0,03 s. À $t$ = 0,03 s, les sept angles concordent avec la référence du jeu de tests à environ 9,5 chiffres significatifs (la plus grande différence relative d’environ $3\times10^{-10}$), et les boucles restent fermées à environ $10^{-13}$ m près à chaque échantillon. La suite de benchmarks effectue la même comparaison avec Adaptatif, Raide et Runge–Kutta 4.

## Simplifications

Aucune en propre : le modèle est celui du jeu de tests, constantes comprises. Le mécanisme ne cesse d’accélérer sous l’effet de son moteur sans que rien ne le limite, ce que la validation signale comme une croissance voulue par le modèle ; l’intervalle de 0,03 s du jeu de tests est la comparaison qui compte.
