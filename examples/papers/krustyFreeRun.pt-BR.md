<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# KRUSTY Free Run

## Visão geral

A marcha livre de 15 centavos do KRUSTY, o reator de urânio que a NASA e Los Alamos testaram em Nevada em 2018, como Poston, Gibson, McClure e Sanchez (2020) a descrevem. O operador ergueu o refletor até o reator ficar 15,7 centavos supercrítico e depois o deixou sozinho. A potência subiu de um centésimo de watt com um período de 51 s, aqueceu os 32 kg de combustível, e o combustível, ao aquecer, dilatou-se e trouxe o reator de volta: a potência chegou ao pico de 3,77 kW por volta de 12 minutos e meio e depois caiu, e o combustível se assentou perto de 218 °C sem que ninguém fizesse nada. O modelo tem quatro partes: cinética pontual com seis grupos de nêutrons atrasados, uma temperatura concentrada para o combustível, outra para a estrutura que ele aquece (suas braçadeiras e as paredes dos tubos de calor) e o único termopar que estava bem ligado ao combustível. A realimentação que traz o reator de volta, quanta reatividade o combustível perde ao aquecer, vem do nosso próprio cálculo Monte Carlo com o OpenMC e não do artigo, e com ela o modelo atinge a potência de pico medida com erro de 2 % e a temperatura medida com erro de 5 °C. Um número vem da própria medida: a rapidez com que a estrutura tira calor do combustível.

## Estrutura do modelo

- **Core neutronics:** um nó com sete estados: a potência de fissão `power`, em watts, e seis grupos de precursores, de `c1` a `c6`, cada um escrito como a potência que seus nêutrons atrasados vão dar, também em watts. A potência começa em 0,0098 W, os precursores no passo dela no período de 51 s, como num reator supercrítico há muito tempo.
- **Fuel:** um nó com um estado, a temperatura do combustível `temperature`, começando em 292,15 K (19 °C), com sua própria pequena perda de calor para a sala.
- **Structure:** um nó com um estado, a temperatura `temperature` das braçadeiras e das paredes dos tubos de calor que o combustível aquece, começando em 292,15 K; ela só recebe calor do combustível.
- **Thermocouple:** um nó com um estado, a leitura `reading` do termopar bem ligado, que segue o combustível com um atraso de 60 s.
- **Cinco relações:** Temperature feedback (a temperatura do combustível tira reatividade do núcleo), Fission heating (a potência aquece o combustível), Thermocouple contact (o combustível aquece o termopar), e Heat into the structure e Heat out of the fuel (o combustível e a estrutura trocam calor por uma condutância, uma relação para cada ponta).
- **Parâmetros compartilhados:** cada constante num só lugar, na tabela de parâmetros. `Reactivity inserted (dollars)` é **Live**, de 0 a 0,6, então no aplicativo para desktop ele pode ser mudado enquanto a simulação corre.
- **Configuração de simulação “Free run, 34 minutes”:** Rígido (Rosenbrock, quinta ordem; Rodas5P) com uma tolerância relativa de 1e-8, uma amostra por segundo, por 2040 s. As unidades são SI em tudo, com a reatividade em dólares.

## Equações

### As equações de balanço

Cinética pontual, com a reatividade em dólares, $\rho_{in}$ a inserida e $\rho_{fb}(T)$ a realimentação do combustível:

$$\frac{dP}{dt} = \frac{(\rho_{in} + \rho_{fb}(T) - 1)\,\beta}{\Lambda} P + \sum_{i=1}^{6} \lambda_i C_i$$

$$\frac{dC_i}{dt} = \frac{a_i\,\beta}{\Lambda} P - \lambda_i C_i$$

A realimentação do combustível, quadrática na sua temperatura:

$$\rho_{fb}(T) = a_1 (T - T_{ref}) + a_2 (T - T_{ref})^2$$

O combustível, aquecido pela fração $f$ da potência de fissão que recebe, perdendo um pouco para a sala e o calor $G (T - T_s)$ para sua estrutura, com um calor específico que cresce com a temperatura:

$$m\, c_p(T) \frac{dT}{dt} = f P - k (T - T_{amb}) - G (T - T_s), \qquad c_p(T) = c_0 + c_1 (T - 273.15) + c_2 (T - 273.15)^2$$

A estrutura, de massa $m_s$, com o calor específico do combustível:

$$m_s\, c_p(T_s) \frac{dT_s}{dt} = G (T - T_s)$$

O termopar:

$$\frac{dT_{tc}}{dt} = \frac{T - T_{tc}}{\tau}$$

### Como contribuições de relações e termos-fonte

- Os termos-fonte próprios do núcleo dão $(\rho_{in} - 1)\beta P/\Lambda + \sum \lambda_i C_i$ a $\dot P$ e $a_i \beta P/\Lambda - \lambda_i C_i$ a cada $\dot C_i$.
- Fuel → Core (Temperature feedback) dá $\rho_{fb}(T)\,\beta P/\Lambda$ a $\dot P$.
- Core → Fuel (Fission heating) dá $f P/(m\, c_p(T))$ a $\dot T$; o termo-fonte próprio do combustível dá $-k (T - T_{amb})/(m\, c_p(T))$.
- Fuel → Thermocouple (Thermocouple contact) dá $(T - T_{tc})/\tau$ a $\dot T_{tc}$.
- Fuel → Structure (Heat into the structure) dá $G (T - T_s)/(m_s\, c_p(T_s))$ a $\dot T_s$, e Structure → Fuel (Heat out of the fuel) dá $G (T_s - T)/(m\, c_p(T))$ a $\dot T$.

**Parâmetros**: de Stolte et al. (2021), o benchmark das configurações críticas do KRUSTY: `betaEff` β 0,0069 e `generationTime` Λ 5,2 µs, e os 32,2 kg do combustível. Os seis grupos de Keepin para a fissão rápida do U-235: rendimentos 0,038, 0,213, 0,188, 0,407, 0,128, 0,026 e constantes de decaimento 0,0127, 0,0317, 0,115, 0,311, 1,40, 3,87 s⁻¹. `insertion` 0,157, os 15,7 centavos que o período medido dá. O calor específico do U-10Mo segundo Burkes, Mickum e Wachs (2010), sua eq. 1: 137, 0,0512 e 1,99e-5 em J/(kg K), o que dá 6,1 kJ/K para o combustível a 800 °C (o artigo do teste do sistema diz 6,0). `fuelFraction` 0,968: 94 % da energia de fissão é depositada no combustível (artigo do teste do sistema), e o calor de decaimento acrescenta cerca de 3 %. `lossCoefficient` 0,167 W/K, cerca de 30 W perto de 200 °C (artigo dos experimentos críticos a quente), `surroundings` 292,15 K e `timeConstant` 60 s para o termopar. Nossos: `structureMass` 6,118 kg (19 % dos 32,2 kg do combustível) e `conductance` 1,935 W/K (a estrutura acompanha o combustível em 450 s a 100 °C), e `feedbackLinear` −0,00123636 e `feedbackQuadratic` −1,0915e-6 (em dólares por K e por K²) a partir de `referenceTemperature` 292,15 K, ambos explicados abaixo.

## Comportamento esperado

A potência sobe com um período de 51,5 s (51,1 s medido) a partir de 0,0098 W e passa de 1 kW aos 10 minutos, com o combustível ainda a 31 °C. A potência chega ao pico de 3,82 kW em 12,53 min (3,77 kW medidos, 0,1 min antes), quando o combustível, perto de 110 °C, já retomou 12,4 dos 15,7 centavos, e cai a 100 W por volta de 21 minutos e a uma fração de watt no fim. O combustível chega ao pico de 223,1 °C aos 20 minutos, o termopar 0,6 °C abaixo um minuto e meio depois, contra os 218 °C medidos aos 23 minutos (o texto do artigo diz 220 °C); depois ambos esfriam devagar, o combustível até 211 °C no fim (212 °C medidos), enquanto a estrutura, ainda aquecendo, leva seu calor e a sala 30 W. Combustível e termopar ficam tão próximos no pico porque a essa altura a temperatura do combustível muda devagar, bem mais devagar que o atraso de 60 s do termopar.

A potência de pico é fixada pela realimentação e pela rapidez com que o próprio combustível aquece; a temperatura depois, também pela estrutura. Aquecendo a estrutura como um único bloco com o combustível, o modelo chega a 4,43 kW e 237 °C; sem ela, a 3,72 kW e 236 °C. A massa da estrutura fixa a temperatura, e a lentidão com que ela recebe seu calor deixa a potência subir quase como se ela não existisse. Com a realimentação do combustível do próprio artigo, digitalizada da figura 14 do artigo do teste do sistema e ajustada do mesmo jeito ($a_1$ −0,0013714, $a_2$ −3,046e-7), o modelo chega a 3,61 kW e 220 °C, mais perto da medida do que com a nossa; o modelo de Los Alamos, que trata à parte as braçadeiras e os tubos de calor, ficou a 1 °C.

Aumente `Reactivity inserted (dollars)` para ver um pulso maior: as marchas de 30 e 60 centavos do artigo dos experimentos críticos a quente chegaram a potências maiores e, na de 60 centavos, a 467 °C, onde o vaso de vácuo e o refletor, que este modelo deixa de fora, também aquecem e compensam ao longo de horas.

## Simplificações

- **A realimentação é nossa.** Montamos um modelo simples do núcleo no OpenMC 0.16 com dados do ENDF/B-VIII.0: o anel de combustível, os tampões de BeO acima e abaixo dele, o refletor radial de BeO e a blindagem de aço, com as dimensões e massas de Stolte et al., e sem vaso de vácuo, braçadeiras, tubos de calor ou ar. Aquecemos o combustível a 293, 400, 500, 600, 800, 1000 e 1200 K, deixando-o dilatar segundo a dilatação térmica de Burkes, Mickum e Wachs (sua eq. 2, o coeficiente médio a partir da temperatura ambiente) e alargando suas seções de choque, e simulamos 300 000 nêutrons em cada um de 100 lotes ativos a cada temperatura, cerca de ±15 pcm. Uma quadrática que vale zero à temperatura ambiente, ajustada aos sete pontos pelo próprio ajustador do Konjugate e ponderada pelo ruído deles, dá `feedbackLinear` e `feedbackQuadratic`: −0,13 centavo por K a 300 K, subindo para −0,23 centavo por K a 800 K, e 1,63 dólar da temperatura ambiente até 800 °C (o artigo do teste do sistema dá 0,2 centavo por °C a 800 °C e 1,42 dólar). A quadrática não acompanha de perto os pontos: a realimentação do OpenMC muda pouco de 293 a 400 K e depois cai mais rápido, e a quadrática fica 0,05 dólar forte demais a 400 e 500 K, mais que o dobro do ruído, e um pouco fraca demais a 800 e 1000 K. A dilatação é quase tudo: a 600 K, só a dilatação dá −0,43 dólar e só o alargamento Doppler +0,02 dólar, nada além do ruído, como se espera de um reator rápido.
- **Como o combustível dilata importa tanto quanto qualquer outra coisa.** Deixamos o combustível crescer para cima a partir da base. Se ele crescer para baixo a partir do topo, a realimentação fica 18–31 % mais fraca e o modelo chega a 280 °C; se o refletor radial subir 2 cm, rente ao topo do combustível, ela fica 17 % mais forte e o modelo chega a 197 °C. O combustível real é preso por braçadeiras e apoiado num suporte, e nenhuma das duas escolhas é exatamente ele; os 218 °C medidos estão dentro dessa faixa e a nossa escolha cai 5 °C acima, e a faixa, de cerca de 80 °C, é a medida honesta do que um modelo tão simples pode dizer.
- **A estrutura vem da medida.** A potência medida, integrada sobre o pulso, leva cerca de 1090 kJ ao núcleo, o que aqueceria o combustível nu a cerca de 250 °C e não a 218 °C; então cerca de 19 % a mais de massa que a do combustível (suas braçadeiras e as paredes dos tubos de calor) aquece junto. Damos a ela o calor específico do combustível e a deixamos receber calor do combustível por uma condutância, ajustada para que ela o acompanhe em 450 s. Esse tempo é escolhido, não calculado: de 300 a 600 s o modelo fica, em média quadrática, a 0,08–0,10 kW da potência medida durante o pulso e a 7–8 °C do termopar na marcha inteira, e 450 s é o meio. Aquecida como um único bloco com o combustível, a estrutura freia o aquecimento dele durante o pulso, a realimentação chega tarde e o modelo passa 17 % da potência de pico medida.
- **Uma só temperatura para o combustível.** O combustível é um bloco; seu centro e sua borda, seu topo e sua base estão a uma mesma temperatura. O termopar é um atraso sobre ela, não um modelo de onde ele fica.
- **Só o combustível realimenta.** O vaso de vácuo e o refletor radial também mudam a reatividade ao aquecer, mas levam horas para aquecer (artigo do teste do sistema, figura 14), e a simulação dura 34 minutos.
- **O ponto de partida.** A figura 6 do artigo mostra a potência a partir de 0,0098 W em −3,88 min no seu eixo; nossa simulação começa ali, em 0 s, de modo que os tempos do artigo são os nossos menos 3,88 min. Os precursores começam no passo da potência no período, como a equação inhour dá para 15,7 centavos.

## Fontes

- D. I. Poston, M. A. Gibson, P. R. McClure, R. G. Sanchez (2020), [Results of the KRUSTY Warm Critical Experiments](https://doi.org/10.1080/00295450.2020.1727287), Nuclear Technology 206:sup1, S78–S88: a marcha livre de 15 centavos, sua potência medida (figuras 6 e 7) e as temperaturas dos termopares, seu período e a perda de calor.
- D. I. Poston, M. A. Gibson, R. G. Sanchez, P. R. McClure (2020), [Results of the KRUSTY Nuclear System Test](https://doi.org/10.1080/00295450.2020.1730673), Nuclear Technology 206:sup1, S89–S117: a parte da energia de fissão que fica no combustível, sua massa térmica e a reatividade em função da temperatura do combustível, do vaso de vácuo e do refletor (figura 14).
- K. N. Stolte, J. A. Favorite, G. E. McKenzie, T. E. Cutler, J. D. Hutchinson, N. W. Thompson, R. G. Sanchez (2021), [Benchmark of the Kilowatt Reactor Using Stirling TechnologY (KRUSTY) Component Critical Configurations](https://doi.org/10.1080/00295450.2021.1945357), Nuclear Technology: β, Λ, e a geometria e as massas do nosso modelo no OpenMC.
- D. E. Burkes, G. S. Mickum, D. M. Wachs (2010), Thermophysical Properties of U-10Mo Alloy, INL/EXT-10-19373, Idaho National Laboratory: o calor específico e a dilatação térmica do combustível.
- G. R. Keepin (1965), Physics of Nuclear Kinetics, Addison-Wesley: os seis grupos de nêutrons atrasados para a fissão rápida do U-235.
- P. K. Romano et al. (2015), [OpenMC: A state-of-the-art Monte Carlo code for research and development](https://doi.org/10.1016/j.anucene.2014.07.048), Annals of Nuclear Energy 82, 90–97: o código do nosso cálculo da realimentação.
