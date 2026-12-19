---
type: Questionnaire
title: Italian glossary questionnaire
description: Konjugate's core terms for an Italian-speaking engineer to choose their Italian words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Italian, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, italian]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Italian glossary questionnaire

**In breve, in italiano:** Konjugate è un programma per modellare e simulare sistemi dinamici. Prima di tradurlo in italiano vorremmo fissare la parola giusta per 77 termini tecnici. Per ogni termine troverà il significato, dove compare nell'applicazione, due o tre traduzioni candidate con il modo in cui le dicono software di ingegneria simili, norme e libri di testo, e la nostra raccomandazione. In **Your choice** scriva la parola che si aspetterebbe da ingegnere, anche se non è tra le candidate; in **Note** qualunque osservazione utile. Se la raccomandazione Le va bene, basta scrivere «ok».

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Italian text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and an Italian speaker looks over the app afterwards.

Conventions already chosen, which you may question too: impersonal forms, as OMEdit's Italian and most Italian engineering software write («Aprire un modello prima di…», «Impossibile caricare…»), so neither *tu* nor *Lei* is needed in most messages, and *Lei* where the person must be addressed; imperatives on buttons and menu items, as OMEdit does («Salva», «Esegui», «Importa»); Italian guillemets for quotes («…», “…” inside); English kept for names of standards and file types (FMU, FMI, CSV), and for the loan words Italian engineers use as they are (input, output, plugin), each asked about below.

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [OM] | OpenModelica's editor OMEdit, its Italian interface translation `OMEdit_it.ts` ([GitHub](https://github.com/OpenModelica/OpenModelica/blob/master/OMEdit/OMEditLIB/Resources/nls/OMEdit_it.ts)); more than four fifths of its messages are translated, and those cited here are among them unless marked *unfinished* (not yet reviewed). |
| [MW] | MathWorks' Italian documentation for Simulink: the relative tolerance ([it.mathworks.com](https://it.mathworks.com/help/simulink/gui/relativetolerance.html)), variable-step solvers ([it.mathworks.com](https://it.mathworks.com/help/simulink/ug/variable-step-solvers-in-simulink-1.html)), fixed-step solvers ([it.mathworks.com](https://it.mathworks.com/help/simulink/ug/fixed-step-solvers-in-simulink.html)): “risolutore a passo variabile”, “tolleranza relativa”, “passo”. MathWorks' site refuses automated reading, so its wording was taken from search-engine excerpts of these pages; please correct it from your own MATLAB if it differs. |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in Italian tools, as in [OM]: «Model Exchange», «Co-Simulation» (*unfinished*), «Importa FMU». |
| [NA] | Numerical analysis course notes: S. De Marchi, Università di Padova, *Metodi numerici per equazioni differenziali* (§ 2.3 «Equazioni stiff», metodi impliciti) ([PDF](https://www.math.unipd.it/~demarchi/CNAstro1819/MNED.pdf)); M. Caliari, Università di Verona, notes with «Equazioni stiff» ([PDF](https://docs.univr.it/documenti/OccorrenzaIns/matdid/matdid372713.pdf)). |
| [CT] | P. Rocco, Politecnico di Milano, control engineering course notes: «variabili di stato», «condizione iniziale», «movimento dello stato» ([PDF](https://rocco.faculty.polimi.it/controlli/DISPENSA2.pdf), [PDF](https://rocco.faculty.polimi.it/controlli/LEZ1.pdf)). |
| [GD] | «Gemello digitale» and «digital twin» side by side in Italian industry writing: AGI, *Gemello digitale (digital twin) e Industria 4.0* ([agi.it](https://www.agi.it/blog-italia/digitale/gemello_digitale_digital_twin_industra_4_0-1871875/news/2017-06-12/)); Agenda Digitale, *Industria 4.0, il ruolo dei digital twin per le fabbriche intelligenti* ([agendadigitale.eu](https://www.agendadigitale.eu/industry-4-0/industria-4-0-il-ruolo-dei-digital-twin-per-le-fabbriche-intelligenti/)). |

Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL, Ansys and NI LabVIEW were looked for too, but their Italian wording could not be checked from public pages (NI's Italian documentation pages render only in a browser), so they are not cited. If you use one of them in Italian, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **nodo**: LabVIEW's and graph theory's word (general usage). · **blocco**: Simulink's word (general usage). · **elemento**: general usage for a part of a model.
- **Recommended:** nodo
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **relazione**: the plain translation, general usage. · **connessione**: OMEdit's word for a line joining two components («Crea connessione» [OM]), but there it carries no equation of its own. · **accoppiamento**: general usage for two parts acting on each other.
- **Recommended:** relazione (connessione would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **gruppo di relazioni** (follows the word for relationship).
- **Recommended:** gruppo di relazioni
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **stato**: [OM] («State → Stato»), [CT]. · **variabile di stato**: [CT].
- **Recommended:** stato (variabile di stato where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **tasso di variazione**: general usage, says what it is. · **velocità di variazione** · **derivata**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** tasso di variazione («Tasso» where space is tight)
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **aggiornamento**: general usage. · **assegnazione**: says what happens, less common.
- **Recommended:** aggiornamento
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **convergere entro il passo**: numerics' word for iterating until agreement (general usage). · **iterare fino all'accordo** · **assestarsi**: control engineering's word (tempo di assestamento) for coming to rest, but there over time, not within a step.
- **Recommended:** convergere («Convergere entro il passo»; «non è giunto a convergenza»)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **una volta per passo**
- **Recommended:** una volta per passo
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **termine sorgente**: the usual word in Italian heat transfer and CFD (general usage). · **termine di generazione**: heat conduction notes' «generazione interna di calore» (general usage). · **termine proprio**
- **Recommended:** termine sorgente
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **parametro**: [OM] («Parameters → Parametri»).
- **Recommended:** parametro
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **parametro condiviso** · **parametro globale**: the usual word in simulation tools for a project-wide value (general usage). · **parametro di progetto**.
- **Recommended:** parametro condiviso (globale suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **parametro live** · **parametro in tempo reale** · **parametro regolabile durante la simulazione**
- **Recommended:** parametro in tempo reale
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **profilo temporale**: general usage. · **andamento nel tempo**: control notes' word for a signal's course (andamento degli ingressi [CT]). · **programma**: the literal word, but suggests appointments.
- **Recommended:** profilo temporale
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **punto**: general usage for a given point between which one interpolates. · **campione**: signal processing's word (campionamento, general usage). · **misura**: [OM] («File di input delle misure»), for a recorded reading.
- **Recommended:** punto for schedules; misura for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **equazione**: [OM] («Equations → Equazioni»).
- **Recommended:** equazione
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **simbolo**: general usage, also the standards' word for a quantity's letter (simbolo della grandezza). · **sigla**.
- **Recommended:** simbolo
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **unità**: [OM] («Unit → Unità»). · **unità di misura**: the full form.
- **Recommended:** unità di misura (unità in column headers)
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **valore iniziale**: from «problema ai valori iniziali» (general usage). · **condizione iniziale**: [CT]. · **stato iniziale**: [OM] («Imposta stato iniziale»), but for the whole system's state.
- **Recommended:** valore iniziale
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **derivata** (general mathematical usage).
- **Recommended:** derivata
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **componente**: [OM] («Component → Componente»).
- **Recommended:** componente
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **libreria di componenti**: following [OM] («Library → Libreria»). · **biblioteca di componenti**: the purist's word, rare in software.
- **Recommended:** libreria di componenti
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **sottosistema**: Simulink's word as Italian users say it (general usage). · **sottomodello**: [OM] («SubModel → Sottomodello»), for an SSP submodel.
- **Recommended:** sottosistema
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **porta**: Simulink's word as Italian users say it (general usage). · **terminale**: LabVIEW's word (general usage). · **connettore**: Modelica's `connector`, as [OM] translates it («Connector → Connettore»), a stricter idea.
- **Recommended:** porta
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **esporre**: the word the app uses today ("Esponi un parametro"), general usage. · **rendere disponibile**: general usage, plainer. · **pubblicare**: general usage, suggests sharing beyond the model.
- **Recommended:** esporre
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **sciogliere**: the word the app uses today ("Sciogli il sottosistema"), general usage. · **separare**: general usage in drawing programs for ungrouping.
- **Recommended:** sciogliere
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **ingresso / uscita**: control engineering's words [CT]. · **input / output**: [OM] keeps the English («Inputs → Input», «Output → Output»).
- **Recommended:** ingresso / uscita (for ports; output for a program's printed output)
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **segnale**: general usage.
- **Recommended:** segnale
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **area di lavoro** · **tela**: the literal word, used by some drawing software. · **vista diagramma**: [OM] for its model drawing («Diagram View → Vista diagramma»), though Konjugate's is 3D.
- **Recommended:** area di lavoro
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **scheda**: the usual Italian word for a card or tab. · **pannello di modifica** · **pannello delle proprietà**: many tools show an element's settings under «Proprietà» (general usage).
- **Recommended:** scheda, if it reads naturally to you; otherwise pannello delle proprietà
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **progetto**: [OM] («Project → Progetto»).
- **Recommended:** progetto
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **modello**: the usual Italian word, but it collides with the simulation *model*. · **template**: kept by much Italian software. · **schema di partenza**
- **Recommended:** template? modello would be ambiguous in a modelling tool. Please advise.
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **esempio** · **modello di esempio**
- **Recommended:** esempio
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **esecuzione / eseguire**: [OM] («Run → Esegui»). · **simulazione / simulare**: [OM] («Simulate → Simula»), the natural noun in simulation tools. · **calcolo / lanciare**.
- **Recommended:** simulazione (noun); button «Esegui»
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **impostazioni di simulazione**: [OM] («Simulation Setup → Impostazioni di simulazione»). · **configurazione della simulazione**.
- **Recommended:** impostazioni di simulazione
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **passo**: [OM] («Step Size → Passo», «Passo iniziale»), [MW]. · **passo temporale / passo di integrazione**: general usage in numerics. · **ampiezza del passo**: for the length (general usage).
- **Recommended:** passo (passo temporale where a sentence needs it)
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **sottopasso** · **passo intermedio**
- **Recommended:** sottopasso
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **metodo di integrazione**: textbooks [NA]. · **solutore**: [OM] («Impostazioni del solutore»). · **risolutore**: [MW] («risolutore a passo variabile»).
- **Recommended:** metodo di integrazione («metodo» in short labels, as [OM] «Metodo:»)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **adattivo**: general usage (passo adattivo). · **a passo variabile**: [MW].
- **Recommended:** adattivo
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **stiff**: kept in English by Italian numerical analysis («Equazioni stiff» [NA]). · **rigido**: the translated word, rarer.
- **Recommended:** stiff
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **tolleranza**: [OM] («Tolerance: → Tolleranza:»), [MW] («tolleranza relativa»).
- **Recommended:** tolleranza (tolleranza assoluta / relativa)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **istante iniziale / istante finale**: [OM] («Start Time → Istante iniziale», «Stop Time → Istante finale»). · **tempo iniziale / tempo finale**: general usage.
- **Recommended:** istante iniziale / istante finale
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **tempo di simulazione** · **tempo simulato**
- **Recommended:** tempo di simulazione
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **checkpoint**: kept in English in Italian IT (general usage, as for Hyper-V). · **punto di ripresa**: general usage for a saved state a computation restarts from. · **punto di ripristino**: Windows' word for a saved system state (general usage), but it suggests going back rather than continuing.
- **Recommended:** punto di ripresa? checkpoint if your field keeps it. Please advise.
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **risultato**: [OM] («File dei risultati», «Elimina il risultato»).
- **Recommended:** risultato
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **grafico**: [OM] («Plotting → Grafici», «Nuova finestra del grafico»). · **andamento** (for one curve over time).
- **Recommended:** grafico
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **evento**: [OM] («Gestisci gli eventi nella FMU»).
- **Recommended:** evento
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **interpolazione lineare / mantenimento fino al punto successivo** · **mantenitore di ordine zero**: control engineering's zero-order hold (general usage).
- **Recommended:** interpolazione lineare / mantenuto fino al punto successivo
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **verifica / problema**: [OM] («Check Model → Verifica modello»). · **validazione / anomalia**.
- **Recommended:** verifica; «Modello valido»; each issue a «problema»
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **motore di simulazione** · **nucleo di calcolo**
- **Recommended:** motore di simulazione
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **partizione** · **suddivisione** (for the act)
- **Recommended:** partizione
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **programma**
- **Recommended:** programma
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **provider** (keep, as Italian IT often does) · **ambiente di esecuzione** · **fornitore**
- **Recommended:** ambiente di esecuzione for the idea, Provider kept as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **compilatore / interprete**: [OM] («Argomenti del compilatore»).
- **Recommended:** compilatore / interprete; compilare
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **compilare / compilazione**: general usage. · **build**: [OM] keeps the English («Build → Build»). · **generare**
- **Recommended:** compilare (verb), build (noun)
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **binario** · **file binario**
- **Recommended:** binario
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Italian version, and [OM] keeps all four («Importa FMU», «Solutore per Co-Simulation») [FMI]. · **co-simulazione** for Co-Simulation, general usage in Italian papers.
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **estensione**: general usage.
- **Recommended:** estensione
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **componente aggiuntivo**: Microsoft's Italian word (general usage), but it collides with componente. · **add-on** (keep, as Italian software commonly does)
- **Recommended:** add-on
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **plugin**: [OM] («il plugin OMSens»).
- **Recommended:** plugin
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **pacchetto**: [OM] («Pacchetto cifrato»). · **registro / catalogo** for the registry.
- **Recommended:** pacchetto; catalogo
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **esportare / importare**: [OM] («Esporta», «Importa FMU»).
- **Recommended:** esportare / importare
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **progetto cifrato**: following [OM] («Pacchetto cifrato»). · **progetto crittografato**: common in Microsoft's Italian.
- **Recommended:** progetto cifrato
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **proprietario / licenza** · **titolare dei diritti / licenza**
- **Recommended:** proprietario / licenza
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **gemello digitale**: the established Italian term [GD], broader than Konjugate's. · **digital twin**: often kept in English in Italian industry [GD]. · **gemello in tempo reale / gemello live**: keep the "live" that sets it apart.
- **Recommended:** gemello in tempo reale (with «gemello digitale» in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **sala controllo**: general usage in Italian plants. · **sala di comando** · **centro di supervisione**
- **Recommended:** sala controllo
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **misure**: [OM] («File di input delle misure»). · **valori misurati** · **letture**
- **Recommended:** misure
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **deriva** (general usage in metrology) · **scostamento**
- **Recommended:** deriva
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **sorgente dati / origine dati** · **banco prova / apparato sperimentale** for rig.
- **Recommended:** sorgente dati; banco prova
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **servizio push** · **servizio di ricezione**
- **Recommended:** servizio push
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **identificazione dei parametri**: control engineering's term (general usage). · **stima dei parametri**: general usage. · **taratura / calibrazione**.
- **Recommended:** stima dei parametri (identificazione if your field says so)
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **inferenza causale**: general usage. · **scoperta causale**: general usage for finding a causal graph from data.
- **Recommended:** inferenza causale
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **controller / associazione**: «controller» is the everyday Italian word for a gamepad. · **controllore**: control engineering's word for a feedback controller, to be avoided here. · **periferica di comando / mappatura**
- **Recommended:** controller / associazione
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **assistente di modellazione** · **assistente IA**
- **Recommended:** assistente di modellazione
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **fornitore / chiave API / accedere** · **provider / chiave API / accedi**
- **Recommended:** fornitore / chiave API / accedere
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **proposta** · **suggerimento**
- **Recommended:** proposta
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **tutorial / visita guidata** · **esercitazione**
- **Recommended:** tutorial / visita guidata
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **finestra di benvenuto**: following [OM] («Welcome → Benvenuto»). · **pagina iniziale**
- **Recommended:** finestra di benvenuto
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **impostazioni**: [OM] («Salva impostazioni»). · **preferenze**: [OM] («OMEdit->Preferenze»).
- **Recommended:** impostazioni
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **registro diagnostico** · **messaggi**: [OM] («Messages → Messaggi», «la finestra Messaggi»).
- **Recommended:** registro diagnostico
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Italian, please write it here:

-
