<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Spiking Neuron Gallery

## Visão geral

Oito neurônios modelo lado a lado, cada um com as mesmas duas equações e seus próprios quatro números: o modelo simples de neurônios que disparam de Eugene Izhikevich (2003), disposto como a galeria da sua figura 2. Eles ficam de dois em dois, na ordem da figura: neurônios do córtex de disparo regular e de rajadas intrínsecas, «chattering» e de disparo rápido, um neurônio talamocortical duas vezes, e depois um ressonador e um neurônio de limiar baixo. Aos 10 ms cada um recebe um degrau de corrente, e cada um responde com seu próprio padrão: disparos que ficam mais espaçados, uma rajada e depois disparos isolados, rajadas de novo e de novo, um trem rápido e regular, uma rajada de rebote, um trem de disparos que um pulso breve inicia e que depois continua. Um disparo é um reset: quando o potencial de membrana chega a 30 mV, ele volta a c e a variável de recuperação sobe d no mesmo instante, ambos a partir dos valores logo antes.

## Estrutura do modelo

- **Oito neurônios, um nó cada:** com o nome do seu tipo, na ordem da figura. Cada um tem as equações do artigo com seus próprios a, b, c e d, e três estados: o potencial de membrana v em mV, a variável de recuperação u e a contagem dos seus disparos n. O tempo está em milissegundos, um milissegundo escrito como um segundo.
- **Três resets em cada neurônio, todos com uma condição:** quando v ≥ 30, v⁺ = c, u⁺ = u + d e n⁺ = n + 1. Cada um lê os valores logo antes do instante, de modo que u sobe a partir do valor que tinha quando v chegou a 30, como diz o «v ← c, u ← u + d» do artigo. O ↯ ao lado de cada nome na tela os lista.
- **A corrente de entrada:** cada neurônio começa em repouso sob sua **Holding current** $I_0$ e recebe sua **Input current** $I$ a partir do **Step time** $t_{\mathrm{on}}$ = 10 ms. A corrente de entrada é **Live** em cada neurônio: no aplicativo para desktop ela pode ser mudada enquanto a simulação corre, um neurônio por vez. O ressonador tem também uma **Pulse current**, 5 durante 5 ms a partir de 122 ms.
- **Integração:** cada neurônio é semi-implícito: em cada passo v se move primeiro e u depois, a partir do novo v. Com Runge–Kutta 4 essa escolha não é usada.
- **Configuração de simulação “As drawn in figure 2”:** Euler, node by node, com um passo de 0,25 ms e uma amostra a cada passo, por 220 ms. Cada reset é aplicado no fim do passo em que v chegou a 30. Foi assim que a figura foi desenhada, e é com esta configuração que o exemplo abre.
- **Tempos de disparo exatos:** no diálogo Executar, escolha Runge–Kutta 4 como método, com um passo global de 0,1 e uma amostra a cada 0,1. O instante em que v chega a 30 é então localizado dentro de cada passo, e os três resets são aplicados ali.

## Equações

### O modelo

As equações (1) e (2) do artigo, com seu reset (3):

$$v' = 0.04\,v^2 + 5\,v + 140 - u + I, \qquad u' = a\,(b\,v - u)$$

$$\text{when } v \ge 30: \qquad v^{+} = c, \qquad u^{+} = u + d$$

a é a taxa com que u se recupera, b o quanto u acompanha v abaixo do limiar, c o potencial ao qual v volta e d o salto de u a cada disparo. O potencial de repouso sob uma corrente constante é a raiz menor de $0.04\,v^2 + (5 - b)\,v + 140 + I = 0$, com $u = b\,v$: −70 mV para b = 0,2 com I = 0.

### Os neurônios

| Neurônio | a | b | c | d | $I_0$ | $I$ a partir de 10 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Regular spiking (RS) | 0,02 | 0,2 | −65 | 8 | 0 | 10 |
| Intrinsically bursting (IB) | 0,02 | 0,2 | −55 | 4 | 0 | 10 |
| Chattering (CH) | 0,02 | 0,2 | −50 | 2 | 0 | 10 |
| Fast spiking (FS) | 0,1 | 0,2 | −65 | 2 | 0 | 10 |
| Thalamo-cortical, from −63 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | 0,49 | 1,1 |
| Thalamo-cortical, from −87 mV (TC) | 0,02 | 0,25 | −65 | 0,05 | −29,51 | 0 |
| Resonator (RZ) | 0,1 | 0,26 | −65 | 2 | 0 | 0,2 e um pulso de 5 |
| Low-threshold spiking (LTS) | 0,02 | 0,25 | −65 | 2 | 0 | 10 |

Os valores de a, b, c e d são os do artigo, da sua figura 2 e do seu texto. $I = 10$ é o da sua legenda. Cada neurônio começa em repouso sob $I_0$: v no seu potencial de repouso e $u = b\,v$.

### Como termos-fonte e resets

- Os termos-fonte próprios do nó dão $\dot v = 0.04\,v^2 + 5\,v + 140 - u + I(t)$, com $I(t) = I_0$ antes de $t_{\mathrm{on}}$ e $I$ dali em diante (mais o pulso no ressonador), e $\dot u = a\,(b\,v - u)$. A contagem de disparos n não tem taxa: só muda no seu reset.
- Os três resets compartilham a condição $v \ge 30$, então disparam no mesmo instante.

## Comportamento esperado

**As drawn in figure 2.** Cada neurônio dá o padrão que a figura mostra, com o mesmo número de disparos no tempo que cada quadro cobre. Os tempos abaixo contam a partir do degrau aos 10 ms. O neurônio de disparo regular dispara em 4,0, 23,5, 69,5, 115,8 e 161,8 ms, contra 4,0, 23,4, 69,1, 115,1 e 160,7 ms medidos na figura; seu intervalo cresce de 19,5 para 46 ms estáveis. O neurônio de rajadas intrínsecas dispara uma rajada de três disparos e depois um a cada 32,25 ms, 8 disparos como na figura, cada um a menos de 1,2 ms. O neurônio «chattering» dispara rajadas de 7, 4, 4 e 4 disparos a cada 55,5 ms, como a figura, cada disparo a menos de 2,0 ms. O neurônio de disparo rápido dispara 22 vezes em 192 ms, cerca de a cada 9,25 ms depois de estabilizado, cada disparo a menos de 1,4 ms dos 22 da figura. O neurônio talamocortical mantido em −63 mV dispara em 11,8, 46,0, 96,5 e 147,5 ms (13,1, 44,0, 99,7 e 152,6 ms na figura). Liberado de −87 mV, ele dispara uma rajada de rebote de 6 disparos nos primeiros 53 ms e depois repousa perto de −64 mV; a figura mostra 5. O ressonador responde ao degrau com oscilações que se amortecem, separadas por cerca de 47 ms, e fica em repouso; o pulso, 112 ms depois do degrau, o faz disparar em 115,8, 161,5 e 206,5 ms (119,7, 161,1 e 202,9 ms na figura), e ele continua disparando depois que o pulso termina. O neurônio de limiar baixo dispara um trem rápido que desacelera até cerca de um disparo a cada 14,8 ms: 16 disparos nos 200 ms do quadro, onde a figura tem 17.

**Tempos de disparo exatos.** As próprias equações dão os mesmos padrões, mas não os números da figura. O neurônio de disparo regular dispara em 3,5, 20,6, 65,5, 110,3 e 155,1 ms, com o intervalo se estabilizando em 44,8 ms. As rajadas do neurônio «chattering» têm 8, 5, 5 e 5 disparos, a cada 59,3 ms. O neurônio de disparo rápido dispara a cada 7,34 ms, 28 disparos em 196 ms contra os 22 da figura. O neurônio talamocortical dispara 5 vezes a partir de −63 mV e uma rajada de rebote de 8 a partir de −87 mV. Todo disparo atinge o pico em 30 mV, como a figura o desenha; na simulação como desenhada, cada disparo chega ao valor que v tinha no fim do seu passo, entre 35 e 116 mV, antes de voltar.

**Qual método reproduz a figura.** A figura é a imagem de um método numérico, não da solução exata das equações. Euler, node by node, semi-implícito, a 0,25 ms a reproduz, como acima. É o método do código MATLAB que o autor publicou com seu artigo de 2004: passos de 0,25 ms, v movido primeiro, depois u a partir do novo v, depois o reset. Euler explícito com o mesmo passo, que move u a partir do v antigo, não a reproduz: as rajadas do neurônio «chattering» se afastam até 41 ms das da figura e o neurônio de disparo rápido dispara 3 vezes a mais. Nem Euler semi-implícito a 0,1 ms, a resolução temporal que a legenda dá: 2 disparos a mais no neurônio «chattering» e 4 no de disparo rápido. A 0,5 ms, o passo do programa de rede do artigo, Euler semi-implícito perde disparos em todos os neurônios, 9 dos 29 do neurônio de disparo rápido.

**Localizar o instante.** Runge–Kutta 4 a 0,1 ms, com o instante de cada disparo localizado, dá cada tempo de disparo a menos de 0,05 ms do de Adaptativo (Dormand–Prince) com uma tolerância relativa de 1e-10 ao longo dos 220 ms, e cada contagem igual. A 0,05 ms os dois concordam a menos de 0,005 ms. A localização importa: o mesmo Runge–Kutta 4 a 0,1 ms com cada reset aplicado no fim do passo em que v chegou a 30, como um programa de passo fixo o aplica, desloca os disparos do neurônio de disparo rápido em até 4,4 ms em 200 ms. A 0,5 ms Runge–Kutta 4 é grosseiro demais para a subida de um disparo, localizado ou não: o neurônio «chattering» perde 4 dos seus 23 disparos e o de disparo rápido 8 dos seus 29.

**Achados de estabilidade.** Os achados de estabilidade numérica da simulação marcam todos os neurônios: na subida para cada disparo, v cresce mais rápido a cada passo, que é o que o monitoramento procura num modelo que dispara para o infinito. Aqui essa disparada é o próprio disparo, e o reset a encerra, então esses achados não indicam nenhum erro.

## Simplificações

- O artigo dá a corrente apenas como «um degrau de corrente contínua I = 10». O neurônio talamocortical e o ressonador não aguentam esse degrau: um degrau de 10 faz o neurônio talamocortical disparar cerca de a cada 3 ms, e o ressonador não tem estado de repouso acima de uma corrente de 0,42. Suas correntes aqui são escolhidas para dar os níveis que a figura indica e os padrões que ela desenha: o neurônio talamocortical mantido em −63 mV por 0,49 e levado a 1,1, mantido em −87 mV por −29,51 e liberado para 0, e o ressonador levado a 0,2 com um pulso de 5 durante 5 ms. As curvas de corrente da figura não estão desenhadas numa só escala, então não dá para ler esses valores nelas. Com I = 0 o neurônio talamocortical repousa em −64,4 mV, não nos −63 mV que a figura indica.
- O neurônio talamocortical liberado de −87 mV dispara 6 vezes na simulação como desenhada e 8 na exata, onde a figura mostra 5. Seu rebote depende de quanto u tinha se estabilizado enquanto era mantido, o que o artigo não diz: aqui ele começa totalmente estabilizado.
- Os tempos de disparo foram medidos na figura publicada, a 3,5 pixels por milissegundo segundo sua barra de escala de 40 ms, com precisão de cerca de 0,3 ms, e são contados a partir do degrau de cada quadro, que cai num ponto diferente de cada quadro. Aqui o degrau de cada neurônio vem aos 10 ms, e as simulações cobrem 210 ms depois dele, um pouco mais que o quadro mais longo.
- A rede de 1000 neurônios do artigo, em que o disparo de um neurônio muda naquele instante o potencial dos neurônios aos quais ele está ligado, não faz parte deste exemplo.

## Fontes

- E. M. Izhikevich (2003), [Simple model of spiking neurons](https://doi.org/10.1109/TNN.2003.820440), IEEE Transactions on Neural Networks 14(6), 1569–1572: o modelo, seu reset, os valores de a, b, c e d para cada tipo de neurônio e a figura 2.
- E. M. Izhikevich (2004), [Which model to use for cortical spiking neurons?](https://doi.org/10.1109/TNN.2004.832719), IEEE Transactions on Neural Networks 15(5), 1063–1070 ([seu código MATLAB](https://www.izhikevich.org/publications/figure1.m)): o Euler semi-implícito a 0,25 ms com que o autor desenha os padrões de disparo do modelo.
