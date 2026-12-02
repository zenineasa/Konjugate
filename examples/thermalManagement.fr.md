<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Thermal Management

## Vue d’ensemble

Un module de batterie produit de la chaleur par ses pertes électriques et échange de la chaleur par convection avec un volume d’air clos fini.

## Structure du modèle

- **Battery module :** la température et l’état de charge
- **Enclosed air :** la température de l’air
- **Electrical losses :** un flux de chaleur imposé
- **Air convection gain / Battery convection loss :** des relations de transfert d’énergie complémentaires

## Équations

### Les équations de bilan

La loi de refroidissement de Newton pour le transfert de chaleur par convection entre la batterie et l’air clos :

$$Q_{conv} = hA(T_b-T_a)$$

Le bilan d’énergie de chaque corps — chaleur entrante moins chaleur sortante, divisée par la capacité thermique :

$$C_b\dot{T}_b = Q_{loss} - Q_{conv} \qquad C_a\dot{T}_a = Q_{conv}$$

### En contributions de relations et termes sources

Cet exemple est antérieur à la relation *bidirectionnelle* de la bibliothèque de composants (utilisée ailleurs dans cette série, p. ex. Conduction dans Battery Powered Joint) : la même loi de convection y est donc écrite deux fois à la main — une fois par sens, chacune libre d’utiliser sa propre capacité thermique au lieu d’être forcée d’en partager une :

$$\dot{T}_a = \frac{hA(T_b-T_a)}{C_a} \quad\text{— \textbf{Air convection gain}, Battery module → Enclosed air}$$

$$\dot{T}_b = \frac{hA(T_a-T_b)}{C_b} \quad\text{— \textbf{Battery convection loss}, Enclosed air → Battery module}$$

$$\dot{T}_b = \frac{Q_{loss}}{C_b} \quad\text{— \textbf{Heat source}, Electrical losses → Battery module}$$

La température de Battery module reçoit deux contributions distinctes (Battery convection loss et Heat source) qui s’additionnent, la même règle d’addition sur laquelle repose chaque autre exemple de cette série.

**États** :

- $T_b$ (`sourceTemperature` dans Air convection gain ; `targetTemperature` dans Battery convection loss et Heat source) — la température propre de Battery module
- $T_a$ (`targetTemperature` dans Air convection gain ; `sourceTemperature` dans Battery convection loss) — la température propre d’Enclosed air
- $Q_{loss}$ (`sourceQDot`) — l’état propre d’Electrical losses, lu par Heat source

**Paramètres** :

- $h$ (`heatTransferCoefficient`), $A$ (`surfaceArea`), $C_a$ (`airThermalCapacitance`) — Air convection gain
- $h$, $A$ (des instances distinctes, numériquement égales ici mais non liées), $C_b$ (`batteryThermalCapacitance`) — Battery convection loss
- $C_b$ (`heatCapacity`, une instance de paramètre distincte de celle de Battery convection loss — numériquement égale ici, mais rien ne les garde synchronisées automatiquement) — Heat source

## Comportement attendu

La batterie, chaude au départ, refroidit, l’air clos se réchauffe et leur énergie totale n’augmente que de l’apport des pertes électriques. La simulation de non-régression numérique dure 1 s avec un pas global de 0,01 s.

## Simplifications

Les températures sont uniformes dans l’espace, les propriétés des matériaux sont constantes, et le rayonnement ainsi que la conduction à travers les supports structurels sont omis.
