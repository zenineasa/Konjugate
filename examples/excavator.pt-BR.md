<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Excavator

## Visão geral

As quatro funções de uma pequena escavadeira, feitas para serem comandadas à mão com dois joysticks, do jeito que um operador comanda uma: o giro da cabine, a lança, o braço e a caçamba. Cada uma é uma junta cuja velocidade segue um comando ao vivo de −1 a 1 através do atraso da sua hidráulica, então um joystick mantido inclinado move sua junta de forma constante, e um joystick solto a para. Onde está a ponta da caçamba, sua altura acima do solo e seu alcance a partir do eixo de giro, é calculado exatamente a cada passo a partir dos quatro ângulos. Mapeie um eixo de joystick a cada comando (Configurações › Controles, ou Mapear… nos controles ao vivo durante uma simulação online) e escave. Com o complemento Pose Visualizer (1.0.7 ou posterior), pressione Pose na barra lateral esquerda durante a simulação para ver a máquina em 3D enquanto a comanda.

## Estrutura do modelo

- **Cab:** o ângulo de giro e sua velocidade, seguindo o *Swing command*
- **Boom:** o ângulo da lança acima da horizontal e sua velocidade, seguindo o *Boom command*
- **Stick:** o ângulo da junta do braço (em relação à lança) e sua velocidade, seguindo o *Stick command*, e seu ângulo absoluto
- **Bucket:** o ângulo da junta da caçamba (em relação ao braço) e sua velocidade, seguindo o *Bucket command*, e seu ângulo absoluto
- **Stick on boom / Bucket on stick:** relações que definem o ângulo absoluto de cada parte: o ângulo da sua junta mais o ângulo absoluto da parte de que ela pende
- **Boom reach / Stick reach / Bucket reach:** relações que definem a altura e o alcance da ponta da caçamba, cada uma somando a parcela da sua parte
- **Bucket tip:** sua altura (m, 0 é o solo) e seu alcance (m)
- **Machine pose:** onde a cabine, a lança, o braço e a caçamba estão no espaço, seis estados cada (`boomX`, `boomY`, `boomZ`, `boomRoll`, `boomPitch`, `boomYaw`, e assim por diante), e uma caixa para cada uma no tamanho real, para o complemento Pose Visualizer desenhar
- **Cab pose / Boom pose / Stick pose / Bucket pose:** relações que definem a pose de cada parte: a cabine girada pelo giro, a lança apoiada na cabine no seu pivô, o braço na ponta da lança, a caçamba na ponta do braço

A disposição usual do operador é: joystick esquerdo, esquerda e direita para o giro, frente e trás para o braço; joystick direito, frente e trás para a lança, esquerda e direita para a caçamba.

## Equações

A velocidade $\omega$ de cada junta segue seu comando $u$ (de −1 a 1) rumo à sua velocidade máxima $\omega_{max}$, com o atraso $\tau$ de 0,3 s da hidráulica, e move seu ângulo $\theta$:

$$\dot{\omega} = \frac{\omega_{max}\,u - \omega}{\tau} \qquad \dot{\theta} = \omega$$

As velocidades máximas são 0,5 rad/s para o giro, 0,3 para a lança, 0,4 para o braço e 0,6 para a caçamba. O ângulo absoluto de cada parte é definido, não integrado:

$$\phi_{boom} = \theta_{boom} \qquad \phi_{stick} = \phi_{boom} + \theta_{stick} \qquad \phi_{bucket} = \phi_{stick} + \theta_{bucket}$$

E a altura $h$ e o alcance $r$ da ponta, com o pivô da lança 1,8 m acima e 0,8 m à frente, uma lança de 5,7 m, um braço de 2,9 m e uma caçamba de 1,5 m, são a soma das parcelas das três partes, cada uma definida pela própria relação:

$$h = 1.8 + 5.7\sin\phi_{boom} + 2.9\sin\phi_{stick} + 1.5\sin\phi_{bucket}$$

$$r = 0.8 + 5.7\cos\phi_{boom} + 2.9\cos\phi_{stick} + 1.5\cos\phi_{bucket}$$

Em 3D (x e y o solo, z para cima), cada parte fica na ponta da anterior e é girada pelo giro $s$; seu pitch é menos o seu ângulo absoluto, já que o Pose Visualizer gira um corpo pelo yaw, depois pelo pitch:

$$\mathbf{p}_{boom} = (0.8\cos s,\; 0.8\sin s,\; 1.8) \qquad \mathbf{p}_{stick} = \mathbf{p}_{boom} + 5.7\,(\cos\phi_{boom}\cos s,\; \cos\phi_{boom}\sin s,\; \sin\phi_{boom})$$

e o da caçamba é igual, a partir do braço. A ponta mais distante da caçamba é a ponta.

## Comportamento esperado

Com todos os comandos centrados, nada se move: a ponta espera 0,93 m acima do solo, 5,52 m à frente. Mantida totalmente para baixo, a lança desce a 0,3 rad/s, chegando à velocidade máxima em cerca de um segundo, e a ponta toca o solo cerca de um segundo depois, ainda se movendo para a frente. Cada parte mantém seu ângulo em relação àquela de que pende, então baixar a lança leva o braço e a caçamba junto para baixo.

## Simplificações

As juntas não têm batentes, então uma função mantida por tempo suficiente gira além de onde os cilindros de uma máquina real a parariam, e o solo não reage: uma ponta abaixo de 0 m entrou nele. A velocidade de cada função depende só do próprio comando, como se a bomba tivesse vazão de sobra para as quatro ao mesmo tempo; uma máquina real fica mais lenta quando várias funções dividem sua bomba. O giro gira o braço inteiro, mas a altura e o alcance não dependem dele. As caixas que a vista 3D desenha servem só para mostrar onde cada parte está: elas não colidem entre si nem com o solo.
