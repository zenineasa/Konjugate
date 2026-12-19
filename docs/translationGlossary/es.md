---
type: Questionnaire
title: Spanish glossary questionnaire
description: Konjugate's core terms for a Spanish-speaking engineer to choose their Spanish words before the app is translated, in a neutral Spanish read in Spain and Latin America alike - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Spanish, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, spanish]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spanish glossary questionnaire

**Resumen en español:** Konjugate es un programa para modelar y simular sistemas dinámicos. Antes de traducirlo al español queremos fijar la palabra adecuada para 77 términos técnicos, en un español neutro que se lea con naturalidad tanto en España como en Latinoamérica. Para cada término indicamos su significado, dónde aparece en la aplicación, dos o tres traducciones candidatas con ejemplos de cómo lo dicen programas de ingeniería comparables, normas y libros de texto, y nuestra recomendación. En **Your choice**, escriba la palabra que usted esperaría como ingeniera o ingeniero, aunque no esté entre las candidatas; en **Note**, cualquier comentario útil, por ejemplo si en su país se dice de otra manera. Si la recomendación le parece bien, basta con escribir «ok».

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a word that reads differently in Spain and in Latin America, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Spanish text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a Spanish speaker looks over the app afterwards.

Conventions already chosen, which you may question too: one neutral Spanish for every country, avoiding words that belong to one side of the Atlantic (archivo rather than fichero, equipo rather than ordenador or computadora); impersonal forms where they read well (“Se guardó el proyecto”) and *usted* where the person must be addressed, as engineering software usually does in Spanish; infinitives on buttons (“Guardar”, “Ejecutar”); the RAE's angular quotes («…», “…” inside); English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [MW] | MathWorks' Spanish documentation for Simulink: configuring a simulation (solver de paso variable, solver de paso fijo, tamaño de paso) ([la.mathworks.com](https://la.mathworks.com/help/simulink/configure-simulation.html)), improving simulation accuracy (tolerancia relativa, tolerancia absoluta) ([es.mathworks.com](https://es.mathworks.com/help/simulink/ug/improving-simulation-accuracy.html)). MathWorks' site refuses automated reading, so its wording was taken from search-engine excerpts of these pages; please correct it from your own MATLAB if it differs. |
| [NI] | NI, *Fundamentos del Entorno de LabVIEW* ([ni.com](https://www.ni.com/getting-started/labview-basics/esa/environment.htm)): «Los nodos son objetos en el diagrama de bloques que tienen entradas y/o salidas», «Las terminales son puertos de entrada y salida». |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in other languages' tools, for example OpenModelica's French and Italian (OpenModelica's Spanish translation, `OMEdit_es.ts`, has about 1 % of its messages translated, none of them these terms, so it is not cited). |
| [NA] | Numerical analysis course notes: Universidad de Oviedo, *Análisis Numérico*, problemas de valor inicial («problemas … rígidos») ([PDF](https://ocw.uniovi.es/pluginfile.php/11867/mod_label/intro/1C_C13387/T4Material/Tema6/IG-EDOvi.pdf)); Universidad Politécnica de Madrid, ETSIN, práctica on a «sistema stiff» and implicit Euler ([PDF](https://dcain.etsin.upm.es/~pablo/edpan/cap2.pdf)). |
| [CT] | Control engineering course notes: Universidad de Cantabria, *Automática II*, tema 5 («variables de estado») ([PDF](https://ocw.unican.es/pluginfile.php/3578/course/section/3244/Tema%205.pdf)); UNET, *Modelado en espacio de estados* («Estado inicial», «Espacio de estado») ([PDF](https://www.unet.edu.ve/~jlrodriguezp/modss01.pdf)). |
| [TC] | Universidad de Guanajuato, *Clase digital 3. El método de volumen finito para problemas difusivos* («término fuente») ([ugto.mx](https://blogs.ugto.mx/rea/clase-digital-3-el-metodo-de-volumen-finito-para-problemas-difusivos/)). |
| [GD] | AMETIC, *Position paper: gemelo digital* ([PDF](https://ametic.es/sites/default/files//position_paper_gemelodigital_0.pdf)); ABB, *El gemelo digital: un componente de software clave en Industria 4.0* ([abb.com](https://new.abb.com/news/es/detail/14585/el-gemelo-digital-un-componente-de-software-clave-en-industria-4-0)). |
| [HV] | Hyper-V's checkpoints, called «puntos de control» in Spanish: NinjaOne, *Cómo eliminar puntos de control de Hyper-V* ([ninjaone.com](https://www.ninjaone.com/es/blog/eliminar-puntos-de-control-hyper-v/)). |

Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL and Ansys were looked for too, but their Spanish wording could not be checked from public pages, so they are not cited. If you use one of them in Spanish, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **nodo**: LabVIEW's word for the objects of its block diagram («Los nodos son objetos en el diagrama de bloques» [NI]); also graph theory's word. · **bloque**: Simulink's word (general usage). · **elemento**: general usage for a part of a model.
- **Recommended:** nodo
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **relación**: the plain translation, general usage. · **conexión**: the usual word for a line joining two blocks (general usage), but there it carries no equation of its own. · **acoplamiento**: general usage for two parts acting on each other.
- **Recommended:** relación (conexión would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **grupo de relaciones** (follows the word for relationship).
- **Recommended:** grupo de relaciones
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **estado**: [CT] («espacio de estado»), [MW] («estados discretos»). · **variable de estado**: [CT] («llamadas variables de estado»).
- **Recommended:** estado (variable de estado where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **tasa de cambio**: general usage, says what it is. · **tasa**: short form. · **derivada**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** tasa de cambio (short form «tasa» where space is tight)
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **actualización**: general usage. · **asignación**: says what happens, less common.
- **Recommended:** actualización
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **converger dentro del paso**: numerics' word for iterating until agreement (general usage). · **iterar hasta que coincidan** · **estabilizarse**: control engineering's word for coming to rest, but there over time, not within a step.
- **Recommended:** converger («Converger dentro del paso»; «no convergió»)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **una vez por paso**
- **Recommended:** una vez por paso
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **término fuente**: [TC]. · **término de generación**: heat transfer's «generación interna de calor» (general usage). · **término propio**.
- **Recommended:** término fuente
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **parámetro**: [MW], general usage.
- **Recommended:** parámetro
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **parámetro compartido** · **parámetro global**: the usual word in simulation tools for a project-wide value (general usage). · **parámetro del proyecto**.
- **Recommended:** parámetro compartido (global suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **parámetro en vivo** · **parámetro en tiempo real** · **parámetro ajustable durante la ejecución**
- **Recommended:** parámetro en vivo
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **perfil temporal**: general usage in process engineering. · **evolución temporal** · **programa / calendario**: the literal words, but suggest appointments.
- **Recommended:** perfil temporal
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **punto**: general usage for a given point between which one interpolates (punto de datos). · **muestra**: signal processing's word (Simulink's «tiempo de muestreo», general usage). · **valor medido**: for recorded readings.
- **Recommended:** punto for schedules; medición for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **ecuación**: general usage.
- **Recommended:** ecuación
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **símbolo**: general usage, also for a quantity's letter in engineering. · **abreviatura**.
- **Recommended:** símbolo
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **unidad**: general usage.
- **Recommended:** unidad
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **valor inicial**: from «problema de valor inicial» [NA]. · **condición inicial**: control engineering's word (general usage). · **estado inicial**: [CT], but for the whole system's state.
- **Recommended:** valor inicial
- **Your choice:**
- **Note:**

### derivative
- **Meaning:** How fast a state changes (dx/dt); in higher-order equations, its derivatives.
- **Where:** The equation editor, validation messages.
- **Candidates:** **derivada** (general mathematical usage).
- **Recommended:** derivada
- **Your choice:**
- **Note:**

## 2. Structure and reuse

### component
- **Meaning:** A reusable piece of a model, placed from the Component library or a file.
- **Where:** Component library, Place component, Save to my library.
- **Candidates:** **componente**: general usage.
- **Recommended:** componente
- **Your choice:**
- **Note:**

### component library
- **Meaning:** The list of components to place, Konjugate's and your own.
- **Where:** The toolstrip's Component library.
- **Candidates:** **biblioteca de componentes**: general usage (biblioteca rather than librería, which is a bookshop). · **librería de componentes**: common in speech, especially in Latin America.
- **Recommended:** biblioteca de componentes
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **subsistema**: Simulink's word in Spanish (general usage).
- **Recommended:** subsistema
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **puerto**: Simulink's word (general usage); [NI] also calls terminals «puertos de entrada y salida». · **terminal**: LabVIEW's word [NI] (feminine in Latin America, «las terminales»; masculine in Spain). · **conector**: Modelica's `connector`, a stricter idea.
- **Recommended:** puerto
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **exponer**: the word the app uses today ("Exponer un parámetro"), general usage. · **publicar**: general usage, suggests sharing beyond the model. · **hacer visible**: general usage, plainer.
- **Recommended:** exponer
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **disolver**: the word the app uses today ("Disolver subsistema"), general usage. · **desagrupar**: general usage in drawing programs for ungrouping.
- **Recommended:** disolver
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **entrada / salida**: [NI], general usage.
- **Recommended:** entrada / salida
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **señal**: general usage.
- **Recommended:** señal
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **lienzo**: general usage in drawing software. · **área de trabajo** · **vista del diagrama**
- **Recommended:** lienzo
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **tarjeta** (literal) · **panel de edición** · **propiedades**: many tools show an element's settings under «Propiedades» (general usage).
- **Recommended:** tarjeta, if it reads naturally to you; otherwise panel de edición
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **proyecto**: general usage.
- **Recommended:** proyecto
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **plantilla**: general usage.
- **Recommended:** plantilla
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **ejemplo** · **modelo de ejemplo**
- **Recommended:** ejemplo
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **ejecución / ejecutar**: general usage for a button. · **simulación / simular**: the natural noun in simulation tools (general usage). · **corrida**: common in Latin American engineering speech, unknown in Spain.
- **Recommended:** simulación (noun); button «Ejecutar»
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **configuración de la simulación** · **ajustes de la simulación**
- **Recommended:** configuración de la simulación
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **paso / tamaño de paso**: [MW] («tamaño de paso»). · **paso de tiempo**: general usage in numerics. · **paso de integración**.
- **Recommended:** paso de tiempo for the advance, tamaño de paso for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **subpaso** · **paso intermedio**
- **Recommended:** subpaso
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **método de integración**: textbooks [NA]. · **solver**: [MW] keeps the English («solver de paso variable»). · **resolvedor / solucionador**: general usage, less common.
- **Recommended:** método de integración («método» in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **adaptativo**: general usage (paso adaptativo). · **de paso variable**: [MW] («solver de paso variable»).
- **Recommended:** adaptativo
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **rígido**: [NA] («problemas … rígidos»). · **stiff**: kept in English by some courses [NA] («sistema stiff»).
- **Recommended:** rígido
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **tolerancia**: [MW] («tolerancia relativa», «tolerancia absoluta»).
- **Recommended:** tolerancia (tolerancia absoluta / relativa)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **tiempo inicial / tiempo final** · **instante inicial / instante final**: more exact for a point in time. · **tiempo de inicio / tiempo de parada**: following Simulink's Start time / Stop time (general usage).
- **Recommended:** tiempo inicial / tiempo final
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **tiempo de simulación** · **tiempo del modelo**
- **Recommended:** tiempo de simulación
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **punto de control**: Hyper-V's Spanish word for a saved machine state [HV]. · **instantánea**: general usage for a snapshot. · **punto de reanudación**.
- **Recommended:** punto de control
- **Your choice:**
- **Note:**

### result
- **Meaning:** What a run produced: its states over time.
- **Where:** Results tab, Export results, close results.
- **Candidates:** **resultado**: general usage.
- **Recommended:** resultado
- **Your choice:**
- **Note:**

### plot
- **Meaning:** A chart of results over time.
- **Where:** Results tab, the tutorials ("read the plot").
- **Candidates:** **gráfica**: general usage, especially in Latin America. · **gráfico**: general usage, especially in Spain. · **curva** (for one curve over time).
- **Recommended:** gráfica (please say if it reads oddly where you are)
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **evento**: general usage, [MW] («capturar eventos»).
- **Recommended:** evento
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **interpolación lineal / mantener hasta el siguiente punto** · **retenedor de orden cero**: control engineering's zero-order hold (general usage).
- **Recommended:** interpolación lineal / mantener hasta el siguiente punto
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **verificación / problema** · **validación / incidencia**
- **Recommended:** verificación; «Modelo válido»; each issue a «problema»
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **motor de simulación** · **núcleo de cálculo**
- **Recommended:** motor de simulación
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **partición** · **división** (for the act)
- **Recommended:** partición
- **Your choice:**
- **Note:**

## 4. Code, FMUs and extensions

### program
- **Meaning:** C++ or Python code that works out part of a model.
- **Where:** The code editor, relationships with code, export.
- **Candidates:** **programa**
- **Recommended:** programa
- **Your choice:**
- **Note:**

### provider
- **Meaning:** A compiler or interpreter that runs programs (Settings › Providers). Not to be confused with a model provider below.
- **Where:** Settings › Providers.
- **Candidates:** **proveedor**: Microsoft's word for a provider in Windows software (general usage). · **entorno de ejecución** · **intérprete o compilador**
- **Recommended:** entorno de ejecución for the idea, proveedor as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **compilador / intérprete**: general usage.
- **Recommended:** compilador / intérprete; compilar
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **compilar / compilación**: general usage. · **generar / build** · **construir**
- **Recommended:** compilar (verb), compilación (noun)
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **binario** · **archivo binario**
- **Recommended:** binario
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Spanish version [FMI]. · **cosimulación** for Co-Simulation, general usage in Spanish papers.
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **extensión**: general usage.
- **Recommended:** extensión
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **complemento**: Microsoft's and many programs' Spanish word (general usage). · **add-on** (keep)
- **Recommended:** complemento
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **plugin / plug-in**: general usage. · **módulo**: but too general.
- **Recommended:** plugin
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **paquete**: general usage. · **registro / catálogo** for the registry.
- **Recommended:** paquete; registro
- **Your choice:**
- **Note:**

### export / import
- **Meaning:** As usual.
- **Where:** Export results, Export simulation code, import from data.
- **Candidates:** **exportar / importar**: general usage.
- **Recommended:** exportar / importar
- **Your choice:**
- **Note:**

### encrypted project
- **Meaning:** A project saved with a password.
- **Where:** Save encrypted, the lock in the titlebar.
- **Candidates:** **proyecto cifrado** · **proyecto encriptado**: common, though the RAE prefers cifrar.
- **Recommended:** proyecto cifrado
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **propietario / licencia** · **titular / licencia**: titular de los derechos, the legal word.
- **Recommended:** propietario / licencia
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **gemelo digital**: the established term [GD], broader than Konjugate's. · **gemelo en vivo**: keeps the "live" that sets it apart. · **gemelo en tiempo real**.
- **Recommended:** gemelo en vivo (with «gemelo digital» in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **sala de control**: general usage in industry. · **centro de control** · **panel de supervisión**
- **Recommended:** sala de control
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **mediciones** · **valores medidos** · **lecturas**: general usage for a sensor's readings.
- **Recommended:** mediciones
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **deriva** (general usage in measurement) · **desviación**
- **Recommended:** deriva
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **fuente de datos** · **banco de pruebas / montaje experimental** for rig.
- **Recommended:** fuente de datos; banco de pruebas
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **servicio push** · **servicio de recepción**
- **Recommended:** servicio push
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **estimación de parámetros**: general usage, the name Simulink Design Optimization's tools go by in Spanish speech (its Spanish pages could not be checked). · **identificación de parámetros**: control engineering's term (general usage). · **ajuste de parámetros / calibración**.
- **Recommended:** ajuste de parámetros (plain); identificación de parámetros if your field says so
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **inferencia causal**: general usage. · **descubrimiento causal**: general usage for finding a causal graph from data.
- **Recommended:** inferencia causal
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **mando / asignación**: «mando» is Spain's word for a gamepad. · **control / asignación**: Latin America's word, but «control» is also control engineering's. · **controlador / asignación**: neutral, though it also means a feedback controller or a device driver.
- **Recommended:** controlador / asignación (the Settings page makes clear it is a device)
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **asistente de modelos** · **asistente de IA**
- **Recommended:** asistente de modelos
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **proveedor / clave de API / iniciar sesión**
- **Recommended:** proveedor / clave de API / iniciar sesión
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **propuesta** · **sugerencia**
- **Recommended:** propuesta
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **tutorial / recorrido guiado** · **visita guiada** · **ejercicio**
- **Recommended:** tutorial / recorrido guiado
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **ventana de bienvenida** · **pantalla de inicio**
- **Recommended:** ventana de bienvenida
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **configuración**: Microsoft's and most programs' word (general usage). · **ajustes**: common in Spain and on phones. · **preferencias**.
- **Recommended:** configuración
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **registro de diagnóstico** · **mensajes**
- **Recommended:** registro de diagnóstico
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Spanish, please write it here:

-
