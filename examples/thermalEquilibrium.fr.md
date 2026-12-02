<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## Vue d’ensemble

Deux masses thermiques isolées à des températures différentes, reliées par une seule relation de conduction bidirectionnelle — la démonstration la plus simple possible de la relation bidirectionnelle de Konjugate : une seule équation, évaluée une seule fois, applique des contributions égales et opposées aux deux nœuds reliés. Battery Powered Joint utilise la même fonctionnalité deux fois, chaque instance s’ajoutant à d’autres contributions sur son nœud ; c’est ce modèle qu’il faut vérifier en premier quand c’est la loi de conduction elle-même qui est en question.

## Structure du modèle

- **Hot body :** la température, au départ 350 K
- **Cold body :** la température, au départ 290 K
- **Conduction :** la seule relation bidirectionnelle qui les relie — le seul chemin de chaleur de ce modèle

## Équations

### Les équations de bilan

La loi de refroidissement de Newton pour la conduction entre les deux corps, avec des effets égaux et opposés sur chacun :

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### En contributions de relations et termes sources

C’est la seule relation du modèle, et c’est forcément une relation entre nœuds — une relation bidirectionnelle, écrite et évaluée une seule fois au lieu de deux relations orientées indépendantes :

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirectional), Hot body ↔ Cold body}$$

Aucune des deux températures ne reçoit de seconde contribution d’ailleurs — l’illustration la plus nette possible de la relation bidirectionnelle, sans rien d’autre à additionner.

**États** :

- $T_{hot}$ (`sourceTemperature`) — la température propre de Hot body
- $T_{cold}$ (`targetTemperature`) — la température propre de Cold body

**Paramètres** :

- $k$ (`conductance`), $C$ (`thermalCapacitance`) — Conduction, un seul jeu de paramètres partagé par les deux sens, car une relation bidirectionnelle n’a qu’une équation et non deux

## Comportement attendu

L’écart de température décroît exponentiellement vers zéro tandis que la somme des deux températures reste constante, puisque les deux corps ont la même capacité thermique : la chaleur perdue par le corps chaud est exactement celle gagnée par le corps froid. À la fin de la simulation de référence de 60 s (pas global de 0,01 s), les deux températures sont à une fraction de kelvin de leur valeur d’équilibre commune — 320,07 K et 319,93 K, de part et d’autre de 320 K, la moyenne des deux températures de départ.

## Simplifications

Les deux corps ont la même capacité thermique, si bien que la température d’équilibre est une simple moyenne ; la conduction est instantanée et linéaire en l’écart de température, et aucun autre chemin de chaleur (rayonnement, environnement) n’est modélisé.
