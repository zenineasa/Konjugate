<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Andrews Squeezer

## Visão geral

O mecanismo de compressão de Andrews, um problema de teste clássico para sistemas mecânicos com restrições: sete corpos rígidos em um plano, um motor acionando um deles e uma mola puxando outro, unidos em malhas fechadas. Ele vem do IVP Test Set de Mazzia e Magherini, com sua solução de referência, e o exemplo a reproduz no instante do conjunto de testes. Os corpos são escritos em seus sete ângulos, as equações de movimento são as do próprio conjunto de testes, e as malhas se fecham a cada instante por meio de seis condições cujos seis multiplicadores, as forças nas juntas, são encontrados. As condições leem apenas os ângulos, que mudam por meio de suas taxas, então o Konjugate as deriva duas vezes para chegar aos multiplicadores (índice 3).

## Estrutura do modelo

Um único nó, **Squeezer**, contém o mecanismo inteiro:

- **Os ângulos** $\beta, \theta, \gamma, \varphi, \delta, \omega, \varepsilon$ (rad), iniciados nos valores consistentes do conjunto de testes.
- **Suas taxas** (rad/s), iniciadas em zero.
- **Suas acelerações**, estados algébricos: cada uma encontrada por sua linha das equações de movimento, $0 = M(q)\,\dot w + G(q)^\mathsf{T}\lambda - f(q, w)$.
- **Os multiplicadores** $\lambda_1, \dots, \lambda_6$, encontrados.
- **Seis condições**, da malha 1 à malha 3, cada uma em $x$ e em $y$: o fechamento $g(q) = 0$.

O torque do motor, 0,033 N m, é um parâmetro; as massas, inércias, comprimentos e a mola são os do conjunto de testes, escritos nas equações. A configuração de simulação é Adaptativo com tolerância relativa de $10^{-10}$ no intervalo do conjunto de testes, 0,03 s.

## Equações

### Equações de movimento

$$M(q)\,\ddot q = f(q, \dot q) - G(q)^\mathsf{T}\lambda, \qquad g(q) = 0, \qquad G = \frac{\partial g}{\partial q}$$

As acelerações e os multiplicadores são encontrados juntos, em um bloco de 13, a partir das sete linhas acima e dos fechamentos derivados duas vezes.

## Comportamento esperado

O motor gira a manivela $\beta$ cerca de duas voltas e meia em 0,03 s. Em $t$ = 0,03 s, os sete ângulos concordam com a referência do conjunto de testes em cerca de 9,5 algarismos significativos (a maior diferença relativa é de cerca de $3\times10^{-10}$), e as malhas permanecem fechadas com erro de cerca de $10^{-13}$ m em todas as amostras. O conjunto de benchmarks executa a mesma comparação com Adaptativo, Rígido e Runge–Kutta 4.

## Simplificações

Nenhuma própria: o modelo é o do conjunto de testes, incluindo suas constantes. O mecanismo continua acelerando sob o motor sem nada que o limite, o que a validação registra como um crescimento que o modelo pretende; o intervalo de 0,03 s do conjunto de testes é a comparação que importa.
