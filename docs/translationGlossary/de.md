---
type: Questionnaire
title: German glossary questionnaire
description: Konjugate's core terms for a German-speaking engineer to choose their German words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in German, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, german]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# German glossary questionnaire

**Kurz auf Deutsch:** Konjugate ist ein Programm zum Modellieren und Simulieren dynamischer Systeme. Bevor es ins Deutsche übersetzt wird, möchten wir für etwa 80 Fachbegriffe das richtige deutsche Wort festlegen. Zu jedem Begriff stehen hier seine Bedeutung, wo er in der App vorkommt, zwei oder drei Vorschläge mit Belegen aus vergleichbarer Software, Normen und Lehrbüchern, und unsere Empfehlung. Bitte tragen Sie bei **Ihre Wahl** das Wort ein, das Sie als Ingenieurin oder Ingenieur erwarten würden, gern auch ein ganz anderes, und bei **Anmerkung**, was uns helfen könnte. Wenn Ihnen die Empfehlung passt, genügt ein „ok“.

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every German text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a German speaker looks over the app afterwards.

Conventions already chosen, which you may question too: the formal *Sie*; German typographic quotes („…“); English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [OM] | OpenModelica's editor OMEdit, its German interface translation `OMEdit_de.ts` ([GitHub](https://github.com/OpenModelica/OpenModelica/blob/master/OMEdit/OMEditLIB/Resources/nls/OMEdit_de.ts)); the source of a Modelica tool's own German words. |
| [SIMIT] | Siemens SIMIT V10.2, *Bedienhandbuch* (de-DE), a simulation tool for plants and automation ([PDF](https://cache.industry.siemens.com/dl/files/242/109780242/att_1023425/v1/SIMIT_deDE_de-DE.pdf)). |
| [NI] | NI LabVIEW documentation in German: *Blockdiagrammobjekte* ([ni.com](https://www.ni.com/docs/de-DE/bundle/labview/page/block-diagram-objects.html)), *Erstellen von modularem Programmcode mit SubVIs* ([ni.com](https://www.ni.com/docs/de-DE/bundle/labview/page/creating-modular-code.html)), *Konfigurieren von Anschlussfeldern* ([ni.com](https://www.ni.com/docs/de-DE/bundle/labview/page/selecting-a-connector-pane-pattern.html)). |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in German tools, as in [OM]: „Model Exchange und Co-Simulation“, „FMU erzeugen“. |
| [DB] | P. Deuflhard, F. Bornemann, *Numerische Mathematik 2: Gewöhnliche Differentialgleichungen*, 3. Aufl., de Gruyter 2008 (chapters „Einschrittverfahren für steife … Anfangswertprobleme“, „Adaptive Steuerung von Einschrittverfahren“). |
| [GR] | L. Grüne, lecture notes *Numerische Methoden für gewöhnliche Differentialgleichungen*, Universität Bayreuth, chapters 5 and 7 ([5](https://num.math.uni-bayreuth.de/de/team/lars-gruene/skripten/num2/num2_5.pdf), [7](https://num.math.uni-bayreuth.de/de/team/lars-gruene/skripten/num2/num2_7.pdf)): „Schrittweitensteuerung“, „steife DGL“, „Anfangswertprobleme“, „Toleranz“. |
| [LU] | J. Lunze, *Regelungstechnik 1*, Springer 2020, chapter 4 (the state-space model: „Zustand“, „Zustandsraum“); TU Graz, *Regelungstechnik 3* (Anfangszustand) ([PDF](https://www.tugraz.at/fileadmin/user_upload/Institute/IRT/Aufgabensammlung/Regelungstechnik_III/Regelungstechnik_3.pdf)). |
| [WÜ] | Universität Siegen, lecture notes *Wärmeübertragung*, chapter D (Wärmequelldichte, Quellterm) ([PDF](https://www.mb.uni-siegen.de/tts/personen/juk/wue/kapitel_d_wue.pdf)); KIT TVT, „Instationäre Wärmeleitung mit Wärmequellterm“ ([PDF](https://www.tvt.kit.edu/downloads/20220506_Ausschreibung_AnalytischesModell_Instation%C3%A4reW%C3%A4rmeleitungMitW%C3%A4rmequellterm.pdf)). |
| [DZ] | „Digitaler Zwilling“ as Industrie 4.0 uses it: Bitkom, *Digitalisierungsradar: Digitaler Zwilling* ([bitkom.org](https://www.bitkom.org/index%2ephp/Industrie-4-0-Digitalsierungsradar-Digitaler-Zwilling)); Universität Stuttgart IAS, *Architektur und Technologiekomponenten eines digitalen Zwillings* (2019) ([PDF](https://www.ias.uni-stuttgart.de/dokumente/publikationen/2019_Architektur_und_Technologiekomponenten_eines_digitalen_Zwillings.pdf)). |
| [KR] | Control rooms in German industry: Jungmann Systemtechnik, who list „Kontrollraum, Leitstand, Leitwarte und Leitstelle“ side by side ([jungmann.de](https://jungmann.de/komponenten/planung?pdf=35307)); Siemens, *HMI plus: moderne Anlagenleitstände* ([PDF](https://assets.new.siemens.com/siemens/assets/api/uuid:e018870c944f297ac84f734a81120c61b392944b/version:1503988105/hmi-plus-moderne-anlagenleitstaende-und-bedienkonzepte.pdf)). |
| [HV] | Hyper-V's checkpoints, called „Prüfpunkte“ in German: ComputerWeekly.de, *Das sollten Sie über Prüfpunkte in Hyper-V wissen* ([computerweekly.com](https://www.computerweekly.com/de/ratgeber/Das-sollten-Sie-ueber-Pruefpunkte-in-Hyper-V-wissen)). |

MATLAB/Simulink, Dymola, Wolfram System Modeler, COMSOL, Ansys and SimulationX were looked for too, but their German wording could not be checked from public pages (MathWorks' and COMSOL's documentation found was in English; SimulationX's German help is not public), so they are not cited. If you use one of them in German, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **Knoten**: LabVIEW calls the objects of its block diagram so („Die meisten Objekte, die in das Blockdiagramm eingefügt werden können, werden als Knoten bezeichnet“ [NI]); also graph theory's word. · **Element**: general usage for a part of a model in many tools. · **Block**: Simulink's English word, often kept as is in German speech.
- **Recommended:** Knoten
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **Beziehung**: the plain translation, general usage. · **Verbindung**: OMEdit's and SIMIT's word for a line joining two components [OM][SIMIT], but there it carries no equation of its own. · **Kopplung**: SIMIT uses it for links to outside systems [SIMIT].
- **Recommended:** Beziehung (Verbindung would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **Beziehungsgruppe** (follows the word for relationship). · **Gruppe von Beziehungen**.
- **Recommended:** Beziehungsgruppe
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **Zustand**: [OM] („State → Zustand“), [LU] („Zustand“, „Zustandsraum“). · **Zustandsgröße**: SIMIT's word for a model's states („Zustandsgrößen“ [SIMIT]) and control engineering's. · **Zustandsvariable**: textbooks [LU].
- **Recommended:** Zustand (shorter; Zustandsgröße where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **Rate** (keep the English, as a name of a kind). · **Änderungsrate**: general usage, says what it is. · **Ableitung**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** Änderungsrate (short form "Rate" where space is tight)
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **Update** (keep). · **Aktualisierung**: general usage. · **Neuwert** or **Zuweisung**: say what happens, less common.
- **Recommended:** Aktualisierung
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **innerhalb des Schritts ausgleichen** · **iterieren, bis sie übereinstimmen** · **einschwingen**: control engineering's word for coming to rest, but there over time, not within a step.
- **Recommended:** ausgleichen („Innerhalb des Schritts ausgleichen“)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **einmal pro Schritt** · **einmal je Schritt**
- **Recommended:** einmal pro Schritt
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **Quellterm**: heat transfer texts write „Wärmequellterm“, the source term of the heat equation [WÜ]. · **Quellglied** · **Eigenterm**.
- **Recommended:** Quellterm
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **Parameter**: [OM], [SIMIT], everyone.
- **Recommended:** Parameter
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **gemeinsamer Parameter** · **globaler Parameter**: the usual word in simulation tools for a project-wide value (general usage). · **Projektparameter**.
- **Recommended:** gemeinsamer Parameter (globaler suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **Live-Parameter** · **Laufzeitparameter** · **während des Laufs änderbarer Parameter**
- **Recommended:** Live-Parameter
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **Zeitverlauf** · **Zeitplan**: the literal word, but suggests appointments. · **Vorgabeverlauf**.
- **Recommended:** Zeitverlauf
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **Stützstelle**: numerics' word for a given point between which one interpolates (general usage in textbooks). · **Abtastwert**: signal processing's word for a sampled value. · **Stichprobe**: what OMEdit uses for its statistics tool [OM], a different sense.
- **Recommended:** Stützstelle for schedules; Messwert for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **Gleichung**: [OM] („Equations → Gleichungen“).
- **Recommended:** Gleichung
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **Symbol** · **Formelzeichen**: the DIN word for a quantity's letter (general usage in engineering). · **Kürzel**.
- **Recommended:** Symbol (Formelzeichen is right but long for a column header)
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **Einheit**: [OM] („Unit → Einheit“).
- **Recommended:** Einheit
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **Anfangswert**: from „Anfangswertproblem“ [GR][DB]. · **Startwert**: Modelica's `start` attribute, as German Modelica users often say. · **Anfangszustand**: [OM] and [LU], but for the whole system's state.
- **Recommended:** Anfangswert
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **Ableitung** (general mathematical usage).
- **Recommended:** Ableitung
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **Komponente**: [OM] („Component → Komponente“), [SIMIT] throughout.
- **Recommended:** Komponente
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **Komponentenbibliothek**: following [OM] („Library → Bibliothek“) and [SIMIT] („Bibliothek“).
- **Recommended:** Komponentenbibliothek
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **Subsystem**: Simulink's word, used as is in German speech; a German dictionary word too. · **Teilsystem**: the plain German. · **Makrokomponente**: SIMIT's word for a component made of components [SIMIT]. · **Submodell**: [OM] for an SSP submodel.
- **Recommended:** Subsystem
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **Anschluss**: LabVIEW's („Anschlüsse und Knoten“, „Anschlussfeld“ [NI]) and SIMIT's („Anschlüsse“ [SIMIT]) word. · **Port**: Simulink's word, used in German speech. · **Konnektor**: Modelica's `connector`, as [OM] translates it, a stricter idea.
- **Recommended:** Anschluss
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **freigeben**: the word the app uses today ("Einen Parameter freigeben", "Freigegebene Parameter"), general usage. · **verfügbar machen**: what the assistant’s messages first used, longer. · **nach außen führen**: general usage for bringing a signal out of a block, unusual for a parameter.
- **Recommended:** freigeben
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **auflösen**: the word the app uses today ("Subsystem auflösen"), general usage. · **Gruppierung aufheben**: general usage in drawing programs for ungrouping.
- **Recommended:** auflösen
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **Eingang / Ausgang**: [OM] („Inputs → Eingänge“), [SIMIT]. · **Eingabe / Ausgabe**: for data and files, as [OM] „Output → Ausgabe“.
- **Recommended:** Eingang / Ausgang (for ports; Ausgabe for a program's printed output)
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **Signal**: [SIMIT] throughout.
- **Recommended:** Signal
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **Arbeitsfläche** · **Zeichenfläche** · **Diagrammansicht**: [OM] for its model drawing („Diagram View → Diagrammansicht“), though Konjugate's is 3D.
- **Recommended:** Arbeitsfläche
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **Karte** (literal) · **Bearbeitungsfeld** · **Eigenschaftenfenster**: SIMIT and many tools show an element's settings under „Eigenschaften“ [SIMIT].
- **Recommended:** Karte, if it reads naturally to you; otherwise Bearbeitungsfeld
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **Projekt**: [OM] („Project → Projekt“), [SIMIT].
- **Recommended:** Projekt
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **Vorlage**: [SIMIT] („Vorlagen“).
- **Recommended:** Vorlage
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **Beispiel** · **Beispielmodell**
- **Recommended:** Beispiel
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **Lauf / ausführen**: OMEdit says „Testsuite-Lauf“ and „bei neuem Lauf“ [OM]. · **Simulation / simulieren**: [OM] („Simulate → Simulieren“), the more natural noun in simulation tools. · **Simulationslauf**.
- **Recommended:** Simulation (noun), ausführen or simulieren (button: „Ausführen“); Simulationslauf where several runs are compared
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **Simulationseinstellungen**: [OM] („Simulation Setup → Simulationseinstellungen“). · **Laufkonfiguration**.
- **Recommended:** Simulationseinstellungen
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **Schritt / Schrittweite**: [OM] („Step Size → Schrittweite“, „Feste Schrittweite“), [GR], [SIMIT] for FMUs. · **Zeitschritt**: general usage in numerics.
- **Recommended:** Zeitschritt for the advance, Schrittweite for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **Teilschritt** · **Unterschritt** · **Zwischenschritt**
- **Recommended:** Teilschritt
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **Integrationsverfahren**: textbooks [DB][GR]. · **Löser**: [OM] („Solver → Löser“). · **Verfahren**: [OM] („Method → Verfahren“).
- **Recommended:** Integrationsverfahren (Verfahren in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **adaptiv**: [DB] („Adaptive Steuerung von Einschrittverfahren“). · **mit Schrittweitensteuerung**: [GR] („Schrittweitensteuerung“, „adaptive Wahl der Schrittweite“).
- **Recommended:** adaptiv
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **steif**: [DB], [GR] („steife DGL“).
- **Recommended:** steif
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **Toleranz**: [OM] („Tolerance → Toleranz“), [GR]. · **Fehlertoleranz**: [GR].
- **Recommended:** Toleranz (absolute / relative Toleranz)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **Startzeit / Endzeit** · **Startzeit / Stoppzeit**: [OM].
- **Recommended:** Startzeit / Endzeit (Stoppzeit reads as a loan word)
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **Simulationszeit** · **Modellzeit**
- **Recommended:** Simulationszeit
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **Schnappschuss**: SIMIT's word for saving the simulation's current state („Der Schnappschuss speichert den aktuellen Zustand der Simulation“ [SIMIT]). · **Prüfpunkt**: Hyper-V's German word for a saved machine state [HV]. · **Zwischenstand**.
- **Recommended:** Schnappschuss
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **Ergebnis**: [OM] („Result file → Ergebnisdatei“).
- **Recommended:** Ergebnis
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **Diagramm** · **Plot**: [OM] („Plotfenster“, „Plotten“). · **Verlauf** (for one curve over time).
- **Recommended:** Diagramm
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **Ereignis**: [OM] („Ereignisse in der FMU verarbeiten“).
- **Recommended:** Ereignis
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **linear interpoliert / gehalten bis zur nächsten Stützstelle** · **Halteglied** (control engineering's zero-order hold, „Halteglied nullter Ordnung“, general usage).
- **Recommended:** linear interpoliert / bis zur nächsten Stützstelle gehalten
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **Modellprüfung / Problem**: [OM] („Check Model → Modell prüfen“). · **Validierung / Befund**.
- **Recommended:** Prüfung; „Modell gültig“; each issue a „Problem“
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **Simulations-Engine** · **Rechenkern** · **Simulationskern**
- **Recommended:** Simulations-Engine
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **Partition** · **Teilbereich** · **Aufteilung** (for the act)
- **Recommended:** Partition
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **Programm**
- **Recommended:** Programm
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **Provider** (keep) · **Ausführungsumgebung** · **Laufzeitumgebung**
- **Recommended:** Ausführungsumgebung for the idea, Provider kept as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **Compiler / Interpreter**: [OM] („Compiler-Argumente“, „Kompilierung“).
- **Recommended:** Compiler / Interpreter; kompilieren
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **erstellen / Build** · **kompilieren / Kompilat** · **bauen**
- **Recommended:** erstellen (verb), Build (noun)
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **Binärdatei** · **Binary**
- **Recommended:** Binärdatei
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no German version, and [OM] keeps all four („FMU erzeugen“, „Model Exchange und Co-Simulation“) [FMI].
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **Erweiterung**
- **Recommended:** Erweiterung
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **Add-on** (keep, as German software commonly does) · **Zusatzmodul**
- **Recommended:** Add-on
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **Plug-in** (Duden's spelling) · **Plugin**: [OM] („OMSens-Plugin“).
- **Recommended:** Plug-in
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **Paket**: [OM] („Paket“, for a Modelica package). · **Registry / Verzeichnis**.
- **Recommended:** Paket; Registry kept
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **exportieren / importieren**: [OM].
- **Recommended:** exportieren / importieren
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **verschlüsseltes Projekt**: [OM] („verschlüsselt“).
- **Recommended:** verschlüsseltes Projekt
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **Eigentümer / Lizenz** · **Rechteinhaber / Lizenz**
- **Recommended:** Eigentümer / Lizenz
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **digitaler Zwilling**: Industrie 4.0's established term [DZ], broader than Konjugate's. · **Live-Zwilling**: keeps the "live" that sets it apart. · **mitlaufender Zwilling** or **Echtzeit-Zwilling**.
- **Recommended:** Live-Zwilling (with „digitaler Zwilling“ in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **Leitstand** · **Leitwarte** · **Kontrollraum**: all three used side by side in German industry [KR].
- **Recommended:** Leitstand
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **Messwerte**: [OM] („Eingabedatei Messwerte“). · **Messdaten**.
- **Recommended:** Messwerte
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **Drift** (general usage in measurement technique) · **Abweichung**
- **Recommended:** Drift
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **Datenquelle** · **Prüfstand / Versuchsaufbau** for rig.
- **Recommended:** Datenquelle; Prüfstand
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **Push-Dienst** · **Empfangsdienst**
- **Recommended:** Push-Dienst
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **Parameterabstimmung** · **Parameteridentifikation**: control engineering's term (general usage). · **Kalibrierung**.
- **Recommended:** Parameteridentifikation, if your field says so; Parameterabstimmung is plainer
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **kausale Inferenz** · **Kausalanalyse**
- **Recommended:** kausale Inferenz
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **Controller / Zuordnung** · **Gamepad / Belegung** (as „Tastenbelegung“)
- **Recommended:** Controller / Zuordnung
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **Modellassistent** · **KI-Assistent**
- **Recommended:** Modellassistent
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **Anbieter / API-Schlüssel / anmelden**
- **Recommended:** Anbieter / API-Schlüssel / anmelden
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **Vorschlag**
- **Recommended:** Vorschlag
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **Tutorial / geführte Tour** · **Lernprogramm** · **Übung**
- **Recommended:** Tutorial / geführte Tour
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **Willkommensfenster** · **Startseite**
- **Recommended:** Willkommensfenster
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **Einstellungen**: [OM] („Einstellungen speichern“).
- **Recommended:** Einstellungen
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **Diagnoseprotokoll** · **Meldungen**: [OM] („Meldungsbrowser“).
- **Recommended:** Diagnoseprotokoll
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in German, please write it here:

-
