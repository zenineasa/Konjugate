<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Heated Water Tank

## Vue d’ensemble

Un volume d’eau concentré de 100 kg est chauffé par une résistance électrique constante de 2 kW tout en cédant de la chaleur à l’air ambiant — l’exemple thermique le plus simple de cette série, sans relations bidirectionnelles ni chaînes de plusieurs nœuds, juste deux contributions indépendantes qui arrivent sur le même état.

## Structure du modèle

- **Water tank :** la température de l’eau, au départ 293,15 K
- **Electric heater :** un flux de chaleur imposé fixe de 2 kW
- **Ambient air :** une frontière à température fixe de 293,15 K
- **Heater input / Ambient heat loss :** deux relations thermiques indépendantes, qui écrivent toutes deux la température propre du réservoir

## Équations

### Les équations de bilan

Un apport de chaleur imposé par la résistance, et la loi de refroidissement de Newton pour la perte propre du réservoir vers l’ambiance :

$$C_{water}\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

### En contributions de relations et termes sources

Les deux relations ont besoin d’un état de l’*autre* nœud (le flux de chaleur propre de la résistance, ou la température propre de l’ambiance) : aucune ne peut donc être un terme source — chacune est sa propre relation :

$$\dot{T} = \frac{Q_{heater}}{C_{water}} \quad\text{— \textbf{Heater input}, Electric heater → Water tank}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C_{water}} \quad\text{— \textbf{Ambient heat loss}, Ambient air → Water tank}$$

La température de Water tank reçoit deux contributions distinctes (Heater input et Ambient heat loss) qui s’additionnent, la même règle d’addition sur laquelle repose chaque autre exemple de cette série.

**États** :

- $Q_{heater}$ (`sourceQDot`) — l’état propre d’Electric heater, lu par Heater input
- $T$ (`targetTemperature` dans les deux relations) — la température propre de Water tank, écrite par les deux
- $T_{ambient}$ (`sourceTemperature`) — la température propre d’Ambient air, lue par Ambient heat loss

**Paramètres** :

- $C_{water}$ (`waterThermalCapacitance`) — Heater input
- $UA$ (`heatLossCoefficient`), $C_{water}$ (une instance distincte de `waterThermalCapacitance`, numériquement égale ici, mais rien ne les garde synchronisées automatiquement) — Ambient heat loss

## Comportement attendu

La température de l’eau monte de façon monotone vers la valeur stationnaire fixée par la puissance de la résistance et la perte vers l’ambiance, et atteint 309,31 K à la fin de la simulation de référence d’une heure (pas global de 1 s) — elle monte encore vers l’état stationnaire théorique d’environ 426 K, que cette simulation est bien trop courte pour atteindre.

## Simplifications

Le réservoir est parfaitement mélangé, et la masse d’eau, la capacité thermique et le coefficient global de perte de chaleur restent constants.
