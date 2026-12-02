<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Tank Calibration

## Visão geral

Um tanque de 50 kg de água é aquecido por um aquecedor elétrico de 1 kW e perde calor para o cômodo, mas os dois números que decidem como ele se comporta (quanto calor é preciso para aquecer o tanque, e com que rapidez ele deixa o calor escapar) não são bem conhecidos. Este exemplo serve para experimentar o Ajuste de parâmetros: o modelo começa com estimativas erradas para os dois, e são dadas oito horas de temperaturas da água medidas para que o ajuste recupere os valores certos.

## Estrutura do modelo

- **Water tank:** a temperatura da água, começando nos 293,15 K do cômodo
- **Electric heater:** um fluxo de calor fixo de 1 kW
- **Ambient air:** uma fronteira de temperatura fixa em 293,15 K
- **Heater input / Ambient heat loss:** as duas relações térmicas, ambas alterando a temperatura do tanque
- **Water thermal capacitance:** um *parâmetro compartilhado*, usado pelas duas relações, então ajustá-lo altera as duas de uma vez
- **Heat loss coefficient:** um parâmetro da relação Ambient heat loss

As duas incógnitas já estão marcadas como **Ajustável**, com a faixa que cada uma pode assumir: a capacitância entre 100.000 e 600.000 J/K, o coeficiente de perda de calor entre 2 e 60 W/K. O modelo começa das estimativas de 300.000 J/K e 10 W/K.

## Equações

O tanque aquece pelo aquecedor e troca calor com o cômodo:

$$C\dot{T} = Q_{heater} - UA(T-T_{ambient})$$

Como as duas relações, cada uma somando à temperatura do tanque:

$$\dot{T} = \frac{Q_{heater}}{C} \quad\text{— \textbf{Heater input}}$$

$$\dot{T} = \frac{UA(T_{ambient}-T)}{C} \quad\text{— \textbf{Ambient heat loss}}$$

O tanque aquece de início a $Q/C$, qualquer que seja a perda, e se estabiliza em $T_{ambient} + Q/UA$. Então a parte inicial das medições diz quanto é $C$, e a parte final diz quanto é $UA$, e é por isso que os dois podem ser encontrados a partir de uma simulação.

## Calibrando

1. **Salve as medições.** Copie a tabela abaixo para um arquivo de texto e salve-o como `tank.csv`. Cada linha é uma medição a cada 10 minutos durante oito horas.
2. **Abra o Ajuste de parâmetros** pela barra de ferramentas e escolha `tank.csv`. A coluna `tankTemperature` é associada à *Water temperature* do tanque pelo nome, e as duas incógnitas aparecem como parâmetros ajustáveis com suas faixas.
3. **Ajustar.** Antes de começar, o cartão cronometra uma simulação e diz quanto tempo o ajuste inteiro deve levar. Durante a execução, o gráfico mostra a perda de cada simulação tentada e a melhor até agora, com os melhores valores encontrados ao lado. Este modelo é pequeno, então o otimizador padrão termina em uma fração de segundo.
4. **Revise.** Os valores ajustados devem ficar perto de **209.000 J/K** e **20 W/K**, que são os valores com que as medições foram feitas; o gráfico compara as temperaturas medidas com as do modelo. Pressione **Aplicar valores ajustados** para colocá-los no modelo, e execute-o para vê-lo acompanhar os dados.
5. **Para observar uma busca mais longa,** escolha o otimizador global (ISRES) e permita 20.000 simulações. O gráfico então se preenche enquanto ele busca, e os números ao lado continuam mudando. Pressione **Parar e usar o melhor até agora** quando quiser: os melhores valores encontrados são mantidos e podem ser aplicados, mesmo com a busca interrompida.

```csv
time,tankTemperature
0,292.99
600,296.12
1200,298.58
1800,301.30
2400,303.96
3000,306.03
3600,308.22
4200,310.14
4800,311.93
5400,313.77
6000,315.47
6600,317.18
7200,318.41
7800,320.03
8400,321.32
9000,322.45
9600,323.76
10200,324.87
10800,325.97
11400,326.92
12000,327.88
12600,328.69
13200,329.57
13800,330.36
14400,330.98
15000,331.67
15600,332.31
16200,332.99
16800,333.68
17400,334.23
18000,334.51
18600,335.34
19200,335.71
19800,336.24
20400,336.61
21000,336.91
21600,337.06
22200,337.65
22800,337.88
23400,338.14
24000,338.79
24600,338.79
25200,339.00
25800,339.36
26400,339.47
27000,339.52
27600,339.97
28200,339.94
28800,340.30
```

## Comportamento esperado

A partir das estimativas iniciais, o modelo aquece devagar demais e se estabiliza alto demais, bem longe das medições. Depois do ajuste, ele passa por elas dentro do ruído das medições, de cerca de 0,15 K, aquecendo de 293 K até cerca de 340 K no fim das oito horas e ainda subindo devagar rumo a 343 K.

## Experimente um objetivo em vez disso

O mesmo cartão pode ajustar rumo a uma meta em vez de rumo a dados. Escolha **Otimizar um objetivo**, defina a meta como **Maximizar** e escreva o objetivo no editor, que funciona como a equação de uma relação: clique em **final** em Resumos, depois clique em Water tank · Water temperature em Estados, para que ele seja o valor final da temperatura da água. Defina cada simulação para durar 28800 s com um passo de 600 s e execute: a busca leva os dois parâmetros aos limites inferiores, já que uma massa térmica menor aquece mais rápido e um coeficiente de perda menor deixa escapar menos calor, e o gráfico de progresso mostra a temperatura final subindo em vez de uma perda caindo. Adicione um limite com o sinal de mais ao lado de Limites, como o max da temperatura da água ficar no máximo em 340, e execute de novo para ver a busca se acomodar logo abaixo dele. Aplique um resultado só se quiser mantê-lo; o modelo calibrado é o que deve ser mantido.

## Escreva o objetivo como programa

Algumas metas não são uma fórmula: quanto tempo a água leva para se acomodar perto de uma temperatura, ou quanto ela a ultrapassa. Em **Otimizar um objetivo**, escolha **Programa Python** (ou **Programa C++**) e comece por um dos modelos. **Erro quadrático em relação aos dados medidos** é a calibração de novo, escrita como programa: adicione os dados medidos, mantenha suas duas chaves ligadas a Water tank · Water temperature e à coluna medida, e execute, e ele encontra os mesmos 209000 J/K e 20 W/K. **Tempo de acomodação até um alvo** lê uma chave, a resposta, e retorna quanto tempo depois do início ela fica dentro de 2 % do alvo; defina o alvo no programa, ligue a chave à temperatura da água, escolha **Minimizar** e execute para ver qual tanque se acomoda primeiro. O programa roda em um processo próprio, iniciado uma vez para todo o ajuste, então um erro nele faz falhar uma tentativa, com a mensagem mostrada, e nunca o aplicativo.

## Simplificações

A água é perfeitamente misturada, a temperatura do cômodo e a potência do aquecedor ficam fixas, e as medições são sintéticas: a própria saída do modelo com os valores verdadeiros, mais um pouco de ruído aleatório.
