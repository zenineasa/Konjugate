<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Quarter Car Co-Simulation

## Visão geral

Um quarto de carro, a carroceria sobre a suspensão e a roda sobre o pneu, passando por um degrau de 10 cm na estrada e dividido em dois simuladores que só trocam valores a cada macropasso: o problema de referência de cossimulação de Sadjina, Kyllingstad, Skjong e Pedersen (2017). Cada simulador avança sozinho entre as trocas, então os dois nunca concordam exatamente sobre a energia que passa entre eles, e o acoplamento acrescenta energia que nenhuma parte do carro guarda. O exemplo mede essa energia enquanto roda, a partir dos quatro valores que os dois simuladores trocam e de mais nada.

## Estrutura do modelo

- **Chassis (S1):** só a massa da carroceria, com sua posição e sua velocidade. Sua entrada é a força da suspensão, mantida durante cada macropasso; sua saída é sua velocidade.
- **Suspension and wheel (S2):** a mola e o amortecedor da suspensão, a roda e o pneu na estrada, com a posição da carroceria que ele mesmo integra, a posição e a velocidade da roda, a velocidade da carroceria que recebeu e a força da suspensão que informa. Avança em 10 subpassos por macropasso, como o Euler explícito do artigo com um micropasso de um décimo do macropasso.
- **Coupling energy:** a energia que o acoplamento acrescentou, com os dois valores de acoplamento do passo anterior.
- **Quatro relações:** a força da suspensão para a carroceria, a velocidade da carroceria para S2 e os valores de acoplamento para a verificação de energia.
- **Parâmetros compartilhados:** cada constante em um só lugar na tabela de parâmetros. A altura da estrada está **Ao vivo**: no aplicativo para desktop, ela pode ser mudada durante a simulação, e cada mudança de altura é um novo degrau em que o acoplamento pode errar.
- **Configuração de simulação “Macro step 1 ms”:** Euler, node by node, com um passo global de 1 ms, o macropasso, e uma amostra a cada macropasso. Rode-a por 4 s. Cada nó lê os outros como estavam no início do passo global, o que é exatamente uma cossimulação com as entradas constantes durante cada macropasso; mude o passo global para mudar o macropasso.

## Equações

### As equações de balanço

O quarto de carro (a eq. 18 do artigo), com $z_c$ e $z_w$ as alturas da carroceria e da roda e $z$ a da estrada:

$$m_c\,\ddot{z}_c = -F_c, \qquad m_w\,\ddot{z}_w = -k_w\,(z_w - z) + F_c$$

$$F_c = k_c\,(z_c - z_w) + d_c\,\mathrm{sign}(\dot{z}_c - \dot{z}_w)\,|\dot{z}_c - \dot{z}_w|^{2/(1+2 n_d)}$$

S1 recebe $F_c$ e devolve $\dot{z}_c$; S2 recebe $\dot{z}_c$ e devolve $F_c$ (eq. 20). Cada um mantém o que recebeu de $t_i$ a $t_{i+1}$. A energia que o acoplamento acrescenta no macropasso é

$$\Delta E_{i+1} = \left[\dot{z}_c(t_i)\,F_c(t_{i+1}) - F_c(t_i)\,\dot{z}_c(t_{i+1})\right]\Delta t$$

a energia residual do artigo (sua eq. 10) com o sinal de energia acrescentada: zero quando o acoplamento repassa exatamente o que recebe.

### Como contribuições de relações e termos-fonte

- O termo-fonte próprio da carroceria dá $\dot{z}_c = v_c$; a relação vinda de S2 dá $\dot{v}_c = -F_c/m_c$, com $F_c$ como S2 o informou no início do passo.
- Os termos-fonte próprios de S2 dão $\dot{z}_c = u$, $\dot{z}_w = v_w$ e $\dot{v}_w = (k_w (z - z_w) + F)/m_w$, com $F$ a força da mola e do amortecedor a partir de seus próprios estados e da velocidade recebida $u$, e definem a força informada pela mesma fórmula ao fim de cada passo.
- A relação vinda da carroceria define $u$, a velocidade que S2 mantém no passo seguinte.
- A verificação de energia guarda $u$ e $F$ do passo anterior e soma $u_{\text{before}}\,F - F_{\text{before}}\,u$ como sua taxa, de modo que acumula a energia com um macropasso de atraso.

**Parâmetros**: `mc` 400 kg, `mw` 40 kg, `kc` 15.000 N/m, `kw` 150.000 N/m, `dc` 1.000 N s/m, `nd` 0,5 (amortecimento linear) e a altura da estrada `road` 0,1 m, a tabela II do artigo. Tudo começa em repouso na altura 0, então a mola do pneu guarda 750 J no início.

## Comportamento esperado

A carroceria sobe até 16,2 cm após 0,48 s e volta a ficar a menos de 1 mm dos 10 cm do degrau aos 3,94 s. Nesses 4 s com um macropasso de 1 ms, a energia do acoplamento chega a 6,35 J, contra 750 J guardados no pneu no início. O artigo informa 6,4 J. Desses, 5,48 J são acrescentados no primeiro meio segundo, enquanto passa mais energia entre os dois simuladores.

Comparada ao mesmo quarto de carro como um único modelo, rodado com Adaptive a uma tolerância relativa de 1e-12, a potência que a carroceria passa à suspensão, $\dot{z}_c F_c$, erra em média 1,23 W nos 4 s, e vale em média 0,39 W onde o modelo único não dá nenhuma. O artigo informa 1,3 W e 0,4 W. Metade da potência por passo da verificação de energia, que o artigo usa para estimar o primeiro erro só a partir dos valores de acoplamento, vale em média 1,15 W. Com o amortecedor não linear do artigo ($d_c$ = 900, $n_d$ = 1,5), rodado por 2 s, os três valores são 0,60 W, 3,6 W e 4,8 J; o artigo informa 1, 4 e 5 com um algarismo.

O erro cresce na mesma proporção que o macropasso: a 0,1 ms a potência erra em média 0,121 W, a 1 ms 1,23 W e a 10 ms 14,5 W, como mostra a figura 4 do artigo. Rodada por tempo suficiente, a cossimulação se amortece com um macropasso de 53,0 ms e cresce sem fim com 53,5 ms. O artigo diz que ela fica instável por volta de 58,5 ms; em uma simulação de 4 s, a maior força do último segundo passa pela primeira vez a maior do primeiro segundo entre 58,5 e 59 ms.

## Simplificações

- A estrada é um único degrau no início, como no artigo; o carro não se desloca ao longo dela.
- A saída de S1, a velocidade da carroceria sob uma força mantida, é exata: o Euler explícito integra exatamente uma aceleração constante. Só S2 comete um erro próprio, com seus 10 subpassos de Euler.
- A verificação de energia usa a regra do retângulo do artigo, um valor por macropasso, e o soma com um macropasso de atraso.
- A eq. 10 do artigo tomada ao pé da letra, $-\mathbf{u}(t_i)\cdot\mathbf{y}(t_{i+1})$ com a entrada $-F_c$ de S1, dá os mesmos 6,35 J com o sinal oposto; a energia que o artigo informa como acrescentada é esta.
- O artigo não diz quanto tempo dura o caso linear; 4 s, a duração da sua figura 6, dão os seus números.
- O macropasso adaptativo do artigo, o método que ele propõe, não faz parte deste exemplo: aqui todos os macropassos são iguais.

## Fontes

- S. Sadjina, L. T. Kyllingstad, S. Skjong, E. Pedersen (2017), [Energy conservation and power bonds in co-simulations: non-iterative adaptive step size control and error estimation](https://doi.org/10.1007/s00366-016-0492-8), Engineering with Computers 33, 607–620 ([preprint](https://arxiv.org/abs/1602.06434)): o problema de referência, sua divisão em dois simuladores, seus parâmetros, a energia residual e seus resultados com um macropasso constante.
