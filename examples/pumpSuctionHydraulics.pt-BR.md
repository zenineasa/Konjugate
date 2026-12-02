<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Pump Suction Hydraulics

## Visão geral

Um gêmeo digital transiente de uma linha de sucção de bomba, modelando o NPSHa (Net Positive Suction Head disponível) e a margem de cavitação de uma bomba dosadora real de volume controlado API 675. Em vez de calcular o NPSHa com uma fórmula estática, este modelo simula a hidráulica transiente real (inércia do fluido, atrito na tubulação e uma demanda de sucção da bomba que pulsa de verdade) e deixa a margem de cavitação surgir de deixar o sistema rodar, do mesmo jeito que uma validação experimental real teria de fazer. A vazão de sucção pulsante de uma bomba alternativa costuma ser aproximada com um termo de correção empírico; aqui essa pulsação é real, calculada diretamente a partir do tempo simulado, não aproximada.

## Estrutura do modelo

Pressão e vazão são modeladas pela analogia hidráulico-elétrica padrão (pressão↔tensão, vazão↔corrente, atrito na tubulação↔resistência não linear, inércia do fluido↔indutância, compressibilidade↔capacitância): o mesmo idioma de parâmetros concentrados que este motor já usa nos domínios térmico e elétrico, aplicado aqui a um novo.

- **Tank**: um estado `pressure` que representa a pressão absoluta na superfície do líquido do tanque, com uma capacitância propositalmente enorme para que ele aja como uma condição de contorno quase fixa: um reservatório grande mal se move nos poucos segundos que este modelo leva para se estabilizar.
- **Suction Line 1 / 2 / 3**: cada uma um estado `flowRate`, um por trecho de tubulação (saída do tanque até a primeira redução, trecho comum de sucção, ramal individual da bomba). Regida pela quantidade de movimento da inertância do fluido (literalmente a segunda lei de Newton para a coluna de fluido) mais um termo-fonte autorreferente de atrito.
- **Suction Manifold Junction / Branch Junction**: cada uma um estado `pressure` na fronteira entre trechos, regido pela capacitância (o desequilíbrio líquido de vazão a carrega ou descarrega). Branch Junction fica na única transição real de diâmetro deste modelo (de 2" para 1/2"), e é por isso que só ela (e não Suction Manifold Junction, cujos trechos vizinhos têm o mesmo tamanho nominal) usa a forma de redução concêntrica.
- **Pump**: o estado de pressão do lado da sucção, mais três estados extras só para um resultado legível: `npshHead` (um acompanhador rápido de primeira ordem da margem real de NPSH), `pressureAveraged` (um acompanhador lento que filtra a própria pulsação da bomba) e `npshDesign` (`npshHead` menos uma margem de segurança de projeto ajustável, por padrão 1 m, uma convenção comum de margem de projeto para este tipo de verificação de dimensionamento). Os três se estabilizam na mesma resposta estacionária que `pressure`, só que sem a ondulação, então a margem estabilizada, com ou sem folga de segurança, pode ser lida diretamente no gráfico. `npshDesign` é só uma leitura para a etapa de comparação: a margem de segurança que ela subtrai é uma escolha de política, não uma perda física, então de propósito ela nunca é ligada às equações de quantidade de movimento/capacitância acima; ela não pode realimentar e mudar a hidráulica simulada de fato.

Só um ramal de sucção representativo é modelado (uma simplificação de pior caso: o ramal com a menor margem), não o segundo ramal de bomba em paralelo que um skid real de vários cabeçotes também teria.

## Equações

### Inertância do fluido (por linha de sucção)

$$\frac{dQ}{dt}=\frac{P_{upstream}-P_{downstream}-\Delta P_{friction}(Q)}{\rho L/A}$$

Os dois termos de pressão chegam como relações comuns dos nós vizinhos de junção/tanque (aditivas, como todos os outros acoplamentos deste motor). $\Delta P_{friction}(Q)$ é um termo-fonte autorreferente que usa a equação de Darcy-Weisbach com uma aproximação explícita de Colebrook para o fator de atrito (válida diretamente, sem iterar até a convergência como a equação implícita de Colebrook-White exigiria). O termo-fonte de Suction Line 1 também leva o ganho único de carga estática (da superfície do tanque até a elevação da bomba), aplicado uma vez em vez de localizado em um trecho específico.

Uma pequena quantidade de amortecimento linear adicional é somada ao atrito quadrático real acima: o atrito real é fraco demais, sozinho, para compensar a instabilidade inerente do Euler explícito na ressonância pouco amortecida deste trecho (um modo puramente oscilatório nunca é estável com Euler explícito, para nenhum passo de tempo). Dimensionado em relação à própria resistência de amortecimento crítico de cada trecho.

### Capacitância (por junção, tanque e o próprio estado de sucção da bomba)

$$\frac{dP}{dt}=\frac{Q_{in}-Q_{out}}{C}$$

$C$ aqui é uma complacência artificial e ajustável, não o módulo de compressibilidade real (quase incompressível) do líquido, que seria numericamente brutal para um integrador explícito. Este é o método de compressibilidade artificial de Chorin: uma técnica bem estabelecida para transformar um problema incompressível, de outra forma rígido, em um problema pseudo-transiente numericamente tratável.

### Retirada da bomba (termo-fonte Python programável, nó Pump)

$$Q_{pump}(t)=\mathrm{ramp}(t)\cdot Q_{mean}\cdot\pi\cdot\max\left(0,\sin(2\pi f t)\right)$$

O único lugar deste modelo que lê o tempo simulado diretamente, por um ambiente de execução programável (`context.simulation_time`) em vez de uma equação: uma demanda de sucção que pulsa de verdade, um pulso por volta do eixo ($f=$ rpm da bomba / 60), em vez de um termo de correção estático. A forma de onda é uma senoide retificada em meia onda, não uma ondulação suave: um êmbolo simplex de simples efeito só puxa vazão durante metade do curso e entrega zero no resto do ciclo, com pico em $\pi\times$ a vazão média em vez de oscilar suavemente em torno dela, coerente com o fator de carga de aceleração padrão $2/\pi$ usado para bombas simplex no dimensionamento ao estilo da API 675. `ramp(t)` aumenta a demanda suavemente durante o primeiro segundo em vez de saltar para a retirada total de imediato, como uma bomba real que não chega à velocidade na hora.

### Estados e parâmetros

A inertância, os coeficientes do fator de atrito e o comprimento equivalente de cada trecho de tubulação vêm de dados reais de geometria da tubulação e das conexões (diâmetro interno, rugosidade, viscosidade, massa específica e uma soma de Le/D por trecho cobrindo curvas, tês, válvulas e reduções), convertidos para o SI.

## Comportamento esperado

Partindo do repouso (toda vazão em zero, toda pressão no próprio valor de repouso do tanque), a vazão de sucção cresce durante mais ou menos os primeiros 1-2 segundos enquanto a inércia do fluido acelera, depois se acomoda em um padrão pulsante constante sobre uma média convergida. Em uma simulação de referência até 20 s (`globalTimeStep` 0,01 s, 120 subpassos por nó: a dinâmica rápida de pressão/vazão deste sistema precisa de uma resolução bem mais fina do que o padrão usual dos exemplos térmicos), amostrada na janela estabilizada (16-20 s):

| Grandeza | Faixa | Média |
| --- | ---: | ---: |
| `npshHead` (m) | 3,58 – 3,95 | 3,76 |
| `npshDesign` (m, com margem de segurança de 1 m) | 2,61 – 2,93 | 2,76 |

`pressure` no nó Pump pulsa visivelmente na própria frequência de eixo da bomba, de ~1,65 Hz, depois que a vazão se desenvolve, com `pressureAveraged` e `npshHead` se estabilizando em valores constantes em cerca de 10-15 s.

**Sobre a própria sintonia numérica do modelo**: os termos de estabilização numérica deste modelo (a nota sobre amortecimento em Inertância do fluido e a capacitância artificial em Capacitância) foram investigados diretamente em vez de deixados sem exame:

- Trocar a forma de onda da bomba de uma ondulação suave pela senoide retificada em meia onda, fisicamente correta (acima), aumentou a amplitude da pulsação cerca de 3x, mas deixou a margem *média* essencialmente inalterada.
- Estimar à mão a contribuição do próprio amortecimento linear adicionado nas vazões de operação dá cerca de 2 m de perda de carga, quase 10x o atrito real de Darcy-Weisbach (0,159 m no total). A maior parte da perda de carga deste modelo além do atrito real é custo de estabilização numérica, não física.
- Reduzir esse amortecimento pela metade foi testado diretamente: a margem média estabilizada *subiu* (para ~4,5 m) em vez de cair, confirmando que o termo de amortecimento está de fato reduzindo a margem, não escondendo uma resposta diferente por baixo.
- Reduzir a capacitância artificial (o que deixaria a pressão responder com mais nitidez aos desequilíbrios de vazão, uma alavanca fisicamente mais direta) foi tentado, mas esbarrou num limite prático: uma capacitância pequena o bastante para mudar a resposta de forma significativa precisa de proporcionalmente mais subpassos para continuar numericamente estável, e cada subpasso faz uma ida e volta pelo processo do ambiente de execução Python; uma redução de 10x na capacitância, com subpassos suficientes para continuar estável, fez uma simulação de teste de 3 s levar mais de um minuto, impraticável para sintonizar mais.

Fechar mais essa lacuna numérica exigiria um ambiente de execução C++ (em vez de Python) para a retirada da bomba, tornando prática uma resolução numérica mais fina, ou um esquema de integração fundamentalmente diferente; ambos fora do escopo aqui, registrados como uma limitação real em vez de disfarçados.

## Simplificações

Só um ramal de sucção é modelado (uma simplificação de pior caso), não os ramais de bomba em paralelo adicionais de um skid real de vários cabeçotes. Todo valor de capacitância é uma escolha artificial de estabilidade numérica (método de Chorin), sintonizada para um tempo de acomodação limpo e fácil de observar, em vez de derivada da complacência real do fluido/da tubulação; e, segundo a investigação acima, sintonizada numa resolução mais grossa do que seria necessário para separar totalmente o amortecimento numérico da física inercial real. O termo de amortecimento linear adicionado existe para manter o integrador explícito bem-comportado além do atrito real (e muito mais fraco) de Darcy-Weisbach, e foi confirmado (não apenas suposto) como a fonte dominante da perda de carga deste modelo além do atrito real; de propósito, ele não é apresentado como um efeito físico, e o guia acima relata seu tamanho estimado em vez de escondê-lo.
