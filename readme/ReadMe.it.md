<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/it.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · **Italiano** · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>non rivista</sub> Tradotta da un agente, non ancora controllata da una persona

# Konjugate

**Simulare sistemi dinamici come grafi: ogni relazione è un’equazione che scrivete in LaTeX, e l’intero sistema è risolto da un motore C++ nativo.**

Disegnate un sistema come componenti collegati da relazioni, scrivete le equazioni di ciascuna ed eseguitelo. Lo stesso modello può essere guidato mentre è in esecuzione, adattato a dati misurati, mantenuto al passo con un sistema reale come gemello digitale, oppure esportato come C++, Python o FMU. Libero e open source, per macOS, Windows, Linux e il browser.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=Scarica&style=for-the-badge&color=0f9d8a" alt="Scaricare l’ultima versione"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Prova%20nel%20browser-2a78d6?style=for-the-badge" alt="Provare Konjugate nel browser"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Unirsi alla comunità di Konjugate su WhatsApp"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="Badge OpenSSF Best Practices"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="Nell’elenco degli strumenti FMI: FMI 2.0 e 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.it.png">
	<img src="../assets/ForReadme/konjugateTour.it.webp" alt="Un giro di Konjugate in riprese reali: una rete di punti di non ritorno climatici disegnata come grafo, l’equazione di una relazione in LaTeX, la sua esecuzione in un grafico, un setpoint cambiato a esecuzione in corso, un’esecuzione diramata e confrontata, due parametri adattati a dati misurati, una struttura proposta da un CSV e l’esportazione in C++, Python o FMU" width="880">
</picture>
</p>

## Come funziona

Un sistema dinamico si scrive di solito come un’unica grande funzione, $\dot{x} = f(x, u, t)$, di ogni stato $x$, ingresso $u$ e del tempo $t$. Man mano che il sistema cresce, $f$ diventa un groviglio di termini accoppiati difficile da leggere, modificare o estendere.

Konjugate costruisce invece $f$ a partire da piccoli pezzi. Ogni nodo $i$ contiene alcuni stati $x_i$, e la sua velocità di variazione è la somma di ciò che portano le sue relazioni più ciò che accade localmente:

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

dove $f_{ij}$ è l’interazione dal nodo $j$ al nodo $i$, come lo scambio termico per convezione da una batteria all’aria che la circonda, e $s_i$ è una sorgente, un pozzo o un processo locale, come un riscaldamento elettrico o un ingresso applicato.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="Cinque nodi uniti da interazioni orientate: una freccia dal nodo j al nodo i porta f_ij, e ogni nodo ha un termine locale s_i" width="800">
</picture>
</p>

Qualsiasi termine può dipendere dal tempo ed essere definito a tratti, così un riscaldatore che funziona solo in orario lavorativo si scrive direttamente nella sua equazione:

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

che scalda con potenza $P$ dalle 08:00 alle 18:00 del primo giorno ($t$ in secondi). Poiché ogni pezzo è locale, un modello si assembla da componenti riutilizzabili invece di essere riscritto per intero, e lo stesso progetto gira senza modifiche nell’app, nel browser, dalla riga di comando o come codice esportato.

**A cosa serve.** Sistemi dinamici a parametri concentrati: equazioni differenziali ordinarie, stiff o no, e condizioni che valgono in ogni istante, come le leggi di Kirchhoff o un’asta rigida (differenziali-algebriche, ridotte fino all’indice 3), con valori impostati da altri stati e commutazioni localizzate come eventi, dalle reti termiche, i circuiti e i meccanismi ai controllori, le popolazioni, le reti elettriche e i mercati. Sono inclusi metodi espliciti, adattivi, stiff (Rosenbrock), multistep (BDF) e simplettici; [Choosing a method](../docs/choosingAMethod.md) spiega quale si adatta a cosa. **A cosa non serve:** campi spaziali (PDE, elementi finiti, CFD).

## Accuratezza e velocità

**671 controlli di accuratezza su 671 superati, 254 dei quali su problemi che non abbiamo scritto noi:** 123 usati esattamente come pubblicati (risultati di riferimento della Modelica Standard Library, le FMI Reference FMUs, due problemi da una raccolta di test pubblicata), 131 equazioni classiche della letteratura e 417 modelli nostri verificati con strumenti indipendenti.

**Velocità a parità di accuratezza:** la soluzione più veloce con errore al massimo 1e-6, con le stesse equazioni, tolleranze e campioni di uscita in ogni strumento, e il metodo che l’ha ottenuta. Più basso è meglio; ★ indica il più veloce di ogni riga.

| Problema | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Cinetica di Robertson**<br><sub>Tre specie chimiche con costanti di velocità da 0,04 a 3·10⁷, un classico test stiff</sub> | ★&nbsp;**0,63&nbsp;ms**<br><sub>Rodas4</sub> | 1,15&nbsp;ms<br><sub>Rodas5P</sub> | 1,19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Convertitore buck**<br><sub>Un convertitore di potenza a commutazione su 156 periodi di commutazione</sub> | ★&nbsp;**5,43&nbsp;ms**<br><sub>Rodas4</sub> | 46,2&nbsp;ms<br><sub>Rodas4</sub> | 6,31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>Un oscillatore a rilassamento, stiff</sub> | 1,80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1,41&nbsp;ms**<br><sub>Rodas5P</sub> | 4,52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Sistema di Lorenz**<br><sub>Caotico, i suoi primi 10 s, con metodi espliciti adattivi</sub> | ★&nbsp;**0,49&nbsp;ms**<br><sub>Tsit5</sub> | 0,56&nbsp;ms<br><sub>Tsit5</sub> | 1,77&nbsp;ms<br><sub>Tsit5</sub> |
| **Griglia termica, 1024 nodi**<br><sub>Conduzione del calore su una griglia di 32 × 32 masse termiche, stiff</sub> | ★&nbsp;**12,0&nbsp;ms**<br><sub>Rodas5P</sub> | 15,2&nbsp;ms<br><sub>Rodas5P</sub> | 13,9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>Un MacBook Air (M1), Konjugate 3.1.4 contro DifferentialEquations.jl di Julia e OpenModelica 1.28. 5 righe del rapporto: il confronto completo, incluso il C++ esportato da Konjugate, ha 11 problemi a 8 tolleranze e mostra dove Konjugate resta più indietro (il filtro passa-basso di Cauer della Modelica Standard Library con le derivate dei suoi nodi algebriche, 31,7 ms con Rodas5P contro gli 1,12 ms di Julia). Nel convertitore buck ogni strumento riceve solo le equazioni, e Konjugate e OpenModelica ne ricavano le commutazioni; se gli si danno gli istanti esatti di commutazione, Julia impiega 1,7 ms. Ogni cella è il metodo stiff più veloce di quello strumento (esplicito adattivo per il sistema di Lorenz): Konjugate e Julia offrono entrambi Rodas4 e Rodas5P, OpenModelica Radau IIA ed ESDIRK. Metodo per metodo, il Rodas4 di Konjugate risolve la cinetica di Robertson in 0,63 ms contro i 2,22 ms di Julia, e il suo Rodas5P in 0,76 ms contro gli 1,15 ms di Julia.</sub>

Ogni numero, grafico e i dati grezzi sono nel [rapporto dei benchmark](https://web.konjugate.com/benchmarks/); come è stato misurato, e dove si ferma, è in [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) La suite stessa è in [benchmarks/](../benchmarks/README.md).

## Articoli, ricostruiti

Risultati pubblicati, ricostruiti come grafi di Konjugate dalle equazioni e dalle costanti degli articoli stessi. Ognuno è incluso nell’app come esempio, si apre nel browser con un clic e ha un resoconto che lo confronta con l’articolo.

| Articolo | Cosa vedrete | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 auto su una strada ad anello: si forma un ingorgo senza alcuna strettoia, e un’auto automatizzata lo scioglie | [Eseguilo](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Resoconto](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut e Timme (2012) | Il paradosso di Braess in una rete elettrica: una linea in più, e crolla | [Eseguilo](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Resoconto](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Elementi climatici di non ritorno che si trascinano a vicenda: se la Groenlandia cede, l’Amazzonia la segue? | [Eseguilo](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Resoconto](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | Il processo a quattro serbatoi: girate due valvole e il controllore si arrende | [Eseguilo](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Resoconto](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Da Sakov e Oke (2008) | Un filtro di Kalman d’insieme che tiene il passo con il caotico Lorenz-96 | [Eseguilo](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Resoconto](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | Un quarto di veicolo diviso in due parti co-simulate guadagna energia che nessuna delle sue parti contiene | [Eseguilo](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Resoconto](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## Perché non uno script?

Un modello in SciPy o Julia è una funzione. Un modello di Konjugate è un grafo che potete leggere, modificare e interrogare mentre è in esecuzione:

- **Resta leggibile mentre cresce.** Ogni equazione sta sulla relazione che descrive, e il grafo mostra cosa influisce su cosa.
- **Si può guidare.** Cambiate i parametri durante l’esecuzione, diramate un’esecuzione in qualsiasi momento e confrontate i rami.
- **Incontra i dati.** Adattate i parametri alle misure, lasciate che l’inferenza causale proponga una struttura da un CSV, oppure mantenete il modello al passo con un sistema in funzione come gemello digitale.
- **Gira ovunque senza modifiche:** nell’app, nel browser, dalla riga di comando e come codice esportato.

Quando volete davvero uno script, esportatene uno: C++ o Python autonomo con gli integratori del motore stesso. I progetti hanno un [formato documentato apertamente](../docs/projectSchema.md), le FMU vanno in entrambe le direzioni e Konjugate è MPL 2.0, così un modello non dipende mai da Konjugate per restare utilizzabile.

## Cosa potete farci

- **Modellare un sistema come grafo.** I nodi contengono stati, le relazioni portano le equazioni tra di essi, scritte in normale LaTeX. Raggruppate le strutture ripetute in sottosistemi e gruppi di relazioni, e riutilizzatele.
- **Eseguirlo e guidarlo.** Seguite un’esecuzione mentre avviene, cambiate un parametro a metà esecuzione, diramate uno scenario da qualsiasi punto e riproducete il risultato. I modelli più grandi vengono partizionati ed eseguiti in parallelo.
- **Costruire gemelli digitali.** Collegate un modello in esecuzione a misure in tempo reale da un registro dati, un broker MQTT, un server OPC UA o uno script, mantenetelo al passo con il sistema reale, riadattatelo quando deriva e fate previsioni. Vedete [Connecting a data source](../docs/connectingADataSource.md).
- **Partire dai dati.** Importate un CSV di serie temporali e Konjugate propone quali variabili guidano quali, in che direzione e con quale equazione, perché le esaminiate prima che venga aggiunto qualcosa. Vedete [Causal inference](../docs/causalInference.md).
- **Descriverlo a parole.** L’Assistente del modello trasforma una richiesta in linguaggio comune in modifiche al modello che potete esaminare e annullare, con modelli locali o ospitati. Vedete [la guida all’Assistente del modello](../docs/aiAssistantGuide.md).
- **Portarlo altrove.** Esportate C++ o Python autonomo, o una FMU FMI 2.0 o 3.0 di Co-Simulation o Model Exchange, importate FMU di entrambi i tipi, aprite ed esportate sistemi di FMU come SSP 1.0 o 2.0, o eseguite progetti senza interfaccia dalla riga di comando. Vedete [Code export](../docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="Guardare il video introduttivo di Konjugate su YouTube" width="560"></a>
<br>
Nuovi qui? Guardate l’introduzione, poi seguite la <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">serie On-Ramp</a> dall’episodio 1.
</p>

## Ottenere Konjugate

Konjugate funziona su macOS, Windows e Linux. È in beta pubblica: usato per lavoro vero, ma il motore, lo schema dei file e l’interfaccia cambiano ancora tra una versione e l’altra. Per dare prima un’occhiata, **[provatelo nel browser](https://web.konjugate.com/)** senza installare nulla; l’edizione per browser esegue i modelli in batch e non include i provider C++, le FMU, gli add-on e l’Assistente del modello.

### macOS

Installatelo con [Homebrew](https://brew.sh), che verifica il download con il suo checksum pubblicato e lo apre senza avvisi:

```bash
brew install --cask zenineasa/konjugate/konjugate
```

Oppure scaricate il DMG per Apple silicon o Intel dall’[ultima versione](https://github.com/zenineasa/Konjugate/releases/latest).

### Windows

Installatelo dal [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj), firmato da Microsoft, senza avvisi e che mantiene Konjugate aggiornato.

Oppure scaricate il programma di installazione dall’[ultima versione](https://github.com/zenineasa/Konjugate/releases/latest). Se poi SmartScreen mostra «PC protetto da Windows», fate clic su **Ulteriori informazioni**, poi su **Esegui comunque**.

### Linux

Su **Debian 12, Ubuntu 22.04 o più recenti**, aggiungete il repository apt di Konjugate, poi installatelo e aggiornatelo come qualsiasi altro pacchetto:

```bash
repo=https://github.com/zenineasa/Konjugate/releases/latest/download
key=/etc/apt/keyrings/konjugate.gpg

# Add the Konjugate archive signing key
sudo install -d -m 0755 /etc/apt/keyrings
sudo wget -nv -O "$key" "$repo/konjugate-archive-keyring.gpg"

# Add the Konjugate APT repository
sudo tee /etc/apt/sources.list.d/konjugate.sources > /dev/null <<EOF
Types: deb
URIs: $repo/
Suites: ./
Signed-By: $key
EOF

# Install Konjugate
sudo apt update
sudo apt install konjugate
```

Su **qualsiasi distribuzione del 2022 o più recente** (glibc 2.35, come in Ubuntu 22.04, Debian 12 o Fedora 36), eseguite l’AppImage, senza nulla da installare:

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

Oppure scaricate voi stessi l’AppImage per la vostra macchina dall’[ultima versione](https://github.com/zenineasa/Konjugate/releases/latest), poi eseguite gli ultimi due comandi.

## Costruire su Konjugate

Konjugate è fatto per essere esteso. Ognuna di queste strade ha la sua guida:

- **Gli add-on** (`.kja`) aprono finestre proprie su un progetto e sui suoi risultati: visualizzatori, dashboard, strumenti. Cominciate da [Add-on development](../docs/addonDevelopment.md) e dall’[Hello World add-on](../docs/helloWorldAddon.md).
- **I plugin** (`.kjp`) aggiungono provider di relazioni scritti in C++ o Python e modelli di componenti riutilizzabili. Vedete [Plugin development](../docs/pluginDevelopment.md).
- **Pubblicazione:** add-on e plugin si trovano e si installano dall’Extensions Explorer di Konjugate, da registri che chiunque può ospitare, senza un marketplace centrale. Vedete [l’Extensions Explorer](../docs/extensionsExplorer.md) e [Package registry](../docs/registry.md).
- **Agenti di IA:** lasciate che il vostro agente (Claude Code, Claude Desktop o un altro client MCP) costruisca modelli, li esegua e li adatti ai vostri dati con il motore di Konjugate, poi apriteli nell’app per vederli. Impostazioni › AI agents mostra la riga da incollare; avvia `konjugate --cli mcp` ([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). In Claude Code, il plugin [Konjugate for Claude](../plugins/claude/konjugate/README.md) lo configura in un solo passaggio: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Script e automazione:** eseguite o validate un progetto senza interfaccia con `konjugate --cli` ([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), fornite a un gemello in esecuzione le letture del vostro programma ([Connecting a data source](../docs/connectingADataSource.md)), oppure leggete e scrivete direttamente i progetti ([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

Estensioni pubblicate che potete installare oggi:

| Estensione | Cosa fa |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Porti, magazzini e collegamenti stradali e ferroviari che conservano container e camion come scorte e flussi, più uno strumento che trasforma i dati OpenStreetMap di qualsiasi regione in un modello di rete eseguibile. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Finanza quantitativa e rischio sistemico: stress test di contagio interbancario e trasmissione causale delle dinamiche di mercato. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Disegnate un robot con solidi e giunti in 3D e inseritelo nell’area di lavoro, ogni solido un nodo e ogni giunto un arco con le sue equazioni. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | Un visualizzatore di pose a 6 gradi di libertà in Three.js per i risultati, con riproduzione sincronizzata con la timeline. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Grafici di serie temporali, a dispersione e di distribuzione per esplorare e confrontare i risultati, con esportazione CSV. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | Il più piccolo add-on possibile, come punto di partenza per scrivere il vostro. |

## Compilare dai sorgenti

Servono Node.js 24.19 o più recente, CMake 3.20 o più recente, Git e una toolchain C++20 (Xcode Command Line Tools su macOS, Visual Studio 2022 con **Desktop development with C++** su Windows, `build-essential` su Debian e Ubuntu). Poi:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` crea un programma di installazione per la vostra piattaforma in `out/release/`, e `npm test` esegue i test unitari. [Development setup](../docs/developmentSetup.md) tratta ogni piattaforma nel dettaglio, le suite di test, la toolchain dell’edizione per browser e le build di rilascio, e [l’indice della documentazione](../docs/index.md) elenca il resto.

## Citare Konjugate

Se Konjugate fa parte della vostra ricerca, citatelo, per favore. [CITATION.cff](../CITATION.cff) contiene i dati, e il pulsante **Cite this repository** di GitHub li trasforma in APA o BibTeX:

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Comunità e contributi

Domande, idee e modelli sono benvenuti nella [comunità WhatsApp](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ). Segnalate bug e chiedete funzionalità nelle [issue di GitHub](https://github.com/zenineasa/Konjugate/issues), e segnalate una vulnerabilità di sicurezza in privato come descrive [SECURITY.md](../SECURITY.md). Per contribuire con del codice, leggete [CONTRIBUTING.md](../CONTRIBUTING.md): le pull request vi chiedono di firmare un breve accordo di cessione del diritto d’autore nella pull request stessa.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Download dei programmi di installazione di Konjugate, suddivisi per piattaforma e sommati versione per versione" width="800">
</picture>
</p>

## Licenza

Konjugate è distribuito con la [Mozilla Public License 2.0](../LICENSE). I progetti di esempio inclusi in `examples/` e le loro guide sono rilasciati con la [Zero-Clause BSD license](../examples/LICENSE), quindi potete usarli, modificarli e condividerli per qualsiasi scopo.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
