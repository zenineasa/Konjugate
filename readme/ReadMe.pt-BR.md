<!-- Copyright © 2026-2027 Zenin Easa Panthakkalakath -->
<!-- Made by scripts/readmeTranslations.mjs from readme/translations/pt-BR.md: change that, not this. -->

[English](../ReadMe.md) · [Deutsch](ReadMe.de.md) · [Español](ReadMe.es.md) · [Français](ReadMe.fr.md) · [Italiano](ReadMe.it.md) · [日本語](ReadMe.ja.md) · [한국어](ReadMe.ko.md) · **Português (Brasil)** · [简体中文](ReadMe.zh-Hans.md)

<sub>não revisado</sub> Traduzido por um agente, ainda não revisado por uma pessoa

# Konjugate

**Simule sistemas dinâmicos como grafos: cada relação é uma equação que você escreve em LaTeX, e o sistema inteiro é resolvido por um motor nativo em C++.**

Desenhe um sistema como componentes ligados por relações, escreva as equações de cada uma e execute. O mesmo modelo pode ser conduzido enquanto roda, ajustado a dados medidos, mantido em sintonia com um sistema real como gêmeo digital ou exportado como C++, Python ou FMU. Livre e de código aberto, para macOS, Windows, Linux e o navegador.

<p align="center">
<a href="https://github.com/zenineasa/Konjugate/releases/latest"><img src="https://img.shields.io/github/v/release/zenineasa/Konjugate?label=Baixar&style=for-the-badge&color=0f9d8a" alt="Baixar a versão mais recente"></a>
<a href="https://web.konjugate.com/"><img src="https://img.shields.io/badge/Experimentar%20no%20navegador-2a78d6?style=for-the-badge" alt="Experimentar o Konjugate no seu navegador"></a>
<a href="https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ"><img src="https://img.shields.io/badge/WhatsApp-25D366?logo=whatsapp&logoColor=white&style=for-the-badge" alt="Entrar na comunidade do Konjugate no WhatsApp"></a>
</p>

<p align="center">
<a href="https://www.bestpractices.dev/projects/18341"><img src="https://www.bestpractices.dev/projects/18341/badge" alt="Selo OpenSSF Best Practices"></a>
<a href="https://fmi-standard.org/tools/#:~:text=Konjugate"><img src="https://img.shields.io/badge/FMI-2.0%20%7C%203.0-0b5394" alt="Na lista de ferramentas do FMI: FMI 2.0 e 3.0"></a>
</p>

<p align="center">
<picture>
	<source media="(prefers-reduced-motion: reduce)" srcset="../assets/ForReadme/konjugateTour.pt-BR.png">
	<img src="../assets/ForReadme/konjugateTour.pt-BR.webp" alt="Um tour pelo Konjugate em imagens reais: uma rede de pontos de virada climáticos desenhada como grafo, a equação de uma relação em LaTeX, sua execução em gráfico, um setpoint alterado no meio da execução, uma execução ramificada e comparada, dois parâmetros ajustados a dados medidos, uma estrutura proposta a partir de um CSV e a exportação para C++, Python ou FMU" width="880">
</picture>
</p>

## Como funciona

Um sistema dinâmico costuma ser escrito como uma única função grande, $\dot{x} = f(x, u, t)$, de cada estado $x$, entrada $u$ e do tempo $t$. À medida que o sistema cresce, $f$ vira um emaranhado de termos acoplados, difícil de ler, alterar ou estender.

O Konjugate, em vez disso, constrói $f$ a partir de peças pequenas. Cada nó $i$ guarda alguns estados $x_i$, e sua taxa de variação é a soma do que suas relações trazem mais o que acontece localmente:

```math
\dot{x}_i = \sum_j f_{ij}(x_i, x_j, t) + s_i(x_i, u, t)
```

em que $f_{ij}$ é a interação do nó $j$ para o nó $i$, como a transferência de calor por convecção de uma bateria para o ar ao seu redor, e $s_i$ é uma fonte, um sumidouro ou um processo local, como um aquecimento elétrico ou uma entrada aplicada.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/graphRepresentation-dark.svg">
	<img src="../assets/ForReadme/graphRepresentation-light.svg" alt="Cinco nós ligados por interações direcionadas: uma seta do nó j para o nó i carrega f_ij, e cada nó tem um termo local s_i" width="800">
</picture>
</p>

Qualquer termo pode depender do tempo e ser definido por partes, de modo que um aquecedor que só funciona em horário comercial é escrito diretamente em sua equação:

```math
s_i = \begin{cases} P & 28800 \le t < 64800 \\ 0 & \text{otherwise} \end{cases}
```

que aquece com potência $P$ das 08:00 às 18:00 do primeiro dia ($t$ em segundos). Como cada peça é local, um modelo é montado a partir de componentes reutilizáveis em vez de ser reescrito por inteiro, e o mesmo projeto roda sem alterações no aplicativo, no navegador, na linha de comando ou como código exportado.

**Para que serve.** Sistemas dinâmicos de parâmetros concentrados: equações diferenciais ordinárias, rígidas ou não, e condições que valem a cada instante, como as leis de Kirchhoff ou uma barra rígida (diferenciais-algébricas, reduzidas até o índice 3), com valores definidos a partir de outros estados e chaveamentos localizados como eventos, de redes térmicas, circuitos e mecanismos a controladores, populações, redes elétricas e mercados. Métodos explícitos, adaptativos, rígidos (Rosenbrock), de passo múltiplo (BDF) e simpléticos vêm incluídos; [Choosing a method](../docs/choosingAMethod.md) diz qual serve para quê. **Para que não serve:** campos espaciais (EDPs, elementos finitos, CFD).

## Precisão e velocidade

**671 de 671 verificações de precisão passam, 254 delas em problemas que não escrevemos:** 123 usados exatamente como publicados (resultados de referência da Modelica Standard Library, as FMI Reference FMUs, dois problemas de um conjunto de testes publicado), 131 equações clássicas da literatura e 417 modelos nossos verificados com ferramentas independentes.

**Velocidade com a mesma precisão:** a solução mais rápida cujo erro é no máximo 1e-6, com as mesmas equações, tolerâncias e amostras de saída em cada ferramenta, e o método que a alcançou. Menor é melhor; ★ marca a mais rápida de cada linha.

| Problema | Konjugate | Julia | OpenModelica |
| :--- | :---: | :---: | :---: |
| **Cinética de Robertson**<br><sub>Três espécies químicas com constantes de velocidade de 0,04 a 3·10⁷, um teste rígido clássico</sub> | ★&nbsp;**0,63&nbsp;ms**<br><sub>Rodas4</sub> | 1,15&nbsp;ms<br><sub>Rodas5P</sub> | 1,19&nbsp;ms<br><sub>Radau IIA</sub> |
| **Conversor buck**<br><sub>Um conversor de potência chaveado ao longo de 156 períodos de chaveamento</sub> | ★&nbsp;**5,43&nbsp;ms**<br><sub>Rodas4</sub> | 46,2&nbsp;ms<br><sub>Rodas4</sub> | 6,31&nbsp;ms<br><sub>ESDIRK</sub> |
| **Van der Pol, μ = 1000**<br><sub>Um oscilador de relaxação, rígido</sub> | 1,80&nbsp;ms<br><sub>Rodas5P</sub> | ★&nbsp;**1,41&nbsp;ms**<br><sub>Rodas5P</sub> | 4,52&nbsp;ms<br><sub>Radau IIA</sub> |
| **Sistema de Lorenz**<br><sub>Caótico, seus primeiros 10 s, com métodos explícitos adaptativos</sub> | ★&nbsp;**0,49&nbsp;ms**<br><sub>Tsit5</sub> | 0,56&nbsp;ms<br><sub>Tsit5</sub> | 1,77&nbsp;ms<br><sub>Tsit5</sub> |
| **Malha térmica, 1024 nós**<br><sub>Condução de calor em uma malha de 32 × 32 massas térmicas, rígida</sub> | ★&nbsp;**12,0&nbsp;ms**<br><sub>Rodas5P</sub> | 15,2&nbsp;ms<br><sub>Rodas5P</sub> | 13,9&nbsp;ms<br><sub>ESDIRK</sub> |

<sub>Um MacBook Air (M1), Konjugate 3.1.4 contra o DifferentialEquations.jl de Julia e o OpenModelica 1.28. 5 linhas do relatório: a comparação completa, incluindo o C++ exportado pelo Konjugate, tem 11 problemas em 8 tolerâncias e mostra onde o Konjugate fica mais para trás (o filtro passa-baixa de Cauer da Modelica Standard Library com as derivadas de seus nós algébricas, 31,7 ms com Rodas5P contra 1,12 ms de Julia). No conversor buck, cada ferramenta recebe só as equações, e o Konjugate e o OpenModelica encontram os chaveamentos a partir delas; informada dos instantes exatos de chaveamento, Julia leva 1,7 ms. Cada célula é o método rígido mais rápido daquela ferramenta (explícito adaptativo no sistema de Lorenz): Konjugate e Julia oferecem Rodas4 e Rodas5P, o OpenModelica Radau IIA e ESDIRK. Método a método, o Rodas4 do Konjugate resolve a cinética de Robertson em 0,63 ms contra 2,22 ms de Julia, e seu Rodas5P em 0,76 ms contra 1,15 ms de Julia.</sub>

Cada número, gráfico e os dados brutos estão no [relatório de benchmarks](https://web.konjugate.com/benchmarks/); como foi medido, e onde isso para, está em [How far can you trust Konjugate's answers?](https://www.konjugate.com/2026/11/how-far-can-you-trust-konjugates_01629947874.html) O conjunto de testes em si está em [benchmarks/](../benchmarks/README.md).

## Artigos, reconstruídos

Resultados publicados, reconstruídos como grafos do Konjugate a partir das próprias equações e constantes dos artigos. Cada um vem com o aplicativo como exemplo, abre no seu navegador com um clique e tem um texto que o compara com o artigo.

| Artigo | O que você vai ver | |
| --- | --- | --- |
| Sugiyama et al. (2008) | 22 carros numa pista circular: um congestionamento se forma sem nenhum gargalo, e um carro automatizado o desfaz | [Executar](https://web.konjugate.com/open?example=papers/phantomTrafficJam) · [Texto](https://www.konjugate.com/2026/12/why-do-traffic-jams-appear-out-of.html) |
| Witthaut e Timme (2012) | O paradoxo de Braess numa rede elétrica: uma linha a mais, e ela desmorona | [Executar](https://web.konjugate.com/open?example=papers/braessPowerGrid) · [Texto](https://www.konjugate.com/2026/12/i-added-power-line-and-grid-fell-apart.html) |
| Wunderling et al. (2021) | Elementos de virada climáticos puxando uns aos outros: se a Groenlândia virar, a Amazônia vai atrás? | [Executar](https://web.konjugate.com/open?example=papers/climateTippingCascade) · [Texto](https://www.konjugate.com/2026/12/if-greenland-tips-does-amazon-follow.html) |
| Johansson (2000) | O processo de quatro tanques: gire duas válvulas e o controlador desiste | [Executar](https://web.konjugate.com/open?example=papers/quadrupleTank) · [Texto](https://www.konjugate.com/2026/12/i-turned-two-valves-and-my-controller.html) |
| Segundo Sakov e Oke (2008) | Um filtro de Kalman por conjunto acompanhando o caótico Lorenz-96 | [Executar](https://web.konjugate.com/open?example=papers/lorenz96Ring) · [Texto](https://www.konjugate.com/2026/12/how-does-forecast-keep-up-with-chaos.html) |
| Sadjina et al. (2017) | Um quarto de carro dividido em duas partes cossimuladas ganha energia que nenhuma de suas partes contém | [Executar](https://web.konjugate.com/open?example=papers/quarterCarCoSimulation) · [Texto](https://www.konjugate.com/2026/12/energy-conservation-in-co-simulation-i.html) |

## Por que não um script?

Um modelo em SciPy ou Julia é uma função. Um modelo do Konjugate é um grafo que você pode ler, alterar e questionar enquanto ele roda:

- **Continua legível à medida que cresce.** Cada equação fica na relação que descreve, e o grafo mostra o que afeta o quê.
- **Pode ser conduzido.** Altere parâmetros durante a execução, ramifique uma execução em qualquer momento e compare os ramos.
- **Encontra os dados.** Ajuste parâmetros a medições, deixe a inferência causal propor uma estrutura a partir de um CSV ou mantenha o modelo em sintonia com um sistema ativo como gêmeo digital.
- **Roda em todo lugar sem alterações:** no aplicativo, no navegador, na linha de comando e como código exportado.

Quando você quiser mesmo um script, exporte um: C++ ou Python independente com os próprios integradores do motor. Os projetos têm um [formato documentado abertamente](../docs/projectSchema.md), as FMUs vão nos dois sentidos e o Konjugate é MPL 2.0, então um modelo nunca depende do Konjugate para continuar utilizável.

## O que você pode fazer com ele

- **Modelar um sistema como grafo.** Nós guardam estados, relações carregam as equações entre eles, escritas em LaTeX comum. Agrupe estruturas repetidas em subsistemas e grupos de relações, e reutilize-as.
- **Executar e conduzir.** Acompanhe uma execução enquanto acontece, altere um parâmetro no meio da execução, ramifique um cenário a partir de qualquer ponto e reproduza o resultado. Modelos maiores são particionados e executados em paralelo.
- **Construir gêmeos digitais.** Conecte um modelo em execução a medições ao vivo de um registro de dados, um broker MQTT, um servidor OPC UA ou um script, mantenha-o em sintonia com o sistema real, reajuste-o quando ele se desviar e faça previsões. Veja [Connecting a data source](../docs/connectingADataSource.md).
- **Começar pelos dados.** Importe um CSV de séries temporais e o Konjugate propõe quais variáveis impulsionam quais, em que direção e com que equação, para você revisar antes de qualquer coisa ser adicionada. Veja [Causal inference](../docs/causalInference.md).
- **Descrever em palavras.** O Assistente de modelos transforma um pedido em linguagem comum em alterações do modelo que você pode revisar e desfazer, com modelos locais ou hospedados. Veja [o guia do Assistente de modelos](../docs/aiAssistantGuide.md).
- **Levar para outro lugar.** Exporte C++ ou Python independente, ou uma FMU FMI 2.0 ou 3.0 de Co-Simulation ou Model Exchange, importe FMUs dos dois tipos, abra e exporte sistemas de FMUs como SSP 1.0 ou 2.0, ou execute projetos sem interface pela linha de comando. Veja [Code export](../docs/codeExport.md).

<p align="center">
<a href="https://www.youtube.com/watch?v=jiL0kP0VQvQ"><img src="../assets/ForReadme/youtubeVideoThumbnail.png" alt="Assistir ao vídeo de introdução do Konjugate no YouTube" width="560"></a>
<br>
Primeira vez aqui? Assista à introdução e depois acompanhe a <a href="https://www.youtube.com/watch?v=eDHksSqKhFs&list=PLRaxEsOU31bE">série On-Ramp</a> a partir do episódio 1.
</p>

## Obter o Konjugate

O Konjugate roda em macOS, Windows e Linux. Está em beta público: usado em trabalho real, mas o motor, o esquema de arquivos e a interface ainda mudam entre versões. Para dar uma olhada antes, **[experimente no seu navegador](https://web.konjugate.com/)** sem instalar nada; a edição para navegador executa modelos em lote e deixa de fora os provedores em C++, as FMUs, os complementos e o Assistente de modelos.

### macOS

Instale com o [Homebrew](https://brew.sh), que confere o download com o checksum publicado e abre sem aviso:

```bash
brew install --cask zenineasa/konjugate/konjugate
```

Ou baixe o DMG para Apple silicon ou Intel da [versão mais recente](https://github.com/zenineasa/Konjugate/releases/latest).

### Windows

Instale pela [Microsoft Store](https://apps.microsoft.com/detail/9p5c9s7dsrpj), assinada pela Microsoft, sem avisos e mantendo o Konjugate atualizado.

Ou baixe o instalador da [versão mais recente](https://github.com/zenineasa/Konjugate/releases/latest). Se o SmartScreen mostrar "O Windows protegeu o computador", clique em **Mais informações** e depois em **Executar assim mesmo**.

### Linux

No **Debian 12, Ubuntu 22.04 ou mais recentes**, adicione o repositório apt do Konjugate e depois instale e atualize como qualquer outro pacote:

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

Em **qualquer distribuição de 2022 ou mais recente** (glibc 2.35, como no Ubuntu 22.04, Debian 12 ou Fedora 36), execute o AppImage, sem nada para instalar:

```bash
release=https://api.github.com/repos/zenineasa/Konjugate/releases/latest

# Download the AppImage for this machine (x86_64 or aarch64)
url=$(wget -qO- $release | grep -o "https://[^\"]*-$(uname -m)\.AppImage\"" | tr -d '"')
wget "$url"

# Make it executable and run it
chmod +x Konjugate-*.AppImage
./Konjugate-*.AppImage
```

Ou baixe você mesmo o AppImage para a sua máquina da [versão mais recente](https://github.com/zenineasa/Konjugate/releases/latest) e depois execute os dois últimos comandos.

## Construir sobre o Konjugate

O Konjugate foi feito para ser estendido. Cada um destes caminhos tem seu próprio guia:

- **Complementos** (`.kja`) abrem suas próprias janelas sobre um projeto e seus resultados: visualizadores, painéis, ferramentas. Comece por [Add-on development](../docs/addonDevelopment.md) e pelo [Hello World add-on](../docs/helloWorldAddon.md).
- **Plugins** (`.kjp`) adicionam provedores de relações escritos em C++ ou Python e modelos de componentes reutilizáveis. Veja [Plugin development](../docs/pluginDevelopment.md).
- **Publicação:** complementos e plugins são encontrados e instalados pelo próprio Extensions Explorer do Konjugate, a partir de registros que qualquer pessoa pode hospedar, sem um marketplace central. Veja [o Extensions Explorer](../docs/extensionsExplorer.md) e [Package registry](../docs/registry.md).
- **Agentes de IA:** deixe seu próprio agente (Claude Code, Claude Desktop ou outro cliente MCP) criar modelos, executá-los e ajustá-los aos seus dados com o motor do Konjugate, e depois abra-os no app para vê-los. Configurações › AI agents mostra a linha a colar; ela inicia `konjugate --cli mcp` ([Command-line use](../docs/engineCli.md#konjugates-mcp-server), [Konjugate as a tool for AI agents](../docs/proposals/mcpServer.md)). No Claude Code, o plugin [Konjugate for Claude](../plugins/claude/konjugate/README.md) configura isso em um passo: `/plugin install konjugate --marketplace zenineasa/Konjugate`.
- **Scripts e automação:** execute ou valide um projeto sem interface com `konjugate --cli` ([Command-line use](../docs/engineCli.md#getting-a-portable-result-konjugate---cli)), alimente um gêmeo em execução com leituras do seu próprio programa ([Connecting a data source](../docs/connectingADataSource.md)) ou leia e escreva projetos diretamente ([Project schema](../docs/projectSchema.md), [KJT format](../docs/kjtFormat.md)).

Extensões publicadas que você pode instalar hoje:

| Extensão | O que faz |
| --- | --- |
| [Logistics Toolbox](https://github.com/zenineasa/Konjugate-Logistics) | Portos, armazéns e rotas rodoviárias e ferroviárias que conservam contêineres e caminhões como estoques e fluxos, além de uma ferramenta que transforma os dados do OpenStreetMap de qualquer região num modelo de rede executável. |
| [Fintech Toolbox](https://github.com/zenineasa/Konjugate-Fintech) | Finanças quantitativas e risco sistêmico: testes de estresse de contágio interbancário e transmissão causal da dinâmica de mercado. |
| [Robotics Toolbox](https://github.com/zenineasa/konjugate-robotics) | Desenhe um robô a partir de sólidos e juntas em 3D e leve-o para a tela, cada sólido um nó e cada junta uma aresta com suas próprias equações. |
| [Pose Visualizer](https://github.com/zenineasa/Konjugate-PoseVisualizer) | Um visualizador de poses 6-DOF em Three.js para resultados, com reprodução sincronizada à linha do tempo. |
| [Results Analysis](https://github.com/zenineasa/Konjugate-ResultPlotViewer) | Gráficos de séries temporais, de dispersão e de distribuição para explorar e comparar resultados, com exportação para CSV. |
| [Hello World](https://github.com/zenineasa/Konjugate-HelloWorld) | O menor complemento possível, como ponto de partida para escrever o seu. |

## Compilar a partir do código-fonte

Você precisa do Node.js 24.19 ou mais recente, CMake 3.20 ou mais recente, Git e uma toolchain C++20 (Xcode Command Line Tools no macOS, Visual Studio 2022 com **Desktop development with C++** no Windows, `build-essential` no Debian e no Ubuntu). Depois:

```bash
npm ci
npm run setup   # native dependencies, engine config
npm run dev     # build the engine, start the app
```

`make` gera um instalador para a sua plataforma em `out/release/`, e `npm test` executa os testes unitários. [Development setup](../docs/developmentSetup.md) cobre cada plataforma em detalhes, as suítes de testes, a toolchain da edição para navegador e os builds de versão, e [o índice da documentação](../docs/index.md) lista o restante.

## Citar o Konjugate

Se o Konjugate faz parte da sua pesquisa, por favor cite-o. [CITATION.cff](../CITATION.cff) contém os dados, e o botão **Cite this repository** do GitHub os transforma em APA ou BibTeX:

```bibtex
@software{konjugate,
  author = {Panthakkalakath, Zenin Easa},
  title = {Konjugate: graph-native simulation of dynamical systems},
  url = {https://github.com/zenineasa/Konjugate},
  license = {MPL-2.0}
}
```

## Comunidade e contribuições

Perguntas, ideias e modelos são bem-vindos na [comunidade do WhatsApp](https://chat.whatsapp.com/BhKOM82vYKYGi9UzXzzFXQ). Relate bugs e peça recursos nas [issues do GitHub](https://github.com/zenineasa/Konjugate/issues), e relate uma vulnerabilidade de segurança em particular como o [SECURITY.md](../SECURITY.md) descreve. Para contribuir com código, leia [CONTRIBUTING.md](../CONTRIBUTING.md): os pull requests pedem que você assine um breve acordo de cessão de direitos autorais no próprio pull request.

<p align="center">
<picture>
	<source media="(prefers-color-scheme: dark)" srcset="../assets/ForReadme/downloads-dark.svg">
	<img src="../assets/ForReadme/downloads-light.svg" alt="Downloads dos instaladores do Konjugate, divididos por plataforma e somados versão a versão" width="800">
</picture>
</p>

## Licença

O Konjugate é licenciado sob a [Mozilla Public License 2.0](../LICENSE). Os projetos de exemplo incluídos em `examples/` e seus guias são publicados sob a [Zero-Clause BSD license](../examples/LICENSE), então você pode usá-los, alterá-los e compartilhá-los para qualquer finalidade.

Copyright © 2026-2027 Zenin Easa Panthakkalakath
