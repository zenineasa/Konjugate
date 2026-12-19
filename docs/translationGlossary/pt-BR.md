---
type: Questionnaire
title: Portuguese (Brazil) glossary questionnaire
description: Konjugate's core terms for a Brazilian engineer to choose their Brazilian Portuguese words before the app is translated - each term's meaning, where it appears, two or three candidate translations with how comparable engineering software, standards and textbooks say the same thing in Portuguese, a recommendation, and a field for the choice.
tags: [i18n, localization, translation, glossary, portuguese]
status: draft
---

<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Portuguese (Brazil) glossary questionnaire

**Resumo em português:** O Konjugate é um programa para modelar e simular sistemas dinâmicos. Antes de traduzi-lo para o português do Brasil, queremos definir a palavra certa para 77 termos técnicos. Para cada termo, indicamos o significado, onde ele aparece no aplicativo, duas ou três traduções candidatas com exemplos de como softwares de engenharia semelhantes, normas e livros-texto dizem o mesmo em português, e a nossa recomendação. Em **Your choice**, escreva a palavra que você esperaria como engenheira ou engenheiro, mesmo que não esteja entre as candidatas; em **Note**, qualquer comentário que possa ajudar. Se a recomendação estiver boa, basta escrever “ok”.

## How to fill it in

Each term has a short block. Write your word after **Your choice** (or "ok" to take the recommendation, or "keep" to keep the English), and anything worth saying after **Note**: a word that reads oddly in a button, a better one used at your workplace, a distinction we missed. Nothing else needs to be done; there are no wrong answers, and "I don't know" is useful too.

What the choices are for: once decided, every Portuguese text in Konjugate uses that word for that term, and a check (`scripts/checkTranslations.mjs`) refuses a translation that uses another. The translations themselves are then written by an agent working in context, following these words, and a Brazilian speaker looks over the app afterwards.

Conventions already chosen, which you may question too: Brazilian Portuguese, not European (arquivo, tela, usuário); *você* where the person must be addressed, as Brazilian software does, and impersonal forms where they read well (“Projeto salvo”); infinitives on buttons and menu items (“Salvar”, “Executar”); curly quotes (“…”, ‘…’ inside); English kept for names of standards and file types (FMU, FMI, CSV).

## Sources

The evidence for each candidate comes from these public sources. A candidate with no source is marked *general usage*: no comparable engineering tool or text was found that uses a word for that exact idea.

| Key | Source |
| --- | --- |
| [NA] | Numerical analysis course notes: S. P. Oliveira, Universidade Federal do Paraná, *CM098 Análise Numérica III*, notas de aula (sistemas rígidos, métodos explícitos e implícitos) ([PDF](https://docs.ufpr.br/~saulopo/cm098/NotasDeAula.pdf)). |
| [CT] | Control engineering course notes: P. L. D. Peres, Unicamp, slides on state variables (“condição inicial”, “variáveis de estado”) ([PDF](https://pldperes.fee.unicamp.br/LSS/Slides_LSS_Cap17.pdf)); UFSC, *Modelos e solução no espaço de estado* ([PDF](https://simoes.sites.ufsc.br/fc/notas_fc-cap1.pdf)). |
| [TC] | Escola Politécnica da USP, *Método dos Volumes Finitos* (termo fonte, geração interna) ([PDF](https://edisciplinas.usp.br/pluginfile.php/4303169/mod_resource/content/1/M%C3%A9todos%20dos%20Volumes%20Finitos.pdf)). |
| [FMI] | The FMI standard (fmi-standard.org), written in English only; its terms (Functional Mock-up Unit, Model Exchange, Co-Simulation) are kept in other languages' tools, for example OpenModelica's French and Italian (there is no Portuguese OpenModelica translation). |
| [GD] | “Gêmeo digital” in Brazilian industry writing: Schneider Electric Brasil, *Gêmeos digitais na Indústria 4.0* ([se.com](https://www.se.com/br/pt/about-us/newsroom/news/press-releases/g%C3%AAmeos-digitais-na-ind%C3%BAstria-4-0-65a18399958daea6e205f498)); IBM Brasil, *O que é um gêmeo digital?* ([ibm.com](https://www.ibm.com/br-pt/topics/digital-twin)). |
| [HV] | Hyper-V's checkpoints, called “pontos de verificação” in Brazilian Portuguese: NinjaOne, *Como excluir pontos de verificação do Hyper-V* ([ninjaone.com](https://www.ninjaone.com/pt-br/blog/excluir-pontos-de-verificacao-hyper-v/)). |

Evidence is thinner here than for other languages. OpenModelica has no Portuguese translation; MathWorks publishes no Portuguese documentation that could be found; NI's Portuguese pages render only in a browser and could not be checked; Siemens SIMIT, Dymola, Wolfram System Modeler, COMSOL and Ansys were looked for too, without public Portuguese wording. So many candidates below are marked *general usage*, and your judgement counts for more. If you use any of these tools in Portuguese, what it says is exactly the evidence we lack: please add it under **Note**.

## 1. The model

### node
- **Meaning:** A box on the canvas: a part of the model with its own states (a tank, a battery cell, a room).
- **Where:** Everywhere: Add › Node, the node's card, the canvas, "3 nodes" in the status line, the toolstrip's label switch.
- **Candidates:** **nó**: LabVIEW's and graph theory's word (general usage). · **bloco**: Simulink's word as Brazilian users say it (general usage). · **elemento**: general usage for a part of a model.
- **Recommended:** nó
- **Your choice:**
- **Note:**

### relationship
- **Meaning:** A link between two nodes whose equation changes a state of one of them (heat flowing from one node to another). Konjugate's own idea; it has a direction.
- **Where:** Add › Relationship, its card, "2 relationships", the Relationships label switch.
- **Candidates:** **relação**: the plain translation, general usage. · **conexão**: the usual word for a line joining two blocks (general usage), but there it carries no equation of its own. · **acoplamento**: general usage for two parts acting on each other.
- **Recommended:** relação (conexão would suggest a mere wire)
- **Your choice:**
- **Note:**

### relationship group
- **Meaning:** Several relationships of the same kind, made and edited together.
- **Where:** The toolstrip's Create relationship group; its card.
- **Candidates:** **grupo de relações** (follows the word for relationship).
- **Recommended:** grupo de relações
- **Your choice:**
- **Note:**

### state
- **Meaning:** A value of a node that the run works out over time (its temperature, its charge).
- **Where:** The node's card (its states), results, plots, the tutorials.
- **Candidates:** **estado**: control engineering's “espaço de estados” [CT]. · **variável de estado**: [CT].
- **Recommended:** estado (variável de estado where a sentence needs precision)
- **Your choice:**
- **Note:**

### Rate (kind of state)
- **Meaning:** A kind of state whose equation gives how fast it changes; the run integrates it over the step (a derivative, dx/dt).
- **Where:** A state's kind in the node's card, shown as "Rate" or "Update".
- **Candidates:** **taxa de variação**: general usage, says what it is. · **taxa**: short form. · **derivada**: mathematics' word, but the state itself is not the derivative.
- **Recommended:** taxa de variação (“Taxa” where space is tight)
- **Your choice:**
- **Note:**

### Update (kind of state)
- **Meaning:** A kind of state whose equation gives its new value, set at the end of the step (a difference equation, x ← f(x)).
- **Where:** As Rate.
- **Candidates:** **atualização**: general usage. · **atribuição**: says what happens, less common.
- **Recommended:** atualização
- **Your choice:**
- **Note:**

### settle (within the step)
- **Meaning:** Working out Updates that read each other within one step, again and again until they agree (a fixed-point iteration).
- **Where:** The run settings' "Settle within the step", its messages ("did not settle").
- **Candidates:** **convergir dentro do passo**: numerics' word for iterating until agreement (general usage). · **iterar até concordarem** · **estabilizar / acomodar**: control engineering's words (tempo de acomodação) for coming to rest, but there over time, not within a step.
- **Recommended:** convergir (“Convergir dentro do passo”; “não convergiu”)
- **Your choice:**
- **Note:**

### once per step
- **Meaning:** The other way of working out Updates: each reads the values as they were at the start of the step.
- **Where:** The run settings, beside "Settle within the step".
- **Candidates:** **uma vez por passo**
- **Recommended:** uma vez por passo
- **Your choice:**
- **Note:**

### source term
- **Meaning:** A part of a node's own equation, not coming from a relationship (heat made inside the node).
- **Where:** The node's card, validation messages.
- **Candidates:** **termo fonte**: [TC]. · **termo de geração**: heat transfer's “geração interna” [TC]. · **termo próprio**.
- **Recommended:** termo fonte
- **Your choice:**
- **Note:**

### parameter
- **Meaning:** A value a model takes that does not change by itself during a run (a mass, a conductance).
- **Where:** Cards' Parameters tab, the Parameters table, everywhere.
- **Candidates:** **parâmetro**: general usage.
- **Recommended:** parâmetro
- **Your choice:**
- **Note:**

### shared parameter
- **Meaning:** A parameter of the whole project, read by many relationships (one ambient temperature for all rooms).
- **Where:** The Parameters table, "Shared parameter" in dialogs.
- **Candidates:** **parâmetro compartilhado** · **parâmetro global**: the usual word in simulation tools for a project-wide value (general usage). · **parâmetro do projeto**.
- **Recommended:** parâmetro compartilhado (global suggests every model, not one project)
- **Your choice:**
- **Note:**

### live parameter
- **Meaning:** A parameter that may be changed while a run goes, by a slider or a game controller.
- **Where:** The Live parameters panel, Settings › Controllers.
- **Candidates:** **parâmetro ao vivo** · **parâmetro em tempo real** · **parâmetro ajustável durante a simulação**
- **Recommended:** parâmetro em tempo real
- **Your choice:**
- **Note:**

### schedule (of a parameter)
- **Meaning:** Values a parameter follows over simulation time, given as samples, in place of a constant.
- **Where:** The Parameters table's Schedule dialog.
- **Candidates:** **perfil temporal**: general usage. · **evolução no tempo** · **cronograma / agenda**: the literal words, but suggest appointments.
- **Recommended:** perfil temporal
- **Your choice:**
- **Note:**

### sample (of a schedule or a recording)
- **Meaning:** One time and value of a series: a point of a schedule, or one reading recorded.
- **Where:** The Schedule dialog ("Samples (time, value)"), recordings, results.
- **Candidates:** **ponto**: general usage for a given point between which one interpolates. · **amostra**: signal processing's word (amostragem, general usage). · **medição**: for a recorded reading.
- **Recommended:** ponto for schedules; medição for recorded readings
- **Your choice:**
- **Note:**

### equation
- **Meaning:** A state's or a relationship's formula.
- **Where:** The Equations tab of every card.
- **Candidates:** **equação**: general usage.
- **Recommended:** equação
- **Your choice:**
- **Note:**

### symbol
- **Meaning:** The short name a state or parameter has in equations (T, k).
- **Where:** Cards, the Parameters table, controller bindings.
- **Candidates:** **símbolo**: general usage, also for a quantity's letter in engineering. · **sigla**.
- **Recommended:** símbolo
- **Your choice:**
- **Note:**

### unit
- **Meaning:** A state's or parameter's physical unit (K, W).
- **Where:** Cards, tables, plots.
- **Candidates:** **unidade**: general usage.
- **Recommended:** unidade
- **Your choice:**
- **Note:**

### initial value
- **Meaning:** The value a state starts the run with.
- **Where:** The node's card, the tutorials.
- **Candidates:** **valor inicial**: from “problema de valor inicial” (general usage in numerical analysis). · **condição inicial**: [CT]. · **estado inicial**: but for the whole system's state.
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
- **Candidates:** **biblioteca de componentes**: general usage.
- **Recommended:** biblioteca de componentes
- **Your choice:**
- **Note:**

### subsystem
- **Meaning:** A group of nodes shown as one, which can be opened to see inside.
- **Where:** Create subsystem, the breadcrumb, its card.
- **Candidates:** **subsistema**: Simulink's word as Brazilian users say it (general usage).
- **Recommended:** subsistema
- **Your choice:**
- **Note:**

### port
- **Meaning:** A named input or output of a subsystem, component or FMU.
- **Where:** The Ports panel, a subsystem's card, FMU import.
- **Candidates:** **porta**: Simulink's word as Brazilian users say it (general usage). · **terminal**: LabVIEW's word (general usage). · **conector**: Modelica's `connector`, a stricter idea.
- **Recommended:** porta
- **Your choice:**
- **Note:**

### expose (a parameter)
- **Meaning:** Offer a parameter inside a component outside it, so each instance can give it its own value.
- **Where:** A subsystem’s card › Component › Expose a parameter, "Exposed in the component", and the assistant’s proposals ("Expose power of “Heater unit”").
- **Candidates:** **expor**: the word the app uses today ("Expor um parâmetro"), general usage. · **disponibilizar**: general usage, plainer. · **publicar**: general usage, suggests sharing beyond the model.
- **Recommended:** expor
- **Your choice:**
- **Note:**

### dissolve (a subsystem)
- **Meaning:** Undo a subsystem: its contents move to the level above and the subsystem is gone.
- **Where:** A subsystem’s right-click menu and card › Dissolve subsystem, and the assistant’s proposals.
- **Candidates:** **desfazer**: the word the app uses today ("Desfazer subsistema"), general usage. · **dissolver**: the literal word. · **desagrupar**: general usage in drawing programs for ungrouping.
- **Recommended:** desfazer
- **Your choice:**
- **Note:**

### input / output
- **Meaning:** A port's direction.
- **Where:** Ports, FMU details, export.
- **Candidates:** **entrada / saída**: [CT], general usage.
- **Recommended:** entrada / saída
- **Your choice:**
- **Note:**

### signal
- **Meaning:** A named value sent in or out (a reading from a script, an FMU's output).
- **Where:** The push service's keys, live twins, FMU ports.
- **Candidates:** **sinal**: general usage.
- **Recommended:** sinal
- **Your choice:**
- **Note:**

### canvas
- **Meaning:** The 3D area where the model is drawn and edited.
- **Where:** Tutorials, hints ("on the canvas"), the empty-canvas card.
- **Candidates:** **tela de trabalho**: but tela is also the whole screen. · **área de trabalho**: but that is Windows' word for the desktop. · **área de modelagem**: says what it is (general usage). · **canvas** (keep, as Brazilian designers do)
- **Recommended:** área de modelagem? Please advise.
- **Your choice:**
- **Note:**

### card
- **Meaning:** The panel that opens beside the canvas to edit a node or relationship.
- **Where:** Tutorials and hints ("the node's card").
- **Candidates:** **cartão** (literal) · **painel de edição** · **painel de propriedades**: many tools show an element's settings under “Propriedades” (general usage).
- **Recommended:** cartão, if it reads naturally to you; otherwise painel de edição
- **Your choice:**
- **Note:**

### project
- **Meaning:** A `.kjt` file and everything in it.
- **Where:** Open project, Save project, Project properties.
- **Candidates:** **projeto**: general usage.
- **Recommended:** projeto
- **Your choice:**
- **Note:**

### template
- **Meaning:** A project or component to start from.
- **Where:** New from template, component templates.
- **Candidates:** **modelo**: the usual Brazilian word, but it collides with the simulation *model*. · **template**: kept by much Brazilian software. · **gabarito**
- **Recommended:** template? modelo would be ambiguous in a modelling tool. Please advise.
- **Your choice:**
- **Note:**

### example
- **Meaning:** A finished model that ships with Konjugate, with its guide.
- **Where:** The Examples button, the Welcome window.
- **Candidates:** **exemplo** · **modelo de exemplo**
- **Recommended:** exemplo
- **Your choice:**
- **Note:**

## 3. Running a model

### run (noun and verb)
- **Meaning:** Working out a model over time, and its result ("Run", "the run stopped").
- **Where:** The Run button, run settings, failures ("Why the run stopped").
- **Candidates:** **execução / executar**: general usage for a button. · **simulação / simular**: the natural noun in simulation tools (general usage). · **rodada / rodar**: common in Brazilian engineering speech.
- **Recommended:** simulação (noun); button “Executar”
- **Your choice:**
- **Note:**

### run settings / run configuration
- **Meaning:** How a run goes: its method, step, end time and the like, saved with the project.
- **Where:** The Run dialog.
- **Candidates:** **configurações da simulação** · **parâmetros da simulação**: but parâmetro is taken by the model's parameters.
- **Recommended:** configurações da simulação
- **Your choice:**
- **Note:**

### step / time step
- **Meaning:** One advance of a run's time, and its length.
- **Where:** Run settings, node numerics, messages.
- **Candidates:** **passo / tamanho do passo**: general usage in numerical analysis [NA]. · **passo de tempo**: general usage in numerics. · **passo de integração**.
- **Recommended:** passo de tempo for the advance, tamanho do passo for its length
- **Your choice:**
- **Note:**

### substep
- **Meaning:** A smaller step a node takes inside the run's step.
- **Where:** A node's Numerics tab.
- **Candidates:** **subpasso** · **passo intermediário**
- **Recommended:** subpasso
- **Your choice:**
- **Note:**

### integration method / solver
- **Meaning:** How a run advances states over a step (Euler, Runge–Kutta, BDF).
- **Where:** Run settings, node numerics, "Choosing a method".
- **Candidates:** **método de integração**: textbooks (general usage, [NA]). · **solver**: kept in English by Brazilian Simulink users (general usage). · **resolvedor**.
- **Recommended:** método de integração (“método” in short labels)
- **Your choice:**
- **Note:**

### adaptive (step)
- **Meaning:** A method that chooses its own step size to keep the error within a tolerance.
- **Where:** Method names, run settings.
- **Candidates:** **adaptativo**: general usage (passo adaptativo). · **de passo variável**: general usage for Simulink's variable-step solvers.
- **Recommended:** adaptativo
- **Your choice:**
- **Note:**

### stiff
- **Meaning:** A system whose fast and slow parts force explicit methods to tiny steps.
- **Where:** Method choice, stability findings.
- **Candidates:** **rígido**: [NA] (“sistemas rígidos”). · **stiff**: kept in English in many Brazilian texts (problemas do tipo stiff, general usage).
- **Recommended:** rígido
- **Your choice:**
- **Note:**

### tolerance (absolute, relative)
- **Meaning:** How much error an adaptive method allows.
- **Where:** Run settings.
- **Candidates:** **tolerância**: general usage.
- **Recommended:** tolerância (tolerância absoluta / relativa)
- **Your choice:**
- **Note:**

### start time / end time
- **Meaning:** Where a run's simulated time begins and ends.
- **Where:** Run settings.
- **Candidates:** **tempo inicial / tempo final** · **instante inicial / instante final**: more exact for a point in time.
- **Recommended:** tempo inicial / tempo final
- **Your choice:**
- **Note:**

### simulation time
- **Meaning:** The model's own time, as opposed to the clock on the wall.
- **Where:** Plots, schedules, results.
- **Candidates:** **tempo de simulação** · **tempo do modelo**
- **Recommended:** tempo de simulação
- **Your choice:**
- **Note:**

### checkpoint
- **Meaning:** A saved moment of a run that can be continued from.
- **Where:** Run results, the program SDK's memory, continuing a run.
- **Candidates:** **ponto de verificação**: Hyper-V's Brazilian word for a saved machine state [HV]. · **checkpoint**: kept in English in much Brazilian IT. · **ponto de retomada**: says what it is for.
- **Recommended:** ponto de retomada? ponto de verificação reads as an inspection. Please advise.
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
- **Candidates:** **gráfico**: general usage. · **curva** (for one curve over time).
- **Recommended:** gráfico
- **Your choice:**
- **Note:**

### event
- **Meaning:** A moment a run must stop exactly at (an FMU's event, a switch).
- **Where:** FMU runs, failures.
- **Candidates:** **evento**: general usage.
- **Recommended:** evento
- **Your choice:**
- **Note:**

### interpolation (linear, hold)
- **Meaning:** How values between samples are found: a straight line, or each held until the next.
- **Where:** The Schedule dialog.
- **Candidates:** **interpolação linear / manter até o próximo ponto** · **segurador de ordem zero**: control engineering's zero-order hold (general usage).
- **Recommended:** interpolação linear / manter até o próximo ponto
- **Your choice:**
- **Note:**

### validation / issue
- **Meaning:** Checking a model before it runs, and each problem found.
- **Where:** The validation panel ("Model issues"), the status chip ("Model valid").
- **Candidates:** **verificação / problema** · **validação / pendência**
- **Recommended:** verificação; “Modelo válido”; each issue a “problema”
- **Your choice:**
- **Note:**

### engine
- **Meaning:** The program that runs the simulation, separate from the window.
- **Where:** "A simulation engine is not configured", diagnostics.
- **Candidates:** **motor de simulação** · **núcleo de cálculo**
- **Recommended:** motor de simulação
- **Your choice:**
- **Note:**

### partition (parallel runs)
- **Meaning:** A part of the model given to one processor core when running in parallel.
- **Where:** Run settings, Execution.
- **Candidates:** **partição** · **divisão** (for the act)
- **Recommended:** partição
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
- **Candidates:** **provedor**: Microsoft's Brazilian word for a provider (general usage). · **ambiente de execução** · **compilador ou interpretador**
- **Recommended:** ambiente de execução for the idea, provedor as the page's name? Please advise.
- **Your choice:**
- **Note:**

### compiler / interpreter
- **Meaning:** As in programming.
- **Where:** Settings › Providers, FMU builds.
- **Candidates:** **compilador / interpretador**: general usage.
- **Recommended:** compilador / interpretador; compilar
- **Your choice:**
- **Note:**

### build (noun and verb, of an FMU)
- **Meaning:** Compiling an FMU's sources into a library this computer can run.
- **Where:** Build an FMU from its sources, FMU builds kept.
- **Candidates:** **compilar / compilação**: general usage. · **build**: kept in English by Brazilian developers. · **gerar**
- **Recommended:** compilar (verb), compilação (noun)
- **Your choice:**
- **Note:**

### binary
- **Meaning:** An FMU's compiled library for one kind of computer.
- **Where:** FMU import and build dialogs.
- **Candidates:** **binário** · **arquivo binário**
- **Recommended:** binário
- **Your choice:**
- **Note:**

### FMU, FMI, Model Exchange, Co-Simulation
- **Meaning:** The FMI standard's own terms.
- **Where:** Add › FMU, export, FMU details.
- **Candidates:** **keep the English**: the standard has no Portuguese version [FMI]. · **cossimulação** for Co-Simulation, the Brazilian spelling in papers (general usage).
- **Recommended:** keep
- **Your choice:**
- **Note:**

### extension
- **Meaning:** Anything installed to add to Konjugate: add-ons and plugins.
- **Where:** The Extensions button and explorer.
- **Candidates:** **extensão**: general usage.
- **Recommended:** extensão
- **Your choice:**
- **Note:**

### add-on
- **Meaning:** An installed extension with its own window (a visualizer, an importer).
- **Where:** Extensions, the add-on rail.
- **Candidates:** **complemento**: Microsoft's Brazilian word (general usage). · **add-on** (keep)
- **Recommended:** complemento
- **Your choice:**
- **Note:**

### plugin
- **Meaning:** An installed extension adding components or programs.
- **Where:** Extensions.
- **Candidates:** **plugin**: general usage.
- **Recommended:** plugin
- **Your choice:**
- **Note:**

### package / registry
- **Meaning:** An extension's installable file, and the online list extensions are found in.
- **Where:** Install package, Discover.
- **Candidates:** **pacote**: general usage. · **registro / catálogo** for the registry.
- **Recommended:** pacote; catálogo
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
- **Candidates:** **projeto criptografado**: general usage in Brazil. · **projeto cifrado**: more formal.
- **Recommended:** projeto criptografado
- **Your choice:**
- **Note:**

### owner / license (of a project)
- **Meaning:** Who a project belongs to and on what terms it may be used.
- **Where:** Project properties, New projects settings.
- **Candidates:** **proprietário / licença** · **titular / licença**
- **Recommended:** proprietário / licença
- **Your choice:**
- **Note:**

## 5. Twins, data and controllers

### live twin
- **Meaning:** A model run beside a real system, reading its sensors, kept in step with it.
- **Where:** The toolstrip's Live twin, its window, tutorials.
- **Candidates:** **gêmeo digital**: the established term [GD], broader than Konjugate's. · **gêmeo ao vivo**: keeps the "live" that sets it apart. · **gêmeo em tempo real**.
- **Recommended:** gêmeo em tempo real (with “gêmeo digital” in explanations)
- **Your choice:**
- **Note:**

### control room
- **Meaning:** The live twin's own window: plots, readings, drift.
- **Where:** The live twin window's title and tutorials.
- **Candidates:** **sala de controle**: general usage in Brazilian industry. · **centro de controle / centro de operações** · **painel de supervisão**
- **Recommended:** sala de controle
- **Your choice:**
- **Note:**

### readings
- **Meaning:** Values measured on the real system and sent to Konjugate.
- **Where:** Live twins, the push service, data sources.
- **Candidates:** **medições** · **valores medidos** · **leituras**: general usage for a sensor's readings.
- **Recommended:** medições
- **Your choice:**
- **Note:**

### drift
- **Meaning:** How far, and how fast, the model moves away from the readings.
- **Where:** The live twin's warnings.
- **Candidates:** **deriva** (general usage in metrology) · **desvio**
- **Recommended:** desvio? deriva is the metrologist's word. Please advise.
- **Your choice:**
- **Note:**

### data source / rig
- **Meaning:** Where readings come from: a file, a broker, a script; a rig is a test setup.
- **Where:** Connecting a data source, the push service's keys and demo scripts.
- **Candidates:** **fonte de dados** · **bancada de testes / montagem experimental** for rig.
- **Recommended:** fonte de dados; bancada de testes
- **Your choice:**
- **Note:**

### push service
- **Meaning:** Konjugate listening on the network for scripts to send readings.
- **Where:** Settings › Push service.
- **Candidates:** **serviço push** · **serviço de recepção**
- **Recommended:** serviço push
- **Your choice:**
- **Note:**

### parameter tuning
- **Meaning:** Finding parameter values that make the model match recorded data.
- **Where:** The toolstrip's Parameter tuning.
- **Candidates:** **identificação de parâmetros**: control engineering's term (general usage). · **estimação de parâmetros**: general usage. · **ajuste de parâmetros / calibração**.
- **Recommended:** ajuste de parâmetros (plain); identificação de parâmetros if your field says so
- **Your choice:**
- **Note:**

### causal inference
- **Meaning:** Proposing a model's relationships from recorded data.
- **Where:** Build from data › Causal inference.
- **Candidates:** **inferência causal**: general usage. · **descoberta causal**: general usage for finding a causal graph from data.
- **Recommended:** inferência causal
- **Your choice:**
- **Note:**

### controller / binding
- **Meaning:** A gamepad, joystick or MIDI device, and the link from one of its controls to a live parameter.
- **Where:** Settings › Controllers.
- **Candidates:** **controle / mapeamento**: “controle” is the everyday Brazilian word for a gamepad, but also control engineering's word. · **controlador / associação**: but controlador is also a feedback controller. · **dispositivo de entrada**
- **Recommended:** controle / mapeamento (the Settings page makes clear it is a device)
- **Your choice:**
- **Note:**

## 6. The app around the model

### model assistant
- **Meaning:** The AI that proposes changes to a model from a description in words.
- **Where:** The ✦ button, its panel, Settings › Model assistant.
- **Candidates:** **assistente de modelagem** · **assistente de IA**
- **Recommended:** assistente de modelagem
- **Your choice:**
- **Note:**

### model provider / API key / sign in
- **Meaning:** The company whose AI model the assistant uses; the key that pays for it; logging in to that company.
- **Where:** Settings › Model assistant.
- **Candidates:** **provedor / chave de API / entrar** · **fornecedor / chave API / fazer login**
- **Recommended:** provedor / chave de API / entrar
- **Your choice:**
- **Note:**

### proposal
- **Meaning:** A change the assistant suggests, reviewed before it is applied.
- **Where:** The assistant's panel.
- **Candidates:** **proposta** · **sugestão**
- **Recommended:** proposta
- **Your choice:**
- **Note:**

### tutorial / guided tour
- **Meaning:** A short lesson inside the app, checked step by step; the tour is the first one.
- **Where:** Welcome window, Tutorials, the tour's card.
- **Candidates:** **tutorial / tour guiado** · **visita guiada** · **exercício**
- **Recommended:** tutorial / tour guiado
- **Your choice:**
- **Note:**

### Welcome window
- **Meaning:** The window shown at start: examples, tutorials, what is new.
- **Where:** Its title, Settings › General.
- **Candidates:** **janela de boas-vindas** · **tela inicial**
- **Recommended:** janela de boas-vindas
- **Your choice:**
- **Note:**

### settings
- **Meaning:** The person's own choices, kept on this computer.
- **Where:** Settings.
- **Candidates:** **configurações**: Microsoft's and most programs' Brazilian word (general usage). · **preferências** · **ajustes**: Apple's word.
- **Recommended:** configurações
- **Your choice:**
- **Note:**

### diagnostics log
- **Meaning:** The list of warnings and errors from the app itself.
- **Where:** The ⚠ button.
- **Candidates:** **registro de diagnóstico** · **mensagens**
- **Recommended:** registro de diagnóstico
- **Your choice:**
- **Note:**

## Anything missing?

If a term you would expect is missing, or two of ours seem to mean the same thing in Portuguese, please write it here:

-
