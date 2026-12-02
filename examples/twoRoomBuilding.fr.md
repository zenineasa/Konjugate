<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Two-Room Building

## Vue d’ensemble

Deux zones thermiques, qui perdent chacune de la chaleur à travers leur propre enveloppe vers l’air extérieur froid, échangent de la chaleur entre elles à travers une cloison intérieure — le seul exemple de cette série avec plus de deux nœuds thermiques, et un aperçu de la façon dont une cloison peut être modélisée par deux relations orientées ordinaires au lieu d’une relation bidirectionnelle.

## Structure du modèle

- **Living room :** la température de l’air, au départ 295,15 K
- **Bedroom :** la température de l’air, au départ 290,15 K
- **Outdoor air :** une frontière à température fixe de 278,15 K
- **Living room envelope loss / Bedroom envelope loss :** des relations indépendantes de l’extérieur vers chaque zone, chacune avec sa propre conductance d’enveloppe et sa propre capacité thermique
- **Heat transfer to living room / Heat transfer to bedroom :** la cloison, écrite comme deux relations orientées distinctes au lieu d’une relation bidirectionnelle

## Équations

### Les équations de bilan

Chaque zone perd de la chaleur à travers sa propre enveloppe vers l’air extérieur, et échange de la chaleur avec l’autre zone à travers la cloison commune :

$$C_i\dot{T}_i=U_{env,i}(T_o-T_i)+U_p(T_j-T_i)$$

### En contributions de relations et termes sources

Chaque relation a ici besoin d’un état d’un autre nœud : il n’y a donc aucun terme source dans ce modèle — quatre relations, une par terme des équations de bilan :

$$\dot{T}_{living} = \frac{U_{env,living}(T_o-T_{living})}{C_{living}} \quad\text{— \textbf{Living room envelope loss}, Outdoor air → Living room}$$

$$\dot{T}_{bed} = \frac{U_{env,bed}(T_o-T_{bed})}{C_{bed}} \quad\text{— \textbf{Bedroom envelope loss}, Outdoor air → Bedroom}$$

$$\dot{T}_{living} = \frac{U_p(T_{bed}-T_{living})}{C_{living}} \quad\text{— \textbf{Heat transfer to living room}, Bedroom → Living room}$$

$$\dot{T}_{bed} = \frac{U_p(T_{living}-T_{bed})}{C_{bed}} \quad\text{— \textbf{Heat transfer to bedroom}, Living room → Bedroom}$$

Contrairement à la relation bidirectionnelle unique Conduction de Thermal Equilibrium, la cloison est ici formée de deux relations orientées distinctes qui partagent la même conductance de cloison (80 W/K) mais portent chacune la capacité thermique de leur zone — le même compromis que rencontre Ambient air dans Battery Powered Joint avec plusieurs relations de conduction entrantes, simplement écrit deux fois à la main ici au lieu de s’appuyer une fois sur la relation bidirectionnelle. La température de chaque zone reçoit deux contributions distinctes (sa propre perte par l’enveloppe et son côté du transfert par la cloison) qui s’additionnent.

**États** :

- $T_o$ (`sourceTemperature` dans les deux relations de perte par l’enveloppe) — la température propre d’Outdoor air
- $T_{living}$ (`targetTemperature` dans Living room envelope loss et Heat transfer to living room ; `sourceTemperature` dans Heat transfer to bedroom) — la température propre de Living room
- $T_{bed}$ (`targetTemperature` dans Bedroom envelope loss et Heat transfer to bedroom ; `sourceTemperature` dans Heat transfer to living room) — la température propre de Bedroom

**Paramètres** :

- $U_{env,living}$ (`envelopeConductance`), $C_{living}$ (`zoneThermalCapacitance`) — Living room envelope loss
- $U_{env,bed}$ (une instance distincte de `envelopeConductance`), $C_{bed}$ (une instance distincte de `zoneThermalCapacitance`) — Bedroom envelope loss
- $U_p$ (`partitionConductance`), $C_{living}$ (une instance distincte, égale à la valeur de Living room envelope loss) — Heat transfer to living room
- $U_p$ (une instance distincte, numériquement égale), $C_{bed}$ (une instance distincte, égale à la valeur de Bedroom envelope loss) — Heat transfer to bedroom

## Comportement attendu

Les deux pièces se refroidissent vers l’air extérieur tout en se rapprochant l’une de l’autre à travers la cloison. Le séjour part plus chaud (295,15 K contre 290,15 K) et le reste pendant toute la simulation de référence d’une heure, pour atteindre à la fin 287,52 K contre 286,51 K pour la chambre.

## Simplifications

Chaque zone est une seule masse thermique. Les apports solaires, l’occupation, les infiltrations et les équipements de chauffage, ventilation et climatisation sont omis.
