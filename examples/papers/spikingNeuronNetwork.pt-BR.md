<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Network

## Visão geral

Mil neurônios-modelo, cujo disparo chega a todos os outros com um peso próprio, e um pouco de ruído do tálamo: a rede do modelo simples de neurônios com disparos de Eugene Izhikevich (2003), sua figura 3, construída exatamente como o programa impresso no artigo a constrói. Quatro em cada cinco neurônios são excitatórios, de disparo regular a chattering; os demais são inibitórios, de disparo rápido a limiar baixo; cada um sorteia seus quatro números ao acaso, e cada uma das 999.000 conexões o seu próprio peso, como o programa do artigo os sorteia. Nada na fiação é rítmico e nenhum neurônio é marca-passo, e ainda assim a rede dispara em salvas: quase todos os neurônios ao mesmo tempo no início, depois de novo e de novo, cerca de nove vezes por segundo, o ritmo alfa, e em pares rápidos separados por cerca de 20 a 35 ms, o ritmo gama, como faz o córtex de uma pessoa acordada. Cada neurônio dispara entre 7 e 8 vezes no segundo que a execução cobre. Executado ao lado do próprio programa do artigo com os mesmos neurônios, pesos e ruído, o modelo dá cada disparo no mesmo milissegundo e, com as somas feitas na mesma ordem, cada potencial de membrana até o último bit.

## Estrutura do modelo

- **Mil neurônios, um nó cada:** Neuron 1 a Neuron 800 são excitatórios e Neuron 801 a Neuron 1000 inibitórios, numerados como no raster do artigo e dispostos numa grade, 40 por linha, os inibitórios nas linhas de cima. Cada um tem as equações do artigo com seus próprios a, b, c e d, e quatro estados: o potencial de membrana v em mV, a variável de recuperação u, a contagem dos seus disparos n e sua entrada sináptica s, o que os disparos do último milissegundo somam à sua corrente. O tempo está em milissegundos, um milissegundo escrito como um segundo.
- **Synapses, um array de relações:** uma relação escrita uma vez para cada par ordenado de neurônios, 999.000 membros, cada um com seu próprio peso $S_{ij}$, uma coluna de valores do array (docs/relationshipArrays.md). Quando o neurônio j dispara, o s do neurônio i ganha $S_{ij}$. Seu cartão mostra a definição uma vez e lista os membros, e **Encontrar um membro** encontra um pelos seus dois neurônios ("17 42").
- **Thalamus, um nó com um programa:** a cada milissegundo ele sorteia a corrente de cada neurônio de uma distribuição normal, com dispersão de 5 para um neurônio excitatório e 2 para um inibitório, e a mantém até o próximo. Seu programa é em Python, com um fluxo aleatório com semente, então cada execução, em cada computador, sorteia os mesmos números. "Thalamic input to neuron k" soma a corrente ao v do neurônio.
- **Network e Spike count:** o único estado de Network, **All spikes** N, conta cada disparo de cada neurônio desde o início, por meio de um segundo array pequeno, Spike count, um membro por neurônio. Ele lê os neurônios e não muda nada neles: existe para ser plotado.
- **Parâmetros compartilhados, Live:** **Excitatory input spread** $\sigma_E$ = 5 e **Inhibitory input spread** $\sigma_I$ = 2, o ruído talâmico. No aplicativo para desktop, cada um pode ser mudado enquanto a execução avança.
- **Configuração de execução "One second, as in figure 3":** Euler, node by node, com um passo global de 1 ms, o milissegundo do artigo, cada neurônio em dois subpassos de 0,5 ms, os meios passos do artigo, amostrada a cada milissegundo, por 1000 ms. A execução leva cerca de dois minutos, no aplicativo para desktop como no navegador; o resultado tem cerca de 110 MB.

## Equações

### Cada neurônio

As equações (1) e (2) do artigo, seu reset (3), sua entrada talâmica $I$ e sua entrada sináptica $s$:

$$v' = 0.04\,(v \cdot v) + 5\,v + 140 - u + s + I$$

$$\text{when } (v \ge 30 \wedge t - \lfloor t \rfloor < 0.25) \vee v \ge 100000: \qquad v^{+} = c, \qquad u^{+} = u + d, \qquad n^{+} = n + 1, \qquad s^{+} = s + S_{ii}$$

$$\text{when } t - \lfloor t \rfloor < 0.25: \qquad u^{+} = u + a\,(b\,v - u), \qquad s^{+} = 0$$

$t - \lfloor t \rfloor < 0.25$ vale no milissegundo e não na metade dele, então esses resets são lidos uma vez por milissegundo, no fim do segundo subpasso de um neurônio, onde o programa do artigo faz seu trabalho de uma vez por milissegundo. O limite de 100.000 mV nunca age no passo do artigo, em que os dois meios passos levam v a no máximo cerca de 1650 mV; num passo mais fino, $0.04\,v^2$ levaria v além de 30 até o infinito dentro do milissegundo, e o limite transforma isso num disparo imediato. u não tem taxa: ele se move uma vez por milissegundo, em $a\,(b\,v - u)$ a partir do v que os dois meios passos alcançaram, como no programa do artigo, e um disparo soma d a isso. O próprio disparo de um neurônio lhe dá seu próprio peso $S_{ii}$, pois a S do artigo tem diagonal: um array não tem membro de um nó para ele mesmo, então este é um reset próprio do neurônio. Quando um ajuste e um impulso (kick) de um mesmo estado disparam no mesmo instante, o impulso é somado ao valor ajustado, então $u^{+} = u + a\,(b\,v - u) + d$ num disparo e $s^{+} = 0 + S_{ii}$.

O programa do artigo sorteia um $r$ ao acaso entre 0 e 1 para cada neurônio. Um neurônio excitatório tem $a = 0.02$, $b = 0.2$, $c = -65 + 15\,r^2$ e $d = 8 - 6\,r^2$: $r = 0$ é disparo regular e $r = 1$ chattering, e $r^2$ faz a maioria ser de disparo regular. Um neurônio inibitório tem $a = 0.02 + 0.08\,r$, $b = 0.25 - 0.05\,r$, $c = -65$ e $d = 2$: de limiar baixo em $r = 0$ a disparo rápido em $r = 1$. Cada neurônio começa em $v = -65$ e $u = b\,v$, como no artigo. O cartão de um neurônio informa seu $r$.

### Um disparo que chega a cada neurônio

$$\text{when } v_j \nearrow 30: \qquad s_i^{+} = s_i + S_{ij}$$

para cada membro de Synapses, do neurônio j ao neurônio i. Os pesos são a $S = [\,0.5\,\mathrm{rand}(N, N_e),\ -\mathrm{rand}(N, N_i)\,]$ do artigo: entre 0 e 0,5 vindos de um neurônio excitatório, entre −1 e 0 vindos de um inibitório, sorteados coluna por coluna depois dos $r$ dos neurônios, de um único fluxo com semente, com quatro algarismos significativos. Com Euler, node by node, os resets de uma relação são lidos no fim de cada passo global, depois dos resets dos próprios neurônios: o cruzamento compara v no início do passo com v como o segundo subpasso do neurônio o deixou, antes do seu próprio reset, então vê cada disparo uma vez, e cada disparo de um milissegundo soma seu peso ao s de todos os outros neurônios depois que s voltou a 0. Então s é mantido durante o milissegundo seguinte, como o programa do artigo mantém sua corrente I.

## O programa do artigo, linha por linha

O programa MATLAB do artigo faz, a cada milissegundo:

| O programa do artigo | No modelo |
| --- | --- |
| `I = [5*randn(Ne,1); 2*randn(Ni,1)];` | Thalamus, sua corrente mantida durante o milissegundo |
| `fired = find(v>=30);` `v(fired) = c(fired);` `u(fired) = u(fired)+d(fired);` | os resets de cada neurônio no milissegundo |
| `I = I+sum(S(:,fired),2);` | Synapses e o $S_{ii}$ próprio do neurônio, em s |
| `v = v+0.5*(0.04*v.^2+5*v+140-u+I);` duas vezes | a equação de v, Euler explícito, dois subpassos de 0,5 ms |
| `u = u+a.*(b.*v-u);` | o reset de u no milissegundo |

Escrito em JavaScript e alimentado com os neurônios e os pesos do modelo e as correntes que seu Thalamus sorteou, o programa do artigo dá os mesmos disparos que o modelo, os mesmos neurônios nos mesmos milissegundos, 7555 antes do último milissegundo, e o mesmo potencial de membrana para cada neurônio em cada milissegundo, até o último bit, assim que sua soma da entrada sináptica é feita na ordem em que o modelo a soma (primeiro o peso próprio do neurônio, depois os outros na ordem do array). Somados na ordem própria do programa, os potenciais diferem por arredondamento e os disparos continuam os mesmos. `tests/engine/spikingNeuronNetwork.mjs` verifica isso com 72 neurônios a cada build do motor.

## Comportamento esperado

A figura 3 do artigo mostra os disparos dos mil neurônios ao longo de um segundo e uma "dinâmica assíncrona semelhante à cortical": cada neurônio dispara de forma irregular, cerca de 8 vezes por segundo, e as linhas verticais escuras de disparo sincronizado vêm e vão, a cerca de 10 Hz (alfa) e 40 Hz (gama). A execução:

- **A primeira salva.** Todos os neurônios começam juntos em −65 mV, então o ruído talâmico os leva juntos acima do limiar: 948 neurônios disparam nos primeiros 60 ms, 237 disparos nos 5 ms em torno de 35 ms, uma faixa escura à esquerda do raster, como na figura.
- **Alfa.** Daí em diante as salvas voltam em 149, 292, 385, 501, 719 e 906 ms, separadas por 93 a 218 ms, as maiores em 149 e 292 ms.
- **Gama.** As salvas vêm em pares separados por 19 a 36 ms: em 149 e 168 ms, 385 e 415 ms, 501 e 534 ms, 719 e 754 ms, e 906 e 942 ms.
- **O espectro de potência** do número de disparos em cada milissegundo, a partir de 100 ms, tem seus picos em 8,9 Hz e 36,7 Hz, 157 e 68 vezes seu nível entre 60 e 200 Hz.
- **Taxas.** 7567 disparos, 7,57 por segundo para cada neurônio: 7,66 para os excitatórios e 7,18 para os inibitórios. Os neurônios disparam de 0 a 17 vezes, mediana 7; 3 nunca disparam.

Para ver, plote **All spikes** em Network: cada salva é um degrau, o primeiro o mais alto. **Spikes** n de um neurônio sobe um degrau a cada disparo seu. O potencial de membrana de qualquer neurônio, como a figura do artigo desenha o de Neuron 1, mostra o ruído e cada subida; uma amostra é tomada a cada milissegundo, depois dos resets, então o pico de um disparo em 30 mV nunca é amostrado, enquanto a figura desenha cada disparo até 30 mV. O resumo da execução diz quantas vezes os pesos de vários disparos foram somados de uma vez ao s de um neurônio.

**Só Euler, node by node, é o programa do artigo.** Seus dois meios passos e seus resets uma vez por milissegundo são o que a configuração de execução diz. Outro método move v e u de outra forma e encontra um reset no seu próprio instante, e um passo global diferente de 1 ms muda os subpassos: com 0,5 ms os resets ainda disparam uma vez por milissegundo, mas cada subpasso dura 0,25 ms, e um neurônio que passa de 100.000 mV dispara na hora, onde o programa do artigo esperaria o milissegundo. O passo de Euler de primeira ordem é a escolha do artigo; os disparos que ele dá são os da rede do artigo.

## Simplificações

- **O ruído e os pesos são os do artigo, não os seus números.** As correntes talâmicas vêm do gerador com semente do próprio Konjugate, não do randn do MATLAB, e os $r$ dos neurônios e os pesos de um gerador com semente do próprio exemplo, não do rand do MATLAB, então o raster é a rede do artigo, não os disparos da própria figura; só suas estatísticas podem ser comparadas com a figura. O próprio programa do artigo não fixa nenhuma semente: cada execução sorteia de novo os pesos, os parâmetros dos neurônios e o ruído de cada milissegundo, então ninguém pode reconstruir a rede e os disparos da própria figura. O que é exato é que o modelo, com os mesmos sorteios, dá os disparos e os potenciais desse programa até o último bit (Comportamento esperado). O programa do artigo, em outros sorteios da rede, dispara de 7,2 a 7,7 vezes por segundo por neurônio, com picos em 8 e 32 a 33 Hz.
- **Pesos com quatro algarismos significativos.** Um milhão de pesos em precisão total deixariam o arquivo metade maior; uma diferença de 0,01 % de um peso fica muito abaixo de tudo o que a rede mostra, e a comparação acima usa os mesmos valores.
- **v vezes v.** A equação é escrita $0.04\,(v \cdot v)$ em vez de $0.04\,v^2$: o `v.^2` do artigo eleva ao quadrado de forma exata, e o Konjugate calcula uma potência com o `pow` do sistema, que pode diferir dele no último bit.
- **O último milissegundo.** Um neurônio que chega a 30 em 1000 ms é resetado ali; o programa do artigo o encontraria num 1001º milissegundo que ele não executa. Os 12 disparos a mais do modelo em relação ao programa são esses.
- **Sem atrasos, sem plasticidade.** Como no artigo: as conexões são aleatórias e fixas, e nada nelas é aprendido.

## Fontes

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: o modelo, a rede de 1000 neurônios, seu programa e a figura 3.
- O programa do artigo, como o autor também o publica: [net.m](https://www.izhikevich.org/publications/net.m).
- O exemplo Spiking Neuron Gallery: o mesmo modelo, um neurônio de cada tipo do artigo, sua figura 2.
