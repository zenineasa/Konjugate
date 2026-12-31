<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Ventilated Room Heating

## Visão geral

Uma sala de 2,44 m de lado, segundo a seção 4.2 de Zuo, Wetter, Tian, Li, Jin e Chen (2016): ar a 22,2 °C entra por uma fresta sob o teto de uma parede e sai por uma fresta rente ao piso da parede oposta, e um controlador PI adiciona calor ao ar para manter a sala a 30 °C. O modelo tem duas salas lado a lado, cada uma com sua própria cópia do mesmo controlador. A primeira é a sala perfeitamente misturada da simulação de edifícios, uma só temperatura do ar para a sala inteira, com os números da sala independente do artigo. A segunda é a sala calculada pelo OpenFOAM, seu escoamento de ar e sua temperatura em 57.996 células, como nó da suíte do OpenFOAM. A sala misturada precisa de 614 W para ficar a 30 °C. A sala do OpenFOAM precisa de 314 W, cerca da metade: a caixa aquecida sobre o seu piso, que a sala misturada omite como a do artigo, lhe dá cerca de 100 W, o teto e as paredes tiram menos calor do que uma só temperatura para todo o seu ar os faz tirar, e o ar que sai rente ao piso está mais frio que a média da sala e leva menos calor embora. Sua zona ocupada, abaixo de 1,22 m, também é mais fria que a sua média. O Konjugate rodou a sala do OpenFOAM com quatro potências de aquecimento e ajustou equações a onde ela se estabilizou; o exemplo roda as equações, então funciona em qualquer lugar, inclusive na edição web, com ou sem a suíte do OpenFOAM. Com a suíte e o OpenFOAM no aplicativo de desktop, o nó do OpenFOAM roda o próprio OpenFOAM.

## Estrutura do modelo

- **Well-mixed room:** um nó com um estado, a temperatura do ar `temperature`, que começa em 295,35 K (22,2 °C), a temperatura da entrada. Sua parte própria é o calor que o escoamento de ar traz e leva e o calor que o teto, o piso e as paredes trocam com ele.
- **OpenFOAM room:** um nó rodado pelo programa de nó da suíte do OpenFOAM, com o caso do exemplo Ventilated room, paper's flow da suíte. Ele lê `heating`, o calor adicionado uniformemente ao ar em todas as suas células, em watts, e define três estados: `roomTemperature`, a temperatura média do ar da sala, `occupiedTemperature`, a média abaixo do topo da caixa sobre o piso, a 1,22 m, e `outletTemperature`, a média sobre a saída. O nó é usado como sua versão ajustada: uma equação de `heating` para cada saída, ajustada a quatro execuções do caso, que o nó guarda com as equações. As equações rodam, e nem a suíte nem o OpenFOAM são carregados ou necessários.
- **Heating:** um nó com um estado, `heating`, o calor que a sala do OpenFOAM recebe, definido pelo seu controlador.
- **Dois controladores PI,** um para cada sala, cada um com quatro nós: Error (o setpoint menos a temperatura da sala), Integral (a integral do erro), Demand (as ações proporcional e integral somadas) e Heater (a demanda limitada entre 0 e o limite do aquecedor). O Heater de cada controlador aquece a sua sala por uma relação chamada Heating.
- **Parâmetros compartilhados:** cada constante em um só lugar, na tabela de parâmetros. `Set point`, `Controller gain` e `Integral time` são **Live**, então no aplicativo de desktop eles podem ser mudados enquanto a simulação anda, para as duas salas ao mesmo tempo.
- **Configuração de simulação “Heating, 800 s”:** um passo e uma amostra a cada 6 s, por 800 s. As unidades são SI em todo o modelo.

## Equações

### As equações de balanço

A sala misturada, de volume $V$, em que entra ar de densidade $\rho$ e calor específico $c_p$ com vazão $F$ e temperatura $T_{in}$, com o calor $Q$ adicionado e com o teto, o piso e as paredes a temperaturas fixas, que trocam calor com ela por um coeficiente $h$:

$$\rho\, c_p V \frac{dT}{dt} = Q + \rho\, c_p F (T_{in} - T) + h \left(A_c (T_c - T) + A_f (T_f - T) + A_w (T_w - T)\right)$$

A versão ajustada da sala do OpenFOAM: os candidatos que o ajuste do Konjugate pré-selecionou, cada um um polinômio do calor, com o calor escalado para ir de −1 a 1 no intervalo ajustado, de 0 a 596 W:

$$T_{room} = 302.975 + 2.8198\, u, \qquad T_{occupied} = 302.830 + 2.6242\, u - 0.15315\, u^2, \qquad T_{outlet} = 302.078 + 2.2268\, u, \qquad u = \frac{Q}{298.11\ \mathrm{W}} - 1$$

Cada controlador, com o erro $e$ e sua integral $I$:

$$e = T_{set} - T, \qquad \frac{dI}{dt} = e + \frac{Q - u_d}{K_p}, \qquad u_d = K_p \left(e + \frac{I}{T_i}\right), \qquad Q = \min(\max(u_d, 0), Q_{max})$$

O segundo termo de $dI/dt$ impede a integral de disparar enquanto o aquecedor está preso em 0 ou no seu limite; fora disso ele é zero.

### Como contribuições de relações e termos-fonte

- O termo-fonte próprio da sala misturada contribui $\left(\rho\, c_p F (T_{in} - T) + h \sum A_i (T_i - T)\right)/(\rho\, c_p V)$ para $\dot T$.
- Heater → Well-mixed room (Heating) contribui $Q/(\rho\, c_p V)$ para $\dot T$.
- Heater → Heating (Heating) define o calor recebido pela sala do OpenFOAM como $Q$.
- A versão ajustada do nó do OpenFOAM define a partir dele $T_{room}$, $T_{occupied}$ e $T_{outlet}$ a cada passo.
- Em cada controlador: sala → Error (Error) define $e$, Error → Integral (Integrating) contribui $e$ para $\dot I$, Demand → Integral (Anti-windup) contribui $(Q - u_d)/K_p$ para ela, Error → Demand (Proportional) e Integral → Demand (Integral action) definem $u_d$, e Demand → Heater (Limit) define $Q$.

**Parâmetros**: de Zuo et al. (2016): os 2,44 m de lado da sala, $V$ 14,53 m³; a entrada a 22,2 °C, com 0,03 m de altura ao longo da parede de 2,44 m, a 0,455 m/s, $F$ 0,0333 m³/s; o teto a 25,8 °C, o piso a 26,9 °C e as paredes a 27,4 °C; $h$ 3 W/(m² K), que os seus fluxos de calor a 30 °C dão (abaixo); e o setpoint $T_{set}$ 30 °C. $A_c$ 5,954 m², $A_f$ 4,465 m² (o piso menos a base da caixa, de 1,22 m de lado) e $A_w$ 23,55 m² (as paredes menos as duas frestas). $\rho$ 1,2 kg/m³ e $c_p$ 1006 J/(kg K). Nossos: o ganho do controlador $K_p$ 50 W/K e o tempo integral $T_i$ 60 s, que o artigo não dá, e o limite do aquecedor $Q_{max}$ 4 kW, que a sua figura 14b sugere; os coeficientes da versão ajustada, de execuções da sala do OpenFOAM, abaixo.

## Comportamento esperado

A sala misturada começa nos 22,2 °C da entrada com o aquecedor a 390 W, esquenta com uma constante de tempo de cerca de dois minutos, chega a 30 °C em 312 s e atinge o máximo de 30,39 °C em 462 s, com o aquecedor no máximo a 735 W, e se estabiliza em 30,08 °C com 614 W até 800 s. Sem aquecimento, ela se estabilizaria em 25,7 °C, os 25,7 °C do artigo para a sua sala independente. A 30 °C, a sua parede leste tira 45 W do ar e o piso 42 W, os 45 W e 42 W do artigo (a sua figura 14d), e o ar que sai 314 W.

A versão ajustada da sala do OpenFOAM é onde a sala se estabiliza para um dado calor, então responde dentro de uma janela, sem os minutos que o ar leva para esquentar: com os primeiros 390 W do controlador ela está na hora em 30,69 °C, o controlador reduz, e ela oscila acima e abaixo de 30 °C por meio minuto antes que a integral a leve para cima de forma regular. Ela fica a menos de 0,1 °C de 30 °C a partir de 534 s e termina em 29,98 °C com 314 W, a sua zona ocupada em 29,82 °C e a sua saída em 29,05 °C. Sem aquecimento, ela se estabiliza em 26,9 °C, contra os 26,8 °C da simulação acoplada do artigo.

Assim, a mesma sala, mantida na mesma temperatura pelo mesmo controlador, precisa de cerca da metade do calor quando o seu ar deixa de ser suposto misturado. Dos 614 W da sala misturada, o ar que sai leva 314 W, e o teto, o piso e as paredes tiram 300 W. Na sala do OpenFOAM rodada ao vivo, de 600 a 800 s, a caixa dá 100 W, o teto, o piso e as paredes tiram 141 W, e o ar sai a 29,1 °C e leva 278 W, enquanto a sala, que ainda esfria de acima de 30 °C, cede cerca de 40 W do calor que o seu ar guarda.

Aumente `Controller gain` e as duas salas respondem mais rápido, com oscilações maiores na sala do OpenFOAM. Acima de cerca de 105 W/K, o inverso de quanto a sua versão ajustada esquenta por watt, ela oscilaria mais a cada janela em vez de menos; o controle do ganho para em 90 W/K. Ponha `Set point` entre 20 e 35 °C para manter outra temperatura: abaixo dos 25,7 °C e 26,9 °C em que cada sala se estabiliza sem aquecimento, o seu aquecedor fica desligado.

## Rodar o OpenFOAM ao vivo

A sala do OpenFOAM pode rodar o próprio OpenFOAM em vez da sua versão ajustada, no aplicativo de desktop:

1. Instale o OpenFOAM (a v2512 de openfoam.com é a versão com que a suíte foi verificada) e a suíte do OpenFOAM em Extensões.
2. Salve o exemplo como projeto e coloque ao lado dele a pasta do exemplo Ventilated room, paper's flow da suíte (`samples/ventilatedRoomPaper` na suíte), com o nome `ventilatedRoomPaper`; ou escolha essa pasta como caso do nó.
3. No cartão da sala do OpenFOAM, escolha Ao vivo.

Cada janela de 6 s tem 60 passos de tempo do caso de 0,1 s. Em quatro núcleos de um notebook de 2019 cada janela levou cerca de 36 s, então os 800 s levaram 82 minutos. Ao vivo, a sala esquenta ao longo de minutos, o que a versão ajustada não consegue: chega a 30 °C em 210 s, passa do ponto até 31,2 °C em 366 s, porque o seu ar ainda está esquentando quando o controlador reduz, e está em 29,98 °C em 800 s com 280 W, a sua zona ocupada em 29,68 °C, ainda se estabilizando, com o calor subindo de novo à medida que o calor do seu sobressinal se esgota. Ajustar de novo… no cartão roda a sala de novo com potências que ele escolhe e a ajusta de novo, e Comparar ao vivo e ajustada… mostra o que a versão ajustada muda.

## Simplificações

- **O controle é nosso.** Zuo et al. ligam um controlador PI ao calor adicionado ao ar da sala, como aqui, mas não dão os seus ganhos. Os nossos são modestos porque a sala ajustada não tem capacidade térmica: ela é onde a sala se estabiliza para um dado calor, então um ganho acima de cerca de 105 W/K corrigiria demais a cada janela. Com 50 W/K e 60 s, a sala misturada leva cinco minutos para chegar a 30 °C, onde a do artigo leva menos de um; o calor em que cada sala se estabiliza não depende dos ganhos.
- **A versão ajustada é onde a sala se estabiliza.** O Criar versão ajustada… do Konjugate rodou a sala do OpenFOAM com 0, 56, 394 e 596 W, cada potência mantida por 960 s, cerca de seis constantes de tempo da sala, e tomou a média de cada saída nos últimos 120 s, já que as temperaturas de uma sala aquecida oscilam até um kelvin mesmo estabilizada. A temperatura da sala segue uma reta pelas quatro execuções com até 0,22 °C de erro, a da zona ocupada uma quadrática com até 0,04 °C. A 30 °C a reta fica cerca de 0,1 °C abaixo das execuções, então a sala ajustada precisa de cerca de 10 W a mais do que elas precisariam. A versão ajustada omite como a sala chega lá: com o OpenFOAM ao vivo, a sala esquenta ao longo de minutos e passa do ponto (acima).
- **Duas salas, um artigo.** O artigo dá o escoamento de ar da sala como 0,455 m/s pela entrada, um terço dos 1,37 m/s do experimento de Wang e Chen (2009) em que ela se baseia. Usamos os 0,455 m/s do artigo. O exemplo Ventilated room da suíte, nos 1,37 m/s do experimento, fica a menos de 0,4 °C e 0,05 m/s das medições de Wang e Chen.
- **A sala aquecida do artigo não fecha.** A sala independente do artigo, a 30 °C, perde 45 W pela parede leste e 42 W pelo piso (a sua figura 14d), o que com as temperaturas das paredes dá $h$ 3 W/(m² K) e, com o escoamento de ar do artigo, 614 W no total, como na nossa sala misturada. A sua figura 14b mostra cerca de 1,0 kW, que exigiria uma vazão de ar de 0,074 m³/s, mais do dobro da do artigo. A sua sala acoplada a 30 °C precisa de 1,8 kW, 3,2 °C acima dos seus 26,8 °C sem aquecimento, cerca de 560 W por grau, onde a nossa sala do OpenFOAM precisa de cerca de 105 W por grau. Não sabemos de onde vem a diferença.
- **A caixa fica fora da sala misturada.** A sala independente do artigo omite a caixa aquecida sobre o piso, e a nossa também. A sala do OpenFOAM a tem, a 36,7 °C, e ela dá à sala cerca de 100 W a 30 °C.
- **Calor adicionado uniformemente ao ar.** O calor entra em cada célula da sala do OpenFOAM na proporção do seu volume, como o modelo acoplado do artigo o adiciona, e não a partir de um aquecedor em um lugar.
- **As paredes são mantidas a temperaturas fixas.** As suas temperaturas são as do experimento, e elas não esquentam com o ar. A turbulência da sala do OpenFOAM é o modelo k-épsilon RNG com funções de parede; a sala acoplada do artigo é calculada por um modelo de dinâmica de fluidos rápida (fast fluid dynamics), laminar, em 20 por 20 por 20 células.

## Fontes

- W. Zuo, M. Wetter, W. Tian, D. Li, M. Jin, Q. Chen (2016), [Coupling indoor airflow, HVAC, control and building envelope heat transfer in the Modelica Buildings library](https://doi.org/10.1080/19401493.2015.1062557), Journal of Building Performance Simulation 9(4), 366–381: a sala, os seus modelos independente e acoplado, as suas temperaturas e fluxos de calor sem aquecimento e mantida a 30 °C (seção 4) e o controle PI do seu calor.
- M. Wang, Q. Chen (2009), [Assessment of various turbulence models for transitional flows in an enclosed environment (RP-1271)](https://doi.org/10.1080/10789669.2009.10390881), HVAC&R Research 15(6), 1099–1119: o experimento em que a sala se baseia, o seu escoamento de ar e as suas temperaturas medidos.
- H. G. Weller, G. Tabor, H. Jasak, C. Fureby (1998), [A tensorial approach to computational continuum mechanics using object-oriented techniques](https://doi.org/10.1063/1.168744), Computers in Physics 12(6), 620–631: o OpenFOAM, o código da nossa sala.
