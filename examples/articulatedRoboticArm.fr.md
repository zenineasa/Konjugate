<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Articulated Robotic Arm

## Vue d’ensemble

Trois articulations actionnées indépendamment — Shoulder, Elbow, Wrist — enchaînées de la même façon que Two Link Arm en enchaîne deux, chacune construite à partir du même motif de gabarits Motor/Rotational link/Armature dynamics/Rotational drive. Là où Two Link Arm montrait que le motif se combine, cet exemple montre ce qui se passe une fois qu’il est combiné sur trois niveaux avec une décroissance physiquement sensée : la tension baisse le long de la chaîne (24 V, 18 V, 12 V), comme les articulations extérieures d’un vrai bras portent en général des actionneurs moins puissants, et le moment d’inertie baisse encore plus vite (0,02, 0,01, 0,005 kg·m²), comme les segments extérieurs d’un vrai bras sont plus légers que ce qui les porte. Les deux décroissances ne s’annulent pas — Wrist, plus léger et moins puissant, finit par accélérer le *plus vite* des trois, et non le plus lentement.

## Structure du modèle

- **Shoulder supply → Shoulder motor → Shoulder link :** 24 V, moment d’inertie 0,02 kg·m²
- **Elbow supply → Elbow motor → Elbow link :** 18 V, moment d’inertie 0,01 kg·m²
- **Wrist supply → Wrist motor → Wrist link :** 12 V, moment d’inertie 0,005 kg·m²

Les trois articulations partagent la même résistance d’induit, la même inductance, la même constante de force contre-électromotrice et la même constante de couple — seules la tension d’alimentation et le moment d’inertie varient — si bien que la décroissance décrite ci-dessus est la seule chose qui distingue le comportement d’une articulation de celui d’une autre. Comme dans Two Link Arm, chaque segment est un **Rotational link** (son propre angle et sa propre vitesse angulaire, avec le terme source auto-référencé qui intègre l’un à partir de l’autre) entraîné par **Rotational drive**, et non un Torque load fixe — le propos est l’angle en mouvement propre de chaque articulation, pas une perturbation connue.

## Équations

### Les équations de bilan

La loi des mailles de Kirchhoff pour le circuit d’induit de chaque articulation :

$$V = L\dot{i} + Ri + k_e\omega_{motor}$$

La deuxième loi de Newton pour chaque segment, entraîné directement sans terme distinct de frottement ou de charge :

$$J\dot{\omega}_{link} = k_t i$$

La relation cinématique propre de chaque segment — l’angle est l’intégrale de sa propre vitesse angulaire :

$$\dot{\theta} = \omega_{link}$$

### En contributions de relations et termes sources

$$\dot{i}=\frac{V-Ri-k_e\omega_{motor}}{L} \quad\text{— \textbf{Armature dynamics}, Joint supply → Joint motor}$$

$$\dot{\omega}_{link}=\frac{k_t i}{J} \quad\text{— \textbf{Rotational drive}, Joint motor → Joint link}$$

$$\dot{\theta}=\omega_{link} \quad\text{— self-referencing source term on Joint link (needs only the link's own state, no edge)}$$

**États** (par articulation) :

- $V$ (`sourceVoltage`) — la tension propre de Joint supply, lue par Armature dynamics
- $i$ (`targetCurrent` dans Armature dynamics, `sourceCurrent` dans Rotational drive) — le courant propre de Motor, lu par les *deux* relations sous des noms associés différents, puisque Motor est la cible de l’une et la source de l’autre
- $\omega_{motor}$ (`targetAngularVelocity`) — la vitesse angulaire propre de Motor, lue par Armature dynamics pour la force contre-électromotrice — mais, comme l’explique le Comportement attendu ci-dessous, rien dans ce modèle ne l’écrit jamais
- $\omega_{link}$ — la vitesse angulaire propre de Joint link : la sortie de Rotational drive, lue directement (sans préfixe de rôle, puisque c’est un terme source) par le terme source cinématique propre du segment

**Paramètres** (communs aux trois articulations) :

- $R$ (`resistance`) = 2 Ω, $L$ (`inductance`) = 0,5 H, $k_e$ (`backEmfConstant`) = 0,1 V·s/rad — Armature dynamics
- $k_t$ (`torqueConstant`) = 0,1 N·m/A — Rotational drive ; $J$ (`momentOfInertia`) varie selon l’articulation (voir Structure du modèle)

## Comportement attendu

Exactement comme dans Two Link Arm, Rotational drive écrit la vitesse angulaire sur le *segment*, jamais sur l’état `angularVelocity` propre du moteur — le terme de force contre-électromotrice d’Armature dynamics reste donc à zéro pendant toute la simulation, et le courant de chaque articulation se stabilise nettement à $V/R$ au lieu d’une valeur limitée par la force contre-électromotrice : **12 A** (Shoulder), **9 A** (Elbow), **6 A** (Wrist), ce que confirme la simulation du modèle. Le courant étant stabilisé et rien ne s’y opposant, chaque segment subit indéfiniment une accélération angulaire constante $k_t i/J$ — ce que confirme aussi la simulation, en lisant la pente de la vitesse angulaire une fois le courant stabilisé : **60 rad/s²** (Shoulder), **90 rad/s²** (Elbow), **120 rad/s²** (Wrist).

Cet ordre est la raison d’être de cet exemple. La tension et le courant baissent tous deux de façon monotone le long de la chaîne — Wrist absorbe le moins de courant des trois, exactement la moitié de celui de Shoulder — si bien que Wrist produit aussi le moins de couple ($k_t i$ : 1,2 N·m pour Shoulder jusqu’à 0,6 N·m pour Wrist, là encore exactement la moitié). Si le moment d’inertie était commun aux articulations comme tous les autres paramètres, le couple seul déciderait de l’ordre et Wrist accélérerait le plus lentement. Ce n’est pas le cas, car le moment d’inertie baisse *plus vite* que le couple — au quart de celui de Shoulder pour Wrist, contre seulement la moitié pour le couple — si bien que le plus petit dénominateur l’emporte et que Wrist finit avec la plus forte accélération angulaire des trois. La même structure à deux décroissances s’appliquerait à tout vrai bras à articulations en cascade : celle qui baisse le plus vite le long de la chaîne, la force d’entraînement ou la masse portée, décide quelle extrémité bouge le plus vite, et ce n’est pas toujours celle qu’on devinerait à partir de la tension seule.

## Simplifications

Exactement comme dans Two Link Arm : les trois articulations sont entièrement découplées (ce modèle représente trois actionneurs indépendants, pas la dynamique couplée d’un vrai bras, où le poids et l’orientation propres d’un segment extérieur chargeraient chaque articulation en amont — construire ce couplage demanderait une véritable dynamique multicorps, au-delà de ce qu’un motif de gabarits peut exprimer), et chaque articulation garde l’`angularVelocity` propre de son moteur et l’`angularVelocity` de son segment comme deux états distincts et non reliés, si bien que la force contre-électromotrice ne s’oppose jamais vraiment au mouvement ici. Regrouper les trois nœuds de chaque articulation dans un sous-système est un bon moyen de garder les trois visuellement organisées si vous développez ce modèle — plus encore qu’avec deux, car sans cela la cascade se lit moins immédiatement comme « un seul bras ».
