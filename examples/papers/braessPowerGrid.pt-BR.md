<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Braess's Paradox in a Power Grid

## Visão geral

Oito máquinas em uma pequena rede elétrica, quatro geradores e quatro consumidores ligados por dez linhas de transmissão: a rede com que Dirk Witthaut e Marc Timme (2012) mostraram o paradoxo de Braess em uma rede elétrica. Cada máquina gira com os 50 Hz da rede, e a rede funciona enquanto todas ficam sincronizadas, cada uma com sua própria fase fixa. Se cada linha consegue levar 1,03 vez a potência de uma máquina, elas conseguem. Construa uma segunda linha ao lado de uma delas, mais capacidade e nada retirado, e a rede não consegue mais ficar sincronizada: ela se parte em duas metades que giram em velocidades diferentes, um apagão em uma rede real.

## Estrutura do modelo

- **Generator 2, 3, 4, 7 e Consumer 1, 5, 6, 8:** um nó por máquina, numerado como no artigo, cada um com dois estados: sua fase $\varphi$ em rad, medida em relação aos 50 Hz da rede, e seu desvio de frequência $\omega$ em rad/s, zero enquanto gira sincronizado. Um gerador injeta a potência $P$ na rede, um consumidor a retira, e cada máquina é amortecida por $\alpha$.
- **Dez linhas de transmissão, vinte relações:** as linhas 1–2, 1–7, 2–3, 7–3, 3–4, 4–5, 4–8, 5–6, 8–6 e 6–1, cada uma como duas relações, uma para a máquina em cada ponta. Uma linha transporta potência conforme o seno da diferença de fase entre suas pontas, no máximo sua capacidade $K$.
- **Parâmetros compartilhados:** cada constante em um só lugar na tabela de parâmetros. A capacidade das linhas e o reforço da linha 3–4 são **Ao vivo**, então no app de desktop podem ser mudados durante a simulação. O reforço segue uma programação: 0, a rede como o artigo a começa, até 100 s, depois 1,03, uma segunda linha ao lado da linha 3–4. Remova a programação na tabela de parâmetros para manter a rede como o artigo a começa.
- **Configuração de simulação “200 seconds”:** Adaptive (Dormand–Prince) com tolerância relativa de 1e-8, passo global de 0,01 s e uma amostra a cada 0,1 s, por 200 s. Potências e capacidades estão nas unidades do artigo, com $P = 1$. Uma simulação sem mudanças mostra a rede se sincronizar, receber o reforço aos 100 s e se partir.

## Equações

### As equações de balanço

O modelo de rede elétrica do artigo (Witthaut e Timme 2012, eq. 1): a fase de cada máquina $j$ em relação à referência da rede é impulsionada por sua potência, amortecida e puxada por cada linha que chega a ela,

$$\ddot{\varphi}_j = P_j - \alpha\,\dot{\varphi}_j + \sum_i K_{ij} \sin(\varphi_i - \varphi_j)$$

com $P_j = +P$ para um gerador e $-P$ para um consumidor, $K_{ij} = K$ para cada linha e $K_{34} = K + \Delta K$ para a linha 3–4. A rede gira sincronizada quando cada $\dot{\varphi}_j = 0$: cada linha leva então uma potência fixa $K_{ij}\sin(\varphi_i - \varphi_j)$ e as potências se equilibram em cada máquina. Uma linha leva no máximo $K_{ij}$, e ao redor de cada laço de linhas as diferenças de fase precisam somar um número inteiro de voltas, já que cada máquina tem uma só fase. Nesta rede, com $\Delta K = 0$, esse estado só existe quando

$$K \geq K_c = P$$

(a eq. 2 do artigo). Para um reforço pequeno o artigo calcula quanto sobe a capacidade crítica (eq. 8): com $K_c = (1 + \delta) P$ e $K_c + \Delta K = (1 + \epsilon) P$,

$$\epsilon = 2\delta + \frac{1}{2}\left[2\delta + \left(2 + \sqrt{6}\right)\sqrt{\delta}\right]^2$$

### Como contribuições de relações e termos-fonte

- Os termos-fonte próprios de cada máquina dão $\dot{\varphi} = \omega$ e $\dot{\omega} = \pm P - \alpha\,\omega$, $+P$ para um gerador e $-P$ para um consumidor.
- Cada linha $i$–$j$ dá $K \sin(\varphi_i - \varphi_j)$ a $\omega_j$ e $K \sin(\varphi_j - \varphi_i)$ a $\omega_i$; a linha 3–4 dá $(K + \Delta K)$ vezes o seno.

**Parâmetros**: `power` $P$ 1 s⁻², `damping` $\alpha$ 1 s⁻¹, `capacity` $K$ 1,03 s⁻² e `upgrade` $\Delta K$ 0 s⁻², programado para 1,03 s⁻² a partir de 100 s: a figura 1 do artigo, $K = 1{,}03\,P$ e $\alpha = P$, com cada máquina começando em $\varphi = \omega = 0$.

## Comportamento esperado

A partir do repouso a rede se sincroniza: depois de 7,9 s cada desvio de frequência está a menos de 0,01 rad/s de zero. Seis linhas levam então 1,0 cada, 97 % de sua capacidade: dos geradores 2 e 7 para o consumidor 1 e dele para o consumidor 6, e do gerador 3 pelo gerador 4 para os consumidores 5 e 8. As linhas 2–3, 7–3, 5–6 e 8–6 não levam nada. As cinco máquinas da esquerda, o consumidor 1 e os geradores 2, 3, 4 e 7, produzem 3 a mais do que consomem, e os consumidores 5, 6 e 8 da direita recebem isso pelas linhas 1–6, 4–5 e 4–8, que juntas podem levar 3,09.

Com o reforço da linha 3–4 em 1,03, como se uma segunda linha fosse construída ao lado, não existe mais um estado sincronizado: a capacidade crítica sobe de $K_c = P$ para $1{,}045\,P$, acima do 1,03 da rede. Quando a programação faz essa mudança aos 100 s na rede em funcionamento, as máquinas começam a derivar em uma fração de segundo e os desvios de frequência passam de 1 rad/s aos 106,6 s. A rede se parte em duas: as cinco máquinas da esquerda giram 0,223 rad/s rápido demais, os consumidores 5, 6 e 8 giram 0,371 rad/s devagar demais, e as duas metades escorregam uma volta inteira uma em relação à outra a cada 10,6 s, com desvios de até 1,5 rad/s. Continue a simulação com o reforço de volta em 0 e a rede se sincroniza de novo: retirado aos 200 s, cada desvio volta a ficar abaixo de 0,01 rad/s 20,7 s depois.

Calculada a partir do estado sincronizado do modelo, $K_c$ vale 1,00045, 1,0042, 1,0144 e 1,0443 para um reforço $\Delta K$ de 0,005, 0,05, 0,2 e 1, contra 1,00045, 1,0043, 1,0166 e 1,0742 pela eq. 8 do artigo, que vale só para um reforço pequeno.

## Simplificações

- Todas as máquinas são iguais: uma inércia, um amortecimento e uma potência. Um consumidor também é uma máquina que gira, como um motor.
- Nada controla a rede: nenhum gerador muda sua potência quando a frequência cai, então uma rede fora de sincronia continua assim até que a linha seja desfeita. A proteção de uma rede real desligaria linhas e máquinas, e esse é o apagão.
- As linhas não perdem nada pelo caminho, como no artigo.
- A figura 1 do artigo também acrescenta uma linha nova em outro ponto da rede; este exemplo constrói a outra mudança que ela mostra, a linha 3–4 com o dobro da força.
- A capacidade crítica com o reforço, a deriva e as velocidades das duas metades são calculadas a partir das equações do artigo, não citadas dele.

## Fontes

- D. Witthaut, M. Timme (2012), [Braess's paradox in oscillator networks, desynchronization and power outage](https://doi.org/10.1088/1367-2630/14/8/083036), New Journal of Physics 14, 083036: o modelo, a rede, seus parâmetros, a capacidade crítica e quanto ela sobe com um reforço.
- D. Braess (1968), [Über ein Paradoxon aus der Verkehrsplanung](https://doi.org/10.1007/BF01918335), Unternehmensforschung 12, 258–268: o paradoxo como foi descoberto, em uma rede de estradas.
