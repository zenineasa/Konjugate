---
type: Questionnaire
title: French glossary questionnaire
description: Konjugate's core terms for a French-speaking engineer to choose their French words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in French, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, french]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# French glossary questionnaire

**En bref, en français :** Konjugate est un logiciel de modélisation et de simulation de systèmes dynamiques. Avant de le traduire en français, nous souhaitons fixer le mot juste pour 77 termes techniques. Pour chaque terme, vous trouverez sa signification, l'endroit où il apparaît dans l'application, deux ou trois traductions possibles avec la manière dont des logiciels d'ingénierie comparables, des normes et des manuels le disent en français, ainsi que notre recommandation. Dans **Your choice**, indiquez le mot que vous attendriez en tant qu'ingénieure ou ingénieur, même s'il ne figure pas parmi les propositions ; dans **Note**, tout ce qui pourrait nous aider. Si la recommandation vous convient, un simple « ok » suffit.

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every French text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a French speaker looks over the app afterwards.

Conventions already chosen, which you may question too: the formal *vous*; infinitives on buttons and menu items (« Enregistrer », « Exécuter »); sentence case in labels, not OMEdit's capitals on every word; French quotation marks (« … », with non-breaking spaces inside) and a non-breaking space before : ; ? !; France's French, read without trouble in Belgium, Switzerland and Québec; English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [OM] | OpenModelica's editor OMEdit, its French interface translation `OMEdit_fr.ts` ([GitHub](https://github.com/OpenModelica/OpenModelica/blob/master/OMEdit/OMEditLIB/Resources/nls/OMEdit_fr.ts)); about half of its messages are translated, and those cited here are among them unless marked *unfinished* (not yet reviewed). |
| [NI] | NI LabVIEW documentation in French: *Redimensionnement de nœuds* ([ni.com](https://www.ni.com/docs/fr-FR/bundle/labview/page/resizing-nodes.html)), *Câblage automatique d'objets* ([ni.com](https://www.ni.com/docs/fr-FR/bundle/labview/page/automatically-wiring-objects.html)), *Vous avez connecté deux terminaux de types différents* ([ni.com](https://www.ni.com/docs/fr-FR/bundle/labview-api-ref/page/errors/type-conflict.html)): nœud, terminal, connecteur. |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in French tools, as [OM] keeps « Co-Simulation » (it has « Échange Modèles » for Model Exchange, *unfinished*). |
| [NA] | B. Boutin, Université de Rennes, *Méthodes numériques pour les EDO* (agrégation course: problèmes raides, méthodes implicites) ([PDF](https://perso.univ-rennes1.fr/benjamin.boutin/education/agregcs/coursTC_EDONum_Boutin_2122.pdf)); L. Cadillac, Université de Bordeaux, *Polycopié EDO* (Euler explicite et implicite) ([PDF](https://math.u-bordeaux.fr/~lgcadillac/Poly_EDO.pdf)). |
| [GDT] | Office québécois de la langue française, *Grand dictionnaire terminologique*, « jumeau numérique » ([oqlf.gouv.qc.ca](https://vitrinelinguistique.oqlf.gouv.qc.ca/fiche-gdt/fiche/26544687/jumeau-numerique)); Académie des technologies, *Jumeaux numériques* (2025) ([PDF](https://academie-technologies.fr/wp-content/uploads/2025/04/202503_jumeaux-numeriques.pdf)). |

MATLAB/Simulink, Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL and Ansys were looked for too, but their French wording could not be checked from public pages (MathWorks' documentation found was in English), so they are not cited. If you use one of them in French, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **nœud**: LabVIEW's word for the objects of its block diagram (« Redimensionnement de nœuds » [NI]); also graph theory's word. · **bloc**: Simulink's word, as French speakers say it (general usage). · **élément**: general usage for a part of a model.
- **Recommended:** nœud
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **relation**: the plain translation, general usage. · **connexion**: OMEdit's word for a line joining two components (« Créer Connexion » [OM]), but there it carries no equation of its own. · **couplage**: general usage for two parts acting on each other.
- **Recommended:** relation (connexion would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **groupe de relations** (follows the word for relationship).
- **Recommended:** groupe de relations
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **état**: [OM] (« Définir État Initial »), control engineering's « représentation d'état » (general usage). · **variable d'état**: textbooks (general usage).
- **Recommended:** état (variable d'état where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **taux de variation**: general usage, says what it is. · **taux**: short form. · **dérivée**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** taux de variation (« Taux » where space is tight)
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **mise à jour**: general usage. · **affectation**: says what happens, less common.
- **Recommended:** mise à jour
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **converger au sein du pas**: numerics' word for iterating until agreement (general usage). · **itérer jusqu'à l'accord** · **se stabiliser**: control engineering's word for coming to rest, but there over time, not within a step.
- **Recommended:** converger (« Converger au sein du pas » ; « n'a pas convergé »)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **une fois par pas**
- **Recommended:** une fois par pas
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **terme source**: the usual word in French heat transfer and CFD (general usage). · **terme de production** · **terme propre**
- **Recommended:** terme source
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **paramètre**: [OM] (« Parameters → Paramètres »).
- **Recommended:** paramètre
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **paramètre partagé** · **paramètre global**: the usual word in simulation tools for a project-wide value (general usage). · **paramètre du projet**.
- **Recommended:** paramètre partagé (global suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **paramètre en direct** · **paramètre en temps réel** · **paramètre réglable en cours de simulation**
- **Recommended:** paramètre en direct
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **profil temporel**: general usage. · **évolution temporelle** · **calendrier / programme**: the literal words, but suggest appointments.
- **Recommended:** profil temporel
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **point**: general usage for a given point between which one interpolates. · **échantillon**: signal processing's word for a sampled value (general usage). · **mesure**: [OM] (« Fichier d'entrée de mesure »), for a recorded reading.
- **Recommended:** point for schedules; mesure for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **équation**: [OM] (« Equations », written without its accent there).
- **Recommended:** équation
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **symbole**: general usage, also the standards' word for a quantity's letter (symbole de grandeur). · **notation**.
- **Recommended:** symbole
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **unité**: [OM] (« Unit → Unité »).
- **Recommended:** unité
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **valeur initiale**: from « problème à valeur initiale » (general usage). · **condition initiale**: textbooks' word (general usage). · **état initial**: [OM] (« Définir État Initial »), but for the whole system's state.
- **Recommended:** valeur initiale
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **dérivée** (general mathematical usage).
- **Recommended:** dérivée
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **composant**: [OM] (« Component → Composant »).
- **Recommended:** composant
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **bibliothèque de composants**: following [OM] (« Library → Bibliothèque »). · **librairie**: a common anglicism, also in one [OM] message.
- **Recommended:** bibliothèque de composants
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **sous-système**: Simulink's word as French users say it (general usage). · **sous-modèle**: [OM] (« SubModel → Sous-Modèle »), for an SSP submodel.
- **Recommended:** sous-système
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **port**: Simulink's word as French users say it (general usage). · **terminal**: LabVIEW's word [NI]. · **connecteur**: Modelica's `connector`, as [OM] translates it (« Connector → Connecteur »), a stricter idea.
- **Recommended:** port
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **exposer**: the word the app uses today ("Exposer un paramètre"), general usage. · **rendre accessible**: general usage, plainer. · **publier**: general usage, suggests sharing beyond the model.
- **Recommended:** exposer
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **dissoudre**: the word the app uses today ("Dissoudre le sous-système"), general usage. · **dégrouper**: general usage in drawing programs for ungrouping.
- **Recommended:** dissoudre
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **entrée / sortie**: [OM] (« Output → Sortie », « Fichier d'entrée »).
- **Recommended:** entrée / sortie
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **signal**: general usage.
- **Recommended:** signal
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **zone de travail** · **canevas**: general usage in drawing software. · **vue en schéma**: [OM] for its model drawing (« Diagram View → Vue en Schéma »), though Konjugate's is 3D.
- **Recommended:** zone de travail
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **fiche** · **carte** (literal) · **panneau des propriétés**: many tools show an element's settings under « Propriétés » (general usage).
- **Recommended:** fiche, if it reads naturally to you; otherwise panneau des propriétés
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **projet**: general usage.
- **Recommended:** projet
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **modèle**: the usual French word, but it collides with the simulation *model*. · **gabarit**: Québec's preferred word, rarer in France. · **template**: kept by some software.
- **Recommended:** gabarit? modèle would be ambiguous in a modelling tool. Please advise.
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **exemple** · **modèle d'exemple**
- **Recommended:** exemple
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **exécution / exécuter**: general usage for a button. · **simulation / simuler**: [OM] (« Simulate → Simuler »), the natural noun in simulation tools. · **calcul / lancer**.
- **Recommended:** simulation (noun); button « Exécuter »
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **configuration de la simulation**: [OM] (« Simulation Setup → Configuration de Simulation »). · **paramètres de simulation**: but paramètre is taken by the model's parameters.
- **Recommended:** configuration de la simulation
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **pas / taille du pas**: [OM] (« Step Size → Taille du Pas »). · **pas de temps**: general usage in numerics. · **pas d'intégration**.
- **Recommended:** pas de temps for the advance, taille du pas for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **sous-pas** · **pas intermédiaire**
- **Recommended:** sous-pas
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **méthode d'intégration**: textbooks [NA]. · **solveur**: [OM] (« Solveur pour la Co-Simulation »). · **méthode**: [OM] (« Method: → Méthode: »).
- **Recommended:** méthode d'intégration (méthode in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **adaptatif**: general usage (pas adaptatif). · **à pas variable**: general usage for Simulink's variable-step solvers.
- **Recommended:** adaptatif
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **raide**: [NA] (« problèmes raides »). · **stiff**: kept in English in some speech.
- **Recommended:** raide
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **tolérance**: [OM] (« Tolerance: → Tolérance: »).
- **Recommended:** tolérance (tolérance absolue / relative)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **temps de départ / temps de fin**: [OM]. · **instant initial / instant final**: more exact for a point in time (general usage). · **début / fin**.
- **Recommended:** instant initial / instant final
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **temps de simulation** · **temps simulé**
- **Recommended:** temps de simulation
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **point de reprise**: general usage in computing for a saved state to restart from. · **point de contrôle**: Hyper-V's French word for a saved machine state (general usage). · **instantané**: general usage for a snapshot.
- **Recommended:** point de reprise
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **résultat**: [OM] (« Fichier de Résultat », « Supprimer le résultat »).
- **Recommended:** résultat
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **graphique**: [OM] (« Nouvelle Fenêtre Graphique »). · **tracé**: [OM] (« Plotting → Tracé »), more the act or the curve. · **courbe** (for one curve over time).
- **Recommended:** graphique
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **événement**: [OM] (« Redémarrage Après Evènement »).
- **Recommended:** événement
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **interpolation linéaire / maintien jusqu'au point suivant** · **bloqueur d'ordre zéro**: control engineering's zero-order hold (general usage).
- **Recommended:** interpolation linéaire / maintien jusqu'au point suivant
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **vérification / problème**: [OM] (« Check Model → Vérifier le Modèle »). · **validation / anomalie**.
- **Recommended:** vérification; « Modèle valide »; each issue a « problème »
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **moteur de simulation** · **noyau de calcul**
- **Recommended:** moteur de simulation
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **partition** · **découpage** (for the act) · **sous-domaine**
- **Recommended:** partition
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **programme**
- **Recommended:** programme
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **fournisseur**: Microsoft's word for a provider in Windows software (general usage). · **environnement d'exécution** · **outil de compilation**
- **Recommended:** environnement d'exécution for the idea, fournisseur as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **compilateur / interpréteur**: [OM] (« le compilateur OpenModelica »).
- **Recommended:** compilateur / interpréteur; compiler
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **compiler / compilation**: general usage. · **générer / génération** · **construire / build**
- **Recommended:** compiler (verb), compilation (noun)
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **binaire** · **fichier binaire**
- **Recommended:** binaire
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no French version, and [OM] keeps FMU and Co-Simulation (« Importer FMU », « Solveur pour la Co-Simulation ») [FMI]. · **cosimulation**: French spelling, general usage in papers.
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **extension**: general usage.
- **Recommended:** extension
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **module complémentaire**: general usage (Microsoft's word). · **add-on** (keep)
- **Recommended:** module complémentaire
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **plug-in / plugin**: [OM] (« plug-in OMSens », « plugin OMSens »). · **greffon**: the official French term (FranceTerme), rare in practice.
- **Recommended:** plugin
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **paquet**: general usage (Linux, package managers). · **package**: kept by some tools. · **registre / catalogue** for the registry.
- **Recommended:** paquet; catalogue
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **exporter / importer**: [OM] (« Exporter », « Importer FMU »).
- **Recommended:** exporter / importer
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **projet chiffré** · **projet crypté**: common but frowned upon.
- **Recommended:** projet chiffré
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **propriétaire / licence** · **titulaire des droits / licence**
- **Recommended:** propriétaire / licence
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **jumeau numérique**: the established term [GDT], broader than Konjugate's. · **jumeau en direct**: keeps the "live" that sets it apart. · **jumeau en temps réel**.
- **Recommended:** jumeau en direct (with « jumeau numérique » in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **salle de contrôle**: general usage. · **salle de commande / salle de conduite**: plants' words (general usage). · **poste de supervision**
- **Recommended:** salle de contrôle
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **mesures**: [OM] (« Fichier d'entrée de mesure »). · **relevés** · **valeurs mesurées**
- **Recommended:** mesures
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **dérive** (general usage in metrology) · **écart**
- **Recommended:** dérive
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **source de données** · **banc d'essai / montage expérimental** for rig.
- **Recommended:** source de données; banc d'essai
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **service push** · **service de réception**
- **Recommended:** service push
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **identification de paramètres**: control engineering's term (general usage). · **estimation de paramètres**: general usage. · **calage / recalage**: modellers' word for fitting a model to data (general usage).
- **Recommended:** identification de paramètres, if your field says so; recalage is plainer
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **inférence causale**: general usage. · **découverte causale**: general usage for finding a causal graph from data.
- **Recommended:** inférence causale
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **manette / affectation**: manette is the everyday word for a gamepad. · **contrôleur / association**: but contrôleur is also a feedback controller. · **périphérique de commande**.
- **Recommended:** manette / affectation (contrôleur MIDI for MIDI devices)
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **assistant de modélisation** · **assistant IA**
- **Recommended:** assistant de modélisation
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **fournisseur / clé d'API / se connecter** · **prestataire / clé API / s'identifier**
- **Recommended:** fournisseur / clé d'API / se connecter
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **proposition** · **suggestion**
- **Recommended:** proposition
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **tutoriel / visite guidée** · **didacticiel**: the official French term, now dated. · **exercice**
- **Recommended:** tutoriel / visite guidée
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **fenêtre d'accueil**: following [OM] (« Welcome → Bienvenue »). · **page d'accueil**
- **Recommended:** fenêtre d'accueil
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **réglages** · **paramètres**: [OM] (« Save Settings → Enregistrer les paramètres ») and Windows' word, but it collides with the model's parameters. · **préférences**
- **Recommended:** réglages
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **journal de diagnostic** · **messages**: [OM] (« Messages », *unfinished*).
- **Recommended:** journal de diagnostic
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in French, please write it here:

-
