<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/de.md: change that, not this. -->

[English](../ReadMe.md) · **Deutsch** · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>ungeprüft</sub> Von einem Agenten übersetzt, noch nicht von einem Menschen geprüft

# Konjugate

**Dynamische Systeme als Graphen simulieren: jede Beziehung eine Gleichung, die Sie in LaTeX schreiben, das ganze System gelöst von einer nativen C++-Engine.**

Zeichnen Sie ein System als Komponenten, verbunden durch Beziehungen, schreiben Sie die Gleichungen jeder einzelnen und führen Sie es aus. Dasselbe Modell lässt sich während des Laufs steuern, an Messdaten anpassen, als digitaler Zwilling mit einem realen System im Gleichschritt halten oder als C++, Python oder FMU exportieren. Frei und quelloffen, für macOS, Windows, Linux und den Browser.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=Herunterladen&style=for-the-badge&color=0f9d8a" alt="Die neueste Version herunterladen"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Im%20Browser%20ausprobieren-2a78d6?style=for-the-badge" alt="Konjugate im Browser ausprobieren"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Der Konjugate-Community auf WhatsApp beitreten"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="OpenSSF-Best-Practices-Abzeichen"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="Auf der FMI-Werkzeugseite gelistet: FMI 2.0 und 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.de.png">
	<img src="../assets/ForReadme/konjugateTour.de.webp" alt="Ein Rundgang durch Konjugate in echten Aufnahmen: ein Netz von Klima-Kippelementen als Graph, die Gleichung einer Beziehung in LaTeX, ihr Lauf als Diagramm, ein Sollwert mitten im Lauf geändert, ein Lauf verzweigt und verglichen, zwei Parameter an Messdaten angepasst, Struktur aus einer CSV vorgeschlagen und der Export nach C++, Python oder als FMU" width="880">
</picture>
</p>

## So funktioniert es

Ein dynamisches System wird üblicherweise als eine große Funktion $\dot{x} = f(x, u, t)$ aller Zustände $x$, Eingänge $u$ und der Zeit $t$ geschrieben. Wächst das System, wird $f$ zu einem Geflecht gekoppelter Terme, das schwer zu lesen, zu ändern oder zu erweitern ist.

Konjugate baut $f$ stattdessen aus kleinen Teilen auf. Jeder Knoten $i$ hält einige Zustände $x_i$, und seine Änderungsrate ist die Summe dessen, was seine Beziehungen einbringen, plus dessen, was lokal geschieht:

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

Dabei ist $f_{ij}$ die Wechselwirkung von Knoten $j$ auf Knoten $i$, etwa der konvektive Wärmeübergang von einer Batterie an die Luft um sie herum, und $s_i$ ist eine Quelle, eine Senke oder ein lokaler Vorgang, etwa elektrische Heizung oder ein angelegter Eingang.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="Fünf Knoten, verbunden durch gerichtete Wechselwirkungen: ein Pfeil von Knoten j zu Knoten i trägt f_ij, und jeder Knoten hat einen lokalen Term s_i" width="800">
</picture>
</p>

Jeder Term kann von der Zeit abhängen und abschnittsweise definiert sein, sodass eine Heizung, die nur während der Arbeitszeit läuft, direkt in ihrer Gleichung steht:

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

Sie heizt am ersten Tag von 08:00 bis 18:00 Uhr mit der Leistung $P$ ($t$ in Sekunden). Weil jedes Teil lokal ist, wird ein Modell aus wiederverwendbaren Komponenten zusammengesetzt, statt als Ganzes neu geschrieben zu werden, und dasselbe Projekt läuft unverändert in der App, im Browser, auf der Kommandozeile oder als exportierter Code.

**Wofür es gedacht ist.** Dynamische Systeme mit konzentrierten Parametern: gewöhnliche Differentialgleichungen, steif oder nicht, und Bedingungen, die in jedem Augenblick gelten, etwa Kirchhoffs Gesetze oder eine starre Stange (differential-algebraisch, bis Index 3 reduziert), mit Werten, die aus anderen Zuständen gesetzt werden, und Schaltvorgängen, die als Ereignisse lokalisiert werden, von thermischen Netzwerken, Schaltungen und Mechanismen bis zu Reglern, Populationen, Stromnetzen und Märkten. Explizite, adaptive, steife (Rosenbrock), Mehrschritt- (BDF) und symplektische Verfahren sind eingebaut; [Choosing a method](../docs/choosingAMethod.md) sagt, welches wozu passt. **Wofür es nicht gedacht ist:** räumliche Felder (PDEs, finite Elemente, CFD).

## Genauigkeit und Geschwindigkeit

**671 von 671 Genauigkeitsprüfungen bestehen, 254 davon an Problemen, die wir nicht selbst geschrieben haben:** 123 genau so verwendet, wie sie veröffentlicht wurden (Referenzergebnisse der Modelica Standard Library, die FMI Reference FMUs, zwei Probleme aus einer veröffentlichten Testsammlung), 131 klassische Gleichungen aus der Literatur und 417 unserer eigenen Modelle, geprüft gegen unabhängige Werkzeuge.

**Geschwindigkeit bei gleicher Genauigkeit:** die schnellste Lösung mit einem Fehler von höchstens 1e-6, mit denselben Gleichungen, Toleranzen und Ausgabepunkten in jedem Werkzeug, mit dem Verfahren, das sie erreicht hat. Kleiner ist besser; ★ markiert die schnellste jeder Zeile.

| Problem | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Robertson-Kinetik**<br><sub>Drei chemische Spezies mit Ratenkonstanten von 0,04 bis 3·10⁷, ein klassischer steifer Test</sub> | ★&nbsp;**0,63&nbsp;ms**<br><sub>Rodas4</sub> | 1,15&nbsp;ms<br><sub>Rodas5P</sub> | 1,19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Abwärtswandler**<br><sub>Ein geschalteter Leistungswandler über 156 Schaltperioden</sub> | ★&nbsp;**5,43&nbsp;ms**<br><sub>Rodas4</sub> | 46,2&nbsp;ms<br><sub>Rodas4</sub> | 6,31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>Ein Kippschwinger, steif</sub> | 1,80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1,41&nbsp;ms**<br><sub>Rodas5P</sub> | 4,52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Lorenz-System**<br><sub>Chaotisch, seine ersten 10 s, mit adaptiven expliziten Verfahren</sub> | ★&nbsp;**0,49&nbsp;ms**<br><sub>Tsit5</sub> | 0,56&nbsp;ms<br><sub>Tsit5</sub> | 1,77&nbsp;ms<br><sub>Tsit5</sub> |
| **Wärmegitter, 1024 Knoten**<br><sub>Wärmeleitung auf einem 32 × 32-Gitter thermischer Massen, steif</sub> | ★&nbsp;**12,0&nbsp;ms**<br><sub>Rodas5P</sub> | 15,2&nbsp;ms<br><sub>Rodas5P</sub> | 13,9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>Ein MacBook Air (M1), Konjugate 3.1.4 gegen Julias DifferentialEquations.jl und OpenModelica 1.28. 5 Zeilen des Berichts: Der vollständige Vergleich, Konjugates exportiertes C++ eingeschlossen, umfasst 11 Probleme bei 8 Toleranzen und zeigt, wo Konjugate am weitesten zurückliegt (das Cauer-Tiefpassfilter der Modelica Standard Library mit algebraischen Raten seiner Knoten, 31,7 ms mit Rodas5P gegen 1,12 ms bei Julia). Beim Abwärtswandler bekommt jedes Werkzeug nur die Gleichungen, und Konjugate und OpenModelica finden die Schaltpunkte daraus; kennt Julia die genauen Schaltzeitpunkte, braucht es 1,7 ms. Jede Zelle ist das schnellste steife Verfahren des jeweiligen Werkzeugs (beim Lorenz-System adaptiv explizit): Konjugate und Julia bieten beide Rodas4 und Rodas5P, OpenModelica Radau IIA und ESDIRK. Verfahren gegen Verfahren löst Konjugates Rodas4 die Robertson-Kinetik in 0,63 ms gegen Julias 2,22 ms, und sein Rodas5P in 0,76 ms gegen Julias 1,15 ms.</sub>

Jede Zahl, jedes Diagramm und die Rohdaten stehen im [Benchmark-Bericht](https://web.konjugate.com/benchmarks/); wie gemessen wurde und wo die Aussagekraft endet, steht in [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) Die Testsammlung selbst liegt in [benchmarks/](../benchmarks/README.md).

## Veröffentlichungen, nachgebaut

Veröffentlichte Ergebnisse, als Konjugate-Graphen nachgebaut aus den eigenen Gleichungen und Konstanten der Veröffentlichungen. Jedes liegt der App als Beispiel bei, öffnet sich mit einem Klick im Browser und hat einen Bericht, der es mit der Veröffentlichung vergleicht.

| Veröffentlichung | Was Sie sehen | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 Autos auf einer Ringstraße: Ein Stau entsteht ohne Engpass, und ein automatisiertes Auto löst ihn auf | [Ausführen](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Bericht](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut und Timme (2012) | Das Braess-Paradoxon in einem Stromnetz: eine Leitung mehr, und es zerfällt | [Ausführen](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Bericht](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Klima-Kippelemente, die aneinander ziehen: Wenn Grönland kippt, folgt dann der Amazonas? | [Ausführen](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Bericht](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | Der Vier-Tank-Prozess: Zwei Ventile verstellt, und der Regler gibt auf | [Ausführen](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Bericht](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Nach Sakov und Oke (2008) | Ein Ensemble-Kalman-Filter, das mit dem chaotischen Lorenz-96 Schritt hält | [Ausführen](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Bericht](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | Ein Viertelfahrzeug, aufgeteilt in zwei co-simulierte Teile, gewinnt Energie, die keiner seiner Teile enthält | [Ausführen](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Bericht](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## Warum kein Skript?

Ein Modell in SciPy oder Julia ist eine Funktion. Ein Konjugate-Modell ist ein Graph, den Sie lesen, ändern und hinterfragen können, während er läuft:

- **Es bleibt lesbar, wenn es wächst.** Jede Gleichung sitzt an der Beziehung, die sie beschreibt, und der Graph zeigt, was worauf wirkt.
- **Es lässt sich steuern.** Ändern Sie Parameter während des Laufs, zweigen Sie einen Lauf zu jedem Zeitpunkt ab und vergleichen Sie die Zweige.
- **Es trifft auf Daten.** Passen Sie Parameter an Messungen an, lassen Sie kausale Inferenz Struktur aus einer CSV vorschlagen, oder halten Sie das Modell als digitalen Zwilling mit einem laufenden System im Gleichschritt.
- **Es läuft überall unverändert:** in der App, im Browser, auf der Kommandozeile und als exportierter Code.

Wenn Sie doch ein Skript wollen, exportieren Sie eines: eigenständiges C++ oder Python mit den Integratoren der Engine. Projekte haben ein [offen dokumentiertes Format](../docs/projectSchema.md), FMUs gehen in beide Richtungen, und Konjugate steht unter der MPL 2.0, sodass ein Modell nie von Konjugate abhängt, um nutzbar zu bleiben.

## Was Sie damit tun können

- **Ein System als Graph modellieren.** Knoten halten Zustände, Beziehungen tragen die Gleichungen zwischen ihnen, geschrieben in gewöhnlichem LaTeX. Fassen Sie wiederkehrende Struktur in Subsystemen und Beziehungsgruppen zusammen und verwenden Sie sie wieder.
- **Ausführen und steuern.** Verfolgen Sie einen Lauf, während er geschieht, ändern Sie einen Parameter mitten im Lauf, zweigen Sie ein Szenario an jedem Punkt ab und spielen Sie das Ergebnis erneut ab. Größere Modelle werden aufgeteilt und parallel ausgeführt.
- **Digitale Zwillinge bauen.** Verbinden Sie ein laufendes Modell mit Live-Messungen aus einem Datenlog, einem MQTT-Broker, einem OPC-UA-Server oder einem Skript, halten Sie es mit dem realen System im Gleichschritt, passen Sie es neu an, wenn es abdriftet, und sagen Sie voraus. Siehe [Connecting a data source](../docs/connectingADataSource.md).
- **Mit Daten beginnen.** Importieren Sie eine CSV mit Zeitreihen, und Konjugate schlägt vor, welche Variablen welche antreiben, in welche Richtung und mit welcher Gleichung, zur Prüfung, bevor irgendetwas hinzugefügt wird. Siehe [Causal inference](../docs/causalInference.md).
- **In Worten beschreiben.** Der Modellassistent macht aus einer Bitte in Alltagssprache Änderungen am Modell, die Sie prüfen und rückgängig machen können, mit lokalen oder gehosteten Modellen. Siehe [die Anleitung zum Modellassistenten](../docs/aiAssistantGuide.md).
- **Woandershin mitnehmen.** Exportieren Sie eigenständiges C++ oder Python oder eine FMI 2.0- oder 3.0-FMU für Co-Simulation oder Model Exchange, importieren Sie FMUs beider Arten, öffnen und exportieren Sie Systeme aus FMUs als SSP 1.0 oder 2.0 oder führen Sie Projekte ohne Oberfläche von der Kommandozeile aus. Siehe [Code export](../docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="Das Einführungsvideo zu Konjugate auf YouTube ansehen" width="560"></a>
<br>
Neu hier? Sehen Sie sich die Einführung an und folgen Sie dann der <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">On-Ramp-Reihe</a> ab Folge 1.
</p>

## Konjugate installieren

Konjugate läuft auf macOS, Windows und Linux. Es ist in der öffentlichen Beta: im echten Einsatz, aber Engine, Dateischema und Oberfläche ändern sich noch zwischen Versionen. Um sich erst einmal umzusehen, **[probieren Sie es im Browser aus](https://web.konjugate.com/)**, ohne etwas zu installieren; die Browser-Ausgabe führt Modelle im Stapelbetrieb aus und lässt C++-Provider, FMUs, Add-ons und den Modellassistenten weg.

### macOS

Installieren Sie mit [Homebrew](https://brew.sh), das den Download gegen seine veröffentlichte Prüfsumme prüft und ohne Warnung öffnet:

```bash
brew install --cask zenineasa/konjugate/konjugate
```

Oder laden Sie die DMG für Apple Silicon oder Intel von der [neuesten Version](https://github.com/zenineasa/Konjugate/releases/latest) herunter.

### Windows

Installieren Sie aus dem [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj): von Microsoft signiert, ohne Warnung, und Konjugate bleibt aktuell.

Oder laden Sie das Installationsprogramm von der [neuesten Version](https://github.com/zenineasa/Konjugate/releases/latest) herunter. Zeigt SmartScreen dann „Der Computer wurde durch Windows geschützt“, klicken Sie auf **Weitere Informationen** und dann auf **Trotzdem ausführen**.

### Linux

Auf **Debian 12, Ubuntu 22.04 oder neuer** fügen Sie das apt-Repository von Konjugate hinzu und installieren und aktualisieren es dann wie jedes andere Paket:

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

Auf **jeder Distribution ab 2022** (glibc 2.35, wie in Ubuntu 22.04, Debian 12 oder Fedora 36) führen Sie das AppImage aus, ohne etwas zu installieren:

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

Oder laden Sie das AppImage für Ihren Rechner selbst von der [neuesten Version](https://github.com/zenineasa/Konjugate/releases/latest) herunter und führen Sie dann die letzten beiden Befehle aus.

## Auf Konjugate aufbauen

Konjugate ist zum Erweitern gedacht. Für jedes davon gibt es eine eigene Anleitung:

- **Add-ons** (`.kja`) öffnen eigene Fenster zu einem Projekt und seinen Ergebnissen: Visualisierungen, Dashboards, Werkzeuge. Beginnen Sie mit [Add-on development](../docs/addonDevelopment.md) und dem [Hello World add-on](../docs/helloWorldAddon.md).
- **Plug-ins** (`.kjp`) fügen Beziehungs-Provider in C++ oder Python und wiederverwendbare Komponentenvorlagen hinzu. Siehe [Plugin development](../docs/pluginDevelopment.md).
- **Veröffentlichen:** Add-ons und Plug-ins werden im eigenen Extensions Explorer von Konjugate gefunden und installiert, aus Registries, die jeder betreiben kann, ohne zentralen Marktplatz. Siehe [den Extensions Explorer](../docs/extensionsExplorer.md) und [Package registry](../docs/registry.md).
- **KI-Agenten:** Lassen Sie Ihren eigenen Agenten (Claude Code, Claude Desktop oder einen anderen MCP-Client) mit der Engine von Konjugate Modelle erstellen, simulieren und an Ihre Daten anpassen, und öffnen Sie sie dann in der App, um sie zu sehen. Einstellungen › KI-Agenten zeigt die Zeile zum Einfügen; sie startet `konjugate --cli mcp` ([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). In Claude Code richtet das Plugin [Konjugate for Claude](../plugins/claude/konjugate/README.md) das in einem Schritt ein: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Skripte und Automatisierung:** Führen Sie ein Projekt ohne Oberfläche mit `konjugate --cli` aus oder prüfen Sie es ([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), speisen Sie einen laufenden Zwilling mit Messwerten aus Ihrem eigenen Programm ([Connecting a data source](../docs/connectingADataSource.md)), oder lesen und schreiben Sie Projekte direkt ([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

Veröffentlichte Erweiterungen, die Sie heute installieren können:

| Erweiterung | Was sie tut |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Häfen, Lager sowie Straßen- und Schienenverbindungen, die Container und Lkw als Bestände und Flüsse erhalten, dazu ein Werkzeug, das die OpenStreetMap-Daten jeder Region in ein lauffähiges Netzmodell verwandelt. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Quantitative Finanzen und systemisches Risiko: Stresstests für Ansteckung zwischen Banken und kausale Übertragung von Marktdynamik. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Zeichnen Sie einen Roboter aus Körpern und Gelenken in 3D und bauen Sie ihn in die Arbeitsfläche ein, jeder Körper ein Knoten und jedes Gelenk eine Kante mit eigenen Gleichungen. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | Ein Three.js-Visualisierer für 6-DOF-Posen in Ergebnissen, mit zur Zeitleiste synchroner Wiedergabe. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Zeitreihen-, Streu- und Verteilungsdiagramme zum Erkunden und Vergleichen von Ergebnissen, mit CSV-Export. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | Das kleinstmögliche Add-on, als Ausgangspunkt für Ihr eigenes. |

## Aus dem Quellcode bauen

Sie brauchen Node.js 24.19 oder neuer, CMake 3.20 oder neuer, Git und eine C++20-Toolchain (Xcode Command Line Tools unter macOS, Visual Studio 2022 mit **Desktop development with C++** unter Windows, `build-essential` unter Debian und Ubuntu). Dann:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` baut ein Installationsprogramm für Ihre Plattform nach `out/release/`, und `npm test` führt die Unit-Tests aus. [Development setup](../docs/developmentSetup.md) behandelt jede Plattform im Detail, die Testsuiten, die Toolchain der Browser-Ausgabe und Release-Builds, und [der Dokumentationsindex](../docs/index.md) listet den Rest.

## Konjugate zitieren

Wenn Konjugate Teil Ihrer Forschung ist, zitieren Sie es bitte. [CITATION.cff](../CITATION.cff) enthält die Angaben, und GitHubs Schaltfläche **Cite this repository** macht daraus APA oder BibTeX:

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Community und Mitwirken

Fragen, Ideen und Modelle sind in der [WhatsApp-Community](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ) willkommen. Melden Sie Fehler und wünschen Sie sich Funktionen in den [GitHub-Issues](https://github.com/zenineasa/Konjugate/issues), und melden Sie eine Sicherheitslücke vertraulich, wie [SECURITY.md](../SECURITY.md) es beschreibt. Um Code beizutragen, lesen Sie [CONTRIBUTING.md](../CONTRIBUTING.md): Pull Requests bitten Sie, im Pull Request selbst eine kurze Vereinbarung zur Übertragung des Urheberrechts zu unterzeichnen.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Downloads der Konjugate-Installationsprogramme, nach Plattform aufgeteilt und Version für Version summiert" width="800">
</picture>
</p>

## Lizenz

Konjugate steht unter der [Mozilla Public License 2.0](../LICENSE). Die mitgelieferten Beispielprojekte in `examples/` und ihre Anleitungen stehen unter der [Zero-Clause BSD license](../examples/LICENSE), sodass Sie sie für jeden Zweck verwenden, ändern und weitergeben dürfen.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
