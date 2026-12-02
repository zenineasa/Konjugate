<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Climate Tipping Cascade

## Visão geral

Quatro partes do clima que podem virar para outro estado, os mantos de gelo da Groenlândia e da Antártida Ocidental, a circulação de revolvimento do Atlântico (AMOC) e a floresta amazônica, puxam umas às outras à medida que mudam. Isto reconstrói a rede conceitual de Wunderling et al. (2021) com os parâmetros do exemplo publicado: com 1,6 °C de aquecimento a Groenlândia vira, e sua água de degelo e a subida do nível do mar puxam a Antártida Ocidental para o outro lado depois dela.

## Estrutura do modelo

- **Greenland Ice Sheet, West Antarctic Ice Sheet, AMOC, Amazon rainforest:** um nó por elemento de virada, cada um com um estado $x$: −1 é o estado atual (coberto de gelo, uma circulação forte, floresta tropical), +1 o virado (quase sem gelo, colapsada, savana). Todo elemento começa em −1.
- **Sete relações:** uma por interação que o artigo modela, cada uma empurrando o elemento para o qual aponta por uma quantidade que cresce à medida que o elemento de onde ela vem muda. Greenland → AMOC, Greenland → West Antarctica, West Antarctica → Greenland e AMOC → West Antarctica desestabilizam; AMOC → Greenland estabiliza; AMOC → Amazon e West Antarctica → AMOC, cujo sinal é incerto, são 0, como no exemplo do artigo.
- **Parâmetros compartilhados:** o aquecimento global e a intensidade da interação $d$, ambos **Ao vivo**, para que no aplicativo desktop possam ser alterados durante a simulação, e a temperatura crítica e a escala de tempo de cada elemento e a intensidade de cada ligação, cada um definido em um só lugar na tabela Parâmetros.
- **Configuração de simulação “150,000 years”:** Adaptativo (Dormand–Prince) com uma tolerância relativa de 1e-8, uma amostra a cada 100 anos. O Konjugate conta o tempo em segundos: aqui cada segundo representa um ano. Execute por 150.000 segundos.

## Equações

### As equações de balanço

Cada elemento segue uma cúspide, uma dobra que tem dois estados estáveis entre seus dois limiares, acionada pelo aquecimento $\Delta T$ e empurrada pelos outros elementos (Eq. 3 do artigo):

$$\dot{x}_i = \frac{1}{\tau_i}\left(-x_i^3 + x_i + \sqrt{\frac{4}{27}}\,\frac{\Delta T}{T_{limit,i}} + d\sum_{j \ne i} s_{ij}\,(x_j + 1)\right)$$

Sozinho, um elemento deixa seu estado inferior quando $\Delta T$ passa da sua temperatura crítica $T_{limit,i}$. Um acoplamento é zero enquanto o elemento de onde ele vem está no estado inicial, $x_j = -1$, e cresce à medida que esse elemento vira.

### Como contribuições de relações e termos-fonte

- O próprio termo-fonte de cada elemento dá $(-x_i^3 + x_i + \sqrt{4/27}\,\Delta T / T_{limit,i})/\tau_i$.
- Cada relação $j \to i$ dá $d\,s_{ij}\,(x_j + 1)/\tau_i$ ao elemento para o qual aponta.

**Parâmetros**: aquecimento global $\Delta T$ = 1,6 K acima do pré-industrial (`warming`), intensidade da interação $d$ = 0,16 (`d`). Temperaturas críticas (`tLimitGreenland`, `tLimitWestAntarctica`, `tLimitAmoc`, `tLimitAmazon`): 1,55, 5,0, 5,5 e 3,8 K. Escalas de tempo (`tauGreenland`, `tauWestAntarctica`, `tauAmoc`, `tauAmazon`): 1.865,5, 913,7, 114,2 e 19,0 anos, na proporção do artigo de 4.900 : 2.400 : 300 : 50 anos, escaladas para que a Groenlândia sozinha, com uma temperatura crítica de 1,8 °C, vá de −1 a +1 em 4.900 anos com 4 °C de aquecimento. Intensidades das ligações $s_{ij}$ (`sGreenlandAmoc` e assim por diante): Greenland → AMOC 0,64, AMOC → Greenland −0,57, Greenland → West Antarctica 0,77, West Antarctica → Greenland 0,13, AMOC → West Antarctica 0,12, as duas ligações incertas 0.

## Comportamento esperado

Com 1,6 °C e $d$ = 0,16, a Groenlândia passa do meio da sua dobra ($x$ = 0) depois de 51.700 anos, e a Antártida Ocidental, puxada por ela, depois de 75.200 anos; as duas se estabilizam perto de +1,16. A AMOC enfraquece até −0,74 sem virar, e a Amazônia fica em −0,91. Um elemento conta como virado quando se estabiliza acima de $1/\sqrt{3}$, como no artigo.

Executado com 1,4, 1,5, 1,6 e 1,7 °C e com intensidades de interação 0,08, 0,16 e 0,24, o modelo reproduz todos os painéis da Fig. 3 do artigo: nada vira com 1,4 ou 1,5 °C; com 1,6 e 1,7 °C a Groenlândia vira sozinha com 0,08, leva a Antártida Ocidental junto com 0,16, e a Antártida Ocidental e a AMOC com 0,24. Com a interação mais forte, a Groenlândia vira mais tarde, depois de 95.300 anos em vez de 51.700 com 1,6 °C, porque a AMOC enfraquecida a resfria mais, mas depois leva dois elementos junto. Em todas essas simulações, os estados diferem no máximo 0,000027 de uma solução independente com o DOP853 do SciPy a uma tolerância de 1e-10.

## Simplificações

- É um modelo conceitual, não uma projeção: cada elemento é um único número com dois estados, e o próprio artigo adverte que os tempos absolutos não devem ser tomados ao pé da letra; só a comparação entre eles tem significado.
- A temperatura crítica da Groenlândia é 1,55 °C. O material suplementar do artigo a imprime como 1,6 °C, mas com exatamente 1,6 °C de aquecimento a Groenlândia fica então na beira da sua dobra e não vira, enquanto a Fig. 3 a mostra virando. Todo valor de 1,49 a 1,555 °C reproduz toda a Fig. 3; 1,55 é o deles que arredonda para o 1,6 impresso.
- Os parâmetros são uma amostra do conjunto do artigo, não as melhores estimativas: o artigo amostra cada temperatura crítica de uma faixa publicada (Groenlândia de 0,8 a 3,2 °C, Antártida Ocidental de 0,8 a 5,5 °C, AMOC de 3,5 a 6,0 °C, Amazônia de 3,5 a 4,5 °C) e cada intensidade de ligação de uma consulta a especialistas, milhões de vezes.
- O aquecimento é mantido constante durante uma simulação, como nos experimentos de equilíbrio do artigo. O que virou continua virado: partindo do fim da simulação acima com o aquecimento trazido de volta a 0 °C, a Groenlândia e a Antártida Ocidental se estabilizam em +1,02 e +1,11, ainda viradas, porque o estado superior de uma dobra dura enquanto o aquecimento estiver acima de zero.
- As duas ligações de sinal incerto ficam em zero, então a Amazônia não pode seguir a AMOC. Dando a AMOC → Amazon seu maior valor, 0,4 (`sAmocAmazon`), a Amazônia vira com 2,0 °C e $d$ = 0,24, depois da AMOC, embora sua própria temperatura crítica seja 3,8 °C.

## Fontes

- N. Wunderling, J. F. Donges, J. Kurths, R. Winkelmann (2021), [Interacting tipping elements increase risk of climate domino effects under global warming](https://doi.org/10.5194/esd-12-601-2021), Earth System Dynamics 12, 601–619: o modelo, suas faixas de parâmetros e a Tabela S1 do seu material suplementar.
- N. Wunderling et al. (2021), [Modelling nonlinear dynamics of interacting tipping elements on complex networks: the PyCascades package](https://doi.org/10.1140/epjs/s11734-021-00155-4), The European Physical Journal Special Topics 230, 3163–3176: o software com que os resultados do artigo foram calculados.
- E. Kriegler, J. W. Hall, H. Held, R. Dawson, H. J. Schellnhuber (2009), [Imprecise probability assessment of tipping points in the climate system](https://doi.org/10.1073/pnas.0809117106), PNAS 106, 5041–5046: a consulta a especialistas de onde vêm as intensidades das ligações.
