<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Firefly Synchrony

## Visão geral

Dez vaga-lumes, cada um piscando no seu próprio ritmo, e nenhum para guiar os outros: sempre que um pisca, todos os outros são puxados um passo para mais perto de piscar, e aquele puxado até o seu limiar se junta ao que piscou e pisca com ele a partir de então. Renato Mirollo e Steven Strogatz (1990) provaram que tais osciladores, idênticos e cada um acoplado a todos os outros, acabam piscando em uníssono a partir de quase qualquer começo, como fazem os vaga-lumes do Sudeste Asiático e as células marca-passo do coração. A simulação começa os dez em pontos espalhados do seu ciclo; grupos se formam, se fundem e, a partir de 1,71 s, dois períodos e meio depois, todos os dez piscam juntos.

## Estrutura do modelo

- **Dez vaga-lumes, um nó cada:** cada um tem um estado, sua excitação $x$, que sobe em direção a um limiar de 1 pela equação 1.1 do artigo, o modelo de Peskin de uma célula marca-passo. Os valores iniciais foram sorteados entre 0 e 1 e ordenados, de 0,114032 para Firefly 1 a 0,875288 para Firefly 10, como fez a simulação do artigo.
- **Sua piscada, uma reinicialização própria:** quando $x$ é 1 ou mais, $x^{+} = 0$. O ↯ ao lado de cada nome na tela a lista.
- **Pulsos, uma relação entre cada par:** 45 relações, cada uma com duas reinicializações, uma para cada extremidade. Quando o $x$ de qualquer um dos dois vaga-lumes sobe através de 1, o $x$ do outro salta para cima em $\varepsilon$, a menos que ele também esteja piscando nesse instante. Os pulsos de vaga-lumes que piscam juntos se somam. Um que um pulso leva a 1 ou mais é absorvido: sua própria reinicialização o leva a 0 com os que piscaram, e ele não envia pulso, pois saltou para 1 e não subiu através de 1. Cada uma lê os valores logo antes do instante. Na tela as relações desenham o grafo completo, cada rótulo marcado com ↯.
- **Parâmetros compartilhados:** **Drive** $S_0$ = 2 e **Leak** $\gamma$ = 1, os valores da figura 5 do artigo, usados por cada vaga-lume, e **Pulse strength** $\varepsilon$ = 0,1, usado por cada relação. A intensidade do pulso é **Live**: no aplicativo de desktop ela pode ser mudada durante a simulação, entre 0 e 1.
- **Configuração de simulação “Fifteen periods”:** Adaptive com uma tolerância relativa de 1e-10, um passo global de 0,01 s e uma amostra em cada um, por 10,4 s, quinze períodos próprios de um vaga-lume. Cada piscada é localizada dentro do seu passo e suas reinicializações são aplicadas nesse instante.

## Equações

### Entre piscadas

A excitação de cada vaga-lume sobe como um capacitor se carrega através de um vazamento:

$$\frac{dx}{dt} = S_0 - \gamma\,x$$

A partir de 0 ela segue $x(t) = \frac{S_0}{\gamma}\left(1 - e^{-\gamma t}\right)$, subindo rápido no início e depois mais devagar: crescente e côncava, a única coisa que a prova do artigo exige dela. Chega a 1 depois de $T = \frac{1}{\gamma}\ln\frac{S_0}{S_0 - \gamma}$, aqui $\ln 2$ = 0,6931 s, o período de um vaga-lume sozinho. O artigo escreve a mesma curva em função da fase $\phi = t/T$ como $x = f(\phi)$.

### Uma piscada

$$\text{when } x \ge 1: \qquad x^{+} = 0$$

$$\text{when } x_A \nearrow 1 \wedge x_B < 1: \qquad x_B^{+} = x_B + \varepsilon$$

a primeira é a reinicialização própria de um vaga-lume, a segunda a de cada relação, escrita uma vez para cada sentido. $x_A \nearrow 1$ lê-se “$x_A$ sobe através de 1”: é verdadeiro no instante em que o fluxo leva $x_A$ para cima através de 1, e nunca quando uma reinicialização o faz saltar até lá. Cada pulso soma $\varepsilon$ (sua reinicialização fica em **soma**, e o cartão de um vaga-lume reúne os nove em um só chip, “+ε de 9 relações”), então um grupo de $k$ vaga-lumes piscando juntos eleva cada um dos outros em $k\varepsilon$, como faziam as simulações do artigo (p. 1654). A condição $x_B < 1$, lida logo antes do instante, deixa de fora um vaga-lume que pisca no mesmo instante: ele vai a 0 com os outros e não é elevado pelos pulsos deles, então um grupo que pisca junto continua junto. Juntas, são a regra 1.2 do artigo, $x_j^{+} = \min(1, x_j + \varepsilon)$, com sua absorção: um vaga-lume levado ao limiar “was not allowed to fire until the next time it reached threshold” (p. 1654), e a partir daí os dois “act as one” (p. 1653). Um vaga-lume que os pulsos levam a 1 ou mais fica com $x \ge 1$ depois deles, então na rodada seguinte do mesmo instante sua própria reinicialização o leva a 0, com o grupo; ele saltou para 1, então seus pulsos não agem. Ele passa a ter o estado do grupo, bit a bit, e pisca com ele em todo instante seguinte.

**Estado**: $x$ (`x`), excitação, de 0 a 1.

**Parâmetros**: $S_0$ (`drive`), $\gamma$ (`leak`) e $\varepsilon$ (`epsilon`), os três compartilhados.

## Comportamento esperado

A excitação de cada vaga-lume, na aba Resultados do seu cartão, é um dente de serra, e os vaga-lumes se fundem em grupos: dez grupos viram nove em 0,118 s, oito em 0,143 s, sete em 0,210 s e cinco em 0,256 s, onde uma piscada absorve dois de uma vez. Daí em diante a piscada de cada grupo eleva os outros em $\varepsilon$ para cada um de seus membros, então os grupos maiores atraem logo o resto: cinco viram quatro em 0,554 s, três em 0,616 s, dois em 1,066 s, e em 1,705 s, 2,46 períodos após o início, uma piscada absorve o último grupo e todos os dez piscam juntos pelo resto da simulação.

Grupos distribuídos por igual no ciclo são o estado repulsor do artigo: para pulsos fracos, seu ponto fixo tem os osciladores igualmente espaçados em fase (p. 1658), e um começo perto dele é afastado dele, devagar no início.

O Konjugate diz no resumo da simulação: “2 impulsos somados de uma vez a Firefly 1 · Excitation em 0,554436 s; ao todo, impulsos foram somados juntos 23 vezes.” A partir daí os pulsos dos membros de um grupo chegam a cada outro vaga-lume no mesmo instante e são somados, como as próprias simulações do artigo os somavam (p. 1654).

Dois vaga-lumes, a seção 2 do artigo, a partir de simulações do Konjugate do mesmo modelo com dois nós:

- Observe o par logo depois que A pisca e leia a fase $\phi$ de B: a observação seguinte dá a aplicação de retorno $R(\phi)$. Os valores do Konjugate coincidem com a fórmula do artigo, $R = h(h(\phi))$ com $h(\phi) = g(\varepsilon + f(1 - \phi))$, até 4e-14 em cada fase.
- Com $\varepsilon$ = 0,1, $R$ tem um ponto fixo, $\phi^*$ = 0,550996, e sua inclinação ali é 1,151876: maior que 1, então ele repele, como diz a proposição 2.2 do artigo. Começando a um milionésimo de $\phi^*$, o par se sincroniza depois de 92 piscadas de A.
- Com a família de curvas 2.15 do artigo, $x' = \frac{e^b - 1}{b}\,e^{-b x}$ no lugar da equação acima, $R$ é uma reta de inclinação $\lambda^2 = e^{2 b \varepsilon}$ (equação 2.13), e seu ponto fixo é a equação 2.17. Para b = 1, 3 e 10 com $\varepsilon$ de 0,02 a 0,9, as simulações do Konjugate dão o ponto fixo até 4e-13, a figura 4 do artigo, e a inclinação até 2e-11 onde ela fica abaixo de 1000; com b = 10 e os pulsos mais fortes a inclinação chega a 7e7 e, medida a partir de dois começos próximos, guarda só três algarismos.
- O número de piscadas até sincronizar, a partir de 0,001 do ponto fixo, vezes $\varepsilon b$, fica entre 3,0 e 3,3 nessas simulações: o tempo até sincronizar é inversamente proporcional a $\varepsilon b$, a equação 2.16 do artigo.

Muitos vaga-lumes: a partir de 20 começos aleatórios para cada caso de 2, 5, 10, 20 e 30 vaga-lumes e intensidades de pulso de 0,1, 0,2 e 0,3, cada uma das 300 simulações do Konjugate se sincroniza. Pulsos mais fortes os sincronizam mais cedo e, como os pulsos de um grupo se somam, mais vaga-lumes também: com 0,1 a mediana é de 6,75 períodos para dois vaga-lumes, 2,08 para dez e 0,97 para trinta.

A figura 5 do artigo é uma simulação de 100 osciladores com $S_0$ = 2, $\gamma$ = 1 e $\varepsilon$ = 0,3, “synchronised by 9 periods”. Simulações do Konjugate dessa configuração, 100 vaga-lumes e 4950 relações, com pulsos que se somam: com $\varepsilon$ = 0,3 para cada vaga-lume, como diz a legenda, todos os dez começos aleatórios se sincronizam dentro do primeiro período, após entre 0,12 e 0,17 de período, pois a primeira piscada absorve todo vaga-lume a menos de 0,3 do limiar e um grupo de quatro já envia 1,2, o bastante para absorver todos os outros. Com 0,003 para cada um, 0,3 dividido entre os cem, eles se juntam como na figura, com grupos se fundindo ao longo de vários períodos: após o primeiro período restam de 60 a 72 grupos e após o terceiro de 30 a 42, e nove dos dez começos aleatórios se sincronizam após 9,3 a 11,5 períodos, o décimo após 19,7; a mediana é de 10,4 períodos, contra os 9 da figura.

## Simplificações

- Os vaga-lumes são idênticos e cada um vê todos os outros, como no artigo. Com ritmos diferentes ou vendo só alguns vizinhos, a sincronização não é garantida.
- Um pulso é instantâneo: nenhum atraso entre a piscada de um vaga-lume e a resposta dos outros, e nenhum tempo depois de uma piscada em que um vaga-lume ignore os outros.
- Um vaga-lume absorvido por um pulso não pisca nesse instante, a convenção do artigo. Escrito com um nível, $x_A > 1$, em vez do cruzamento $x_A \nearrow 1$, um vaga-lume absorvido pulsaria na rodada seguinte do mesmo instante, empurrando o grupo que acabou de piscar e voltar a 0, e os dois sairiam desse instante separados. Sem a condição $x_B < 1$, os membros de um grupo que pisca junto elevariam uns aos outros logo depois de ir a 0, enquanto um vaga-lume que eles absorvem fica em 0, então ele seria absorvido de novo a cada piscada e nunca se juntaria a eles. Os dez vaga-lumes então não se sincronizam: escritos com níveis, ainda são seis grupos após 30 períodos, e sem a condição dois grupos após 15.
- $x$ não tem unidade, e o tempo está em segundos com um período de $\ln 2$ s, como na figura 5 do artigo.

## Fontes

- R. E. Mirollo, S. H. Strogatz (1990), [Synchronization of pulse-coupled biological oscillators](https://doi.org/10.1137/0150098), SIAM Journal on Applied Mathematics 50(6), 1645–1662: o modelo e seu acoplamento por pulsos, a absorção, a aplicação de retorno de dois osciladores e seu ponto fixo, a família de curvas solúvel e a prova de que quase todo começo termina em sincronia.
- C. S. Peskin (1975), Mathematical Aspects of Heart Physiology, Courant Institute of Mathematical Sciences, New York University, pp. 268–278: o modelo integra-e-dispara do marca-passo do coração em que o artigo se baseia, equação 1.1.
