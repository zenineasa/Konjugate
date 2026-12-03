<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Lorenz-96 Ring

## Visão geral

Quarenta valores ao redor de um anel, cada um empurrado por uma forçante constante, amortecido e carregado pelos vizinhos: a pequena “atmosfera” que Edward Lorenz escreveu em 1995 para estudar com que rapidez as previsões do tempo perdem qualidade. Com uma forçante de 8 ela é caótica, um erro pequeno dobra em cerca de 0,42 unidade de tempo (Sakov e Oke; 2,1 dias com os 5 dias por unidade de Lorenz), e tornou-se o teste padrão dos métodos que os centros meteorológicos usam para manter uma previsão em sintonia com as observações. Execute-a como está para ver ondas crescerem a partir de um anel em repouso; acompanhe uma gravação de leituras ruidosas com o estimador do gêmeo em tempo real para ver uma previsão mantida no rumo, incluindo os pontos que ninguém lê.

## Estrutura do modelo

- **Site 1 a Site 40:** um nó por ponto do anel, cada um com seu valor $x$ e uma cópia do valor do vizinho da esquerda (`left`).
- **Três relações para cada ponto:** do vizinho da direita, $x_{k+1}$ vezes a cópia que o ponto guarda de $x_{k-1}$; do vizinho da esquerda, menos $x_{k-1}$ vezes a cópia própria desse vizinho, $x_{k-2}$; e uma que define a cópia do ponto como o valor do vizinho da esquerda. 120 ao todo.
- **Termo próprio de cada ponto:** a forçante menos seu valor, $F - x_k$.
- **Parâmetro compartilhado:** a forçante `forcing`, 8, **Live**, de modo que no aplicativo de desktop ela pode ser mudada enquanto a execução avança (de 0 a 16).
- **Configuração de execução “30 time units”:** Adaptativo (Dormand–Prince) com tolerância relativa de 1e-8, passo global de 0,001 e uma amostra a cada 0,01. Execute-a por 30. Os valores não têm unidade; uma unidade de tempo são os 5 dias que Lorenz lhe deu, escrita como um segundo.
- **Estado inicial:** cada ponto em 8, o estado estacionário do anel, e Site 1 (vermelho) em 8,01.
- **Configuração do gêmeo em tempo real:** guardada com o exemplo para a gravação `lorenz96Readings.csv` (abaixo): a leitura de cada ponto, de `site1` a `site40`, associada a seu valor e estimada, de modo que **Gêmeo em tempo real** abre com ela pronta.

## Equações

### As equações de balanço

O modelo de Lorenz, para $k = 1, \dots, 40$ ao redor do anel ($x_0 = x_{40}$, $x_{-1} = x_{39}$, $x_{41} = x_1$):

$$\frac{dx_k}{dt} = \left(x_{k+1} - x_{k-2}\right) x_{k-1} - x_k + F$$

Os termos quadráticos levam os valores ao redor do anel, como uma advecção, e conservam a energia total $\tfrac{1}{2}\sum x_k^2$; o termo linear a amortece e a forçante a alimenta.

### Como contribuições de relações e termos-fonte

Uma relação no Konjugate liga dois nós, e o termo quadrático multiplica valores de três pontos diferentes do próprio $k$. Por isso cada ponto guarda uma cópia do valor do vizinho da esquerda, $\ell_k = x_{k-1}$, e o termo é dividido entre os dois vizinhos:

$$\frac{dx_k}{dt} = \underbrace{x_{k+1}\,\ell_k}_{\text{do ponto } k+1} \; \underbrace{-\,x_{k-1}\,\ell_{k-1}}_{\text{do ponto } k-1} \; \underbrace{-\,x_k + F}_{\text{termo próprio}}$$

A cópia é um Update: é definida ao fim de cada passo global, então dentro de um passo mantém o valor do início do passo, e um vizinho é lido até um passo atrasado. Com o passo global de 0,001 isso afasta o anel do Lorenz-96 exato em 0,002 (média quadrática sobre os pontos) após 0,05, o tempo entre leituras no gêmeo abaixo, e em 0,09 após uma unidade de tempo; uma execução exata iniciada a 0,002 de distância se afastou 0,035 após uma unidade de tempo. Um passo global maior torna a diferença proporcionalmente maior. Cada ponto deixa seus Updates se acomodarem, de modo que um valor colocado de fora (o estimador do gêmeo movendo suas cópias) tem sua cópia redefinida na hora.

## Comportamento esperado

Do repouso em 8 com Site 1 empurrado, o empurrão cresce ao redor do anel: em $t = 1$ os valores ficam entre 4,4 e 10,9 e em $t = 2$ entre −7,8 e 10,2, e daí em diante é caótico. Depois de $t = 10$ os valores têm média 2,46 e desvio padrão 3,69 (Sakov e Oke: 2,34 e 3,66, numa execução muito mais longa). Baixe a forçante durante a execução para ver o que Lorenz descreve: com forçantes muito pequenas cada ponto decai ao valor estacionário $F$, com um pouco maiores a maioria das execuções se repete, e com maiores ainda o anel é caótico.

O experimento gêmeo de Sakov e Oke: uma execução “verdadeira” do anel, a partir de um estado no seu atrator, lida em cada ponto a cada 0,05 com ruído de 1 por 50 unidades de tempo, é `examples/dataSources/lorenz96Readings.csv`. O exemplo guarda para ela a configuração de um gêmeo em tempo real: **Estimar** em cada ponto com esse ruído, 40 membros, um passo a cada leitura, e cada ponto pode derivar 0,06 por passo além do que o modelo diz (16,1 por hora, como a visão de engenharia escreve). Na janela do gêmeo, **Demonstrações** › **Um anel caótico** abre o exemplo e reproduz a gravação para ele tão rápido quanto o gêmeo consegue acompanhar, cerca de três minutos, já que cada passo leva mais tempo que os 0,05 de dados que cobre. O aviso de deriva fica desligado: num anel caótico o modelo sozinho se afasta das leituras em um ou dois segundos, faça o gêmeo o que fizer, então o aviso estaria sempre ligado. O que diz que o gêmeo funciona é quão perto sua estimativa fica da verdade, e medir isso exige uma verdade conhecida; na sala, o salto de cada ponto a cada passo fica dentro da dispersão de suas leituras. Ainda assim, um ponto aparece de vez em quando inclinado acima ou abaixo de suas leituras, pelo mesmo motivo, e depois volta; a estimativa segue em sintonia. Em média sobre os passos após 20 unidades de tempo, a estimativa do gêmeo fica a 0,30 da verdade (média quadrática sobre os pontos), um terço do erro próprio das leituras, 1,0; um palpite pela média de longo prazo ficaria a 3,6. Um filtro de Kalman por conjuntos independente em NumPy, com a mesma deriva, dá 0,290 ± 0,017 em cinco execuções com as mesmas leituras. O filtro de Sakov e Oke, que multiplica o espalhamento dos membros por 1,06 após cada passo no lugar da deriva, dá 0,22 (0,217 com estas leituras). Com deriva de 0,03 a execução do gêmeo manteve o rumo (0,34), mas uma das cinco execuções em NumPy o perdeu; com mais deriva o erro do gêmeo cresce (0,33 com 0,1, 0,44 com 0,25). Com 28 membros uma deriva de 0,06 perde o rumo e 0,1 dá 0,47, contra 0,24 com a inflação de 1,08 de Sakov e Oke. Lendo só um ponto a cada dois, uma deriva de 0,06 perde o rumo; com 0,1 o gêmeo fica a 0,43 da verdade nos pontos que lê e a 0,51 nos que nunca lê (uma inflação de 1,10 dá 0,36 e 0,43).

## Simplificações

- Um vizinho é lido até um passo global atrasado (acima). O exemplo usa um passo de 0,001; um passo de 0,01 tornaria a diferença dez vezes maior.
- Os valores de Lorenz são adimensionais e não representam nenhuma grandeza específica; o anel é uma bancada de testes, não um modelo do tempo.
- O estimador do gêmeo é um filtro de Kalman por conjuntos estocástico, como na literatura com que é comparado, mas alarga seu conjunto somando uma deriva aleatória a cada membro, não multiplicando o espalhamento (inflação), e não tem localização. Seus números são comparados com os publicados para o mesmo número de membros e leituras, sem afirmar que seja o mesmo método.

## Fontes

- E. N. Lorenz (1996), [Predictability: a problem partly solved](https://www.ecmwf.int/en/elibrary/75462-predictability-problem-partly-solved), Seminar on Predictability, 4–8 de setembro de 1995, ECMWF, 1–18: o modelo e sua unidade de tempo de 5 dias.
- E. N. Lorenz, K. A. Emanuel (1998), [Optimal sites for supplementary weather observations: simulation with a small model](https://doi.org/10.1175/1520-0469(1998)055%3C0399:OSFSWO%3E2.0.CO;2), Journal of the Atmospheric Sciences 55, 399–414: o anel de 40 com forçante de 8.
- P. Sakov, P. R. Oke (2008), [A deterministic formulation of the ensemble Kalman filter: an alternative to ensemble square root filters](https://doi.org/10.1111/j.1600-0870.2007.00299.x), Tellus A 60, 361–371: o experimento gêmeo com cada ponto lido a cada 0,05, e os erros do filtro de Kalman por conjuntos nele (suas figs. 4 e 5); tempo de duplicação do modelo, e média e desvio padrão numa execução longa.
- P. N. Raanes e outros, [DAPPER](https://github.com/nansencenter/DAPPER) (licença MIT): as configurações e os erros de Sakov e Oke, montados em `dapper/mods/Lorenz96/sakov2008.py`.
- G. Burgers, P. J. van Leeuwen, G. Evensen (1998), [Analysis scheme in the ensemble Kalman filter](https://doi.org/10.1175/1520-0493(1998)126%3C1719:ASITEK%3E2.0.CO;2), Monthly Weather Review 126, 1719–1724: o filtro com observações perturbadas que o gêmeo usa.
