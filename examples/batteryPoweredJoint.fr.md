<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Battery Powered Joint

## Vue d’ensemble

Un actionneur d’articulation unique, mais alimenté par une batterie qui se décharge au lieu d’une alimentation fixe, avec deux chemins distincts d’échauffement résistif — les pertes propres de l’enroulement du moteur, et la résistance interne propre de la batterie — qui évacuent chacun leur chaleur vers la même frontière ambiante. Les comportements thermique, électrique et mécanique sont couplés par une seule chaîne continue — c’est l’exemple phare interdisciplinaire de la série, qui relie des gabarits des trois domaines au lieu de les montrer séparément.

## Structure du modèle

- **Battery :** la tension, l’état de charge et sa propre température — couvre l’électrique et le thermique, car les comportements électrique et thermique d’une vraie batterie sont couplés
- **Motor** et **Load torque :** la même paire d’actionneur que dans Single Joint Actuator
- **Motor housing :** une masse thermique qui représente le carter du moteur, au départ à la température ambiante
- **Ambient air :** une frontière à température fixe
- **Resistive heating :** les pertes I²R dues au courant du moteur, injectées dans le carter
- **Internal resistance heating :** le même gabarit Resistive heating, appliqué une seconde fois, du courant du moteur vers la température propre de la batterie — il n’a besoin que d’une source qui porte un courant et d’une cible qui porte une température, ce qui décrit la résistance interne propre d’une batterie aussi bien que l’enroulement d’un moteur, avec une résistance bien plus petite et une masse thermique plus grande qui reflètent les caractéristiques propres d’un pack de batterie
- **Discharge :** décharge l’état de charge de la batterie proportionnellement au courant absorbé
- **Housing conduction, Battery conduction :** deux relations Conduction *bidirectionnelles* vers le même nœud Ambient air — la chaleur qui quitte l’un ou l’autre corps est exactement celle qui entre dans l’ambiance, pas seulement à peu près équilibrée

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff pour le circuit d’induit, et la deuxième loi de Newton pour le rotor — la même paire que dans Single Joint Actuator, simplement avec une batterie à la place d’une alimentation fixe :

$$V = L\dot{i} + Ri + k_e\omega \qquad J\dot{\omega} = k_t i - b\omega - \tau_{load}$$

La décharge de la batterie, proportionnelle au courant absorbé :

$$\dot{Q}_{batt} = -\alpha i$$

L’échauffement I²R (effet Joule) — la même loi s’applique à toute résistance parcourue par un courant, qu’il s’agisse d’un enroulement ou de la résistance interne propre d’une cellule :

$$C\dot{T} = Ri^2$$

La loi de refroidissement de Newton pour la conduction entre deux corps thermiques :

$$\dot{T}_1, \dot{T}_2 = \mp\frac{k(T_1-T_2)}{C}$$

### En contributions de relations et termes sources

Chaque relation de ce modèle est une relation entre nœuds — aucun état de ces cinq nœuds ne peut être calculé à partir de leurs seuls états propres, il n’y a donc aucun terme source ici :

$$\dot{i} = \frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Battery → Motor}$$

$$\dot{\omega} = \frac{k_t i - b\omega-\tau_{load}}{J} \quad\text{— \textbf{Shaft dynamics}, Load torque → Motor}$$

$$\dot{T}_{housing} = \frac{R_{winding}i^2}{C_{housing}} \quad\text{— \textbf{Resistive heating}, Motor → Motor housing}$$

$$\dot{T}_{batt} = \frac{R_{internal}i^2}{C_{batt}} \quad\text{— \textbf{Internal resistance heating}, Motor → Battery}$$

$$\dot{Q}_{batt} = -\alpha i \quad\text{— \textbf{Discharge}, Motor → Battery}$$

$$\dot{T}_{housing}, \dot{T}_{ambient} = \mp\frac{k_1(T_{housing}-T_{ambient})}{C_{housing}} \quad\text{— \textbf{Housing conduction} (bidirectional), Motor housing ↔ Ambient air}$$

$$\dot{T}_{batt}, \dot{T}_{ambient} = \mp\frac{k_2(T_{batt}-T_{ambient})}{C_{batt}} \quad\text{— \textbf{Battery conduction} (bidirectional), Battery ↔ Ambient air}$$

Les températures de Motor housing et de Battery reçoivent chacune *deux* contributions distinctes (leur propre échauffement, plus leur propre relation de conduction), et celle d’Ambient air reçoit des contributions des *deux* relations de conduction — elles s’additionnent, selon la règle de Konjugate qui veut que plusieurs relations visant le même état contribuent de façon additive.

**États** :

- $V$ (`sourceVoltage`) — la tension propre de Battery, lue par Armature dynamics
- $i$ (`targetCurrent` dans Armature dynamics et Shaft dynamics ; `sourceCurrent` dans Resistive heating, Internal resistance heating et Discharge) — le courant propre de Motor, lu par les cinq relations qui consomment du courant
- $\omega$ (`targetAngularVelocity`) — la vitesse angulaire propre de Motor, lue pour la force contre-électromotrice et écrite par Shaft dynamics
- $\tau_{load}$ (`sourceTorque`) — l’état propre de Load torque, lu par Shaft dynamics
- $T_{housing}$ (`targetTemperature` dans Resistive heating ; `sourceTemperature`/`targetTemperature` dans Housing conduction, selon le rôle) — la température propre de Motor housing
- $T_{batt}$ (`targetTemperature` dans Internal resistance heating ; `sourceTemperature` dans Battery conduction) — la température propre de Battery
- $Q_{batt}$ (`targetStateOfCharge`) — l’état de charge propre de Battery, écrit par Discharge
- $T_{ambient}$ (le côté complémentaire des deux relations de conduction bidirectionnelles) — la température propre d’Ambient air

**Paramètres** :

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $R_{winding}$ (`resistance`), $C_{housing}$ (`thermalCapacitance`) — Resistive heating
- $R_{internal}$ (une instance distincte de `resistance`), $C_{batt}$ (une instance distincte de `thermalCapacitance`) — Internal resistance heating
- $\alpha$ (`dischargeCoefficient`) — Discharge
- $k_1$ (`conductance`), $C_{housing}$ (égale à la valeur de Resistive heating) — Housing conduction
- $k_2$ (`conductance`), $C_{batt}$ (égale à la valeur d’Internal resistance heating) — Battery conduction

## Comportement attendu

Le courant et la vitesse angulaire montent et se stabilisent exactement comme dans Single Joint Actuator, le courant se stabilisant autour de 9,8 A. Le carter et la batterie se réchauffent tous deux par leurs propres pertes I²R, mais à des rythmes très différents : la résistance d’enroulement plus grande du carter (2 Ω) face à une masse thermique plus petite (50 J/K) chauffe vite (293,15 K → 424 K en 60 s dans une simulation de référence), tandis que la résistance interne bien plus petite de la batterie (0,2 Ω) face à une masse thermique plus grande (100 J/K) se réchauffe bien plus lentement (→ 328 K sur les mêmes 60 s) — ce contraste est en soi un bon point pédagogique sur la raison pour laquelle les pertes d’enroulement dominent en général le bilan thermique total d’un petit actionneur. L’état de charge de la batterie diminue régulièrement et linéairement tant que le moteur continue d’absorber son courant stabilisé.

Ambient air n’est pas un simple spectateur ici : il reçoit une vraie chaleur des *deux* relations de conduction à la fois et n’a aucun chemin de sortie propre, si bien que sa température monte aussi (→ 368 K sur les mêmes 60 s dans cette simulation de référence) — plus vite que celle de la batterie, puisqu’il accumule les contributions de deux sources à la fois.

## Simplifications

La tension de la batterie reste fixe quel que soit l’état de charge (une vraie batterie faiblit en se déchargeant), et le coefficient de décharge est une simple mise à l’échelle linéaire au lieu de la courbe de capacité non linéaire d’une vraie cellule. Les résistances d’enroulement et interne de Resistive heating sont des valeurs simplifiées et illustratives, non tirées d’un modèle physique commun ni de la fiche technique d’un composant réel.

La température d’Ambient air illustre de façon plus marquée une simplification déjà présente dans les relations bidirectionnelles du type Thermal Equilibrium : chaque relation Conduction considère que le côté *opposé* partage *son propre* paramètre de capacité thermique, puisque l’équation ne porte qu’une seule valeur de ce type. Avec une seule relation entrante, c’est une approximation modeste ; ici, avec deux relations entrantes qui utilisent des capacités différentes (50 J/K pour le carter, 100 J/K pour la batterie), Ambient air n’a plus du tout de masse thermique effective cohérente — ce sont en réalité deux approximations distinctes qui arrivent sur le même état et s’additionnent. Une vraie frontière infinie, ou un nœud qui reçoit réellement plusieurs chemins de chaleur avec une comptabilité dimensionnellement cohérente, aurait besoin d’une capacité qui appartienne au nœud récepteur lui-même plutôt qu’à chaque relation — une vraie amélioration de modélisation, au-delà de ce qu’une relation bidirectionnelle à paramètre partagé peut exprimer, et pas quelque chose à masquer ici.
