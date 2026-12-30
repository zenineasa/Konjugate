/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Symbolic differentiation of an equation for the stiff methods' exact Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4
// and BDF), on code export's compiled expression nodes (compileExpressionNode: { op, args }, { literal }, { symbol }, { boolean }). It is
// a line-for-line mirror of differentiateExpression in engine/src/jacobianAssembly.cpp -- the same rules, the same few simplifications
// (a term whose derivative is zero dropped, a factor of 1 not written) and the same order of operands -- so an exported program
// evaluates the derivative the engine evaluates, operation for operation. A derivative that is zero everywhere is null.

const literal = (value) => ({ literal: value });
const node = (op, args) => ({ op, args });
// A Which's otherwise condition: True, which the engine compiles to the literal 1 it writes there.
const truth = { boolean: true };

// The engine compiles True and False to the literals 1 and 0.
const isLiteral = (expression) => 'literal' in expression || 'boolean' in expression;
const literalValue = (expression) => ('literal' in expression ? expression.literal : expression.boolean ? 1 : 0);
const isOne = (expression) => isLiteral(expression) && literalValue(expression) === 1;

function sum(terms) {
    const kept = terms.filter(Boolean);
    if (!kept.length) return null;
    if (kept.length === 1) return kept[0];
    return node('Add', kept);
}

function times(factors, derivative) {
    const all = isOne(derivative) ? [...factors] : [...factors, derivative];
    if (!all.length) return literal(1);
    if (all.length === 1) return all[0];
    return node('Multiply', all);
}

const orZero = (expression) => expression ?? literal(0);

// The operations the engine compiles into others (compileExpression in engine/src/executionPlan.cpp), as it compiles them: their
// derivative is the derivative of that.
function engineForm(expression) {
    const { op, args } = expression;
    if (op === 'Sec') return node('Divide', [literal(1), node('Cos', [args[0]])]);
    if (op === 'Csc') return node('Divide', [literal(1), node('Sin', [args[0]])]);
    if (op === 'Cot') return node('Divide', [node('Cos', [args[0]]), node('Sin', [args[0]])]);
    if (op === 'Log' && args.length === 2) return node('Divide', [node('Ln', [args[0]]), node('Ln', [args[1]])]);
    if ((op === 'Max' || op === 'Min') && args.length > 2) return args.slice(2).reduce((result, argument) => node(op, [result, argument]), node(op, args.slice(0, 2)));
    return null;
}

export function differentiateNode(expression, symbol) {
    if ('literal' in expression || 'boolean' in expression) return null;
    if ('symbol' in expression) return expression.symbol === symbol ? literal(1) : null;
    const rewritten = engineForm(expression);
    if (rewritten) return differentiateNode(rewritten, symbol);
    const args = expression.args;
    const derive = (index) => differentiateNode(args[index], symbol);
    switch (expression.op) {
        case 'Add':
            return sum(args.map((_, index) => derive(index)));
        case 'Multiply':
            return sum(args.map((_, index) => {
                const derivative = derive(index);
                if (!derivative) return null;
                const factors = [];
                args.forEach((argument, other) => {
                    if (other === index) { if (!isOne(derivative)) factors.push(derivative); } else factors.push(argument);
                });
                return !factors.length ? literal(1) : factors.length === 1 ? factors[0] : node('Multiply', factors);
            }));
        case 'Negate': {
            const derivative = derive(0);
            return derivative ? node('Negate', [derivative]) : null;
        }
        case 'Divide': {
            const [u, v] = args;
            const du = derive(0);
            const dv = derive(1);
            return sum([
                du ? node('Divide', [du, v]) : null,
                dv ? node('Negate', [node('Divide', [times([u], dv), node('Multiply', [v, v])])]) : null
            ]);
        }
        case 'Power': {
            const [u, v] = args;
            const du = derive(0);
            const dv = derive(1);
            const lowered = isLiteral(v) ? literal(literalValue(v) - 1) : node('Add', [v, literal(-1)]);
            return sum([
                du ? times([v, node('Power', [u, lowered])], du) : null,
                dv ? times([expression, node('Ln', [u])], dv) : null
            ]);
        }
        case 'Sqrt': {
            const du = derive(0);
            return du ? node('Divide', [du, node('Multiply', [literal(2), expression])]) : null;
        }
        case 'Abs': {
            const du = derive(0);
            return du ? times([node('Which', [node('Less', [args[0], literal(0)]), literal(-1), truth, literal(1)])], du) : null;
        }
        case 'Exp': {
            const du = derive(0);
            return du ? times([expression], du) : null;
        }
        case 'Ln':
        case 'Log': {
            const du = derive(0);
            return du ? node('Divide', [du, args[0]]) : null;
        }
        case 'Sin': {
            const du = derive(0);
            return du ? times([node('Cos', [args[0]])], du) : null;
        }
        case 'Cos': {
            const du = derive(0);
            return du ? node('Negate', [times([node('Sin', [args[0]])], du)]) : null;
        }
        case 'Tan': {
            const du = derive(0);
            if (!du) return null;
            const cosine = node('Cos', [args[0]]);
            return node('Divide', [du, node('Multiply', [cosine, cosine])]);
        }
        case 'Arcsin':
        case 'Arccos': {
            const du = derive(0);
            if (!du) return null;
            const u = args[0];
            const root = node('Sqrt', [node('Add', [literal(1), node('Negate', [node('Multiply', [u, u])])])]);
            const derivative = node('Divide', [du, root]);
            return expression.op === 'Arcsin' ? derivative : node('Negate', [derivative]);
        }
        case 'Arctan': {
            const du = derive(0);
            if (!du) return null;
            const u = args[0];
            return node('Divide', [du, node('Add', [literal(1), node('Multiply', [u, u])])]);
        }
        case 'Arctan2': {
            const [y, x] = args;
            const dy = derive(0);
            const dx = derive(1);
            const numerator = sum([dy ? times([x], dy) : null, dx ? node('Negate', [times([y], dx)]) : null]);
            if (!numerator) return null;
            return node('Divide', [numerator, node('Add', [node('Multiply', [x, x]), node('Multiply', [y, y])])]);
        }
        case 'Tanh': {
            const du = derive(0);
            return du ? times([node('Add', [literal(1), node('Negate', [node('Multiply', [expression, expression])])])], du) : null;
        }
        case 'Sinh':
        case 'Cosh': {
            // sinh' = cosh, cosh' = sinh
            const du = derive(0);
            return du ? times([node(expression.op === 'Sinh' ? 'Cosh' : 'Sinh', [args[0]])], du) : null;
        }
        case 'Arsinh':
        case 'Arcosh': {
            // arsinh' = 1 / sqrt(u u + 1), arcosh' = 1 / sqrt(u u - 1)
            const du = derive(0);
            if (!du) return null;
            const u = args[0];
            const shift = literal(expression.op === 'Arsinh' ? 1 : -1);
            return node('Divide', [du, node('Sqrt', [node('Add', [node('Multiply', [u, u]), shift])])]);
        }
        case 'Artanh': {
            // artanh' = 1 / (1 - u u)
            const du = derive(0);
            if (!du) return null;
            const u = args[0];
            return node('Divide', [du, node('Add', [literal(1), node('Negate', [node('Multiply', [u, u])])])]);
        }
        case 'Sign':
        case 'Floor':
        case 'Ceil':
            // Flat between its jumps.
            return null;
        case 'Erf': {
            // erf' = 2 / sqrt(pi) exp(-u u)
            const du = derive(0);
            if (!du) return null;
            const u = args[0];
            return times([literal(1.1283791670955126), node('Exp', [node('Negate', [node('Multiply', [u, u])])])], du);
        }
        case 'Min':
        case 'Max': {
            const da = derive(0);
            const db = derive(1);
            if (!da && !db) return null;
            const [a, b] = args;
            const takesB = expression.op === 'Min' ? node('Less', [b, a]) : node('Less', [a, b]);
            return node('Which', [takesB, orZero(db), truth, orZero(da)]);
        }
        case 'Which': {
            const branches = [];
            let any = false;
            for (let index = 0; index + 1 < args.length; index += 2) {
                const derivative = derive(index + 1);
                any = any || Boolean(derivative);
                branches.push(args[index], orZero(derivative));
            }
            return any ? node('Which', branches) : null;
        }
        case 'Less': case 'LessEqual': case 'Greater': case 'GreaterEqual': case 'Equal': case 'NotEqual': case 'EqualWithin': case 'NotEqualWithin': case 'And': case 'Or': case 'Not':
            return null;
        default:
            throw new Error(`An expression could not be differentiated: ${expression.op}.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    }
}

// ---- Index reduction's composition (engine/src/indexReduction.cpp, stage 7): the same few shapes and the same folding, so a reduced
// equation and its hidden constraints are the engine's trees operation for operation. Nothing here changes its arguments: a tree may be
// shared (a Rate state's equation is used by every derivative reading it), where the engine's are copies.

// The composed derivatives folded where that is exact (simplified in indexReduction.cpp): u^0 = 1 and u^1 = u, a product's literals
// multiplied into one leading constant (left to right, from 1; 0 when any is 0; dropped when 1), a sum's zero terms removed, a negated zero
// zero; the arguments first.
export function simplifiedNode(expression) {
    if (!expression.args) return expression;
    const args = expression.args.map(simplifiedNode);
    switch (expression.op) {
        case 'Power':
            if (isLiteral(args[1]) && literalValue(args[1]) === 0) return literal(1);
            if (isLiteral(args[1]) && literalValue(args[1]) === 1) return args[0];
            return node('Power', args);
        case 'Multiply': {
            const kept = [];
            let constant = 1;
            for (const argument of args) {
                if (isLiteral(argument)) constant *= literalValue(argument);
                else kept.push(argument);
            }
            if (constant === 0) return literal(0);
            if (constant !== 1) kept.unshift(literal(constant));
            if (!kept.length) return literal(constant);
            if (kept.length === 1) return kept[0];
            return node('Multiply', kept);
        }
        case 'Add': {
            const kept = args.filter((argument) => !(isLiteral(argument) && literalValue(argument) === 0));
            if (!kept.length) return literal(0);
            if (kept.length === 1) return kept[0];
            return node('Add', kept);
        }
        case 'Negate':
            if (isLiteral(args[0]) && literalValue(args[0]) === 0) return literal(0);
            return node('Negate', args);
        default:
            return node(expression.op, args);
    }
}

// A sum grown term by term (plus in indexReduction.cpp): into one Add, the first term alone.
export function plusNode(sum, term) {
    if (!sum) return term;
    if (sum.op === 'Add') return node('Add', [...sum.args, term]);
    return node('Add', [sum, term]);
}

// A partial derivative times a Rate state's equation (product in indexReduction.cpp): a factor that is the literal 1 left out.
export function productNode(factor, derivative) {
    if (isOne(factor)) return derivative;
    if (isOne(derivative)) return factor;
    return node('Multiply', [factor, derivative]);
}
