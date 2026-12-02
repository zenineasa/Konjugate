/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What Konjugate's LaTeX reader makes of a formula: each case is the LaTeX, the names in scope (space separated), and either the
// MathJSON it reads as or the kind of problem it reports. This is the reader's specification; latexReader.test.mjs runs it.
//
// How it reads, in short (decided 2026-12-02):
//   - A name in scope always means that name. Otherwise e is Euler's number and \pi is π; every other letter is a plain name.
//   - Plain spaces are not part of a formula, as in TeX (k T shows as kT and reads as kT); a space that shows (\, ~ \quad) parts.
//   - A run of letters (temperature, xy) is the name in scope if it is one; otherwise, when it is letters only and each letter is in
//     scope, their product; otherwise one unknown name. A run with digits (k2) is one name.
//   - What TeX shows decides where TeX and intent part: x^23 shows x²3 and x_12 shows x₁2, so both are refused as ambiguous rather than
//     guessed; braces show nothing, so a sum inside bare braces (2{x+y}, shown 2x+y) is ambiguous too. x^0.5 is x^{0.5}: the editor
//     writes a typed decimal exponent so.
//   - \log without a base is the natural logarithm; a base is honoured.
//   - Nothing is simplified or reordered: what is written is what is read, brackets included.
//   - Minus before a plain number makes a negative number (x-2, -2); before anything else it negates it (-2x, -x, -2^2).
//   - Writing side by side binds tighter than /, \cdot and \times, which bind alike from the left: a/2x is a/(2x), a/b\cdot c is (a/b)c.
//   - A function written without brackets takes what follows side by side (\sin 2x is sin(2x)); an operator or another function ends
//     it (\sin x+y is sin(x)+y, \sin x\cos y is sin(x)cos(y)).
//
// Problem kinds: empty, syntax, unknown (the names), unsupported (something Konjugate does not run), notFinite, comparison (outside
// a condition), condition (a number where a condition belongs), otherwise (cases without a final otherwise), equation (an = at the
// top), ambiguous, placeholder (an empty box left by the editor).

export const E = Math.E;
export const PI = Math.PI;
export const problem = (kind, ...names) => ({ problem: kind, names });

const add = (...a) => ['Add', ...a];
const mul = (...a) => ['Multiply', ...a];
const neg = (a) => ['Negate', a];
const div = (a, b) => ['Divide', a, b];
const pow = (a, b) => ['Power', a, b];
const fn = (name) => (...a) => [name, ...a];
const [sin, cos, tan, exp, ln, sqrt, abs, tanh] = ['Sin', 'Cos', 'Tan', 'Exp', 'Ln', 'Sqrt', 'Abs', 'Tanh'].map(fn);
const which = (...a) => ['Which', ...a];

// [section, cases]; a case is [latex, names in scope, expected].
export const sections = [];
const section = (title, cases) => sections.push([title, cases]);
const r = String.raw;
// A backslash to put before an interpolated command name inside String.raw, where ${bs}${…} would not interpolate.
const bs = '\\';

section('numbers', [
    ['0', '', 0], ['7', '', 7], ['42', '', 42], ['007', '', 7], ['3.25', '', 3.25], ['0.1', '', 0.1], ['.5', '', 0.5], ['5.', '', 5],
    ['00.5', '', 0.5], ['0.30000000000000004', '', 0.30000000000000004], ['123456789012345678901234567890', '', 1.2345678901234568e+29],
    ['12345678901234', '', 12345678901234], ['0.000026', '', 0.000026], ['1e3', '', 1000], ['1.5e-3', '', 0.0015], ['2E5', '', 200000],
    ['6.02e+23', '', 6.02e23], ['1e-15', '', 1e-15], ['5e-324', '', 5e-324], ['1.7976931348623157e308', '', 1.7976931348623157e308],
    ['1e400', '', problem('notFinite')], ['1e-400', '', 0],
    // Scientific notation is a number: the mantissa written plainly, then \times or \cdot, then 10 to a whole power.
    [r`1.5\times10^{-3}`, '', 0.0015], [r`3\cdot10^5`, '', 300000], [r`5\times10^{-324}`, '', 5e-324], [r`-1.5\times10^{-3}`, '', -0.0015], [r`2\times10^{3}x`, 'x', mul(2, pow(10, 3), 'x')], [r`2\times10^{3}\cdot x`, 'x', mul(2000, 'x')],
    [r`x\times10^{3}`, 'x', mul('x', pow(10, 3))], [r`2\cdot\left(10^{3}\right)`, '', mul(2, pow(10, 3))], [r`1.5\times10^{x}`, 'x', mul(1.5, pow(10, 'x'))], [r`1.5\times10^{0.5}`, '', mul(1.5, pow(10, 0.5))],
    [r`2\times10^{400}`, '', problem('notFinite')], [r`10^{-3}`, '', pow(10, -3)],
    [r`1\,000`, '', 1000], [r`1\,000\,000`, '', 1000000], [r`12\,345.5`, '', 12345.5], [r`1{,}5`, '', problem('ambiguous')], [r`1{,}000`, '', problem('ambiguous')],
    ['1,5', '', problem('syntax')], ['2.5.3', '', problem('syntax')], ['-2', '', -2], ['+2', '', 2], ['-0', '', -0], ['--2', '', neg(-2)],
    ['−2', '', -2], [r`\frac12`, '', div(1, 2)], [r`\frac{1}{2}`, '', div(1, 2)], [r`\tfrac{1}{2}`, '', div(1, 2)], [r`\dfrac{1}{2}`, '', div(1, 2)],
    [r`{1 \over 2}`, '', div(1, 2)], [r`1 \over 2`, '', div(1, 2)], [r`\infty`, '', problem('notFinite')], ['∞', '', problem('notFinite')],
    // Degrees and percent are exact: 30° is 30·π/180, 5% is 5/100.
    [r`5\%`, '', div(5, 100)], [r`100\%`, '', div(100, 100)], [r`x\%`, 'x', div('x', 100)], [r`30\degree`, '', mul(30, div(PI, 180))], [r`30^\circ`, '', mul(30, div(PI, 180))],
    [r`30^{\circ}`, '', mul(30, div(PI, 180))], [r`\cos(2\theta-90^{\circ})`, 'theta', cos(add(mul(2, 'theta'), neg(mul(90, div(PI, 180)))))], [r`-53.13^{\circ}`, '', neg(mul(53.13, div(PI, 180)))],
    [r`\%`, '', problem('syntax')], [r`x^2\%`, 'x', problem('syntax')]
]);

section('names, one letter', [
    ...[...'abcdfghjklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => [letter, letter, letter]),
    ...[...'abcdfghjklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => [letter, '', problem('unknown', letter)]),
    ['e', 'e', 'e'], ['e', '', E], ['i', 'i', 'i'], ['i', '', problem('unknown', 'i')], ['d', 'd', 'd'], ['E', 'E', 'E'], ['N', 'N', 'N'], ['D', 'D', 'D'],
    ...[...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXZ'].map((letter) => [r`2\cdot ${letter}\cdot y`, `${letter} y`, mul(2, letter, 'y')]),
    ...[...'abcdefghijkmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => [`${letter}^{2}`, letter, pow(letter, 2)]),
    ...[...'abcdefghijkmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => [r`\sin\left(${letter}\right)`, letter, sin(letter)])
]);

// Every word the old parser gave a meaning of its own, and the everyday names that are function names elsewhere.
const reservedLooking = ['sin', 'cos', 'tan', 'exp', 'max', 'min', 'ln', 'log', 'sqrt', 'tanh', 'abs', 'arg', 'det', 'dim', 'ker', 'gcd', 'sec', 'csc', 'cot',
    'sinh', 'cosh', 'arcsin', 'erf', 'sign', 'floor', 'ceil', 'mean', 'mod', 'lim', 'True', 'False', 'Nothing', 'Half', 'Undefined', 'NaN', 'Infinity',
    'ExponentialE', 'ImaginaryUnit', 'Pi', 'Gamma', 'Beta', 'Zeta', 'Re', 'Im', 'Max', 'Min', 'Exp', 'If', 'Which', 'otherwise', 'pi', 'theta', 'gamma',
    'temperature', 'flow', 'kT', 'sX0', 'sHp', 'sCp', 'k1o0i0r0c0', 'zi', 'gi', 'cp', 'hp', 'deg', 'dt', 'dx', 'in', 'to', 'int', 'sum', 'prod', 'Pr', 'Ra'];
section('names, written \\mathrm{...}', [
    ...reservedLooking.map((name) => [r`\mathrm{${name}}`, name, name]),
    ...reservedLooking.map((name) => [r`2\cdot \mathrm{${name}}\cdot y`, `${name} y`, mul(2, name, 'y')]),
    ...reservedLooking.map((name) => [r`y\cdot \mathrm{${name}}`, `${name} y`, mul('y', name)]),
    ...reservedLooking.map((name) => [r`\mathrm{${name}}^{2}`, name, pow(name, 2)]),
    ...reservedLooking.map((name) => [r`\sin\left(\mathrm{${name}}\right)`, name, sin(name)]),
    ...reservedLooking.map((name) => [r`\frac{\mathrm{${name}}}{y}`, `${name} y`, div(name, 'y')]),
    ...reservedLooking.map((name) => [r`\mathrm{${name}}-y`, `${name} y`, add(name, neg('y'))]),
    ...reservedLooking.map((name) => [r`2^{\mathrm{${name}}}`, name, pow(2, name)]),
    ...reservedLooking.map((name) => [r`\max\left(\mathrm{${name}},y\right)`, `${name} y`, ['Max', name, 'y']]),
    ...reservedLooking.map((name) => [r`\mathrm{${name}}`, '', problem('unknown', name)]),
    // One letter written as a name means that letter, constants included.
    ...[...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => [r`\mathrm{${letter}}`, letter, letter]),
    [r`\mathrm{e}`, '', problem('unknown', 'e')], [r`\mathrm{i}`, '', problem('unknown', 'i')]
]);

section('names, other spellings', [
    ...['operatorname', 'text', 'textrm', 'mathit', 'textit', 'mathbf', 'boldsymbol', 'bm', 'mathsf', 'textsf', 'mathtt', 'texttt', 'mathnormal', 'textnormal', 'textup']
        .flatMap((command) => [[r`${bs}${command}{temperature}`, 'temperature', 'temperature'], [r`${bs}${command}{k}`, 'k', 'k'], [r`${bs}${command}{e}`, 'e', 'e']]),
    [r`\operatorname{\mathrm{th}}`, 'th', 'th'], [r`\mathrm{\mathrm{flow}}`, 'flow', 'flow'], [r`{\mathrm{flow}}`, 'flow', 'flow'], [r`{\rm flow}`, 'flow', 'flow'],
    [r`\mathrm{flow rate}`, 'flowrate', 'flowrate'],
    // Styled names side by side show as one word, and the editor writes them back as one: read like a run, by the pieces as written.
    [r`\mathrm{flow}\mathrm{rate}`, 'flowrate', 'flowrate'], [r`\mathrm{flow}\mathrm{rate}`, 'flow rate', mul('flow', 'rate')], [r`\mathrm{flow}\mathrm{rate}`, 'flow', problem('unknown', 'flowrate')],
    [r`\mathrm{flow}\mathrm{rate}`, 'flow rate flowrate', 'flowrate'], [r`2\mathrm{flow}\mathrm{rate}^2`, 'flow rate', mul(2, 'flow', pow('rate', 2))], [r`\mathrm{flow}\cdot\mathrm{rate}`, 'flow rate flowrate', mul('flow', 'rate')],
    [r`\mathrm{flow}\,\mathrm{rate}`, 'flow rate flowrate', mul('flow', 'rate')], [r`\mathrm{flow}k`, 'flow k', mul('flow', 'k')], [r`\mathsf{N}\mathsf{L}^{-3}`, 'N L', mul('N', pow('L', -3))], [r`\mathrm{}`, '', problem('syntax')], [r`\mathrm{2x}`, 'x', problem('syntax')], [r`\mathrm{x+y}`, 'x y', problem('syntax')],
    [r`\mathbf{F_{D}}`, 'F_D', 'F_D'], [r`\boldsymbol{W_{o}}`, 'W_o', 'W_o'], [r`\mathbf{0}`, '', 0], [r`\mathrm{2}`, '', 2], [r`\bm{\hat{n}}`, 'n', problem('unsupported')],
    [r`\mathcal{H}`, 'H', problem('unsupported')], [r`\mathbb{R}`, 'R', problem('unsupported')], [r`\mathfrak{g}`, 'g', problem('unsupported')], [r`\mathscr{L}`, 'L', problem('unsupported')]
]);

section('names, runs of letters', [
    ['temperature', 'temperature', 'temperature'], ['temperature', 't e m p r a u', mul('t', 'e', 'm', 'p', 'e', 'r', 'a', 't', 'u', 'r', 'e')],
    ['temperature', '', problem('unknown', 'temperature')], ['temperature', 't e m p', problem('unknown', 'temperature')],
    ['xy', 'x y', mul('x', 'y')], ['xy', 'xy', 'xy'], ['xy', 'x y xy', 'xy'], ['xy', 'x', problem('unknown', 'xy')], ['xyz', 'x y z', mul('x', 'y', 'z')],
    ['kT', 'k T', mul('k', 'T')], ['kT', 'kT', 'kT'], [r`k\cdot temperature`, 'k temperature', mul('k', 'temperature')], ['2xy', 'x y', mul(2, 'x', 'y')],
    ['2temperature', 'temperature', mul(2, 'temperature')], [r`temperature^2`, 'temperature', pow('temperature', 2)],
    ['k2', 'k2', 'k2'], ['k2', 'k', problem('unknown', 'k2')], ['sX0', 'sX0', 'sX0'], ['x1y', 'x y', problem('unknown', 'x1y')],
    ['ex', 'x', problem('unknown', 'ex')], [r`y e^{-y}`, 'y', problem('unknown', 'ye')], [r`y\,e^{-y}`, 'y', mul('y', exp(neg('y')))], [r`y\cdot e^{-y}`, 'y', mul('y', exp(neg('y')))], ['ex', 'e x', mul('e', 'x')], ['xe', 'xe', 'xe'],
    // A plain space is not there; a space that shows parts the run.
    ['k T', 'k T kT', 'kT'], ['k T', 'k T', mul('k', 'T')], ['k~T', 'k T kT', mul('k', 'T')], [r`k\,T`, 'k T kT', mul('k', 'T')], [r`k\;T`, 'k T kT', mul('k', 'T')],
    ['tem perature', 'temperature', 'temperature'],
    // A run that is a function's name and is not in scope, followed by a bracket, is that function (the editor writes abs(x) so).
    [r`abs\left(x\right)`, 'x', abs('x')], ['abs(x)', 'x', abs('x')], ['sin(x)', 'x', sin('x')], ['exp(x)', 'x', exp('x')], ['sqrt(x)', 'x', sqrt('x')],
    [r`sign\left(x\right)`, 'x', ['Sign', 'x']], [r`abs\left(x\right)`, 'abs x', problem('ambiguous')], [r`abs\left(x+1\right)`, 'abs x', mul('abs', add('x', 1))], ['sinx', 'x', problem('unknown', 'sinx')]
]);

const greek = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi',
    'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega', 'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma',
    'Upsilon', 'Phi', 'Psi', 'Omega', 'varpi', 'digamma', 'varkappa'];
section('names, Greek', [
    ...greek.map((name) => [r`${bs}${name}`, name, name]),
    ...greek.map((name) => [r`${bs}${name}`, '', problem('unknown', name)]),
    ...greek.map((name) => [r`2${bs}${name} x`, `${name} x`, mul(2, name, 'x')]),
    ...greek.map((name) => [r`2${bs}${name}x`, `${name} x`, problem('unsupported')]),
    ...greek.map((name) => [r`${bs}${name}^{2}`, name, pow(name, 2)]),
    ...greek.map((name) => [r`\cos\left(${bs}${name}\right)`, name, cos(name)]),
    ...greek.map((name) => [r`\mathrm{${name}}`, name, name]),
    [r`\pi`, '', PI], [r`\pi`, 'pi', 'pi'], [r`2\pi f`, 'f', mul(2, PI, 'f')], [r`\pi r^2`, 'r', mul(PI, pow('r', 2))], [r`\cos2\gamma S^3`, 'gamma S', cos(mul(2, 'gamma', pow('S', 3)))],
    [r`\gamma`, '', problem('unknown', 'gamma')], [r`\Delta x`, 'Delta x', mul('Delta', 'x')],
    ['α', 'alpha', 'alpha'], ['ω', 'omega', 'omega'], ['Ω', 'Omega', 'Omega'], ['µ', 'mu', 'mu'], ['μ', 'mu', 'mu'], ['π', '', PI], ['2πf', 'f', mul(2, PI, 'f')], ['τ', 'tau', 'tau'],
    [r`\Alpha`, 'Alpha', 'Alpha'], [r`\omicron`, 'omicron', 'omicron']
]);

section('names with subscripts', [
    ['x_1', 'x_1', 'x_1'], ['x_{1}', 'x_1', 'x_1'], ['x_1', '', problem('unknown', 'x_1')], ['x_{12}', 'x_12', 'x_12'], ['x_12', 'x_1 x_12', problem('ambiguous')],
    ['T_{amb}', 'T_amb', 'T_amb'], [r`T_{\mathrm{amb}}`, 'T_amb', 'T_amb'], [r`T_{\text{amb}}`, 'T_amb', 'T_amb'], [r`\mathrm{T}_{\mathrm{amb}}`, 'T_amb', 'T_amb'],
    [r`\omega_0`, 'omega_0', 'omega_0'], [r`\omega_{0}`, 'omega_0', 'omega_0'], [r`\tau_{load}`, 'tau_load', 'tau_load'], [r`\mathrm{x_1}`, 'x_1', 'x_1'],
    ['k_pe', 'k_p e', problem('ambiguous')], ['k_p e', 'k_p e', mul('k_p', 'e')], [r`\omega_d T`, 'omega_d T', mul('omega_d', 'T')], ['T_a mb', 'T_a m b', mul('T_a', 'm', 'b')], ['k_{p}e', 'k_p e', mul('k_p', 'e')], ['k_p\\,e', 'k_p e', mul('k_p', 'e')], ['T_amb', 'T_amb', problem('ambiguous')], ['K_p', 'K_p', 'K_p'], ['x_1y', 'x_1 y', mul('x_1', 'y')], [r`x_{\alpha}`, 'x_alpha', 'x_alpha'], ['x_{i+1}', 'x i', problem('unsupported')], ['x_{1,2}', 'x', problem('unsupported')],
    [r`v_{\max}`, 'v_max', 'v_max'], [r`T_\infty`, 'T_infty', 'T_infty'], [r`B_{\mathrm{0}}`, 'B_0', 'B_0'], [r`Z_\mathrm{2}`, 'Z_2', 'Z_2'], ['I_{n_{r}}', 'I_n_r', 'I_n_r'],
    ['{L_z}_i', 'L_z_i', 'L_z_i'], [r`{\lambda}_{L}`, 'lambda_L', 'lambda_L'], ['{{h}_{conv}}', 'h_conv', 'h_conv'], [r`{\mathbf{w}}_{i}`, 'w_i', 'w_i'], ['w{}_{ij}', 'w_ij', 'w_ij'],
    ['m_0{}^2', 'm_0', pow('m_0', 2)], ['q_v{}', 'q_v', 'q_v'], [r`\theta_{n^{th}}`, 'theta', problem('unsupported')],
    ['x_1^2', 'x_1', pow('x_1', 2)], ['x^2_1', 'x_1', pow('x_1', 2)], ['x_{1}^{2}', 'x_1', pow('x_1', 2)], ['x_', 'x', problem('syntax')], ['x__1', 'x', problem('syntax')], ['x_1_2', 'x', problem('syntax')]
]);

section('names with marks', [
    [r`\dot{x}`, 'x', problem('unsupported')], [r`\ddot{x}`, 'x', problem('unsupported')], [r`\bar{x}`, 'x', problem('unsupported')], [r`\hat{x}`, 'x', problem('unsupported')],
    [r`\tilde{x}`, 'x', problem('unsupported')], [r`\vec{x}`, 'x', problem('unsupported')], [r`\overline{x}`, 'x', problem('unsupported')], [r`\widehat{x}`, 'x', problem('unsupported')],
    [`x'`, 'x', problem('unsupported')], [r`x^{\prime}`, 'x', problem('unsupported')], [r`x^{\doubleprime}`, 'x', problem('unsupported')], [r`x\prime`, 'x', problem('unsupported')], [`x''`, 'x', problem('unsupported')]
]);

section('constants', [
    ['e', '', E], ['2e', '', mul(2, E)], [r`e^{x}`, 'x', exp('x')], [r`e^x`, 'x', exp('x')], [r`e^{-t/\tau}`, 't tau', exp(neg(div('t', 'tau')))], ['e^{x}', 'e x', pow('e', 'x')],
    [r`\mathrm{e}^{x}`, 'x', problem('unknown', 'e')], [r`\exponentialE`, '', E], [r`\exponentialE^{x}`, 'x', exp('x')], [r`\exponentialE`, 'e', E], [r`\exp(1)`, '', exp(1)],
    [r`\pi`, '', PI], ['i', '', problem('unknown', 'i')], [r`\imaginaryI`, '', problem('unsupported')], [r`\imaginaryJ`, '', problem('unsupported')], ['i^2', 'i', pow('i', 2)],
    [r`\hbar`, '', problem('unknown', 'hbar')], [r`\ell`, 'ell', 'ell']
]);

section('sums and differences', [
    ['x+y', 'x y', add('x', 'y')], ['x+y+z', 'x y z', add('x', 'y', 'z')], ['x-y', 'x y', add('x', neg('y'))], ['x-2', 'x', add('x', -2)], ['x-2.5', 'x', add('x', -2.5)],
    ['x+2', 'x', add('x', 2)], ['2+x', 'x', add(2, 'x')], ['x-y-z', 'x y z', add('x', neg('y'), neg('z'))], ['x-y+z', 'x y z', add('x', neg('y'), 'z')], ['-x', 'x', neg('x')],
    ['-x+y', 'x y', add(neg('x'), 'y')], ['-2+x', 'x', add(-2, 'x')], ['-2x', 'x', neg(mul(2, 'x'))], ['x-2y', 'x y', add('x', neg(mul(2, 'y')))], ['+x', 'x', 'x'],
    ['x+-y', 'x y', add('x', neg('y'))], ['x--y', 'x y', add('x', neg(neg('y')))], ['x+(-y)', 'x y', add('x', neg('y'))], ['x-(-y)', 'x y', add('x', neg(neg('y')))],
    ['x-(y+z)', 'x y z', add('x', neg(add('y', 'z')))], ['(x+y)+z', 'x y z', add(add('x', 'y'), 'z')], ['x+(y+z)', 'x y z', add('x', add('y', 'z'))],
    ['x−y', 'x y', add('x', neg('y'))], ['x–y', 'x y', add('x', neg('y'))], [r`x\pm y`, 'x y', problem('unsupported')], [r`x\mp y`, 'x y', problem('unsupported')],
    ['x+', 'x', problem('syntax')], ['+', '', problem('syntax')], ['x++y', 'x y', problem('syntax')], ['-', '', problem('syntax')]
]);

section('products', [
    ['xy', 'x y', mul('x', 'y')], [r`x\cdot y`, 'x y', mul('x', 'y')], [r`x\times y`, 'x y', mul('x', 'y')], ['x*y', 'x y', mul('x', 'y')], [r`x\ast y`, 'x y', mul('x', 'y')],
    ['x·y', 'x y', mul('x', 'y')], ['x⋅y', 'x y', mul('x', 'y')], ['x×y', 'x y', mul('x', 'y')], [r`x\cdotp y`, 'x y', mul('x', 'y')], [r`x \, y`, 'x y', mul('x', 'y')],
    ['2x', 'x', mul(2, 'x')], ['2 x', 'x', mul(2, 'x')], [r`2\cdot x`, 'x', mul(2, 'x')], ['x2', 'x2', 'x2'], ['x 2', 'x', problem('unknown', 'x2')], [r`x\,2`, 'x', mul('x', 2)], [r`2\cdot 3`, '', mul(2, 3)], ['2 3', '', 23], [r`2\,3`, '', problem('syntax')],
    [r`2x\cdot y`, 'x y', mul(2, 'x', 'y')], [r`x\cdot y\cdot z`, 'x y z', mul('x', 'y', 'z')], [r`x\cdot -y`, 'x y', mul('x', neg('y'))], [r`x\cdot-2`, 'x', mul('x', -2)],
    ['(x)(y)', 'x y', mul('x', 'y')], ['x(y)', 'x y', problem('ambiguous')], ['a(b+c)', 'a b c', mul('a', add('b', 'c'))], ['(a+b)(c-d)', 'a b c d', mul(add('a', 'b'), add('c', neg('d')))],
    ['(x+y)z', 'x y z', mul(add('x', 'y'), 'z')], ['2(x+1)', 'x', mul(2, add('x', 1))],
    // A name then brackets around one name or number reads as a function of it, which Konjugate does not have: refused, not guessed.
    ['f(x)', 'f x', problem('ambiguous')], ['f(x)', 'x', problem('ambiguous')], ['x(t)', 'x t', problem('ambiguous')], ['S(0)', 'S', problem('ambiguous')], [r`x\left(t\right)`, 'x t', problem('ambiguous')],
    [r`\theta^2(t)`, 'theta t', problem('ambiguous')], ['f^n(x)', 'f n x', problem('ambiguous')], ['x(t_0)', 'x t_0', problem('ambiguous')], ['a(b+c)', 'a b c', mul('a', add('b', 'c'))],
    ['x(2t)', 'x t', mul('x', mul(2, 't'))], ['x(-t)', 'x t', mul('x', neg('t'))], ['2(x)', 'x', mul(2, 'x')], ['(x)(t)', 'x t', mul('x', 't')], [r`\lambda x(1-x)`, 'lambda x', mul('lambda', 'x', add(1, neg('x')))],
    [r`(x)\cdot(y)`, 'x y', mul('x', 'y')], [r`x\cdot`, 'x', problem('syntax')], [r`\cdot x`, 'x', problem('syntax')], [r`x\cdot\cdot y`, 'x y', problem('syntax')], [r`x\times\times y`, 'x y', problem('syntax')]
]);

const openClose = [['(', ')'], [r`\left(`, r`\right)`], ['[', ']'], [r`\left[`, r`\right]`], [r`\lbrack `, r`\rbrack `], [r`\left\lbrack `, r`\right\rbrack `], [r`\{`, r`\}`],
    [r`\left\{`, r`\right\}`], [r`\lbrace `, r`\rbrace `], [r`\left\lbrace `, r`\right\rbrace `], [r`\bigl(`, r`\bigr)`], [r`\Bigl(`, r`\Bigr)`], [r`\biggl(`, r`\biggr)`],
    [r`\Biggl(`, r`\Biggr)`], [r`\big(`, r`\big)`], [r`\Big[`, r`\Big]`], [r`\left (`, r`\right )`], [r`\lparen `, r`\rparen `]];
section('brackets', [
    ...openClose.map(([open, close]) => [`2${open}x+y${close}`, 'x y', mul(2, add('x', 'y'))]),
    ...openClose.map(([open, close]) => [`${open}x${close}^2`, 'x', pow('x', 2)]),
    ...openClose.map(([open, close]) => [r`\sin${open}x${close}`, 'x', sin('x')]),
    // Braces group without showing: one thing inside is that thing, a sum inside is ambiguous.
    ['{x}', 'x', 'x'], ['{2x}', 'x', mul(2, 'x')], ['{x}^2', 'x', pow('x', 2)], [r`\sin{x}`, 'x', sin('x')], ['2{x}', 'x', mul(2, 'x')], ['2{x+y}', 'x y', problem('ambiguous')],
    ['{x+y}^2', 'x y', problem('ambiguous')], ['{x+y}', 'x y', add('x', 'y')], ['{a+b}/{c}', 'a b c', problem('ambiguous')], ['{x^2+y^2}-L^2', 'x y L', add(add(pow('x', 2), pow('y', 2)), neg(pow('L', 2)))],
    ['a+{b+c}', 'a b c', add('a', add('b', 'c'))], ['a-{b+c}', 'a b c', problem('ambiguous')], [r`z{{g\over {g+1}}}`, 'z g', mul('z', div('g', add('g', 1)))], [r`p + {s \over {1+r}}`, 'p s r', add('p', div('s', add(1, 'r')))], [r`\frac{x+y}{2}`, 'x y', div(add('x', 'y'), 2)],
    ['((x))', 'x', 'x'], ['(x', 'x', problem('syntax')], ['x)', 'x', problem('syntax')], ['(x]', 'x', problem('syntax')], [r`\left(x\right]`, 'x', problem('syntax')],
    [r`\left(x\right.`, 'x', problem('syntax')], [r`\left.x\right)`, 'x', problem('syntax')], ['()', '', problem('syntax')], ['{}', '', problem('syntax')], ['{x', 'x', problem('syntax')], ['x}', 'x', problem('syntax')]
]);

section('division', [
    ['x/y', 'x y', div('x', 'y')], [r`\frac{x}{y}`, 'x y', div('x', 'y')], [r`\dfrac{x}{y}`, 'x y', div('x', 'y')], [r`\tfrac{x}{y}`, 'x y', div('x', 'y')], [r`\cfrac{x}{y}`, 'x y', div('x', 'y')],
    [r`{x \over y}`, 'x y', div('x', 'y')], [r`x\div y`, 'x y', div('x', 'y')], ['x÷y', 'x y', div('x', 'y')], [r`\frac x y`, 'x y', div('x', 'y')], [r`\frac1x`, 'x', div(1, 'x')],
    [r`\frac{1}{2}x`, 'x', mul(div(1, 2), 'x')], [r`\frac12x`, 'x', mul(div(1, 2), 'x')], [r`\frac123`, '', problem('ambiguous')], [r`\frac1xy`, 'x y', problem('ambiguous')], ['1/2x', 'x', div(1, mul(2, 'x'))], ['a/bc', 'a b c', div('a', mul('b', 'c'))], ['a/b/c', 'a b c', div(div('a', 'b'), 'c')],
    [r`a/b\cdot c`, 'a b c', mul(div('a', 'b'), 'c')], [r`a\cdot b/c`, 'a b c', div(mul('a', 'b'), 'c')], [r`x\div yz`, 'x y z', div('x', mul('y', 'z'))], ['(a+b)/(c+d)', 'a b c d', div(add('a', 'b'), add('c', 'd'))],
    [r`\frac{\left(a+b\right)}{\left(c+d\right)}`, 'a b c d', div(add('a', 'b'), add('c', 'd'))], [r`\frac{x}{\frac{y}{z}}`, 'x y z', div('x', div('y', 'z'))], ['x/y/z', 'x y z', div(div('x', 'y'), 'z')],
    ['x/-y', 'x y', div('x', neg('y'))], ['x/-2', 'x', div('x', -2)], [r`\frac{x}{0}`, 'x', div('x', 0)], ['1/0', '', div(1, 0)], [r`\frac{x}`, 'x', problem('syntax')], [r`\frac{}{y}`, 'y', problem('syntax')],
    [r`\frac`, '', problem('syntax')], ['x/', 'x', problem('syntax')], ['/x', 'x', problem('syntax')], [r`\frac{1}{1+e^{-x}}`, 'x', div(1, add(1, exp(neg('x'))))], ['x//y', 'x y', problem('syntax')],
    [r`\binom{n}{k}`, 'n k', problem('unsupported')], [r`{n \choose k}`, 'n k', problem('unsupported')], [r`a \atop b`, 'a b', problem('unsupported')]
]);

section('powers and roots', [
    ['x^2', 'x', pow('x', 2)], ['x^{2}', 'x', pow('x', 2)], ['x^{n+1}', 'x n', pow('x', add('n', 1))], ['x^{-1}', 'x', pow('x', -1)], ['x^-1', 'x', pow('x', -1)], ['x^-y', 'x y', pow('x', neg('y'))], ['x^-12', 'x', problem('ambiguous')], ['e^xy', 'x y', problem('ambiguous')], ['e^x y', 'x y', mul(exp('x'), 'y')], ['x^2 3', 'x', problem('ambiguous')], ['e^{x}y', 'x y', mul(exp('x'), 'y')], ['x^2y', 'x y', mul(pow('x', 2), 'y')],
    ['x^0.5', 'x', pow('x', 0.5)], ['x^{0.5}', 'x', pow('x', 0.5)], ['x^23', 'x', problem('ambiguous')], ['x^{23}', 'x', pow('x', 23)], ['x^{2}3', 'x', mul(pow('x', 2), 3)], ['x^2y', 'x y', mul(pow('x', 2), 'y')], ['2x^2', 'x', mul(2, pow('x', 2))],
    ['-x^2', 'x', neg(pow('x', 2))], ['-2^2', '', neg(pow(2, 2))], ['(-2)^2', '', pow(-2, 2)], ['(-x)^2', 'x', pow(neg('x'), 2)], ['x^{y^{z}}', 'x y z', pow('x', pow('y', 'z'))],
    ['x^{y^z}', 'x y z', pow('x', pow('y', 'z'))], ['2^3^2', '', problem('syntax')], ['x^2^3', 'x', problem('syntax')], ['{x}^{2}', 'x', pow('x', 2)], ['(x)^2', 'x', pow('x', 2)],
    ['(x+y)^2', 'x y', pow(add('x', 'y'), 2)], [r`\left(x+y\right)^{2}`, 'x y', pow(add('x', 'y'), 2)], ['x^{(n+1)}', 'x n', pow('x', add('n', 1))], [r`x^{\left(\frac13\right)}`, 'x', pow('x', div(1, 3))],
    ['x^', 'x', problem('syntax')], ['^2', '', problem('syntax')], ['x^{}', 'x', problem('syntax')], ['x²', 'x', pow('x', 2)], ['x³', 'x', pow('x', 3)], ['0^0', '', pow(0, 0)],
    [r`\sqrt{x}`, 'x', sqrt('x')], [r`\sqrt x`, 'x', sqrt('x')], [r`\sqrt2`, '', sqrt(2)], [r`\sqrt{x^2+y^2}`, 'x y', sqrt(add(pow('x', 2), pow('y', 2)))], [r`\sqrt{\left(x\right)}`, 'x', sqrt('x')],
    [r`\sqrt23`, '', problem('ambiguous')], [r`\sqrt2x`, 'x', mul(sqrt(2), 'x')], [r`\sqrt\frac{l}{g}`, 'l g', sqrt(div('l', 'g'))], [r`2\pi\sqrt\frac{m}{k}`, 'm k', mul(2, PI, sqrt(div('m', 'k')))], [r`\sqrt\frac\ell{2g}`, 'ell g', sqrt(div('ell', mul(2, 'g')))],
    [r`\sqrt[3]{x}`, 'x', pow('x', div(1, 3))], [r`\sqrt[n]{x}`, 'x n', pow('x', div(1, 'n'))], [r`\sqrt{}`, '', problem('syntax')], [r`\sqrt{}x`, 'x', problem('syntax')], [r`\sqrt`, '', problem('syntax')],
    ['√x', 'x', sqrt('x')], ['√(x+1)', 'x', sqrt(add('x', 1))], [r`\surd x`, 'x', sqrt('x')], [r`\sqrt[]{x}`, 'x', problem('syntax')]
]);

const unaryFunctions = [['sin', 'Sin'], ['cos', 'Cos'], ['tan', 'Tan'], ['arcsin', 'Arcsin'], ['arccos', 'Arccos'], ['arctan', 'Arctan'], ['tanh', 'Tanh'], ['exp', 'Exp'], ['ln', 'Ln'],
    ['log', 'Ln'], ['sinh', 'Sinh'], ['cosh', 'Cosh'], ['sec', 'Sec'], ['csc', 'Csc'], ['cot', 'Cot']];
const argumentForms = [['(x)', 'x'], [r`\left(x\right)`, 'x'], [r`\left[x\right]`, 'x'], [r`\bigl(x\bigr)`, 'x'], [' x', 'x'], ['{x}', 'x'], [' 2x', mul(2, 'x')], ['(2x)', mul(2, 'x')],
    ['2x', mul(2, 'x')], [r`\left(x+y\right)`, add('x', 'y')], [r`\,x`, 'x'], [' xy', mul('x', 'y')], [r` \theta`, 'theta'], [r` x^2`, pow('x', 2)], ['^2 x', null]];
section('functions', [
    ...unaryFunctions.flatMap(([command, name]) => argumentForms.map(([written, argument]) => [r`${bs}${command}${written}`, 'x y theta',
        argument === null ? pow([name, 'x'], 2) : [name, argument]])),
    ...unaryFunctions.map(([command, name]) => [r`\operatorname{${command}}(x)`, 'x', [name, 'x']]),
    ...unaryFunctions.map(([command, name]) => [r`\mathrm{${command}}(x)`, 'x', [name, 'x']]),
    ...unaryFunctions.map(([command, name]) => [r`${bs}${command}(x)`, `${command} x`, [name, 'x']]),
    [r`\tan b/c`, 'b c', problem('ambiguous')], [r`\sin x\div y`, 'x y', problem('ambiguous')], [r`\tan(b)/c`, 'b c', div(tan('b'), 'c')], [r`\tan(b/c)`, 'b c', tan(div('b', 'c'))],
    [r`\sin x+y`, 'x y', add(sin('x'), 'y')], [r`\sin x y`, 'x y', sin(mul('x', 'y'))], [r`\sin x\cdot y`, 'x y', mul(sin('x'), 'y')], [r`\sin x\cos y`, 'x y', mul(sin('x'), cos('y'))],
    [r`\sin(x)y`, 'x y', mul(sin('x'), 'y')], [r`\sin45`, '', sin(45)], [r`\sin 2\pi f t`, 'f t', sin(mul(2, PI, 'f', 't'))], [r`\sin\omega t`, 'omega t', sin(mul('omega', 't'))],
    [r`\sin^2 x`, 'x', pow(sin('x'), 2)], [r`\sin^{2}(x)`, 'x', pow(sin('x'), 2)], [r`\sin^2\left(x\right)`, 'x', pow(sin('x'), 2)], [r`\sin(x)^2`, 'x', pow(sin('x'), 2)],
    [r`\sin^{-1}x`, 'x', ['Arcsin', 'x']], [r`\cos^{-1}(x)`, 'x', ['Arccos', 'x']], [r`\tan^{-1}x`, 'x', ['Arctan', 'x']], [r`\tanh^{-1}x`, 'x', ['Artanh', 'x']],
    [r`\sinh^{-1}(x)`, 'x', ['Arsinh', 'x']], [r`\cosh^{-1}\left(x\right)`, 'x', ['Arcosh', 'x']], [r`\sec^{-1}x`, 'x', problem('unsupported')],
    [r`\sin`, '', problem('syntax')], [r`\sin()`, '', problem('syntax')], [r`\sin+x`, 'x', problem('syntax')], [r`\sin\sin x`, 'x', sin(sin('x'))], [r`\sin(x,y)`, 'x y', problem('syntax')],
    [r`\exp x`, 'x', exp('x')], [r`\exp(-t/\tau)`, 't tau', exp(neg(div('t', 'tau')))], [r`\ln x`, 'x', ln('x')], [r`\ln^2 x`, 'x', pow(ln('x'), 2)], [r`\tanh(x)`, 'x', tanh('x')],
    [r`\arctan(y,x)`, 'x y', ['Arctan2', 'y', 'x']], [r`\operatorname{atan2}(y,x)`, 'x y', ['Arctan2', 'y', 'x']], [r`\operatorname{arctan2}(y,x)`, 'x y', ['Arctan2', 'y', 'x']],
    [r`\mathrm{atan2}(y,x)`, 'x y', ['Arctan2', 'y', 'x']], [r`\arctan\left(y,x\right)`, 'x y', ['Arctan2', 'y', 'x']], [r`\arctan(x,y,z)`, 'x y z', problem('syntax')],
    [r`\max(a,b)`, 'a b', ['Max', 'a', 'b']], [r`\min(a,b)`, 'a b', ['Min', 'a', 'b']], [r`\max(a,b,c)`, 'a b c', ['Max', 'a', 'b', 'c']], [r`\min\left(a,b\right)`, 'a b', ['Min', 'a', 'b']],
    [r`\max\{a,b\}`, 'a b', ['Max', 'a', 'b']], [r`\max\left\{a,b\right\}`, 'a b', ['Max', 'a', 'b']], [r`\max(a)`, 'a', problem('syntax')], [r`\max a`, 'a', problem('syntax')], [r`\max()`, '', problem('syntax')],
    [r`\max(a,)`, 'a', problem('syntax')], [r`\max(0,x-1)`, 'x', ['Max', 0, add('x', -1)]], [r`\operatorname{max}(a,b)`, 'a b', ['Max', 'a', 'b']], [r`\max_{x} f`, 'x f', problem('unsupported')],
    [r`\operatorname{sign}(x)`, 'x', ['Sign', 'x']], [r`\operatorname{sgn}(x)`, 'x', ['Sign', 'x']], [r`\sgn x`, 'x', ['Sign', 'x']], [r`\operatorname{erf}(x)`, 'x', ['Erf', 'x']],
    [r`\operatorname{\mathrm{erf}}\left(x\right)`, 'x', ['Erf', 'x']], [r`\lfloor x\rfloor`, 'x', ['Floor', 'x']], [r`\left\lfloor x\right\rfloor`, 'x', ['Floor', 'x']], [r`\lceil x\rceil`, 'x', ['Ceil', 'x']],
    [r`\left\lceil x\right\rceil`, 'x', ['Ceil', 'x']], [r`\operatorname{floor}(x)`, 'x', ['Floor', 'x']], [r`\operatorname{ceil}(x)`, 'x', ['Ceil', 'x']],
    [r`\left\lfloor\left(x\right)\right\rfloor`, 'x', ['Floor', 'x']], [r`\lfloor x`, 'x', problem('syntax')],
    ...[['arsinh', 'Arsinh'], ['arcosh', 'Arcosh'], ['artanh', 'Artanh'], ['arcsinh', 'Arsinh'], ['arccosh', 'Arcosh'], ['arctanh', 'Artanh'], ['asinh', 'Arsinh'],
        ['acosh', 'Arcosh'], ['atanh', 'Artanh']].flatMap(([word, name]) => [[r`\operatorname{${word}}(x)`, 'x', [name, 'x']],
        [r`\operatorname{\mathrm{${word}}}\left(x\right)`, 'x', [name, 'x']], [`${word}(x)`, 'x', [name, 'x']]]),
    [r`\arsinh x`, 'x', ['Arsinh', 'x']], [r`\arctanh(x)`, 'x', ['Artanh', 'x']], [r`\operatorname{arsinh}(x)`, 'arsinh x', ['Arsinh', 'x']],
    [r`\operatorname{erfc}(x)`, 'x', problem('unsupported')], [r`\coth x`, 'x', problem('unsupported')], [r`\operatorname{sech}x`, 'x', problem('unsupported')], [r`\Gamma(x)`, 'x', problem('ambiguous')],
    [r`\Gamma(x)`, 'Gamma x', problem('ambiguous')], [r`\Gamma(x+1)`, 'Gamma x', mul('Gamma', add('x', 1))], [r`\det A`, 'A', problem('unsupported')], [r`\arg z`, 'z', problem('unsupported')], [r`\gcd(a,b)`, 'a b', problem('unsupported')],
    [r`\operatorname{mean}(x)`, 'x', problem('unsupported')], [r`\operatorname{foo}(x)`, 'x', problem('ambiguous')], [r`\operatorname{Max}(1,2)`, '', ['Max', 1, 2]], [r`\operatorname{SIN}(x)`, 'x', ['Sin', 'x']],
    [r`\operatorname{Atan2}(y,x)`, 'x y', ['Arctan2', 'y', 'x']], [r`\operatorname{Coth}(x)`, 'x', problem('unsupported')], [r`\mathrm{Max}(1,2)`, '', problem('syntax')], [r`\operatorname{foo}`, '', problem('unknown', 'foo')], [r`\operatorname{foo}`, 'foo', 'foo'], [r`\operatorname{k}`, 'k', 'k']
]);

section('absolute value', [
    ['|x|', 'x', abs('x')], [r`\left|x\right|`, 'x', abs('x')], [r`\lvert x\rvert`, 'x', abs('x')], [r`\left\lvert x\right\rvert`, 'x', abs('x')], [r`\vert x\vert`, 'x', abs('x')],
    [r`\left\vert x\right\vert`, 'x', abs('x')], [r`\operatorname{abs}(x)`, 'x', abs('x')], [r`\mathrm{abs}(x)`, 'x', abs('x')], ['|x-y|', 'x y', abs(add('x', neg('y')))], ['2|x|', 'x', mul(2, abs('x'))],
    ['|x|^2', 'x', pow(abs('x'), 2)], ['|x||y|', 'x y', mul(abs('x'), abs('y'))], ['|-x|', 'x', abs(neg('x'))], ['||x||', 'x', abs(abs('x'))], ['|x', 'x', problem('syntax')], ['||', '', problem('syntax')],
    ['|a|b|c|', 'a b c', problem('ambiguous')], [r`\|x\|`, 'x', problem('unsupported')], [r`\lVert x\rVert`, 'x', problem('unsupported')]
]);

section('logarithms', [
    [r`\log x`, 'x', ln('x')], [r`\log(x)`, 'x', ln('x')], [r`\log\left(x\right)`, 'x', ln('x')], [r`\ln x`, 'x', ln('x')], [r`\log_{10}(x)`, 'x', ['Log', 'x', 10]],
    [r`\log_{10} x`, 'x', ['Log', 'x', 10]], [r`\log_2 x`, 'x', ['Log', 'x', 2]], [r`\log_b x`, 'x b', ['Log', 'x', 'b']], [r`\log_{e} x`, 'x', ['Log', 'x', E]], [r`\lg x`, 'x', ['Log', 'x', 10]],
    [r`\operatorname{lb}x`, 'x', ['Log', 'x', 2]], [r`\operatorname{log10}(x)`, 'x', ['Log', 'x', 10]], [r`\log_{\left(x\right)}`, 'x', problem('syntax')], [r`\log_{_{10\left(x\right)}}`, 'x', problem('syntax')],
    [r`\log_{}x`, 'x', problem('syntax')], [r`\log^2 x`, 'x', pow(ln('x'), 2)], [r`\log_{10}^2 x`, 'x', pow(['Log', 'x', 10], 2)], [r`\log x^2`, 'x', ln(pow('x', 2))]
]);

section('conditions and cases', [
    [r`\begin{cases}1&x>0\\0&\text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1 & x > 0 \\ 0 & \text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&x>0\\0&\text{else}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&\text{if } x>0\\0&\text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&\text{if }x>0\\0&\text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1,&x>0\\0,&\text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&x>0,\\0&\text{otherwise.}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&x>0\\0&\end{cases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}1&x>0\\0&x\le0\end{cases}`, 'x', problem('otherwise')], [r`\begin{cases}1&x>0\end{cases}`, 'x', problem('otherwise')],
    [r`\begin{cases}1&x>0\\0&0<x<1\\2&\text{otherwise}\end{cases}`, 'x', which(['Greater', 'x', 0], 1, ['Less', 0, 'x', 1], 0, 'True', 2)],
    [r`\begin{dcases}1&x>0\\0&\text{otherwise}\end{dcases}`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\left\{\begin{array}{ll}1&x>0\\0&\text{otherwise}\end{array}\right.`, 'x', which(['Greater', 'x', 0], 1, 'True', 0)],
    [r`\begin{cases}x&x\ge0\\-x&\text{otherwise}\end{cases}`, 'x', which(['GreaterEqual', 'x', 0], 'x', 'True', neg('x'))],
    [r`2\begin{cases}1&x>0\\0&\text{otherwise}\end{cases}+1`, 'x', add(mul(2, which(['Greater', 'x', 0], 1, 'True', 0)), 1)],
    [r`\begin{cases}1&x\\0&\text{otherwise}\end{cases}`, 'x', problem('condition')], [r`\begin{cases}x>0&1\\0&\text{otherwise}\end{cases}`, 'x', problem('condition')],
    [r`\begin{cases}1&x>0\\\text{otherwise}\end{cases}`, 'x', problem('syntax')], [r`\begin{cases}\end{cases}`, '', problem('syntax')], [r`\begin{cases}1&x>0\\0&\text{otherwise}`, 'x', problem('syntax')],
    [r`\begin{cases}1&x>0&2\\0&\text{otherwise}\end{cases}`, 'x', problem('syntax')], [r`\begin{cases}1&\text{otherwise}\\0&x>0\end{cases}`, 'x', problem('otherwise')],
    ...[['<', 'Less'], ['>', 'Greater'], [r`\le`, 'LessEqual'], [r`\leq`, 'LessEqual'], [r`\leqslant`, 'LessEqual'], [r`\ge`, 'GreaterEqual'], [r`\geq`, 'GreaterEqual'],
        [r`\geqslant`, 'GreaterEqual'], ['=', 'Equal'], [r`\ne`, 'NotEqual'], [r`\neq`, 'NotEqual'], [r`\not=`, 'NotEqual'], ['≤', 'LessEqual'], ['≥', 'GreaterEqual'], ['≠', 'NotEqual'],
        [r`\lt`, 'Less'], [r`\gt`, 'Greater'], ['<=', 'LessEqual'], ['>=', 'GreaterEqual'], ['!=', 'NotEqual']]
        .map(([written, name]) => [r`\begin{cases}1&x${written} y\\0&\text{otherwise}\end{cases}`, 'x y', which([name, 'x', 'y'], 1, 'True', 0)]),
    ...[[r`\land`, 'And'], [r`\wedge`, 'And'], [r`\text{ and }`, 'And'], [r`\;\text{and}\;`, 'And'], [r`\lor`, 'Or'], [r`\vee`, 'Or'], [r`\text{ or }`, 'Or'], ['∧', 'And'], ['∨', 'Or']]
        .map(([written, name]) => [r`\begin{cases}1&x>0${written} y>0\\0&\text{otherwise}\end{cases}`, 'x y', which([name, ['Greater', 'x', 0], ['Greater', 'y', 0]], 1, 'True', 0)]),
    ...[r`\lnot`, r`\neg`, r`\text{not }`, '¬'].map((written) => [r`\begin{cases}1&${written}(x>0)\\0&\text{otherwise}\end{cases}`, 'x', which(['Not', ['Greater', 'x', 0]], 1, 'True', 0)]),
    [r`\begin{cases}1&x>0\land y>0\lor z>0\\0&\text{otherwise}\end{cases}`, 'x y z', which(['Or', ['And', ['Greater', 'x', 0], ['Greater', 'y', 0]], ['Greater', 'z', 0]], 1, 'True', 0)],
    [r`\begin{cases}1&0<x\le1\\0&\text{otherwise}\end{cases}`, 'x', which(['And', ['Less', 0, 'x'], ['LessEqual', 'x', 1]], 1, 'True', 0)],
    [r`\begin{cases}1&0<x<1\\0&\text{otherwise}\end{cases}`, 'x', which(['Less', 0, 'x', 1], 1, 'True', 0)],
    [r`\begin{cases}1&t<\mathrm{closesAt}\\0&\text{otherwise}\end{cases}`, 't closesAt', which(['Less', 't', 'closesAt'], 1, 'True', 0)],
    ['x>0', 'x', problem('comparison')], [r`x\le1`, 'x', problem('comparison')], ['0<x<1', 'x', problem('comparison')], [r`x>0\land y>0`, 'x y', problem('comparison')], [r`\lnot(x>0)`, 'x', problem('comparison')],
    ['x=1', 'x', problem('equation')], ['y=2x', 'x y', problem('equation')], [r`\dot{x}=v`, 'v x', problem('equation')], ['x=y=z', 'x y z', problem('equation')],
    [r`x\approx1`, 'x', problem('unsupported')], [r`x\equiv y`, 'x y', problem('unsupported')], [r`x\sim y`, 'x y', problem('unsupported')], [r`x\propto y`, 'x y', problem('unsupported')],
    [r`x\leftarrow y`, 'x y', problem('unsupported')], [r`x\to y`, 'x y', problem('unsupported')], [r`x\Rightarrow y`, 'x y', problem('unsupported')], [r`x\in A`, 'x A', problem('unsupported')], ['x:=y', 'x y', problem('unsupported')]
]);

const ignorable = [r`\,`, r`\;`, r`\:`, r`\!`, r`\ `, '~', r`\quad `, r`\qquad `, r`\enspace `, r`\thinspace `, r`\medspace `, r`\thickspace `, r`\negthinspace `, r`\hspace{1em}`,
    r`\displaystyle `, r`\textstyle `, r`\scriptstyle `, r`\mathstrut `, r`\nonumber `, r`\label{eq:one}`, r`\tag{1}`, ' ', '\n', '\t', ' '];
section('what is not part of the formula', [
    ...ignorable.map((space) => [`x+${space}y`, 'x y', add('x', 'y')]),
    ...ignorable.map((space) => [`${space}x`, 'x', 'x']),
    ['q\\', 'q', 'q'], ['q\\ ', 'q', 'q'], [r`\Delta v \ `, 'Delta v', mul('Delta', 'v')], ['x.', 'x', 'x'], ['x,', 'x', 'x'], [r`x\,.`, 'x', 'x'], ['x;', 'x', 'x'], [r`x+y\,,`, 'x y', add('x', 'y')], [r`\boxed{x}`, 'x', 'x'], [r`\color{red}{x}`, 'x', 'x'], [r`\textcolor{red}{x}`, 'x', 'x'],
    [r`{\color{red}x}`, 'x', 'x'], [r`x\limits`, 'x', problem('unsupported')], [r`$x$`, 'x', 'x'], [r`$$x$$`, 'x', 'x'], [r`\(x\)`, 'x', 'x'], [r`\[x\]`, 'x', 'x'], ['x. y', 'x y', problem('syntax')],
    [r`\begin{equation}x\end{equation}`, 'x', 'x'], [r`\begin{align}x\end{align}`, 'x', problem('unsupported')], [r`x \quad\text{(the flow)}`, 'x', problem('unsupported')], [r`\phantom{x}y`, 'y', problem('unsupported')]
]);

section('what Konjugate does not run', [
    [r`\frac{d_{1}-2}{d_{1}}`, 'd_1', div(add('d_1', -2), 'd_1')], [r`\frac{d-2}{d-3}`, 'd', div(add('d', -2), add('d', -3))], [r`\frac{d}{dt}x`, 'x t', problem('unsupported')],
    [r`\frac{d^2x}{dt^2}`, 'x t', problem('unsupported')], [r`\frac{d\theta}{dt}`, 'theta t', problem('unsupported')], [r`\frac{\partial f}{\partial x}`, 'f x', problem('unsupported')], [r`\frac{d}{D}`, 'd D', div('d', 'D')],
    [r`\int_0^1 x\,dx`, 'x', problem('unsupported')], [r`\int x`, 'x', problem('unsupported')], [r`\sum_{i=1}^{n} x_i`, 'x_i n', problem('unsupported')], [r`\prod_i x`, 'x', problem('unsupported')],
    [r`\lim_{x\to0} x`, 'x', problem('unsupported')], [r`\frac{dx}{dt}`, 'x t', problem('unsupported')], [r`\frac{\mathrm{d}x}{\mathrm{d}t}`, 'x t', problem('unsupported')],
    [r`\frac{\partial x}{\partial t}`, 'x t', problem('unsupported')], [r`\partial x`, 'x', problem('unsupported')], [r`\nabla x`, 'x', problem('unsupported')], [r`\differentialD t`, 't', problem('unsupported')],
    [r`\begin{pmatrix}1&2\end{pmatrix}`, '', problem('unsupported')], [r`\begin{bmatrix}1\\2\end{bmatrix}`, '', problem('unsupported')], [r`\begin{matrix}1\end{matrix}`, '', problem('unsupported')],
    [r`\begin{array}{c}1\end{array}`, '', problem('unsupported')], [r`\langle x\rangle`, 'x', problem('unsupported')], [r`x!`, 'x', problem('unsupported')], [r`x\bmod y`, 'x y', problem('unsupported')],
    [r`x\otimes y`, 'x y', problem('unsupported')], [r`x\circ y`, 'x y', problem('unsupported')], [r`x\cup y`, 'x y', problem('unsupported')], [r`\forall x`, 'x', problem('unsupported')],
    [r`\ldots`, '', problem('unsupported')], ['...', '', problem('unsupported')], ['0.693...', '', problem('unsupported')], ['a_0+a_1+...+a_n', 'a_0 a_1 a_n', problem('unsupported')], [r`x+\cdots`, 'x', problem('unsupported')], [r`\ce{H2O}`, '', problem('unsupported')], [r`\underbrace{x}_{a}`, 'x', problem('unsupported')],
    [r`\overset{a}{x}`, 'x', problem('unsupported')], [r`\stackrel{a}{=}`, '', problem('unsupported')], [r`\cancel{x}`, 'x', problem('unsupported')], [r`x\dagger`, 'x', problem('unsupported')],
    [r`\text{hello}`, '', problem('unknown', 'hello')], [r`\text{a flow}`, '', problem('unsupported')], [r`\Re z`, 'z', problem('unsupported')]
]);

section('malformed', [
    ['', '', problem('empty')], ['   ', '', problem('empty')], ['\n', '', problem('empty')], [r`\,`, '', problem('empty')], [r`\displaystyle`, '', problem('empty')],
    ['\\', '', problem('empty')], ['&', '', problem('syntax')], ['#', '', problem('syntax')], ['#1', '', problem('syntax')], ['%', '', problem('syntax')], ['x % comment', 'x', problem('syntax')],
    [r`\foo x`, 'x', problem('unsupported')], [r`\begin{foo}x\end{foo}`, 'x', problem('unsupported')], [r`\begin{cases}`, '', problem('syntax')], [r`\end{cases}`, '', problem('syntax')],
    [r`\left(`, '', problem('syntax')], [r`\right)`, '', problem('syntax')], [r`\left`, '', problem('syntax')], ['x^^2', 'x', problem('syntax')], ['x_^2', 'x', problem('syntax')],
    [r`\placeholder{}`, '', problem('placeholder')], [r`x+\placeholder{}`, 'x', problem('placeholder')], [r`\frac{\placeholder{}}{\placeholder{}}`, '', problem('placeholder')],
    [r`\sum_{\placeholder{}}^{\placeholder{}}`, '', problem('unsupported')], ['NaN', '', problem('unknown', 'NaN')], ['@', '', problem('syntax')], ['x?', 'x', problem('syntax')], ['"x"', 'x', problem('syntax')],
    ['x\u0000', 'x', problem('syntax')], [r`\x`, '', problem('unsupported')], ['{{{{{{{{{{x}}}}}}}}}}', 'x', 'x'], ['('.repeat(200) + 'x' + ')'.repeat(200), 'x', 'x'], ['('.repeat(20000) + 'x' + ')'.repeat(20000), 'x', problem('syntax')], ['x+'.repeat(2000) + 'x', 'x', ['Add', ...Array(2001).fill('x')]]
]);

// What the visual editor writes when a person types (recorded from MathLive 0.111.4), and what that means.
section('what the editor writes', [
    [r`x\cdot y`, 'x y', mul('x', 'y')], [r`\frac{x}{y}`, 'x y', div('x', 'y')], ['x^2+1', 'x', add(pow('x', 2), 1)], [r`x^{\left(n+1\right)}`, 'x n', pow('x', add('n', 1))], ['x_{12}', 'x_12', 'x_12'],
    [r`k\cdot temperature`, 'k temperature', mul('k', 'temperature')], [r`\sqrt{\left(x\right)}`, 'x', sqrt('x')], [r`\sin\left(x\right)`, 'x', sin('x')], [r`\cos\left(2t\right)`, 't', cos(mul(2, 't'))],
    [r`e^{\left(-x\right)}`, 'x', exp(neg('x'))], [r`a\sin\left(x\right)`, 'a x', mul('a', sin('x'))], [r`a\tan2\left(y,x\right)`, 'a x y', problem('syntax')], [r`2\pi f`, 'f', mul(2, PI, 'f')],
    [r`\alpha\cdot x`, 'alpha x', mul('alpha', 'x')], [r`x\le0`, 'x', problem('comparison')], [r`\frac12`, '', div(1, 2)], [r`\frac{1}{2x}`, 'x', div(1, mul(2, 'x'))], [r`\left(a+b\right)\left(c-d\right)`, 'a b c d', mul(add('a', 'b'), add('c', neg('d')))],
    [r`1.5e-3`, '', 0.0015], [r`3\cdot10^5`, '', 300000], [r`\frac{x}{\frac{y}{z}}`, 'x y z', div('x', div('y', 'z'))], [r`\frac{a}{b\cdot c}`, 'a b c', div('a', mul('b', 'c'))],
    [r`a^{b^{c}}`, 'a b c', pow('a', pow('b', 'c'))], ['x^{-1}', 'x', pow('x', -1)], [r`\differentialD\frac{x}{\differentialD t}`, 'x t', problem('unsupported')], [r`x^{\prime}`, 'x', problem('unsupported')],
    [r`\infty`, '', problem('notFinite')], [r`f\left(x\right)`, 'f x', problem('ambiguous')], ['K_{p}', 'K_p', 'K_p'], ['T_{amb}', 'T_amb', 'T_amb'], [r`T_{\left\lbrace amb\right\rbrace}`, 'T_amb', problem('unsupported')],
    [r`R_{\operatorname{\mathrm{th}}}`, 'R_th', 'R_th'], [r`A\cdot\sin\left(w\cdot t+p\right)`, 'A w t p', mul('A', sin(add(mul('w', 't'), 'p')))], [r`1-\exp\left(-\frac{t}{\tau}\right)`, 't tau', add(1, neg(exp(neg(div('t', 'tau')))))],
    [r`\frac{1}{\left(1+\exp\left(-x\right)\right)}`, 'x', div(1, add(1, exp(neg('x'))))], [r`\frac{x}{\left(x+K_{m}\right)}`, 'x K_m', div('x', add('x', 'K_m'))], [r`\frac{x^2}{2}`, 'x', div(pow('x', 2), 2)],
    [r`\left(\left(x\right)\right)`, 'x', 'x'], [r`\left\lbrack x\right\rbrack`, 'x', 'x'], [r`\left\lbrace x\right\rbrace`, 'x', 'x'], [r`x\bmod y`, 'x y', problem('unsupported')], [r`\left\lfloor\left(x\right)\right\rfloor`, 'x', ['Floor', 'x']],
    [r`\cosh\left(x\right)`, 'x', ['Cosh', 'x']], [r`\sinh\left(x\right)`, 'x', ['Sinh', 'x']], [r`\sec\left(x\right)`, 'x', ['Sec', 'x']], [r`\cot\left(x\right)`, 'x', ['Cot', 'x']],
    [r`\operatorname{\mathrm{erf}}\left(x\right)`, 'x', ['Erf', 'x']], [r`30\degree`, '', mul(30, div(PI, 180))], [r`\%`, '', problem('syntax')], [r`x\star2`, 'x', problem('unsupported')], [r`\exponentialE`, '', E],
    [r`\imaginaryI`, '', problem('unsupported')], [r`x\times y`, 'x y', mul('x', 'y')], [r`x<0\land y>0`, 'x y', problem('comparison')], [r`\sqrt{}x`, 'x', problem('syntax')], [r`\log_{\left(x\right)}`, 'x', problem('syntax')],
    [r`\max\left(a,b\right)`, 'a b', ['Max', 'a', 'b']], [r`\arcsin\left(x\right)`, 'x', ['Arcsin', 'x']], [r`\sin\theta_1e^{z}\frac{1}{2}`, 'theta_1 z', sin(mul('theta_1', exp('z'), div(1, 2)))]
]);

// A tuning objective (latexToObjectiveText): its summaries over the run, as the engine's text.
export const objectiveCases = [
    [r`\int_{0}^{T}x\,dt`, 'x', 'integral(x)'], [r`\int_{0}^{T}\left(x-320\right)^{2}\,dt`, 'x', 'integral(((x + (-320)) ^ 2))'], [r`\lim_{t\to T}\left(x\right)`, 'x', 'final(x)'],
    [r`\max\left(x\right)`, 'x', 'max(x)'], [r`\min\left(x\right)`, 'x', 'min(x)'], [r`\operatorname{mean}\left(x\right)`, 'x', 'mean(x)'],
    [r`\int_{0}^{T}x\,dt+0.1\cdot k^{2}`, 'x k', 'integral(x) + (0.1 * (k ^ 2))'], [r`\int_{0}^{1}x\,dt`, 'x', null], [r`\lim_{t\to 0}\left(x\right)`, 'x', null], [r`T`, '', null],
    [r`\int_{0}^{T}x dt`, 'x', 'integral(x)'], [r`\int_0^T x\,\mathrm{d}t`, 'x', 'integral(x)'], [r`\int_{0}^{T}2x\;\mathrm{d} t`, 'x', 'integral((2 * x))'],
    [r`\int_{0}^{T}x\,dt+1`, 'x', 'integral(x) + 1'], [r`\int_{0}^{T}x\,d t`, 'x', 'integral(x)'], [r`\int_{0}^{T}x`, 'x', null], [r`\int_{0}^{T}x\,dx`, 'x', null],
    [r`\max(x,k)`, 'x k', null], [r`\lim_{t\to T}x`, 'x', null], [r`\operatorname{mean}\left(x\right)\cdot 2`, 'x', 'mean(x) * 2'], [r`t`, '', null]
];
