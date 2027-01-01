<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/es.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · **Español** · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · [Português (Brasil)](ReadMe.pt-BR.md) · [简体中文](ReadMe.zh-Hans.md)

<sub>borrador</sub> Traducido por un agente, todavía sin revisar por una persona

# Konjugate

**Simule sistemas dinámicos como grafos: cada relación es una ecuación que usted escribe en LaTeX, y todo el sistema lo resuelve un motor nativo en C++.**

Dibuje un sistema como componentes conectados por relaciones, escriba las ecuaciones de cada una y ejecútelo. El mismo modelo puede guiarse mientras se ejecuta, ajustarse a datos medidos, mantenerse al paso de un sistema real como gemelo digital o exportarse como C++, Python o una FMU. Libre y de código abierto, para macOS, Windows, Linux y el navegador.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=Descargar&style=for-the-badge&color=0f9d8a" alt="Descargar la última versión"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Probar%20en%20el%20navegador-2a78d6?style=for-the-badge" alt="Probar Konjugate en su navegador"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Unirse a la comunidad de Konjugate en WhatsApp"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="Insignia de OpenSSF Best Practices"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="En la lista de herramientas de FMI: FMI 2.0 y 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.es.png">
	<img src="../assets/ForReadme/konjugateTour.es.webp" alt="Un recorrido por Konjugate en imágenes reales: una red de puntos de inflexión climáticos dibujada como grafo, la ecuación de una relación en LaTeX, su ejecución en un gráfico, una consigna cambiada a mitad de la ejecución, una ejecución bifurcada y comparada, dos parámetros ajustados a datos medidos, una estructura propuesta a partir de un CSV y la exportación a C++, Python o una FMU" width="880">
</picture>
</p>

## Cómo funciona

Un sistema dinámico suele escribirse como una única función grande, $\dot{x} = f(x, u, t)$, de cada estado $x$, entrada $u$ y del tiempo $t$. A medida que el sistema crece, $f$ se convierte en una maraña de términos acoplados difícil de leer, cambiar o ampliar.

Konjugate construye $f$ a partir de piezas pequeñas. Cada nodo $i$ contiene algunos estados $x_i$, y su tasa de cambio es la suma de lo que aportan sus relaciones más lo que ocurre localmente:

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

donde $f_{ij}$ es la interacción del nodo $j$ sobre el nodo $i$, como la transferencia de calor por convección de una batería al aire que la rodea, y $s_i$ es una fuente, un sumidero o un proceso local, como un calentamiento eléctrico o una entrada aplicada.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="Cinco nodos unidos por interacciones dirigidas: una flecha del nodo j al nodo i lleva f_ij, y cada nodo tiene un término local s_i" width="800">
</picture>
</p>

Cualquier término puede depender del tiempo y definirse por tramos, de modo que un calefactor que solo funciona en horario laboral se escribe directamente en su ecuación:

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

que calienta con potencia $P$ de 08:00 a 18:00 el primer día ($t$ en segundos). Como cada pieza es local, un modelo se monta con componentes reutilizables en lugar de reescribirse entero, y el mismo proyecto se ejecuta sin cambios en la aplicación, en el navegador, desde la línea de comandos o como código exportado.

**Para qué sirve.** Sistemas dinámicos de parámetros concentrados: ecuaciones diferenciales ordinarias, rígidas o no, y condiciones que se cumplen en todo instante, como las leyes de Kirchhoff o una barra rígida (diferenciales-algebraicas, reducidas hasta índice 3), con valores fijados a partir de otros estados y conmutaciones localizadas como eventos, desde redes térmicas, circuitos y mecanismos hasta controladores, poblaciones, redes eléctricas y mercados. Incluye métodos explícitos, adaptativos, rígidos (Rosenbrock), multipaso (BDF) y simplécticos; [Choosing a method](../docs/choosingAMethod.md) explica cuál conviene para qué. **Para qué no sirve:** campos espaciales (EDP, elementos finitos, CFD).

## Precisión y velocidad

**Se superan 671 de 671 comprobaciones de precisión, 254 de ellas en problemas que no escribimos nosotros:** 123 usados exactamente como se publicaron (resultados de referencia de la Modelica Standard Library, las FMI Reference FMUs, dos problemas de un conjunto de pruebas publicado), 131 ecuaciones clásicas de la literatura y 417 modelos propios contrastados con herramientas independientes.

**Velocidad a igual precisión:** la resolución más rápida cuyo error es como máximo 1e-6, con las mismas ecuaciones, tolerancias y muestras de salida en cada herramienta, y con el método que lo logró. Menos es mejor; ★ marca el más rápido de cada fila.

| Problema | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Cinética de Robertson**<br><sub>Tres especies químicas con constantes de velocidad de 0,04 a 3·10⁷, una prueba rígida clásica</sub> | ★&nbsp;**0,63&nbsp;ms**<br><sub>Rodas4</sub> | 1,15&nbsp;ms<br><sub>Rodas5P</sub> | 1,19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Convertidor reductor**<br><sub>Un convertidor de potencia conmutado a lo largo de 156 periodos de conmutación</sub> | ★&nbsp;**5,43&nbsp;ms**<br><sub>Rodas4</sub> | 46,2&nbsp;ms<br><sub>Rodas4</sub> | 6,31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>Un oscilador de relajación, rígido</sub> | 1,80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1,41&nbsp;ms**<br><sub>Rodas5P</sub> | 4,52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Sistema de Lorenz**<br><sub>Caótico, sus primeros 10 s, con métodos explícitos adaptativos</sub> | ★&nbsp;**0,49&nbsp;ms**<br><sub>Tsit5</sub> | 0,56&nbsp;ms<br><sub>Tsit5</sub> | 1,77&nbsp;ms<br><sub>Tsit5</sub> |
| **Malla térmica, 1024 nodos**<br><sub>Conducción de calor en una malla de 32 × 32 masas térmicas, rígida</sub> | ★&nbsp;**12,0&nbsp;ms**<br><sub>Rodas5P</sub> | 15,2&nbsp;ms<br><sub>Rodas5P</sub> | 13,9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>Un MacBook Air (M1), Konjugate 3.1.4 frente a DifferentialEquations.jl de Julia y OpenModelica 1.28. 5 filas del informe: la comparación completa, que incluye el C++ exportado de Konjugate, abarca 11 problemas con 8 tolerancias y muestra dónde Konjugate queda más atrás (el filtro paso bajo de Cauer de la Modelica Standard Library con las derivadas de sus nodos algebraicas, 31,7 ms con Rodas5P frente a 1,12 ms de Julia). En el convertidor reductor cada herramienta recibe solo las ecuaciones, y Konjugate y OpenModelica encuentran las conmutaciones a partir de ellas; si se le dan los instantes exactos de conmutación, Julia tarda 1,7 ms. Cada celda es el método rígido más rápido de esa herramienta (explícito adaptativo para el sistema de Lorenz): Konjugate y Julia ofrecen Rodas4 y Rodas5P, OpenModelica Radau IIA y ESDIRK. Método a método, el Rodas4 de Konjugate resuelve la cinética de Robertson en 0,63 ms frente a 2,22 ms de Julia, y su Rodas5P en 0,76 ms frente a 1,15 ms de Julia.</sub>

Cada número, gráfico y los datos en bruto están en el [informe de benchmarks](https://web.konjugate.com/benchmarks/); cómo se midió, y dónde deja de valer, está en [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) El conjunto de pruebas en sí está en [benchmarks/](../benchmarks/README.md).

## Artículos, reconstruidos

Resultados publicados, reconstruidos como grafos de Konjugate a partir de las propias ecuaciones y constantes de los artículos. Cada uno viene con la aplicación como ejemplo, se abre en su navegador con un clic y tiene un texto que lo compara con el artículo.

| Artículo | Qué verá | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 coches en una carretera circular: se forma un atasco sin ningún cuello de botella, y un coche automatizado lo disuelve | [Ejecutar](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Artículo](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut y Timme (2012) | La paradoja de Braess en una red eléctrica: una línea más, y se desmorona | [Ejecutar](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Artículo](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Elementos de inflexión climáticos que tiran unos de otros: si Groenlandia cae, ¿le sigue la Amazonía? | [Ejecutar](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Artículo](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | El proceso de cuatro tanques: gire dos válvulas y el controlador se rinde | [Ejecutar](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Artículo](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Según Sakov y Oke (2008) | Un filtro de Kalman por conjuntos que sigue el ritmo del caótico Lorenz-96 | [Ejecutar](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Artículo](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | Un cuarto de vehículo dividido en dos partes cosimuladas gana energía que ninguna de sus partes contiene | [Ejecutar](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Artículo](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## ¿Por qué no un script?

Un modelo en SciPy o Julia es una función. Un modelo de Konjugate es un grafo que usted puede leer, cambiar y cuestionar mientras se ejecuta:

- **Sigue siendo legible a medida que crece.** Cada ecuación está en la relación que describe, y el grafo muestra qué afecta a qué.
- **Se puede guiar.** Cambie parámetros mientras se ejecuta, bifurque una ejecución en cualquier momento y compare las ramas.
- **Se encuentra con los datos.** Ajuste parámetros a mediciones, deje que la inferencia causal proponga una estructura a partir de un CSV o mantenga el modelo al paso de un sistema en vivo como gemelo digital.
- **Se ejecuta en todas partes sin cambios:** en la aplicación, en el navegador, desde la línea de comandos y como código exportado.

Cuando sí quiera un script, exporte uno: C++ o Python independiente con los propios integradores del motor. Los proyectos tienen un [formato documentado abiertamente](../docs/projectSchema.md), las FMU van en ambos sentidos y Konjugate es MPL 2.0, así que un modelo nunca depende de Konjugate para seguir siendo utilizable.

## Qué puede hacer con él

- **Modelar un sistema como un grafo.** Los nodos contienen estados y las relaciones llevan las ecuaciones entre ellos, escritas en LaTeX corriente. Agrupe la estructura repetida en subsistemas y grupos de relaciones, y reutilícela.
- **Ejecutarlo y guiarlo.** Observe una ejecución mientras ocurre, cambie un parámetro a mitad de la ejecución, bifurque un escenario desde cualquier punto y reproduzca el resultado. Los modelos más grandes se particionan y se ejecutan en paralelo.
- **Construir gemelos digitales.** Conecte un modelo en ejecución a mediciones en vivo de un registro de datos, un broker MQTT, un servidor OPC UA o un script, manténgalo al paso del sistema real, reajústelo cuando se desvíe y haga previsiones. Consulte [Connecting a data source](../docs/connectingADataSource.md).
- **Empezar por los datos.** Importe un CSV de series temporales y Konjugate propone qué variables impulsan a cuáles, en qué dirección y con qué ecuación, para que usted lo revise antes de añadir nada. Consulte [Causal inference](../docs/causalInference.md).
- **Describirlo con palabras.** El Asistente de modelos convierte una petición en lenguaje corriente en cambios del modelo que usted puede revisar y deshacer, con modelos locales o alojados. Consulte [la guía del Asistente de modelos](../docs/aiAssistantGuide.md).
- **Llevarlo a otra parte.** Exporte C++ o Python independiente, o una FMU FMI 2.0 o 3.0 de Co-Simulation o Model Exchange, importe FMU de ambos tipos, abra y exporte sistemas de FMU como SSP 1.0 o 2.0, o ejecute proyectos sin interfaz desde la línea de comandos. Consulte [Code export](../docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="Ver el vídeo de introducción a Konjugate en YouTube" width="560"></a>
<br>
¿Es nuevo aquí? Vea la introducción y luego siga la <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">serie On-Ramp</a> desde el episodio 1.
</p>

## Obtener Konjugate

Konjugate funciona en macOS, Windows y Linux. Está en beta pública: se usa para trabajo real, pero el motor, el esquema de archivos y la interfaz aún cambian entre versiones. Para echar un vistazo primero, **[pruébelo en su navegador](https://web.konjugate.com/)** sin instalar nada; la edición para navegador ejecuta los modelos por lotes y no incluye proveedores en C++, FMU, complementos ni el Asistente de modelos.

### macOS

Instálelo con [Homebrew](https://brew.sh), que comprueba la descarga con su suma de verificación publicada y la abre sin aviso:

```bash
brew install --cask zenineasa/konjugate/konjugate
```

O descargue el DMG para Apple silicon o Intel desde la [última versión](https://github.com/zenineasa/Konjugate/releases/latest).

### Windows

Instálelo desde [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj), firmado por Microsoft, sin avisos y manteniendo Konjugate al día.

O descargue el instalador desde la [última versión](https://github.com/zenineasa/Konjugate/releases/latest). Si SmartScreen muestra entonces "Windows protegió su PC", haga clic en **Más información** y luego en **Ejecutar de todas formas**.

### Linux

En **Debian 12, Ubuntu 22.04 o posterior**, añada el repositorio apt de Konjugate y luego instálelo y actualícelo como cualquier otro paquete:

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

En **cualquier distribución de 2022 o posterior** (glibc 2.35, como en Ubuntu 22.04, Debian 12 o Fedora 36), ejecute el AppImage, sin nada que instalar:

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

O descargue usted mismo el AppImage para su equipo desde la [última versión](https://github.com/zenineasa/Konjugate/releases/latest) y luego ejecute las dos últimas órdenes.

## Construir sobre Konjugate

Konjugate está pensado para ampliarse. Cada una de estas vías tiene su propia guía:

- **Complementos** (`.kja`) abren sus propias ventanas sobre un proyecto y sus resultados: visualizadores, paneles, herramientas. Empiece por [Add-on development](../docs/addonDevelopment.md) y el [Hello World add-on](../docs/helloWorldAddon.md).
- **Plugins** (`.kjp`) añaden proveedores de relaciones escritos en C++ o Python y plantillas de componentes reutilizables. Consulte [Plugin development](../docs/pluginDevelopment.md).
- **Publicación:** los complementos y plugins se encuentran e instalan desde el propio Extensions Explorer de Konjugate, a partir de registros que cualquiera puede alojar, sin un mercado central. Consulte [el Extensions Explorer](../docs/extensionsExplorer.md) y [Package registry](../docs/registry.md).
- **Agentes de IA:** deje que su propio agente (Claude Code, Claude Desktop u otro cliente MCP) cree modelos, los ejecute y los ajuste a sus datos con el motor de Konjugate, y luego ábralos en la aplicación para verlos. Configuración › AI agents muestra la línea que hay que pegar; inicia `konjugate --cli mcp` ([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). En Claude Code, el plugin [Konjugate for Claude](../plugins/claude/konjugate/README.md) lo configura en un solo paso: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Scripts y automatización:** ejecute o valide un proyecto sin interfaz con `konjugate --cli` ([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), alimente un gemelo en ejecución con lecturas de su propio programa ([Connecting a data source](../docs/connectingADataSource.md)) o lea y escriba proyectos directamente ([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

Extensiones publicadas que puede instalar hoy:

| Extensión | Qué hace |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Puertos, almacenes y vías de carretera y ferrocarril que conservan contenedores y camiones como existencias y flujos, más una herramienta que convierte los datos de OpenStreetMap de cualquier región en un modelo de red ejecutable. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Finanzas cuantitativas y riesgo sistémico: pruebas de estrés de contagio interbancario y transmisión causal de la dinámica de mercado. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Dibuje un robot con sólidos y articulaciones en 3D y llévelo al lienzo, cada sólido un nodo y cada articulación una arista con sus propias ecuaciones. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | Un visualizador de poses de 6 GDL con Three.js para los resultados, con reproducción sincronizada con la línea de tiempo. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Gráficos de series temporales, de dispersión y de distribución para explorar y comparar resultados, con exportación a CSV. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | El complemento más pequeño posible, como punto de partida para escribir el suyo. |

## Compilar desde el código fuente

Necesita Node.js 24.19 o posterior, CMake 3.20 o posterior, Git y una cadena de herramientas de C++20 (Xcode Command Line Tools en macOS, Visual Studio 2022 con **Desktop development with C++** en Windows, `build-essential` en Debian y Ubuntu). Después:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` genera un instalador para su plataforma en `out/release/`, y `npm test` ejecuta las pruebas unitarias. [Development setup](../docs/developmentSetup.md) cubre cada plataforma en detalle, los conjuntos de pruebas, la cadena de herramientas de la edición para navegador y las compilaciones de versión, y [el índice de la documentación](../docs/index.md) enumera el resto.

## Citar Konjugate

Si Konjugate forma parte de su investigación, cítelo, por favor. [CITATION.cff](../CITATION.cff) contiene los datos, y el botón **Cite this repository** de GitHub los convierte en APA o BibTeX:

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Comunidad y contribuciones

Las preguntas, ideas y modelos son bienvenidos en la [comunidad de WhatsApp](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ). Informe de errores y pida funciones en las [issues de GitHub](https://github.com/zenineasa/Konjugate/issues), y comunique una vulnerabilidad de seguridad en privado como describe [SECURITY.md](../SECURITY.md). Para contribuir con código, lea [CONTRIBUTING.md](../CONTRIBUTING.md): las pull requests le piden firmar un breve acuerdo de cesión de derechos de autor en la propia pull request.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Descargas de los instaladores de Konjugate, divididas por plataforma y sumadas versión a versión" width="800">
</picture>
</p>

## Licencia

Konjugate se distribuye bajo la [Mozilla Public License 2.0](../LICENSE). Los proyectos de ejemplo incluidos en `examples/` y sus guías se publican bajo la [Zero-Clause BSD license](../examples/LICENSE), así que puede usarlos, cambiarlos y compartirlos con cualquier fin.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
