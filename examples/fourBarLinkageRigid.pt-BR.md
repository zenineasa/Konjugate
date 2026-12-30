<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage Rigid

## Visão geral

A versão rígida do Four Bar Linkage, ao lado da versão com molas. A mesma geometria manivela-balancim, a mesma manivela de velocidade ajustável ao vivo, mas as duas barras são exatas: o pino biela-balancim C é posicionado a cada instante onde os comprimentos das duas barras valem, em vez de ser puxado até lá por molas-amortecedores rígidos. O $x$ e o $y$ de C são dois estados encontrados (escritos **encontrado** no cartão dele, “encontrado por 2 condições”), e cada barra é uma relação que não soma nada a nenhum dos pinos e apenas mantém seu comprimento, uma condição listada em **Vale a cada instante** no cartão dela, que o Konjugate satisfaz pelo método de Newton a cada passo. Abra as duas e compare as barras: as da versão com molas se desviam alguns por cento; estas se mantêm dentro da tolerância da resolução.

## Estrutura do modelo

- **Ground pivot A, Ground pivot D:** fixos, como na versão com molas.
- **Crank pin B:** acionado por **Crank drive X/Y** em torno de A na velocidade angular ajustável ao vivo (2 rad/s por padrão), como na versão com molas.
- **Coupler-rocker pin C:** o $x$ e o $y$ dele são estados encontrados, sem equação nem partes próprias; os estados de velocidade continuam no cartão, mas não são usados.
- **Coupler rod:** de B a C, mantendo seu comprimento: a condição $(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2$ com $L_c$ = 3 m.
- **Rocker rod:** de D a C, mantendo seu comprimento: a condição $(x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$ com $L_r$ = 2,5 m.

As duas condições e os dois estados encontrados de C formam um grupo, dois encontrados e duas mantidas, resolvido em conjunto a cada avaliação; a lista **Condições** da barra superior o mostra. A configuração de simulação é a da versão com molas (Euler nó a nó, 0,002 s, o pino da manivela semi-implícito), então a comparação é em condições iguais.

## Equações

### As equações governantes

Uma barra rígida mantém dois pontos a uma distância fixa, que é a restrição que a versão com molas apenas aproxima:

$$|P_C - P_B| = L_c, \qquad |P_C - P_D| = L_r$$

Elevada ao quadrado, para que não seja necessária nenhuma raiz quadrada:

$$(x_C-x_B)^2+(y_C-y_B)^2 = L_c^2, \qquad (x_C-x_D)^2+(y_C-y_D)^2 = L_r^2$$

### Como contribuições de relações e termos-fonte

Nenhuma barra contribui para nenhuma equação: cada relação mantém seu comprimento como uma condição, e as duas condições juntas encontram $x_C$ e $y_C$, sem que nenhuma pertença a uma das coordenadas, pelo método de Newton. A manivela é como na versão com molas:

$$\dot{x}_B=-\omega(y_B-y_A), \qquad \dot{y}_B=\omega(x_B-x_A)$$

## Comportamento esperado

O pino B traça o círculo em torno de A, e C segue a clássica curva de biela, oscilando para lá e para cá, como na versão com molas. Em uma simulação de 5 s, a biela fica dentro de cerca de $3\times10^{-10}$ e o balancim dentro de cerca de $1.4\times10^{-10}$ dos comprimentos (em termos relativos), e C fica a cerca de $10^{-9}$ m de onde os círculos em torno de B e D se encontram, no ramo superior onde começa. Na versão com molas, com a mesma configuração de simulação, a biela se desvia até 2,66 % e o balancim até 2,40 %. A versão rígida não tem molas rígidas, então também não tem o limite de passo que elas impõem.

## Simplificações

O mecanismo se move no plano; $z$ e os estados de orientação são mantidos, mas não usados, como na versão com molas. C não tem massa na versão rígida: fica onde as barras o colocam, então o modelo é cinemático, sem forças nas barras. O método de Newton segue o ramo em que C começa; um mecanismo levado a passar por uma posição em que as barras se alinham não teria ali uma resposta única, e este nunca chega a ela. A leve deriva da manivela para fora com Euler explícito, relatada na versão com molas, também está presente aqui, mas as próprias barras continuam exatas.
