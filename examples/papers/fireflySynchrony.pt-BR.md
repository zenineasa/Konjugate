<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Visão geral

Dez vaga-lumes, cada um piscando no seu próprio ritmo, e nenhum para guiar os outros: sempre que um pisca, todos os outros são puxados um passo para mais perto de piscar, e aquele puxado até o seu limiar se junta ao que piscou e pisca com ele a partir de então. Renato Mirollo e Steven Strogatz (1990) provaram que tais osciladores, idênticos e cada um acoplado a todos os outros, acabam piscando em uníssono a partir de quase qualquer começo, como fazem os vaga-lumes do Sudeste Asiático e as células marca-passo do coração. A simulação começa os dez em pontos espalhados do seu ciclo; grupos se formam, se fundem e, a partir de 6,24 s, nove períodos depois, todos os dez piscam juntos.

## Estrutura do modelo

- **Dez vaga-lumes, um nó cada:** cada um tem um estado, sua excitação $x$, que sobe em direção a um limiar de 1 pela equação 1.1 do artigo, o modelo de Peskin de uma célula marca-passo. Os valores iniciais foram sorteados entre 0 e 1 e ordenados, de 0,114032 para Firefly 1 a 0,875288 para Firefly 10, como fez a simulação do artigo.
- **Sua piscada, uma reinicialização própria:** quando $x$ passa de 1, $x^{+} = 0$. O ↯ ao lado de cada nome na tela a lista.
- **Pulsos, uma relação entre cada par:** 45 relações, cada uma com duas reinicializações, uma para cada extremidade. Quando qualquer um dos dois vaga-lumes pisca, o $x$ do outro salta $\varepsilon$ para cima ou, se isso o levasse a 1 ou além, ele é absorvido: vai a 0 junto com o que piscou. Cada uma lê os valores logo antes do instante. Na tela, as relações desenham o grafo completo, cada rótulo marcado com ↯.
- **Parâmetros compartilhados:** **Drive** $S_0$ = 2 e **Leak** $\gamma$ = 1, os valores da figura 5 do artigo, usados por cada vaga-lume, e **Pulse strength** $\varepsilon$ = 0,1, usado por cada relação. A intensidade do pulso é **Live**: no aplicativo de desktop ela pode ser mudada durante a simulação, entre 0 e 1.
- **Configuração de simulação “Fifteen periods”:** Adaptive com uma tolerância relativa de 1e-10, um passo global de 0,01 s e uma amostra em cada um, por 10,4 s, quinze períodos próprios de um vaga-lume. Cada piscada é localizada dentro do seu passo e suas reinicializações são aplicadas nesse instante.

## Equações

### Entre piscadas

A excitação de cada vaga-lume sobe como um capacitor se carrega através de um vazamento:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

A partir de 0 ela segue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, subindo rápido no início e depois mais devagar: crescente e côncava, a única coisa que a prova do artigo exige dela. Chega a 1 depois de $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, aqui $\ln 2$ = 0,6931 s, o período de um vaga-lume sozinho. O artigo escreve a mesma curva em função da fase $\phi = t/T$ como $x = f(\phi)$.

### Uma piscada

$$\text{when } x > 1: \qquad x^{+} = 0$$

$$\text{when } x_A > 1: \qquad x_B^{+} = \begin{cases} x_B + \varepsilon & x_B + \varepsilon < 1 \\ 0 & \text{otherwise} \end{cases}$$

a primeira é a reinicialização própria de um vaga-lume, a segunda a de cada relação, escrita uma vez para cada sentido. São a regra 1.2 do artigo, $x_j^{+} = \min(1, x_j + \varepsilon)$, com sua absorção: um vaga-lume levado ao limiar “não podia disparar até a próxima vez que atingisse o limiar” (p. 1654), e daí em diante os dois “agem como um só” (p. 1653). O Konjugate o põe em 0 no mesmo instante que o que piscou, de modo que os dois têm o mesmo estado, até o bit, e piscam juntos em cada instante seguinte. Cada lado direito lê os valores logo antes do instante, como fazem as reinicializações do Konjugate.

**Estado**: $x$ (`x`), excitação, de 0 a 1.

**Parâmetros**: $S_0$ (`drive`), $\gamma$ (`leak`) e $\varepsilon$ (`epsilon`), os três compartilhados.

## Comportamento esperado

A excitação de cada vaga-lume, na aba de resultados do seu cartão, é um dente de serra, e os vaga-lumes se fundem em grupos: dez grupos viram nove em 0,118 s, oito em 0,143 s, sete em 0,210 s e cinco em 0,256 s, onde uma piscada absorve dois de uma vez. Cinco viram quatro em 0,554 s e três em 1,204 s: Firefly 1 sozinho, Firefly 2 a 6 e Firefly 7 a 10, no início a cerca de um terço de período um do outro. Eles mantêm a distância por seis períodos, mas o espaçamento fica menos uniforme de um ciclo para o outro, com Firefly 1 se aproximando do grupo à sua frente, até que uma piscada de Firefly 2 a 6 o absorve em 5,603 s. Em 6,2354 s, 8,996 períodos após o início e depois de 103 piscadas, uma piscada de Firefly 7 a 10 absorve os outros seis, e todos os dez piscam juntos pelo resto da simulação.

Grupos distribuídos por igual no ciclo são o estado repulsor do artigo: para pulsos fracos, seu ponto fixo tem os osciladores igualmente espaçados em fase (p. 1658), e um começo perto dele é afastado dele, devagar no início, como os três grupos aqui.

O Konjugate avisa uma vez: “Excitation teve duas reinicializações em 0.554436311 s; foi tomada a primeira da lista.” A partir desse instante, um grupo de vaga-lumes pisca junto, e os pulsos de todos os seus membros chegam a cada outro vaga-lume no mesmo instante. O Konjugate toma um deles, então a piscada de um grupo eleva os outros em $\varepsilon$, qualquer que seja o seu tamanho. As simulações do próprio artigo os somavam (p. 1654), e ele prova a sincronização nos dois casos: “parece improvável que 10 vaga-lumes piscando simultaneamente tivessem 10 vezes o efeito de um” (p. 1655).

Dois vaga-lumes, a seção 2 do artigo, a partir de simulações do Konjugate do mesmo modelo com dois nós:

- Observe o par logo depois que A pisca e leia a fase $\phi$ de B: a observação seguinte dá a aplicação de retorno $R(\phi)$. Os valores do Konjugate coincidem com a fórmula do artigo, $R = h(h(\phi))$ com $h(\phi) = g(\varepsilon + f(1 - \phi))$, até 4e-14 em cada fase.
- Com $\varepsilon$ = 0,1, $R$ tem um ponto fixo, $\phi^*$ = 0,550996, e sua inclinação ali é 1,151876: maior que 1, então ele repele, como diz a proposição 2.2 do artigo. Começando a um milionésimo de $\phi^*$, o par se sincroniza depois de 83 piscadas de A.
- Com a família de curvas 2.15 do artigo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ no lugar da equação acima, $R$ é uma reta de inclinação $\lambda^2 = e^{2 b \varepsilon}$ (equação 2.13), e seu ponto fixo é a equação 2.17. Para b = 1, 3 e 10 com $\varepsilon$ de 0,02 a 0,9, as simulações do Konjugate dão o ponto fixo até 4e-13, a figura 4 do artigo, e a inclinação até 2e-11 onde ela fica abaixo de 1000; com b = 10 e os pulsos mais fortes a inclinação chega a 7e7 e, medida a partir de dois começos próximos, guarda só três algarismos.
- O número de piscadas até sincronizar, a partir de 0,001 do ponto fixo, vezes $\varepsilon b$, fica entre 3,0 e 3,3 nessas simulações: o tempo até sincronizar é inversamente proporcional a $\varepsilon b$, a equação 2.16 do artigo.

Muitos vaga-lumes: a partir de 20 começos aleatórios para cada caso de 2, 5, 10, 20 e 30 vaga-lumes e intensidades de pulso de 0,1, 0,2 e 0,3, cada uma das 300 simulações do Konjugate se sincroniza. Dobrar a intensidade do pulso reduz o tempo mais ou menos à metade, e mais vaga-lumes levam só um pouco mais: com 0,1 a mediana é de 10,4 períodos para dez vaga-lumes e 11,5 para trinta.

A figura 5 do artigo é uma simulação de 100 osciladores com $S_0$ = 2, $\gamma$ = 1 e $\varepsilon$ = 0,3, sincronizados em 9 períodos. As simulações do Konjugate dessa configuração, 100 vaga-lumes e 4950 relações, se sincronizam depois de 1,28 a 10,39 períodos a partir de dez começos aleatórios, mediana 5,17. Elas chegam lá de outro jeito: como cada piscada eleva os outros em 0,3, qualquer vaga-lume a menos de 0,3 do seu limiar é absorvido, então cada simulação está reduzida a dois grandes grupos ao fim do primeiro período, 58 e 42 vaga-lumes no primeiro começo. Como a piscada de um grupo conta uma vez, dois grupos são os dois vaga-lumes acima, com $\varepsilon$ = 0,3, até que um absorva o outro. O crescimento gradual da figura também não decorre da sua legenda: com 0,3 por oscilador e pulsos somados, a primeira piscada já absorveria os trinta e poucos osciladores a menos de 0,3 do limiar, e qualquer grupo de quatro piscando junto envia um pulso de 1,2, o bastante para absorver todos os outros, de modo que os cem piscariam juntos dentro do primeiro período. Seu crescimento lento parece com pulsos somados de 0,003 por oscilador, 0,3 dividido entre os cem. O Konjugate não pode somar pulsos que chegam no mesmo instante, então a figura em si não é reproduzida aqui.

## Simplificações

- Os vaga-lumes são idênticos e cada um vê todos os outros, como no artigo. Com ritmos diferentes ou vendo só alguns vizinhos, a sincronização não é garantida.
- Um pulso é instantâneo: nenhum atraso entre a piscada de um vaga-lume e a resposta dos outros, e nenhum tempo depois de uma piscada em que um vaga-lume ignore os outros.
- A piscada de um grupo conta uma vez: os pulsos de vaga-lumes que piscam no mesmo instante não se somam (veja Comportamento esperado).
- Um vaga-lume absorvido por um pulso não pisca nesse instante, a convenção do artigo. Escrito como o salto simples $x_B^{+} = x_B + \varepsilon$, um vaga-lume absorvido passaria de 1 e piscaria na rodada seguinte do mesmo instante, e seus pulsos chegariam também ao vaga-lume que acabou de piscar e voltou a 0, então os dois deixariam esse instante a $\varepsilon$ um do outro. Os dez vaga-lumes então nunca se sincronizam: depois de 30 períodos ainda são três grupos.
- $x$ não tem unidade, e o tempo está em segundos com um período de $\ln 2$ s, como na figura 5 do artigo.

## Fontes

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: o modelo e seu acoplamento por pulsos, a absorção, a aplicação de retorno de dois osciladores e seu ponto fixo, a família de curvas solúvel e a prova de que quase todo começo termina em sincronia.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: o modelo integra-e-dispara do marca-passo do coração em que o artigo se baseia, equação 1.1.
