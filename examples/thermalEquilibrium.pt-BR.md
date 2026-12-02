<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->

# Thermal Equilibrium

## Visão geral

Duas massas térmicas isoladas a temperaturas diferentes, ligadas por uma única relação condutiva bidirecional: a demonstração mais simples possível da relação bidirecional do Konjugate, em que uma equação, calculada uma vez, aplica contribuições iguais e opostas aos dois nós ligados. O Battery Powered Joint usa o mesmo recurso duas vezes, cada instância somada a outras contribuições no seu nó; este é o modelo para verificar primeiro quando a própria lei de condução está em dúvida.

## Estrutura do modelo

- **Hot body:** temperatura, começando em 350 K
- **Cold body:** temperatura, começando em 290 K
- **Conduction:** a única relação bidirecional que os liga, o único caminho de calor deste modelo

## Equações

### As equações de balanço

A lei de resfriamento de Newton para a condução entre os dois corpos, com efeitos iguais e opostos em cada um:

$$Q=k(T_{hot}-T_{cold}) \qquad \dot{T}_{hot}=-\frac{Q}{C} \qquad \dot{T}_{cold}=\frac{Q}{C}$$

### Como contribuições de relações e termos-fonte

Esta é a única relação do modelo, e ela é necessariamente uma relação entre nós; uma bidirecional, então é escrita e calculada uma vez em vez de como duas relações direcionadas independentes:

$$\dot{T}_{hot}, \dot{T}_{cold} = \mp\frac{k(T_{hot}-T_{cold})}{C} \quad\text{— \textbf{Conduction} (bidirectional), Hot body ↔ Cold body}$$

A temperatura de nenhum dos corpos recebe uma segunda contribuição de outro lugar: a ilustração mais limpa possível da relação bidirecional, sem mais nada com que somar.

**Estados**:

- $T_{hot}$ (`sourceTemperature`): a própria temperatura de Hot body
- $T_{cold}$ (`targetTemperature`): a própria temperatura de Cold body

**Parâmetros**:

- $k$ (`conductance`), $C$ (`thermalCapacitance`): Conduction, um único conjunto de parâmetros compartilhado pelos dois sentidos, já que uma relação bidirecional tem uma só equação em vez de duas

## Comportamento esperado

A diferença de temperatura decai exponencialmente rumo a zero enquanto a temperatura combinada dos dois corpos fica constante, já que eles têm a mesma capacidade térmica: o calor perdido pelo corpo quente é exatamente igual ao ganho pelo frio. No fim da simulação de referência de 60 s (passo de tempo global de 0,01 s), as duas temperaturas ficam a uma fração de kelvin do valor de equilíbrio comum: 320,07 K e 319,93 K, de cada lado de 320 K, a média das duas temperaturas iniciais.

## Simplificações

Os dois corpos têm a mesma capacidade térmica, então a temperatura de equilíbrio é uma média simples; a condução é instantânea e linear na diferença de temperatura, e nenhum outro caminho de calor (radiação, ambiente) é modelado.
