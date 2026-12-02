<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Wheeled Robot Drivetrain

## Vue d’ensemble

Une seule roue motrice qui convertit la rotation d’un moteur en mouvement rectiligne d’un châssis — la conversion de rotation en translation au cœur de la transmission d’un robot à roues. Le mouvement est limité à un axe ; il n’y a pas d’état de cap ni de direction, car le propos est la conversion elle-même, pas la navigation complète en 2D.

## Structure du modèle

- **Drive supply :** une source de tension fixe de 24 V
- **Drive motor :** le courant d’induit et la vitesse angulaire
- **Bearing friction :** un petit couple résistant fixe (0,02 N·m), qui représente les pertes des paliers et du réducteur
- **Chassis :** la position et la vitesse le long d’un seul axe, avec le terme source auto-référencé qui intègre l’une à partir de l’autre
- **Traction :** convertit le courant du moteur en accélération du châssis via le rayon de la roue — le nouveau gabarit qu’introduit cet exemple

Contrairement à Two Link Arm, celui-ci utilise **Shaft dynamics** (contre Bearing friction), et non Rotational drive — la vitesse angulaire propre du moteur est donc réellement entraînée ici, et la force contre-électromotrice agit pleinement.

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff pour le circuit d’induit :

$$V = L\dot{i} + Ri + k_e\omega$$

La deuxième loi de Newton pour le rotor :

$$J\dot{\omega} = k_t i - b\omega - \tau_{bearing}$$

La deuxième loi de Newton pour le châssis — la force de traction (couple moteur divisé par le rayon de la roue) accélère sa masse, sans rien pour s’y opposer :

$$m\dot{v} = \frac{k_t i}{r}$$

La relation cinématique propre du châssis :

$$\dot{x} = v$$

### En contributions de relations et termes sources

$$\dot{i}=\frac{V-Ri-k_e\omega}{L} \quad\text{— \textbf{Armature dynamics}, Drive supply → Drive motor}$$

$$\dot{\omega}=\frac{k_t i-b\omega-\tau_{bearing}}{J} \quad\text{— \textbf{Shaft dynamics}, Bearing friction → Drive motor}$$

$$\dot{v}=\frac{k_t i}{rm} \quad\text{— \textbf{Traction}, Drive motor → Chassis}$$

$$\dot{x}=v \quad\text{— self-referencing source term on Chassis (needs only its own state, no edge)}$$

**États** :

- $V$ (`sourceVoltage`) — la tension propre de Drive supply, lue par Armature dynamics
- $i$ (`targetCurrent` dans Armature dynamics et Shaft dynamics ; `sourceCurrent` dans Traction) — le courant propre de Drive motor, lu par les trois relations sous des noms associés différents selon le rôle que joue Motor dans chacune
- $\omega$ (`targetAngularVelocity`) — la vitesse angulaire propre de Drive motor, lue (pour la force contre-électromotrice) et écrite (par Shaft dynamics) — réellement entraînée ici, contrairement à l’association avec Rotational drive de Two Link Arm
- $\tau_{bearing}$ (`sourceTorque`) — l’état propre de Bearing friction, lu par Shaft dynamics
- $v$ — la vitesse propre de Chassis : la sortie de Traction, lue directement par le terme source cinématique propre du châssis

**Paramètres** :

- $R$ (`resistance`), $L$ (`inductance`), $k_e$ (`backEmfConstant`) — Armature dynamics
- $k_t$ (`torqueConstant`), $b$ (`viscousFriction`), $J$ (`rotorInertia`) — Shaft dynamics
- $k_t$ (une instance distincte de `torqueConstant`), $r$ (`wheelRadius`), $m$ (`chassisMass`) — Traction

## Comportement attendu

Le courant et la vitesse angulaire montent de la même façon que dans Single Joint Actuator, et se stabilisent à un courant stationnaire non nul une fois que le couple moteur équilibre le frottement des paliers. Comme Traction transmet ce courant stabilisé directement à l’accélération du châssis sans rien pour s’y opposer, le châssis n’atteint pas de vitesse limite — une fois le courant stabilisé, il accélère indéfiniment à un taux à peu près constant.

## Simplifications

Traction lit directement le courant du moteur, sans glissement de roue, résistance au roulement ni réaction de l’inertie du châssis sur l’arbre propre du moteur. C’est exactement cette absence qui empêche ici le châssis d’atteindre une vitesse limite — une transmission réelle aurait besoin au moins d’un terme de résistance dépendant de la vitesse (traînée aérodynamique, résistance au roulement) pour équilibrer la force de traction stationnaire et en produire une.
