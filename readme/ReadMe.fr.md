<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/fr.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · **Français** · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>non relue</sub> Traduite par un agent, pas encore relue par une personne

# Konjugate

**Simulez des systèmes dynamiques sous forme de graphes : chaque relation est une équation que vous écrivez en LaTeX, et tout le système est résolu par un moteur C++ natif.**

Dessinez un système sous forme de composants reliés par des relations, écrivez les équations de chacune et exécutez-le. Le même modèle peut être piloté pendant qu’il s’exécute, ajusté à des données mesurées, maintenu au pas d’un système réel comme jumeau numérique, ou exporté en C++, en Python ou en FMU. Libre et open source, pour macOS, Windows, Linux et le navigateur.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=T%C3%A9l%C3%A9charger&style=for-the-badge&color=0f9d8a" alt="Télécharger la dernière version"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Essayer%20dans%20le%20navigateur-2a78d6?style=for-the-badge" alt="Essayer Konjugate dans votre navigateur"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Rejoindre la communauté Konjugate sur WhatsApp"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="Badge OpenSSF Best Practices"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="Dans la liste des outils FMI : FMI 2.0 et 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.fr.png">
	<img src="../assets/ForReadme/konjugateTour.fr.webp" alt="Une visite de Konjugate en images réelles : un réseau de points de bascule climatiques dessiné comme un graphe, l’équation d’une relation en LaTeX, son exécution tracée, une consigne modifiée en cours d’exécution, une exécution bifurquée et comparée, deux paramètres ajustés à des données mesurées, une structure proposée à partir d’un CSV, et l’export en C++, en Python ou en FMU" width="880">
</picture>
</p>

## Comment ça marche

Un système dynamique s’écrit d’ordinaire comme une seule grande fonction, $\dot{x} = f(x, u, t)$, de chaque état $x$, entrée $u$ et du temps $t$. À mesure que le système grandit, $f$ devient un enchevêtrement de termes couplés, difficile à lire, à modifier ou à étendre.

Konjugate construit plutôt $f$ à partir de petits morceaux. Chaque nœud $i$ porte quelques états $x_i$, et son taux de variation est la somme de ce qu’apportent ses relations et de ce qui se passe localement :

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

où $f_{ij}$ est l’interaction du nœud $j$ vers le nœud $i$, comme le transfert de chaleur par convection d’une batterie vers l’air qui l’entoure, et $s_i$ est une source, un puits ou un processus local, comme un chauffage électrique ou une entrée appliquée.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="Cinq nœuds reliés par des interactions orientées : une flèche du nœud j vers le nœud i porte f_ij, et chaque nœud a un terme local s_i" width="800">
</picture>
</p>

Tout terme peut dépendre du temps et être défini par morceaux, si bien qu’un chauffage qui ne fonctionne qu’aux heures de bureau s’écrit directement dans son équation :

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

qui chauffe avec la puissance $P$ de 08:00 à 18:00 le premier jour ($t$ en secondes). Comme chaque morceau est local, un modèle s’assemble à partir de composants réutilisables au lieu d’être réécrit en entier, et le même projet s’exécute sans changement dans l’application, dans le navigateur, en ligne de commande ou sous forme de code exporté.

**À quoi il sert.** Les systèmes dynamiques à paramètres localisés : équations différentielles ordinaires, raides ou non, et conditions qui valent à chaque instant, comme les lois de Kirchhoff ou une tige rigide (différentielles-algébriques, réduites jusqu’à l’indice 3), avec des valeurs fixées à partir d’autres états et des commutations localisées comme événements, des réseaux thermiques, circuits et mécanismes aux régulateurs, populations, réseaux électriques et marchés. Des méthodes explicites, adaptatives, raides (Rosenbrock), multipas (BDF) et symplectiques sont intégrées ; [Choosing a method](../docs/choosingAMethod.md) indique laquelle convient à quoi. **À quoi il ne sert pas :** les champs spatiaux (EDP, éléments finis, CFD).

## Précision et vitesse

**671 vérifications de précision sur 671 réussissent, dont 254 sur des problèmes que nous n’avons pas écrits :** 123 utilisés exactement tels que publiés (résultats de référence de la Modelica Standard Library, les FMI Reference FMUs, deux problèmes tirés d’un jeu de tests publié), 131 équations classiques de la littérature, et 417 de nos propres modèles vérifiés avec des outils indépendants.

**Vitesse à précision égale :** la résolution la plus rapide dont l’erreur est au plus 1e-6, avec les mêmes équations, tolérances et points de sortie dans chaque outil, et la méthode qui l’a obtenue. Plus bas, c’est mieux ; ★ marque la plus rapide de chaque ligne.

| Problème | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Cinétique de Robertson**<br><sub>Trois espèces chimiques avec des constantes de vitesse de 0,04 à 3·10⁷, un test raide classique</sub> | ★&nbsp;**0,63&nbsp;ms**<br><sub>Rodas4</sub> | 1,15&nbsp;ms<br><sub>Rodas5P</sub> | 1,19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Convertisseur abaisseur**<br><sub>Un convertisseur de puissance à découpage sur 156 périodes de commutation</sub> | ★&nbsp;**5,43&nbsp;ms**<br><sub>Rodas4</sub> | 46,2&nbsp;ms<br><sub>Rodas4</sub> | 6,31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>Un oscillateur de relaxation, raide</sub> | 1,80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1,41&nbsp;ms**<br><sub>Rodas5P</sub> | 4,52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Système de Lorenz**<br><sub>Chaotique, ses 10 premières secondes, avec des méthodes explicites adaptatives</sub> | ★&nbsp;**0,49&nbsp;ms**<br><sub>Tsit5</sub> | 0,56&nbsp;ms<br><sub>Tsit5</sub> | 1,77&nbsp;ms<br><sub>Tsit5</sub> |
| **Grille thermique, 1024 nœuds**<br><sub>Conduction de la chaleur sur une grille de 32 × 32 masses thermiques, raide</sub> | ★&nbsp;**12,0&nbsp;ms**<br><sub>Rodas5P</sub> | 15,2&nbsp;ms<br><sub>Rodas5P</sub> | 13,9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>Un MacBook Air (M1), Konjugate 3.1.4 face à DifferentialEquations.jl de Julia et à OpenModelica 1.28. 5 lignes du rapport : la comparaison complète, le C++ exporté de Konjugate compris, compte 11 problèmes à 8 tolérances et montre où Konjugate est le plus en retrait (le filtre passe-bas de Cauer de la Modelica Standard Library, les dérivées de ses nœuds algébriques, 31,7 ms avec Rodas5P contre 1,12 ms pour Julia). Pour le convertisseur abaisseur, chaque outil ne reçoit que les équations, et Konjugate et OpenModelica en déduisent les commutations ; si on lui donne les instants exacts de commutation, Julia met 1,7 ms. Chaque cellule est la méthode raide la plus rapide de l’outil (explicite adaptative pour le système de Lorenz) : Konjugate et Julia proposent tous deux Rodas4 et Rodas5P, OpenModelica Radau IIA et ESDIRK. Méthode contre méthode, le Rodas4 de Konjugate résout la cinétique de Robertson en 0,63 ms contre 2,22 ms pour Julia, et son Rodas5P en 0,76 ms contre 1,15 ms pour Julia.</sub>

Chaque chiffre, chaque graphique et les données brutes sont dans le [rapport de benchmarks](https://web.konjugate.com/benchmarks/) ; comment tout cela a été mesuré, et où cela s’arrête, est expliqué dans [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) La suite elle-même est dans [benchmarks/](../benchmarks/README.md).

## Articles, reconstruits

Des résultats publiés, reconstruits en graphes Konjugate à partir des équations et des constantes des articles eux-mêmes. Chacun est livré avec l’application comme exemple, s’ouvre dans votre navigateur en un clic et dispose d’un compte rendu qui le compare à l’article.

| Article | Ce que vous verrez | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 voitures sur une route circulaire : un bouchon se forme sans aucun goulet, et une voiture automatisée le résorbe | [L’exécuter](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Compte rendu](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut et Timme (2012) | Le paradoxe de Braess dans un réseau électrique : une ligne de plus, et il s’effondre | [L’exécuter](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Compte rendu](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Des éléments de bascule climatiques qui s’entraînent les uns les autres : si le Groenland bascule, l’Amazonie suit-elle ? | [L’exécuter](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Compte rendu](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | Le procédé à quatre réservoirs : tournez deux vannes et le régulateur abandonne | [L’exécuter](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Compte rendu](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| D’après Sakov et Oke (2008) | Un filtre de Kalman d’ensemble qui suit le chaotique Lorenz-96 | [L’exécuter](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Compte rendu](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | Un quart de véhicule divisé en deux parties cosimulées gagne une énergie qu’aucune de ses parties ne contient | [L’exécuter](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Compte rendu](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## Pourquoi pas un script ?

Un modèle en SciPy ou en Julia est une fonction. Un modèle Konjugate est un graphe que vous pouvez lire, modifier et interroger pendant qu’il s’exécute :

- **Il reste lisible en grandissant.** Chaque équation se trouve sur la relation qu’elle décrit, et le graphe montre ce qui agit sur quoi.
- **Il se pilote.** Modifiez des paramètres pendant l’exécution, bifurquez une exécution à tout moment et comparez les branches.
- **Il rencontre les données.** Ajustez des paramètres à des mesures, laissez l’inférence causale proposer une structure à partir d’un CSV, ou maintenez le modèle au pas d’un système en marche comme jumeau numérique.
- **Il s’exécute partout sans changement :** dans l’application, dans le navigateur, en ligne de commande et sous forme de code exporté.

Si vous voulez vraiment un script, exportez-en un : du C++ ou du Python autonome avec les propres intégrateurs du moteur. Les projets ont un [format documenté ouvertement](../docs/projectSchema.md), les FMU vont dans les deux sens, et Konjugate est sous MPL 2.0, de sorte qu’un modèle ne dépend jamais de Konjugate pour rester utilisable.

## Ce que vous pouvez en faire

- **Modéliser un système comme un graphe.** Les nœuds portent des états, les relations portent les équations entre eux, écrites en LaTeX ordinaire. Regroupez les structures répétées en sous-systèmes et en groupes de relations, et réutilisez-les.
- **L’exécuter et le piloter.** Suivez une exécution en direct, changez un paramètre en cours d’exécution, bifurquez un scénario depuis n’importe quel point et rejouez le résultat. Les modèles plus grands sont partitionnés et exécutés en parallèle.
- **Construire des jumeaux numériques.** Connectez un modèle en cours d’exécution à des mesures en direct issues d’un journal de données, d’un broker MQTT, d’un serveur OPC UA ou d’un script, maintenez-le au pas du système réel, réajustez-le quand il dérive et faites des prévisions. Voir [Connecting a data source](../docs/connectingADataSource.md).
- **Partir des données.** Importez un CSV de séries temporelles et Konjugate propose quelles variables en entraînent d’autres, dans quel sens et avec quelle équation, pour que vous les examiniez avant que rien ne soit ajouté. Voir [Causal inference](../docs/causalInference.md).
- **Le décrire avec des mots.** L’Assistant de modèle transforme une demande en langage courant en modifications du modèle que vous pouvez examiner et annuler, avec des modèles locaux ou hébergés. Voir [le guide de l’Assistant de modèle](../docs/aiAssistantGuide.md).
- **L’emmener ailleurs.** Exportez du C++ ou du Python autonome, ou une FMU FMI 2.0 ou 3.0 de Co-Simulation ou de Model Exchange, importez des FMU des deux sortes, ouvrez et exportez des systèmes de FMU en SSP 1.0 ou 2.0, ou exécutez des projets sans interface en ligne de commande. Voir [Code export](../docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="Regarder la vidéo de présentation de Konjugate sur YouTube" width="560"></a>
<br>
Nouveau venu ? Regardez la présentation, puis suivez la <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">série On-Ramp</a> à partir de l’épisode 1.
</p>

## Obtenir Konjugate

Konjugate fonctionne sous macOS, Windows et Linux. Il est en bêta publique : utilisé pour du vrai travail, mais le moteur, le schéma de fichier et l’interface changent encore d’une version à l’autre. Pour jeter d’abord un coup d’œil, **[essayez-le dans votre navigateur](https://web.konjugate.com/)** sans rien installer ; l’édition navigateur exécute les modèles par lots et laisse de côté les fournisseurs C++, les FMU, les modules complémentaires et l’Assistant de modèle.

### macOS

Installez-le avec [Homebrew](https://brew.sh), qui vérifie le téléchargement avec sa somme de contrôle publiée et l’ouvre sans avertissement :

```bash
brew install --cask zenineasa/konjugate/konjugate
```

Ou téléchargez le DMG pour Apple silicon ou Intel depuis la [dernière version](https://github.com/zenineasa/Konjugate/releases/latest).

### Windows

Installez-le depuis le [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj), signé par Microsoft, sans avertissement, et qui maintient Konjugate à jour.

Ou téléchargez le programme d’installation depuis la [dernière version](https://github.com/zenineasa/Konjugate/releases/latest). Si SmartScreen affiche alors « Windows a protégé votre ordinateur », cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**.

### Linux

Sur **Debian 12, Ubuntu 22.04 ou plus récent**, ajoutez le dépôt apt de Konjugate, puis installez-le et mettez-le à jour comme n’importe quel autre paquet :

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

Sur **toute distribution de 2022 ou plus récente** (glibc 2.35, comme Ubuntu 22.04, Debian 12 ou Fedora 36), lancez l’AppImage, sans rien installer :

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

Ou téléchargez vous-même l’AppImage pour votre machine depuis la [dernière version](https://github.com/zenineasa/Konjugate/releases/latest), puis lancez les deux dernières commandes.

## Construire sur Konjugate

Konjugate est fait pour être étendu. Chacune de ces voies a son propre guide :

- **Les modules complémentaires** (`.kja`) ouvrent leurs propres fenêtres sur un projet et ses résultats : visualiseurs, tableaux de bord, outils. Commencez par [Add-on development](../docs/addonDevelopment.md) et le [Hello World add-on](../docs/helloWorldAddon.md).
- **Les plugins** (`.kjp`) ajoutent des fournisseurs de relations écrits en C++ ou en Python et des modèles de composants réutilisables. Voir [Plugin development](../docs/pluginDevelopment.md).
- **Publication :** modules complémentaires et plugins se trouvent et s’installent depuis l’Extensions Explorer de Konjugate, à partir de registres que chacun peut héberger, sans place de marché centrale. Voir [l’Extensions Explorer](../docs/extensionsExplorer.md) et [Package registry](../docs/registry.md).
- **Agents d’IA :** laissez votre propre agent (Claude Code, Claude Desktop ou un autre client MCP) construire des modèles, les exécuter et les ajuster à vos données avec le moteur de Konjugate, puis ouvrez-les dans l’application pour les voir. Réglages › AI agents donne la ligne à coller ; elle lance `konjugate --cli mcp` ([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). Dans Claude Code, le plugin [Konjugate for Claude](../plugins/claude/konjugate/README.md) met tout cela en place en une étape : `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Scripts et automatisation :** exécutez ou validez un projet sans interface avec `konjugate --cli` ([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), alimentez un jumeau en marche avec des relevés de votre propre programme ([Connecting a data source](../docs/connectingADataSource.md)), ou lisez et écrivez directement des projets ([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

Extensions publiées que vous pouvez installer dès aujourd’hui :

| Extension | Ce qu’elle fait |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Ports, entrepôts et liaisons routières et ferroviaires qui conservent conteneurs et camions sous forme de stocks et de flux, plus un outil qui transforme les données OpenStreetMap de n’importe quelle région en un modèle de réseau exécutable. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Finance quantitative et risque systémique : tests de résistance à la contagion interbancaire et transmission causale de la dynamique des marchés. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Dessinez un robot à partir de solides et d’articulations en 3D et intégrez-le au canevas, chaque solide un nœud et chaque articulation une arête avec ses propres équations. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | Un visualiseur de poses à 6 DDL en Three.js pour les résultats, avec une lecture synchronisée sur la frise chronologique. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Graphiques de séries temporelles, de dispersion et de distribution pour explorer et comparer des résultats, avec export CSV. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | Le plus petit module complémentaire possible, comme point de départ pour écrire le vôtre. |

## Compiler depuis les sources

Il vous faut Node.js 24.19 ou plus récent, CMake 3.20 ou plus récent, Git et une chaîne de compilation C++20 (Xcode Command Line Tools sous macOS, Visual Studio 2022 avec **Desktop development with C++** sous Windows, `build-essential` sous Debian et Ubuntu). Puis :

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` construit un programme d’installation pour votre plateforme dans `out/release/`, et `npm test` lance les tests unitaires. [Development setup](../docs/developmentSetup.md) couvre chaque plateforme en détail, les suites de tests, la chaîne d’outils de l’édition navigateur et les builds de version, et [l’index de la documentation](../docs/index.md) recense le reste.

## Citer Konjugate

Si Konjugate fait partie de vos recherches, merci de le citer. [CITATION.cff](../CITATION.cff) contient les informations, et le bouton **Cite this repository** de GitHub les convertit en APA ou en BibTeX :

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Communauté et contributions

Questions, idées et modèles sont les bienvenus dans la [communauté WhatsApp](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ). Signalez les bugs et demandez des fonctionnalités dans les [issues GitHub](https://github.com/zenineasa/Konjugate/issues), et signalez une vulnérabilité de sécurité en privé comme le décrit [SECURITY.md](../SECURITY.md). Pour contribuer du code, lisez [CONTRIBUTING.md](../CONTRIBUTING.md) : les pull requests vous demandent de signer un court accord de cession de droits d’auteur dans la pull request elle-même.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Téléchargements des installateurs de Konjugate, répartis par plateforme et cumulés version après version" width="800">
</picture>
</p>

## Licence

Konjugate est distribué sous la [Mozilla Public License 2.0](../LICENSE). Les projets d’exemple fournis dans `examples/` et leurs guides sont publiés sous la [Zero-Clause BSD license](../examples/LICENSE) : vous pouvez les utiliser, les modifier et les partager à toutes fins.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
