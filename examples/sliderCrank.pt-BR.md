<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Slider Crank

## Visão geral

Um mecanismo biela-manivela acionado por um torque, com todas as hastes rígidas e todas as forças nelas encontradas. O pino da manivela e o cursor são massas pontuais escritas em $x$ e $y$; a manivela e a biela são relações que apenas mantêm seus comprimentos (o modelo **Rigid rod**), e a guia do cursor o mantém sobre o eixo $x$. A força da manivela, a força da biela e a força normal da guia são estados encontrados, ligados de volta às massas como relações comuns. Diferentemente do quadrilátero articulado rígido, cujo pino não tem massa e é colocado onde as hastes se encontram, aqui as massas se movem sob forças, então os comprimentos são condições sobre posições que mudam por meio de suas taxas: o Konjugate as deriva duas vezes para chegar às forças (índice 3) e, depois de cada passo aceito, move as massas de volta sobre as restrições.

## Estrutura do modelo

- **Ground pivot A:** o pivô fixo da manivela, na origem; sua posição nunca se move.
- **Crank pin B:** 0,5 kg, começando no topo da manivela, em repouso; a **Crank force** (N) da manivela é encontrada.
- **Slider C:** 1 kg em sua guia, freado por um amortecedor de 5 N s/m; a **Rod force** da biela e a **Normal force** (N) da guia são encontradas. Seu $x$ começa perto de: a simulação o coloca onde a biela encontra a guia.
- **Crank:** uma haste rígida de 0,1 m de A a B. **Connecting rod:** uma haste rígida de 0,3 m de B a C.
- **Crank force, Drive torque, Rod force on B, Rod force on C:** cada uma em $x$ e em $y$. O torque de acionamento de 1 N m age no pino como $\tau/r$ transversalmente à manivela, e é um controle ao vivo.

A configuração de simulação é Adaptativo com tolerância relativa de $10^{-9}$, 5 s. A lista **Condições** mostra três equações reduzidas no índice 3.

## Equações

### As massas

$$m_B\,\dot{\mathbf v}_B = \mathbf F_\text{crank} + \mathbf F_\tau - \mathbf F_\text{rod}, \qquad m_C\,\dot{\mathbf v}_C = \mathbf F_\text{rod} + N\,\hat{\mathbf y} - b\,v_{C,x}\,\hat{\mathbf x}$$

A força de cada haste age ao longo da haste: sua tração encontrada vezes o vetor unitário entre suas extremidades.

### As condições

$$|P_B - P_A| = r, \qquad |P_C - P_B| = l, \qquad y_C = 0$$

## Comportamento esperado

A manivela ganha velocidade sob o torque enquanto o cursor amortecido a freia, e a velocidade tende ao ponto em que o amortecedor absorve toda a potência do acionamento. Após 5 s, a manivela gira a cerca de 39,5 rad/s (377 rpm), tendo dado cerca de 32 voltas. As hastes mantêm seus comprimentos com erro de cerca de $5\times10^{-12}$ m e o cursor permanece na guia com $10^{-14}$ m. Em comparação com o mesmo mecanismo escrito apenas em seu ângulo de manivela (uma única equação de movimento), o ângulo da manivela fica dentro de cerca de $10^{-7}$ rad e o cursor dentro de cerca de $6\times10^{-9}$ m durante toda a simulação, e a força encontrada da biela, que chega a cerca de 507 N, dentro de cerca de $10^{-4}$ N do que esse movimento exige.

## Simplificações

As hastes não têm massa, as juntas não têm atrito e a guia é lisa; o pino e o cursor são massas pontuais. O mecanismo se move no plano. A manivela nunca fica em uma posição em que a biela e a manivela se alinhem com a guia de modo que a posição do cursor ficasse indefinida; com uma biela três vezes maior que a manivela, isso nunca pode acontecer. A manivela ganhar velocidade a partir do repouso é um crescimento que o modelo pretende, o que a validação registra como tal.
