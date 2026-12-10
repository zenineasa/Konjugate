<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Simplest Walker

## Visão geral

Duas pernas retas articuladas no quadril, com toda a massa no quadril e um tantinho de massa em cada pé, descem uma rampa sem motor e sem controle: o modelo de caminhada mais simples de Garcia, Chatterjee, Ruina e Coleman (1998). A gravidade balança a perna livre para a frente, e cada apoio do calcanhar troca as pernas e tira um pouco de velocidade. Numa rampa suave, o andador encontra um passo regular. Mais íngreme, ele manca, depois cai num ritmo de quatro passos, depois cambaleia sem nunca se repetir, e mais íngreme ainda ele cai. A simulação faz o andador começar cambaleando numa rampa de 0,0189 rad e suaviza a rampa até 0,009 rad, de modo que ele passa por cada um desses andares, um após o outro.

## Estrutura do modelo

- **Walker:** um nó com cinco estados de taxa: o ângulo da perna de apoio em relação à normal da rampa, o ângulo entre as pernas, suas duas taxas e o ângulo do passo, que registra o ângulo de apoio logo após cada apoio do calcanhar.
- **Suas partes próprias:** a perna de apoio é um pêndulo invertido, e a perna livre um pêndulo pendurado no quadril em movimento (as equações 1 e 2 do artigo).
- **Apoio do calcanhar, cinco redefinições:** uma sob cada estado, todas com uma única condição: o pé livre desce sobre a rampa enquanto a perna de apoio passou da vertical. Quatro trocam as pernas e definem as taxas logo após o apoio a partir das taxas logo antes (equação 4); a quinta registra o ângulo do passo.
- **Parâmetro compartilhado Slope:** a inclinação $\gamma$, o único parâmetro do modelo. Ele segue uma programação: 0,0189 rad nas primeiras 20 unidades de tempo, caindo em linha reta até 0,009 rad em 900 e assim até o fim. Também é **Live**: no aplicativo de desktop, um valor definido à mão durante a simulação substitui a programação.
- **Configuração de simulação "Easing slope":** Adaptive com tolerância relativa de 1e-8, passo global de 0,1 e uma amostra a cada um, por 1000 unidades de tempo, cerca de 256 passos.

## Equações

### Entre apoios do calcanhar

Com a massa do pé tendendo a zero e o tempo em unidades de $\sqrt{l/g}$ (0,32 s para uma perna de 1 m), o ângulo de apoio $\theta$ e o ângulo entre as pernas $\phi$ seguem

$$\ddot{\theta} = \sin(\theta - \gamma)$$

$$\ddot{\phi} = \sin(\theta - \gamma) + \sin\phi\,\left(\dot{\theta}^2 - \cos(\theta - \gamma)\right)$$

as equações 1 e 2 do artigo, a segunda resolvida para $\ddot{\phi}$. No nó, são quatro partes de primeira ordem: $\dot{\theta} = \omega$, $\dot{\omega} = \sin(\theta - \gamma)$, $\dot{\phi} = \nu$ e $\dot{\nu} = \sin(\theta - \gamma) + \sin(\phi)\,(\omega^2 - \cos(\theta - \gamma))$.

### No apoio do calcanhar

O pé livre toca a rampa quando $\phi - 2\theta = 0$ (equação 3). O apoio do calcanhar é esse momento, com o pé descendo e a perna de apoio além da vertical:

$$\text{when } \phi - 2\theta > 0 \land \nu - 2\omega > 0 \land \theta < 0:$$

$$\theta^{+} = -\theta, \qquad \omega^{+} = \cos(2\theta)\,\omega, \qquad \phi^{+} = -2\theta, \qquad \nu^{+} = \cos(2\theta)\,\left(1 - \cos(2\theta)\right)\omega, \qquad s^{+} = -\theta$$

cada lado direito lê os valores logo antes do apoio, como fazem as redefinições do Konjugate. A antiga perna livre passa a ser a de apoio, então o novo ângulo de apoio é o antigo com o sinal trocado, e as taxas saltam pela conservação do momento angular durante o choque (equação 4). Na aba Equações do nó, cada uma é a linha marcada com ↯ sob o seu estado.

O artigo deixa a perna livre, reta, atravessar a rampa no meio do passo, onde ela arrastaria, e só pede que a perna de apoio tenha passado "suficientemente da vertical". Aqui quem faz isso é o sentido: onde o pé atravessa a rampa, $\phi - 2\theta$ desce através de 0, e só sobe através de 0 num apoio do calcanhar.

**Estados**:

- $\theta$ (`theta`), ângulo de apoio, rad: o ângulo da perna de apoio em relação à normal da rampa, positivo logo após um apoio do calcanhar, enquanto o quadril ainda está atrás do pé de apoio, e negativo depois que o quadril passou por cima dele
- $\omega$ (`omega`), taxa de apoio, rad por unidade de tempo
- $\phi$ (`phi`), ângulo das pernas, rad: o ângulo entre a perna de apoio e a perna livre
- $\nu$ (`nu`), taxa das pernas, rad por unidade de tempo
- $s$ (`s`), ângulo do passo, rad: o ângulo de apoio logo após o último apoio do calcanhar, o valor que as figuras 3, 6 e 7 do artigo mostram

**Parâmetro**: $\gamma$ (`gamma`), a inclinação, rad, comum às duas equações, programada e ao vivo.

O andador começa logo após um apoio do calcanhar, em $\theta$ = 0,2433, $\omega$ = −0,2387, $\phi = 2\theta$ e $\nu = \omega\,(1 - \cos 2\theta)$, um estado que uma simulação do Konjugate alcançou após 300 passos numa rampa de 0,0189.

## Comportamento esperado

Trace o ângulo do passo e a simulação é a figura 6 do artigo, lida da direita para a esquerda. Até uma inclinação de cerca de 0,0184 o ângulo do passo nunca se repete: o andador cambaleia, cada passo entre 0,239 e 0,265 rad. De cerca de 0,0183 a 0,0174 ele se repete a cada quatro passos, depois a cada dois, um mancar, com passos de cerca de 0,238 e 0,255 em 0,0171, que se aproximam conforme a rampa se suaviza, até que abaixo de cerca de 0,0142 todos os passos são iguais. Nas últimas 100 unidades de tempo a inclinação é 0,009 e cada ângulo do passo é 0,200311, o andar de período um do artigo nessa inclinação (sua figura 2), com um passo que dura 3,8825.

Suavizar a rampa deixa cada andar se reduzir ao mais simples abaixo dele assim que este se torna estável, então o andador segue a cascata. O mancar se fecha um pouco abaixo de 0,0151, onde deve, porque perto de uma duplicação um andar atrai só fracamente e a inclinação continua mudando enquanto ele se assenta. Numa rampa que, ao contrário, ficasse mais íngreme, o andador manteria seu passo regular bem além de 0,0151: nesse andar toda perturbação se apagou até um erro de arredondamento, e leva mais de cem passos para voltar a crescer.

Encontrado pelo método de Newton sobre a aplicação de um passo ao seguinte, cada avaliação uma simulação do Konjugate de um passo com tolerância relativa de 1e-12:

- Numa rampa de 0,009 o andar de período um começa em $\theta^*$ = 0,2003109005, $\omega^*$ = −0,1998324730, e seus autovalores são −0,1901 ± 0,5576i, dentro do círculo unitário com módulo 0,589: uma perturbação encolhe para 0,59 de si mesma a cada passo, então o andar é estável. O andar de período curto na mesma rampa, $\theta^*$ = 0,193937 com um passo de 3,0961, tem um autovalor de 4,004 e é instável.
- O ângulo de apoio cresce como a raiz cúbica da inclinação: de uma inclinação de 10⁻⁶ a 10⁻⁵, $\theta^*$ cresce como $\gamma^{0.33330}$, e $\theta^*/\gamma^{1/3}$ tende a 0,97094, contra 0,970956 no artigo.
- O passo regular é estável em rampas de até 0,015088, onde seu autovalor passa por −1 e ele vira um mancar. O artigo dá 0,0151.
- Os dois autovalores se encontram e viram um par complexo numa inclinação de 0,0001455, onde a figura 4 do artigo os mostra se separando por volta de 0,00014, e voltam a ser reais a partir de 0,013801.

A cascata, encontrada do mesmo jeito, cada duplicação onde um autovalor do andar passa por −1: o mancar vira um ritmo de quatro passos numa inclinação de 0,017669, este vira oito passos em 0,018160, dezesseis em 0,018265 e trinta e dois em 0,018287. As distâncias entre elas encolhem 5,26, 4,69 e 4,66 vezes de uma para a seguinte, onde o artigo dá 5,9, 5,2 e 4,6 e a constante de Feigenbaum, 4,669, é o limite, então as duplicações se acumulam por volta de 0,01829 e a caminhada fica caótica. Seguido rampa acima a partir da caminhada caótica, o andador ainda anda em 0,01909, cai em 0,01906 após 152 passos e cai em toda inclinação a partir de 0,01912; o artigo não encontrou caminhada acima de 0,019.

O crescimento do modelo está marcado como intencional, então ele abre como válido: sua perna de apoio, um pêndulo invertido, cresce a uma taxa de 0,987 por segundo em $\theta$ até que cada pisada do calcanhar a segure, e “Problemas do modelo” mostra isso como uma nota com o motivo, não como um aviso.

Iniciado num estado a partir do qual não consegue andar, o andador empaca: seus passos encolhem até nada, e a simulação para, dizendo que a redefinição de Stance angle disparou mais rápido do que seus instantes podiam ser localizados. A bacia de atração do andador é pequena, e é a programação da inclinação que o mantém andando de um andar ao seguinte: se for guiá-lo à mão, mude a inclinação em cerca de 0,0002, com uns dez passos de intervalo.

## Simplificações

- A massa do pé é zero ($\beta = 0$ no artigo): a perna livre não move o quadril, e a perna de apoio se move sozinha como um pêndulo invertido.
- A perna livre atravessa a rampa no meio do passo, como o artigo permite: um andador de pernas retas arrastaria o pé, caso contrário.
- O apoio do calcanhar é instantâneo e plástico: o pé não escorrega nem quica, e o pé de trás deixa o chão na hora.
- O tempo está em unidades de $\sqrt{l/g}$ e as taxas em radianos por essa unidade, como no artigo; os eixos do Konjugate chamam essa unidade de tempo de s.

## Fontes

- M. Garcia, A. Chatterjee, A. Ruina, M. Coleman (1998), [The simplest walking model: stability, complexity, and scaling](https://doi.org/10.1115/1.2798313), Journal of Biomechanical Engineering 120, 281–288: o modelo, suas equações de movimento e o apoio do calcanhar, seus andares, sua estabilidade e suas leis de escala, e a duplicação de período até o caos.
