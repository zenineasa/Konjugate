<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Four Bar Linkage

## Visão geral

Quatro pontos no espaço 3D, dois deles fixos, um acionado por uma manivela de velocidade ajustável ao vivo, e um cujo movimento é inteiramente emergente: mantido a distâncias fixas dos dois vizinhos por nada além de molas-amortecedores rígidos que aproximam barras rígidas. Este é o exemplo maior e mecanicamente mais complexo do conjunto: ele demonstra a técnica padrão que os motores de física em tempo real usam sem um solucionador de restrições, a aproximação de barra rígida por penalidade, reutilizando exatamente um modelo de nó (Free body) em três papéis diferentes, só pela escolha das ligações. Four Bar Linkage Rigid, ao lado dele, mantém as mesmas barras de forma exata com estados algébricos.

## Estrutura do modelo

Os quatro nós são o mesmo modelo **Free body** (pose completa de 6 graus de liberdade mais velocidade linear), usado de formas diferentes:

- **Ground pivot A, Ground pivot D:** nada está conectado para acioná-los, então eles simplesmente ficam na posição inicial: o caso degenerado de “prescrito cinematicamente”.
- **Crank pin B:** acionado cinematicamente por **Crank drive X/Y**, um movimento circular de velocidade ajustável ao vivo em torno do pivô A (2 rad/s por padrão) usando a identidade $\dot{x}=-\omega(y-y_0)$, $\dot{y}=\omega(x-x_0)$: sem estado de ângulo separado, e o raio é a distância inicial A–B, qualquer que seja, não um parâmetro definido.
- **Coupler-rocker pin C:** acionado por **Rod X/Y** aplicado duas vezes: uma mantendo-o a 3 m de B (a biela), outra mantendo-o a 2,5 m de D (o balancim), uma geometria padrão manivela-balancim de Grashof com elo de base A–D = 3 m e manivela A–B = 1 m.

Cada barra puxa só a ponta que está de fato livre para se mover: como o movimento de B já é totalmente determinado pelo acionamento da manivela e D nunca se move, os dois pares de barras são aplicados em um só sentido (corrigindo só C), não o par espelhado que você usaria entre dois corpos igualmente livres.

## Equações

### As equações de movimento

Uma barra rígida mantém dois pontos a uma distância fixa: a restrição que um solucionador de restrições real imporia diretamente, e o que Rod X/Rod Y apenas *aproximam*:

$$|P_t - P_s| = L_0$$

Aproximada, em vez disso, por uma mola-amortecedor rígida ao longo do eixo da barra: a lei de Hooke mais amortecimento linear, combinados pela segunda lei de Newton:

$$m\dot{\vec{v}} = k(L_0-d)\hat{u} - c(\vec{v}_t-\vec{v}_s), \qquad d = |P_t-P_s|, \quad \hat{u} = \frac{P_t-P_s}{d}$$

Movimento circular uniforme em torno de um centro fixo, a forma paramétrica padrão:

$$x(t) = x_A + r\cos(\omega t+\phi), \qquad y(t) = y_A + r\sin(\omega t+\phi)$$

### Como contribuições de relações e termos-fonte

Derivar diretamente as equações do movimento circular dá a forma de taxa de Crank drive, sem estado de ângulo separado, já que $r\cos(\omega t+\phi)=x-x_A$ e $r\sin(\omega t+\phi)=y-y_A$ se substituem de volta diretamente:

$$\dot{x}_B=-\omega(y_B-y_A) \quad\text{— \textbf{Crank drive X}, Ground pivot A → Crank pin B}$$

$$\dot{y}_B=\omega(x_B-x_A) \quad\text{— \textbf{Crank drive Y}, Ground pivot A → Crank pin B}$$

Tomar a componente X da equação de mola-amortecedor da barra (Rod Y é idêntica, com X e Y trocados) dá a forma de taxa que cada relação Rod calcula:

$$\dot{v}_x=\frac{k(L_0-d)(x_t-x_s)}{dm}-\frac{c(v_{x,t}-v_{x,s})}{m} \quad\text{— \textbf{Rod X}, applied twice: Crank pin B → Coupler-rocker pin C (coupler), Ground pivot D → Coupler-rocker pin C (rocker)}$$

Os próprios estados de posição e velocidade são integrados pelos termos-fonte autorreferentes de cada Free body ($\dot{x}=v_x$, $\dot{y}=v_y$, $\dot{z}=v_z$), não por relações, já que eles só precisam dos próprios estados do nó.

**Estados**: cada relação Rod precisa da posição completa (e, para o amortecimento, da velocidade) das duas pontas; cada relação Crank drive precisa das posições dos dois pontos de pivô:

- $x,y,z$ nas duas pontas de uma relação Rod (`sourceX/Y/Z`, `targetX/Y/Z`): usados juntos para calcular a distância $d$ e a direção $\hat{u}$
- $v_x$ (ou $v_y$, para Rod Y) nas duas pontas (`sourceVx`/`targetVx`): usado no termo de amortecimento; a velocidade do *outro* eixo não é lida, já que o amortecimento aqui é por eixo, não estritamente ao longo da barra (veja a própria descrição do modelo Rod X)
- $x,y$ no pivô e no pino da manivela (`sourceX/Y`, `targetX/Y`): Crank drive lê os dois para calcular a posição do pino em relação ao pivô, e escreve de volta no próprio $x$ ou $y$ do pino

**Parâmetros**:

- $L_0$ (`restLength`), $k$ (`stiffness`), $c$ (`damping`), $m$ (`mass`): cada relação Rod X/Rod Y (quatro instâncias separadas aqui: biela X, biela Y, balancim X, balancim Y)
- $\omega$ (`angularVelocity`, em tempo real): cada relação Crank drive (duas instâncias separadas, X e Y, mantidas sincronizadas à mão: este aplicativo não tem parâmetros compartilhados/vinculados entre relações)

## Comportamento esperado

O pino B traça um círculo de raio 1 m em torno de A na velocidade angular comandada. O pino C segue a clássica curva de biela do quadrilátero articulado, oscilando para lá e para cá enquanto B gira continuamente: o comportamento que define um mecanismo manivela-balancim, em que uma manivela que gira por completo aciona uma saída que balança (não gira por completo). Com a rigidez e o amortecimento das barras fornecidos, os dois comprimentos de barra ficam dentro de cerca de 2–3% dos nominais de 3 m e 2,5 m durante uma volta completa da manivela: um erro de acompanhamento real e visível da aproximação por penalidade, não zero, mas limitado e periódico, em vez de derivar ou divergir.

## Simplificações

A distância é mantida por uma mola-amortecedor rígida, não por uma restrição exata; veja “Comportamento esperado” para a tolerância resultante, e Four Bar Linkage Rigid para a versão exata. O amortecimento é aplicado por eixo em vez de estritamente ao longo da direção instantânea de cada barra, o que não muda a forma acomodada, só o quão diretamente ela é amortecida. Os estados de orientação (roll, pitch, yaw) existem em todos os nós, mas nunca são acionados aqui, já que uma barra restringe a distância, não a orientação relativa; uma barra que também resistisse à rotação (uma solda rígida em vez de uma haste com rótulas) precisaria de um acoplamento de torque real entre os dois corpos, um passo de fato maior do que este exemplo dá. No momento não há visualizador que mostre essas posições se movendo em 3D: o painel de estados mostra os números evoluindo, o que basta para confirmar que o mecanismo está fazendo a coisa certa, mas vê-lo se mover é uma próxima ferramenta natural a construir.

As barras rígidas deste exemplo limitam o passo de tempo: a própria configuração de simulação dele usa 0,002 s, e os comprimentos das barras ficam dentro de cerca de 3% do nominal até cerca de 0,012 s, que é mais ou menos o maior passo seguro. Em 0,014 s as barras já se desviam cerca de um terço, e de 0,02 s para cima elas explodem em vez de se acomodar; então, se você copiar as relações dele para um modelo com um passo de tempo maior, espere isso. O pino da manivela é integrado com Euler semi-implícito (sua aba Numérica): um acionamento circular integrado com Euler explícito deriva para fora, com o raio cerca de 4% grande demais após 10 s, enquanto o Euler semi-implícito o mantém a menos de 0,1% de 1 m.
