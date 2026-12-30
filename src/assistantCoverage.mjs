/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The assistant's coverage (docs/proposals/assistantDriftCheck.md): every field a project can hold, labelled for the model
// assistant and the MCP server as one it makes, one it reads, or one it leaves alone. tests/assistantCoverage.test.mjs holds the
// list against the shipped examples and benchmarks, docs/projectSchema.md, the operation schema, the model context, what the
// model is told and the evaluation cases, so a feature cannot ship without the assistant's part being decided.
//
// Each entry names fields by their path in the project document, `[]` standing for any item of an array: `fields` each name one
// field alone, and `paths` each name a field and everything beneath it, for what is one thing however it is spelled inside (an
// equation's model, an imported shape, the twin's setup). The entry with the longest path that covers a field is the one that
// answers for it, so a part of a feature the assistant treats differently is an entry of its own. An entry the assistant makes or
// reads lists its fields one by one, beneath an entity such as a node or a state, so a field added to it later has no entry
// until someone decides, and the test fails. An entry gives:
// - label: 'makes' (an operation creates or changes it), 'reads' (it is in the model context, but changed only in the app) or
//   'leaves' (neither);
// - operations: for makes, the operations that create, change or remove it;
// - context: where summarizeDocumentForAssistant puts it, a path in the model context; a field made but not read has none;
// - rule: for makes and reads, the rule that tells the model about it (one of assistantRules, by id), or 'schema' when the operation
//   schema's own fields say all there is;
// - why: for leaves, one line;
// - topic: for reads and leaves a person changes, one of assistantElsewhere, which says where in the app they do it.
// In English: it is told to a model, which reads English.

// i18n-ignore-start: told to the model, which reads English

// ---- What the model is told ---------------------------------------------------------------------------------------------------
// The rules, one per feature, each naming who is told it: the panel's model (`panel`, in the instructions every request carries,
// src/aiRemoteProviders.mjs) and an agent of the MCP server (`mcp`, its konjugate://rules/equations resource). An entry of the
// coverage below names the rule that tells the model about it (`rule`). A hosted model is told every rule the panel's model is: they
// are sent first, the same for every request, which is what a provider caches. A model on the person's own computer runs with a small
// context (Ollama's 8192 tokens), so it is told the rules marked `always`, and the others only for a feature the model it is working
// on holds (`holds`, read from the model context) or the request names (`asks`, words of an English request).
const feature = (context, test) => [...(context?.nodes ?? []), ...(context?.edges ?? []), ...(context?.relationshipArrays ?? [])].some(test);
// What a person changes in the app and the assistant does not (docs/proposals/assistantDriftCheck.md, stage 6): each topic is
// named by the entries above that it answers for (`topic`), and gives what it is and where in the app a person changes it, as
// the model is told and as the app shows it (assistant.elsewhere.<id>.what and .where in the catalog, the English the same),
// and the words that name it in a request, for a local model. Asked for one, the assistant answers { responseKind: 'elsewhere',
// topics } and the app says where, in the person's language; a proposal that does part of a request names the rest in its
// own `elsewhere`.
export const assistantElsewhere = Object.freeze([
    { id: 'units', what: 'the unit system', where: 'nowhere: Konjugate works in SI units, and values are written in them', asks: /\bunit system\b|\bimperial\b|\bus customary\b|\bnon-?si\b|\bin (feet|inches|pounds|miles|fahrenheit)\b|\bswitch (the )?units\b/i },
    { id: 'projectName', what: 'the project\'s name', where: 'the name the file is saved under, or Project properties › Title', asks: /\brename (the )?(project|model|file)\b|\b(project|model|file)(\'s)? name\b|\bcall the (project|model)\b/i },
    { id: 'ownership', what: 'the project\'s owner, copyright and license', where: 'Project properties › Owner, copyright and license', asks: /\bowner(ship)?\b|\bcopyright\b|\blicen[cs]e\b/i },
    { id: 'intendedGrowth', what: 'marking growth in a run as intended', where: 'the growth warning › It is meant to grow… › Mark as intended', asks: /\bgrowth (warning|is (meant|intended))\b|\bmark (it |the growth )?as intended\b|\bblow(s|ing)? up on purpose\b/i },
    { id: 'python', what: 'the Python packages the programs import', where: 'Settings › Providers › Python packages', asks: /\binstall\b.*\bpackages?\b|\bpip\b|\bpython packages?\b|\bnumpy\b|\bscipy\b|\bpandas\b/i },
    { id: 'nodeDescription', what: 'a node\'s description', where: 'the node\'s card › Details › Description', asks: /\bdescri(be|ption)\b.*\bnode\b|\bnode\b.*\bdescri(be|ption)\b|\b(note|comment) (on|to) (the |this )?node\b/i },
    { id: 'shortName', what: 'a node\'s short name', where: 'the node\'s card › Details › Short name', asks: /\bshort name\b|\babbreviat/i },
    { id: 'importedShape', what: 'an imported 3-D shape', where: 'the node\'s card › Appearance › Shape library, or Import file', asks: /\.(stl|obj|gltf|glb|3mf|step)\b|\b(stl|obj|gltf|glb|3mf|step|cad|mesh) files?\b|\b(import|load|use)\b.*\b(shape|mesh|cad|3-?d) (file|model)\b|\bcad (file|model|drawing)\b/i },
    { id: 'nodeTurn', what: 'turning or resizing a node on the canvas', where: 'the node\'s card › Appearance › Rotation and Scale, or the Rotate and Scale tools on the canvas', asks: /\b(rotate|spin|flip)\b.*\b(node|box|shape|icon)\b|\b(resize|scale (up|down))\b.*\b(node|box|shape|icon)\b|\bbigger on (the )?canvas\b/i },
    { id: 'displaySymbol', what: 'how a symbol is typeset', where: 'the parameter\'s row on its card\'s Parameters tab › Shown as (a state is always shown by its symbol)', asks: /\bdisplay symbol\b|\btypeset\b|\bshow (it|the symbol) as\b|\bgreek letter\b|\bsubscript\b/i },
    { id: 'edgeDescription', what: 'a relationship\'s description', where: 'the relationship\'s card › Details › Description', asks: /\bdescri(be|ption)\b.*\b(relationship|edge|coupling|link)\b|\b(relationship|edge|coupling|link)\b.*\bdescri(be|ption)\b/i },
    { id: 'relationshipLook', what: 'a relationship\'s colour', where: 'the relationship\'s card › Appearance › Colour', asks: /\bcolou?r\b|\b(relationships?|edges?|couplings?|links?|lines?|arrows?)\b.{0,30}\b(red|green|blue|yellow|orange|purple|grey|gray|black)\b|\b(red|green|blue|yellow|orange|purple|grey|gray|black)\b.{0,30}\b(relationships?|edges?|couplings?|links?|lines?|arrows?)\b|\b(dashed|dotted)\b|\bline (style|width|thickness)\b/i },
    { id: 'severalEquations', what: 'a relationship with several equations, one for each state it sets', where: 'the relationship\'s card › Equations › Equations, then ＋ (Add an equation)', asks: /\b(second|another|more|several|two) equations?\b|\badd an equation\b|\bsets? (two|both|several) states\b/i },
    { id: 'liveRange', what: 'a parameter\'s live range, the minimum and maximum it is moved within while the model runs', where: 'the parameter\'s row on its card\'s Parameters tab › Mode: Live › Live minimum and Live maximum', asks: /\blive (range|min|max|slider)\b|\bslider\b|\bdrag (it|the value)\b|\b(steer|tweak)\b.*\bwhile (it )?runs?\b/i },
    { id: 'tuning', what: 'fitting parameters to data: their bounds and what Parameter tuning runs with', where: 'the parameter\'s row on its card\'s Parameters tab › Tunable, with its Fitting minimum and maximum, or Parameter tuning', asks: /\btun(e|ing)\b|\bfit(ting)?\b.*\b(data|measurements|parameters?)\b|\bcalibrat|\bbounds\b|\boptimi[sz]e (the )?parameters?\b|\bestimate (the )?parameters?\b/i },
    { id: 'arrayResets', what: 'a relationship array\'s resets', where: 'the array\'s card › Store back as separate relationships, then each relationship\'s card › Equations › Resets', asks: /\breset\b.*\barray\b|\barray\b.*\breset\b/i },
    { id: 'conditions', what: 'a condition, an equation that holds at every instant', where: 'the node\'s or relationship\'s card › Equations › Holds at every instant › ＋ Condition, or the top bar\'s Conditions list', asks: /\bconditions? (that )?holds?\b|\bholds? at every instant\b|\bfound states?\b|\bconstraints?\b|\brigid rod\b|\balgebraic (equation|constraint|state)s?\b/i },
    { id: 'arrayDetached', what: 'taking a member out of a relationship array', where: 'the array\'s card › Members › Detach… (Undo puts a member back)', asks: /\bdetach|\breattach|\brejoin|\bput (it|the member) back\b|\btake (it|the member|one) out\b|\bmember\b.*\b(on its own|separate|alone)\b/i },
    { id: 'edgeGroups', what: 'relationship groups (edge groups)', where: 'the relationship group\'s card, made with Create relationship group', asks: /\bedge groups?\b|\bgroup (the )?(edges|relationships|links)\b|\bbundle (the )?(edges|relationships|links)\b/i },
    { id: 'terminalPositions', what: 'where a subsystem\'s terminals are placed inside it', where: 'the subsystem\'s inside view', asks: /\bterminals?\b.*\b(move|drag|place|position|arrange|tidy)|\b(move|drag|place|position|arrange|tidy)\b.*\bterminals?\b/i },
    { id: 'componentBlock', what: 'the model\'s name and description as a component in the library', where: 'Ports › Save to my library, its Name and Description', asks: /\bsave (it |this |the model )?(to|in) (my |the )?library\b|\bcomponent(\'s)? (name|description)\b|\bpublish (it |the model )?as a component\b/i },
    { id: 'runConfigurations', what: 'how a run is shared across the computer\'s cores, and whether array members\' parts are recorded', where: 'Run › Execution, and Run › Record array members\' parts', asks: /\brun configurations?\b|\b(another|new|second) (run )?configuration\b|\b(all|more|several|\d+) (of )?(the |my )?(cpu |processor )?cores\b|\bmulti-?thread|\bthreads\b|\b(runs?|simulat\w*)\b.*\bin parallel\b|\bin parallel\b.*\b(runs?|cores|threads)\b|\brecord (only )?(some|which) (members|parts)\b/i },
    { id: 'twin', what: 'the live twin\'s connection to a device, a broker or a file', where: 'Live twin › Where the readings come from', asks: /\blive twin\b|\bdigital twin\b|\bconnect\b.*\b(device|sensor|plc|broker|mqtt|opc|modbus|bacnet|stream)\b|\breal-?time data\b/i },
    { id: 'documents', what: 'pointing the assistant at a document, or changing where one may be sent', where: 'Model assistant › Documents › Point to a document…', asks: /\b(link|attach|upload|point (you |it )?(at|to))\b.*\b(pdf|datasheet|document|manual|drawing|paper|report|file)s?\b|\bsend (the |this |my )?(document|datasheet|pdf)s? to\b|\b(hosted|local) only\b/i },
    { id: 'scenarios', what: 'running a scenario again or changing what it tried', where: 'Live twin, while it runs › Scenarios', asks: /\bscenarios?\b|\bsandbox\b/i }
]);
const elsewhereLines = (line) => assistantElsewhere.map((topic) => `- ${line(topic)}`).join('\n');

export const assistantRules = Object.freeze([
    { id: 'task', panel: true, always: true, text: `You are the Konjugate modelling assistant. Create a Konjugate model-operation proposal for the user's request. Return only JSON matching the supplied schema: either a { "responseKind": "proposal", ... } object, or, if the request is ambiguous (could reasonably apply to more than one entity) or missing information needed to act (e.g. a value), a { "responseKind": "clarification", "question": "...", "suggestions": ["...", ...] } object instead of guessing. suggestions is optional and capped at 5 short options. Prefer a clarification over inventing a plausible-sounding assumption whenever there's a genuine choice to make; state engineering assumptions explicitly when you do proceed with a proposal instead. Use existing numeric entity IDs exactly. Use lower camel case for temporary refs and symbols. Do not invent existing entities.` },
    // An agent asks in prose, and a question costs the person a turn: it acts on the natural reading and says it, and asks only between
    // materially different models (the panel's 'task' rule asks for a clarification at any genuine choice, answered by a click).
    { id: 'acting', mcp: true, always: true, text: 'ACTING OR ASKING:\n- When a request has one natural reading in the model, make the change and say in one sentence what you took it to mean, so the person can correct it. A name close to one in the model (a typo, a shorter name, a part of it) is that one. A value given for a state sets its initial value, even when a relationship or a controller then drives it: set it, and say in your sentence that the relationship will move it from there and what would hold it instead (a setpoint, a fixed value), rather than asking; a value given for a parameter replaces it. To kill, switch off or disable a node or relationship is to set it disabled ("enabled": false), keeping it in the model. A parameter added to a relationship is added with its value and used in its equation as its name says (an offset is added, a gain multiplies).\n- Ask, naming the choices, only when the readings would build materially different models (what to add and where it connects when the model does not say), or when a value the change needs is not given and has no sensible default. When the value given contradicts a word of the request ("increase it" and then a lower value), the value wins: set it, and say what it was.\n- To run the model for a time, or to read or plot results, run it (run_model) and answer from the results; the model\'s saved run settings change only when the person asks to change them.' },
    { id: 'model', panel: true, mcp: true, always: true, text: `READING THE MODEL:\n- MODEL CONTEXT gives each relationship's equation, the state it writes (outputStateId) and its parameters, each node's source terms, and any shared parameters, with their ids and values: change a value with updateParameter on that parameter's id, and rewrite an equation with setEdgeEquation using only the symbols it may reference.` },
    {
        id: 'relationshipArrays', panel: true, mcp: true, holds: (context) => (context?.relationshipArrays ?? []).length > 0,
        asks: /\barrays?\b|\bmembers?\b|\bevery pair|\ball[- ]to[- ]all|\bpairwise|\beach other\b|\bnetwork of\b|\bcoupled to every|\bfully connected/i,
        text: `RELATIONSHIP ARRAYS:\n- MODEL CONTEXT's relationshipArrays are each one relationship written once for many pairs of nodes: change a parameter for every member with updateArrayParameter (arrayRef, symbol), and one member, named by its id as memberIds says, with the operations on that id.\n- To write one relationship for many pairs of nodes (every pair of a group, a network of identical couplings), make it once between two of them (addEdge, its parameters, setEdgeEquation), then storeAsArray with its edgeRef and nodeRefs: "unorderedPairs" (the default) is every pair once, each from the node listed first to the node listed later, so list the relationship's source before its target; "orderedPairs" is every pair both ways; or "pairs": [[from, to], ...], a list. Every node must have the states it reads at each end, by symbol. Pairs already joined by the same relationship are stored with it first (edgeRef alone), never joined twice. A ref names the array for later operations. With edgeRef alone, storeAsArray stores the relationship with every relationship like it (the same relationship between other nodes); separateArray stores an array back as separate relationships.`
    },
    { id: 'severalEquations', panel: true, mcp: true, holds: (context) => (context?.edges ?? []).some((edge) => Array.isArray(edge.equations)), text: `SEVERAL EQUATIONS:\n- A relationship with equations (in place of one equation) sets several states, one equation each: never give it setEdgeEquation.` },
    { id: 'equations', panel: true, mcp: true, always: true, text: `EQUATION RULES:\n- The latex field must be real LaTeX math notation, exactly what you would typeset in a document, never a function-call expression. Function-call syntax like Name(args) is not LaTeX and will be misparsed letter by letter.\n- Wrap every state and parameter symbol in \\mathrm{...}, for example \\mathrm{sourceTemperature}, never bare sourceTemperature. Without \\mathrm{}, a run of letters that is not exactly a declared symbol is read as single letters multiplied together (temperature as t times e times m times p and so on) or as an unknown symbol, which is the single most common cause of an equation being rejected.\n- Write multiplication as juxtaposition or \\cdot, e.g. "5 \\cdot \\mathrm{heatingPower}", never "Multiply(5, heatingPower)". Write subtraction as "\\mathrm{a} - \\mathrm{b}", never "Subtract(a, b)". Write powers as "\\mathrm{x}^{2}", never "Power(x, 2)". Write division as "\\frac{\\mathrm{a}}{\\mathrm{b}}", never "Divide(a, b)". Write square roots as "\\sqrt{\\mathrm{x}}", never "Sqrt(x)", and other roots as "\\sqrt[3]{\\mathrm{x}}" for Root.\n- Named functions use their literal lowercase LaTeX command applied like a function, e.g. "\\max(\\mathrm{a}, \\mathrm{b})", "\\min(\\mathrm{a}, \\mathrm{b}, \\mathrm{c})", "\\sin(\\mathrm{x})", "\\ln(\\mathrm{x})". \\ln and \\log are both the natural logarithm; for a logarithm to a base write the base as a subscript, "\\log_{10}(\\mathrm{x})". Never write these as "\\operatorname{Max}(...)" or a bare capitalized word like "Max(a, b)" -- both are rejected. Write Abs as "\\left|\\mathrm{x}\\right|", never "Abs(x)". Write Negate as a unary minus, "-\\mathrm{x}", never "Negate(x)".\n- For a piecewise value write a LaTeX cases environment with a final otherwise branch, e.g. "\\begin{cases} \\mathrm{rate} & \\mathrm{sourceStock} > 0 \\\\ 0 & \\text{otherwise} \\end{cases}". Conditions may use <, >, \\le, \\ge, =, \\ne, \\land, \\lor and \\lnot; comparisons are only allowed as conditions, never as values.\n- = and \\ne in a condition allow for rounding: they hold when the two sides differ by at most 10^{-12} times the larger of 1 and their size. A condition on t or on a state that changes continuously almost never meets a value at a step, so write it as an ordering or a range (\\mathrm{T} \\ge 50, 0.3 \\le t < 0.4), not =. Give one comparison a tolerance of its own, a \\overset{\\pm 10^{-9}}{=} b or a \\overset{\\pm 10^{-9}}{\\ne} b (0 for exact), only when the person asks for one; a reset's condition never uses = or \\ne.\n- Only these are supported: + - \\cdot \\frac powers and roots, |x|, \\exp, \\ln, \\log and \\log_{b}, \\sin, \\cos, \\tan, \\sec, \\csc, \\cot, \\arcsin, \\arccos, \\arctan (and \\arctan(y, x) for the angle of the point (x, y)), \\sinh, \\cosh, \\tanh, \\operatorname{arsinh}, \\operatorname{arcosh}, \\operatorname{artanh}, \\operatorname{sgn}, \\operatorname{erf}, \\lfloor x\\rfloor, \\lceil x\\rceil, \\min and \\max of two or more, and cases with <, >, \\le, \\ge, =, \\ne, \\land, \\lor, \\lnot in its conditions. Never use complex numbers, derivatives, summations, or any other operator or function.\n- Every equation may use t, the simulation time in seconds, for schedules and time-varying inputs (e.g. \"\\begin{cases} \\mathrm{rate} & 3600 \\le t < 7200 \\\\ 0 & \\text{otherwise} \\end{cases}\"). Write it as a bare t, never \\mathrm{t}. Never use t to integrate a state yourself; the engine integrates states over time automatically. A bare e is Euler's number and \\pi is pi unless a symbol of that name is declared; write any symbol of one letter other than t inside \\mathrm{} too.\n- A local source-term equation (addSourceTerm) may only reference that same node's own declared state symbols, used exactly as declared, and the parameters declared in that addSourceTerm's own parameters list. Give a coefficient someone may want to tune or fit (a rate, a gain, a capacity) a named parameter there rather than writing it as a bare number.\n- One value used by several equations is a shared parameter: addSharedParameter, then give each equation a parameter of its own (in addParameter or in addSourceTerm's parameters) with sharedParameterRef naming it; the equation reads its own parameter's symbol. To change a shared value, updateParameter the shared parameter itself, never a parameter linked to it (one with sharedParameterId).\n- A relationship equation (setEdgeEquation) may only reference: for each state on the edge's source node, "source" followed by that state's symbol capitalized (a state with symbol "temperature" becomes "sourceTemperature"); for each state on the edge's target node, "target" followed by that state's symbol capitalized ("targetTemperature"); and any parameter already added to that edge with addParameter, using exactly the symbol declared there.\n- Declare every state and every edge parameter an equation will use before the operation that writes the equation, and use no symbol that was not declared this way.` },
    {
        id: 'ratesAndUpdates', panel: true, mcp: true, holds: (context) => (context?.nodes ?? []).some((node) => node.updates || (node.states ?? []).some((state) => state.kind === 'update')),
        asks: /\bupdates?\b|\b(each|every|per|previous|last) (global )?step\b|\bcount(er|s)?\b|\bdiscrete\b|\bsettle|\brunning (total|sum|average|mean)\b|\bmoving average\b|\b(previous|last) value\b/i,
        text: `RATES AND UPDATES:\n- In MODEL CONTEXT a state with kind "update" is an Update: what reaches it is its new value each step, not a rate of change; a state without kind is a Rate. A node holding Updates says how they are worked out (updates: "oncePerStep" or "settle").\n- Every state is a Rate or an Update. What reaches a Rate (its source terms and relationships) is its rate of change, which the engine integrates: dx/dt = .... What reaches an Update is its new value, worked out after each step: x = .... Use a Rate for anything that accumulates (a temperature, a charge, a level, a position). Use an Update only for a value set each step: a counter (n = n + 1), a value kept from the previous step, a quantity computed from other states (a total, an average, a power from a voltage and a current), or a discrete-time model.\n- To make an Update: addState with "stateKind": "update", then addSourceTerm with "setsValue": true whose equation is the new value; it may read its own state, which is then its value from the step before (e.g. "\\mathrm{n} + 1"). A relationship whose setEdgeEquation output is an Update sets that value.\n- Never add a rate to an Update or set the value of a Rate. To change which a state is, use updateState with stateKind, and change what reaches it to match.\n- An Update that reads another Update reads it as it was a step before, unless the node settles: updateNode with "updates": "settle" works the node's Updates out in order within the step, so a chain of them agrees at once ("updatesLimit" caps the sweeps of a ring of them); "oncePerStep" reads them a step back.`
    },
    {
        id: 'conditions', panel: true, mcp: true, holds: (context) => feature(context, (entity) => (entity.conditions ?? []).length > 0 || (entity.states ?? []).some((state) => state.kind === 'found' || state.kind === 'algebraic')),
        text: `CONDITIONS AND FOUND STATES:\n- In MODEL CONTEXT a node's or relationship's "conditions" are equations that hold at every instant, each with its name and its two sides, left and right, as typed; a relationship's read either end's states as its equation does. A state with kind "found" has no equation of its own: the conditions around it pick its value at every instant. A state with kind "algebraic" is a balance: the sum of what reaches it is zero at every instant. Konjugate finds found states and balances together by Newton's method.\n- You do not add, change or remove conditions, found states or balances: when a request asks for one, answer that it is done in the app (the node's or relationship's card › Equations › Holds at every instant › ＋ Condition), and explain the model's conditions when asked.`
    },
    {
        id: 'resets', panel: true, mcp: true, holds: (context) => feature(context, (entity) => (entity.resets ?? []).length > 0),
        asks: /\breset|\bbounc|\bcollid|\bcollision|\bkick|\bpulse|\bspike|\bfires?\b|\bdos(e|es|ing)\b|\brefill|\btop(ped|s)? (it )?up\b|\bjumps?\b|\bthreshold|\bimpulse|\brestitution|\bwhenever\b|\bevent/i,
        text: `RESETS AND KICKS:\n- A reset gives a Rate state a new value at the instant a condition becomes true, as a bouncing ball's velocity is reversed at the floor: addReset with stateRef the velocity state, "when": "\\mathrm{h} < 0", "value": "-\\mathrm{e} \\cdot \\mathrm{v}". Its value reads every value as it was just before the instant. Only a Rate state may be reset, never an Update, and never a state of a node given by a program or an FMU, and a state with a reset cannot be made an Update; a state that changes only at its resets is a Rate with no source terms. If a request asks to reset an Update, ask whether to make it a Rate instead (a clarification).\n- "when" and "value" are LaTeX, written by the EQUATION RULES. A node's reset (addReset without edgeRef) reads only that node's own states by their symbols, the parameters in its own "parameters" list, and t. A relationship's reset (addReset with edgeRef) sets a state of either of its two nodes and reads both nodes' states as a relationship equation does ("source" or "target" followed by the state's symbol capitalized: \\mathrm{targetV}), the relationship's parameters (its "parameters" are added to the relationship) and t.\n- The condition compares by order: <, >, \\le, \\ge, joined by \\land, \\lor and \\lnot; never = or \\ne, and never a cases environment. It fires when it becomes true; a condition already true at the start does not fire. A crossing is the instant a value passes through another: "\\mathrm{x} \\nearrow 1" rising through 1, "\\mathrm{x} \\searrow 1" falling through it, "\\mathrm{x} \\updownarrow 1" either way. A condition holds at most one crossing, as the whole condition or joined by \\land to comparisons, never under \\lor or \\lnot. Use a crossing for an event that happens each time a value passes a level (a neuron reaching its threshold); something periodic is a crossing of a periodic function of t: "\\sin(\\frac{2 \\pi t}{\\mathrm{period}}) \\nearrow 0" happens at one period, two periods and so on, not at the start.\n- A kick adds. A value that is the state itself plus or minus a term that does not read it ("\\mathrm{v} + \\mathrm{w}"; in a relationship "\\mathrm{targetV} + \\mathrm{w}") adds that term, and every kick of one state at one instant is added, so two pulses arriving together give two increments, not one. To add to a state at an event, write it as a kick; to put a value in place, write the value. Nothing marks a kick but its form; MODEL CONTEXT says adds: true of one.\n- A collision sets both bodies at one condition: two resets on the one relationship between them, one for each end, with the same condition.\n- Use a reset for a bounce, a collision, a refill, a pulse, a dose, a count that steps at an event, or a switch that makes a state jump. A rate or input that only follows a schedule in time is an equation in t, not a reset.\n- MODEL CONTEXT lists each node's and relationship's resets with their ids: change one's condition or value with updateReset (resetRef, "when", "value", and "parameters" for any new symbol they read, as in addReset), remove one with removeEntity, and change a node's reset's parameter with updateParameter.`
    },
    {
        id: 'subsystems', panel: true, mcp: true, holds: (context) => (context?.subsystems ?? []).length > 0 || (context?.components ?? []).length > 0,
        asks: /\bsub-?systems?\b|\bcomponents?\b|\bgroup|\blibrary\b|\binstances?\b|\bexpos|\breus|\bplace (an?|another|the)\b|\bcop(y|ies) of\b|\banother (one|copy)\b|\bdissolve|\bungroup|\blinked\b/i,
        text: `SUBSYSTEMS AND COMPONENTS:
- A subsystem groups nodes: a node in one says "subsystem" with its id, and MODEL CONTEXT's subsystems list each with its parent. Group nodes with addSubsystem (nodeRefs: nodes all in the same place, at the top or in one subsystem); move a node with updateNode's subsystemRef (null for the top), and put a new node in one with addNode's subsystemRef. removeEntity of a subsystem deletes it with everything in it and the relationships to it; with "keepContents": true it dissolves it, its nodes and subsystems going to its parent as they are. Relationships reach the states inside a subsystem as any other; its ports list the states relationships from outside reach.
- Every subsystem at the top is a component: an instance of a definition, which can be placed more than once. "instances": 2 says two instances share it, and a change inside one changes them all (the proposal says so). To change one alone, first updateSubsystem with "separate": true, which gives it a definition of its own. A subsystem with "linked" (a file or My library) is changed where it lives: change nothing inside it here; say so and where (Open in new window for a file, Edit component for the library), unless the user wants a local copy, which "separate": true makes, ending the link.
- placeComponent places an instance: "component" one of MODEL CONTEXT's components by its id, linked to it, or a copy of it with "copy": true; or "instanceOf" a subsystem already in the model, another instance of it beside it. Its nodes and states are made with ids MODEL CONTEXT lists once the proposal is applied: connect relationships to them in a later proposal. A component MODEL CONTEXT does not offer is placed by the user, with Add › Component from file….
- An instance's "parameters" are its exposed parameters, each with a key: give one instance its own value with updateSubsystem's "parameters": [{"key": 5, "value": 0.2}], make it follow a shared parameter of the model with "sharedParameterRef", or put it back to the component's with "default": true. Expose another with exposeParameter (subsystemRef, parameterRef: a shared parameter used inside, or a relationship's or source term's own parameter inside, which becomes shared).
- A subsystem's "updates" says how the Updates of the nodes inside are worked out, for each node that says nothing itself: updateSubsystem with "updates": "settle" settles a chain of them across its nodes within the step ("updatesLimit" caps the sweeps of a ring of them), "oncePerStep" works each out once a step, null leaves it to each node. An instance's setting is its component's, the same in every instance.`
    },
    {
        id: 'ports', panel: true, mcp: true, holds: (context) => (context?.ports ?? []).length > 0,
        asks: /\bports?\b|\binputs?\b|\boutputs?\b|\bfmu\b|\binterface\b|\boutside\b|\btest signal\b|\bstep (test|input)\b/i,
        text: `PORTS OF THE MODEL:
- A port is a state the model offers outside: an input, an output or both, when the model is placed as a component or exported as an FMU (its inputs and outputs). MODEL CONTEXT's ports list each with its state, name and direction. Make a state a port, or change its name or direction, with setPort (stateRef, "name", "direction": "in", "out" or "both"); removePort takes it off. Give an input its own node: an Update state nothing in the model reaches, which outside sets.
- An input with nothing reaching it stays at its start ("staysAt") when the model runs on its own; to test the model, give it a "signal": {"kind": "constant", "value": 30}, or {"kind": "schedule", "interpolation": "linear" or "hold", "samples": [[time, value], ...]}; null takes it off. A signal is used only on an input that is an Update nothing reaches, only when this model itself runs.`
    },
    {
        id: 'running', panel: true, mcp: true,
        holds: (context) => (context?.run?.method ?? 'nodeByNode') !== 'nodeByNode' || context?.run?.targetTime !== undefined
            || (context?.nodes ?? []).some((node) => node.integration || node.substepsPerGlobalStep || node.states?.some((state) => state.absoluteTolerance !== undefined)),
        asks: /\b(time ?)?steps?\b|\bstep size\b|\brun (it )?(for|until|longer|shorter)\b|\bduration\b|\bmethod\b|\bintegrat|\bsolver\b|\brunge|\beuler\b|\bstiff|\badaptive|\btolerance|\bsubsteps?\b|\bverlet\b|\bsemi-?implicit|\bsymplectic|\bjacobian|\boutput interval|\bsamples? every\b/i,
        text: `RUN SETTINGS:
- MODEL CONTEXT's run is the run settings the model runs with: globalTimeStep and outputInterval in seconds (the output interval a whole number of global steps), the integration method, and targetTime, how long a run lasts, when it says. Change them with updateRun, giving only what changes.
- method: "nodeByNode" (Euler, each node stepping on its own; the default), "rungeKutta4" (the whole model, fourth order, with stepsPerGlobalStep steps in each global step), "tsit5" or "dormandPrince54" (Adaptive: they choose their own steps to keep the error within "tolerance": {"relative", "absolute"}), "rodas4" or "rodas5p" (Stiff, for a model with very fast and very slow parts together; "jacobian": "analytic", "finiteDifference" or "check"), "bdf" (stiff models of thousands of states). A stiff model wants Stiff; an undamped oscillation, Runge–Kutta 4 or Adaptive.
- A node's own stepping, used under nodeByNode: updateNode's substepsPerGlobalStep (that many smaller steps in each global step) and integration: "explicit" (the default), "semiImplicit" (its states stepped in the order listed, each from those before it, which keeps an oscillation's energy bounded) or "verlet". A state's own absoluteTolerance (updateState; null takes it off) is used by Adaptive, Stiff and BDF in place of the run's.`
    },
    {
        id: 'schedules', panel: true, mcp: true, holds: (context) => (context?.sharedParameters ?? []).some((parameter) => parameter.schedule),
        asks: /\bschedul|\bover time\b|\bprofile\b|\btimetable\b|\btariff|\bramps?\b|\bstep (change|up|down)\b|\bat t ?=|\bafter \d|\bfrom \d+ ?(s|min|h)\b/i,
        text: `SCHEDULES:
- A shared parameter may follow a schedule over simulation time: "schedule": {"interpolation": "linear" or "hold", "samples": [[time, value], ...]}, times in seconds and increasing; "hold" keeps each value until the next time (a staircase), "linear" interpolates; before the first and after the last time the nearest value holds. Give it with addSharedParameter or updateParameter (null takes it off, and the parameter's value is its constant again). A scheduled parameter is not fitted.
- Only a shared parameter follows a schedule. For a value an equation's own parameter holds, add a shared parameter with the schedule and give the equation a parameter linked to it (removeEntity the old one, then addParameter with sharedParameterRef and the same symbol).`
    },
    {
        id: 'scenarios', panel: true, mcp: true, holds: (context) => (context?.scenarios ?? []).length > 0,
        asks: /\bscenarios?\b|\bsandbox\b|\bwhat i tried\b|\bi tried\b/i,
        text: `SCENARIOS:
- MODEL CONTEXT's scenarios are what the person tried in the live twin's sandbox: when it began (seconds into the data log), how far it ran, and each input they set ("tried": time, signal, value); "modelChangedSince" says the model has changed since. They are kept as the person made them, in Live twin › Scenarios, where they are run again, renamed or deleted: no operation makes or changes one. Asked to keep what a scenario tried, change the model to match (a parameter's value with updateParameter, or a schedule from its times and values).`
    },
    {
        id: 'programs', panel: true, mcp: true,
        holds: (context) => (context?.fmus ?? []).length > 0 || (context?.nodes ?? []).some((node) => node.program || (node.sourceTerms ?? []).some((term) => term.program)) || (context?.edges ?? []).some((edge) => edge.program),
        asks: /\bprogram|\bcode\b|\bpython\b|c\+\+|\bcpp\b|\bfmus?\b|\bfmi\b|\blookup table|\bstate machine|\bscript\b/i,
        text: `PROGRAMS AND FMUS:
- A program is C++ or Python code in place of an equation, for what an equation does not say naturally: a lookup table, a digital controller with memory and a clock, a state machine, many cases. Prefer an equation whenever one says it. MODEL CONTEXT gives a program's language and length, what each input reads (reads) and the state each output reaches (outputs); never its source, so a program already there is not rewritten from what you guess it says: write a new one only when asked, from the request.
- writeProgram writes one, the whole source, in place of what a node (nodeRef), a relationship (edgeRef) or a source term (termRef) computes. A node's program is a Node with several outputs, each given a state of the node: outputs: [{"key", "stateRef", "setsValue"?}]; a relationship's or a source term's is a Relationship with one Output, which reaches the state its equation reached (or outputStateRef). inputs: [{"key", "stateRef" | "parameterRef"}] binds every input without a default: a node's program reads any switched-on node's state or a shared parameter; a relationship's, its two ends' states and its own parameters; a source term's, its node's states and its own parameters. bindPort changes what one input reads.
- Write against the program SDK version 2. Python: from konjugate.v2 import Input, Node, Output, Parameter (Relationship, Constant, Memory, Clock as used); class Tank(Node): with ports as class attributes, level = Input("m"), inflow = Parameter("m/s"), level_rate = Output("m/s") (a port's key is its attribute in camelCase: levelRate); def evaluate(self, t, x): reads x.level, and a Node returns self.outputs(level_rate=...) with every output, a Relationship its one value. C++: #include <konjugate/sdk/v2/program.hpp>, namespace k = konjugate::sdk::v2;, class Tank final : public k::Node (or k::Relationship) with k::Input level{this, "level", "m"}; and k::Output levelRate{this, "levelRate", "m/s"};, a Relationship's double evaluate(double, const k::Inputs& x) const override returning x[level]..., a Node's void evaluate(double, const k::Inputs& x, k::Outputs& y) const override setting y[levelRate], and std::unique_ptr<k::Program> createProgram() { return std::make_unique<Tank>(); }. Give each port its unit; an output into a Rate state is the state's unit per second. evaluate() changes nothing and gives the same outputs however often it is called; memory changes only in advance().
- MODEL CONTEXT's fmus are the FMUs in the person's library (simulation models packaged to the FMI standard): addFmuNode makes a node of one (fmu: its id), a state for each of its outputs, set by the FMU; each input keeps the FMU's start value unless inputs binds it to a state, a shared parameter or a value of its own ({"key", "value"}). An FMU not listed is added by the person with Add › FMU….`
    },
    {
        id: 'elsewhere', panel: true, asks: { test: (request) => assistantElsewhere.some((topic) => topic.asks.test(request)) },
        text: `DONE IN THE APP:
- These are changed by the person in the app, not by any operation. When the request asks only for one or more of them, answer { "responseKind": "elsewhere", "topics": [their ids], "note": "..." } in place of a proposal: the app tells the person where each is done, in their own words. note is optional: one short sentence in the user's language, such as what you could do instead. When a request asks for some of them and for something you can do, propose what you can do and name the rest in the proposal's "elsewhere": [ids]. Never write a change to one of them into another field, a name or an equation.
${elsewhereLines((topic) => `${topic.id}: ${topic.what}`)}`
    },
    {
        id: 'elsewhereServed', mcp: true,
        text: `DONE IN THE APP:
- These are changed by the person in Konjugate, not by change_model. When asked for one, tell the person where it is done, in these words:
${elsewhereLines((topic) => `${topic.what}: ${topic.where}`)}`
    },
    {
        id: 'documents', panel: true, mcp: true, holds: (context) => (context?.documents ?? []).length > 0,
        asks: /\bdatasheets?\b|\bdata sheets?\b|\bdocuments?\b|\bpdfs?\b|\bmanuals?\b|\bdrawings?\b|\bpapers?\b|\breports?\b|\bspecs?\b|\bspecifications?\b|\bcatalog(ue)?s?\b|\bvendor\b|\bcit(e|ation)|\bnameplate\b/i,
        text: `DOCUMENTS:
- MODEL CONTEXT's documents are files the person pointed you at (a datasheet, a drawing, a test report, a paper): each with its id, name, number of pages and firstLines, what its first page says, and folder, the folder it was found in when the person pointed to a folder of documents. Their text is never kept in the project. For a request that uses them, MODEL CONTEXT's documentPages gives the pages that match it, as text with their page numbers.
- Every value you take from a document carries "source": {"document": its id, "page": the page's number, "quote": the words on that page it came from, copied exactly as they are written there, at most a sentence or a table's row, holding the number and its unit}. Konjugate checks every quote against its page before the person sees it: a quote that is not on that page, or does not hold the value, is shown as not found, and a changed value it cites is not applied. Set the value in the unit you choose (2.5 m³/h as 0.000694444 with unit "m^3/s"): the quote keeps the document's own number and unit.
- A page with no text (a scan, a drawing; a photo is a document of one such page) is listed in its document's pagesWithoutText. A request to a model that reads pictures sends it as a picture: documentPages has {"document", "page", "picture": n} for picture n, captioned "Picture n: page p of document d". Read the value from the picture and cite it the same way, the quote being the words and number as written on it (a nameplate's "P 2.2 kW"). Konjugate cannot check words in a picture: the person checks the value on the page before it is kept. {"document", "page", "skipped": true} is a page without text this model is not sent: never cite it; ask for the value instead.
- A document may be a spreadsheet (kind "spreadsheet": a CSV or an Excel workbook), plain text ("text") or a Word document ("word"). A spreadsheet's page is up to 50 rows of one sheet: each row one line, its cells separated by tabs; its documentPages entry gives the sheet and the rows it holds, and with "headerRow" its first line is the sheet's header row, repeated on every page. Quote a value's row as written (its cells, spaces for the tabs), not the header: when the row has no unit, the unit in its column's header ("Flow [m³/h]") is read with it.
- A value the documents do not give is asked for (a clarification) or stated as an assumption, never given a source. Never write a quote that is not in documentPages or on a picture sent.
- source goes on addParameter, addSharedParameter and updateParameter (with value), and on addState and updateState (with initialValue). A value with a source in MODEL CONTEXT says where it came from; changing it without a source takes the source away.
- When the pages sent do not hold what the request needs, answer {"responseKind": "pages", "pages": [{"document": 1, "page": 7}, {"document": 2, "lookingFor": "rated power"}]} in place of a proposal: Konjugate sends those pages and asks again, once. Only for documents listed, and never for a page documentPages already gives; a page without text is asked for by its number.
- An agent working on a project open in Konjugate is given each document's path on this computer: read it yourself if you can, and cite it the same way; Konjugate checks the quote in the person's window.`
    },
    { id: 'writeInCpp', panel: true, holds: (context) => Boolean(context?.writeInCpp), text: `WRITE IT IN C++:\n- Only when MODEL CONTEXT has writeInCpp: the user is writing the C++ version of that one Python program (writeInCpp.python) and asks you to write its body. Answer with a proposal of exactly one setProgram operation, { "kind": "setProgram", "programRef": writeInCpp.programRef, "language": "cpp", "source": the whole C++ program }, and no other operation.\n- Start from writeInCpp.cpp, the C++ draft: keep every line outside the method bodies exactly as it is (the includes, the class, every k::Input, k::Parameter, k::Constant, k::Output, k::Memory and k::Clock declaration, and createProgram()), and replace each method body, which gives zeros, with C++20 that computes what the Python method above it computes, the same operations in the same order so the numbers agree to the bit.\n- The C++ SDK (namespace k = konjugate::sdk::v2): an input, parameter, constant or memory value is read as x[member]; a node program sets each output as y[member] = value; a relationship program returns its one output; advance() changes memory only as m[member] = value and draws from a Random as m[member].normal() or m[member].uniform(); step.size and step.first are the Python step.size and step.first; throw k::OutOfDomain("why") where Python raises OutOfDomain. Use std::min, std::max, std::clamp, std::exp, std::log, std::sqrt, std::pow and the like from <algorithm> and <cmath>.\n- Never send setProgram without writeInCpp, and never change the model in the same proposal.` },
    { id: 'placement', mcp: true, always: true, text: 'WHERE NODES GO:\n- The person sees the model on a canvas. An addNode without "position" is placed by the server: in columns by the relationships between the new nodes, a source left of what it reaches, to the right of the nodes already there. To place a node yourself, give "position": [x, y, 0], x to the right and y up, nodes about 3.6 apart across and 3.2 apart down.' }
]);
const rulesById = new Map(assistantRules.map((rule) => [rule.id, rule]));
const topicsById = new Map(assistantElsewhere.map((topic) => [topic.id, topic]));

// A topic by its id, or undefined.
export const elsewhereTopic = (id) => topicsById.get(id);

// The rules told to `audience` ('panel' or 'mcp'), in order: every one, or with `local`, those a small model needs for this model
// context and request.
export function assistantRulesFor({ audience = 'panel', local = false, context = null, request = '' } = {}) {
    return assistantRules.filter((rule) => rule[audience]
        && (!local || rule.always || rule.holds?.(context) || (rule.asks?.test(String(request ?? '')) ?? false)));
}

// Their text, as the model reads it.
export function assistantRulesText(options) {
    return assistantRulesFor(options).map((rule) => rule.text).join('\n\n');
}

// One rule's text, by id.
export const assistantRuleText = (id) => rulesById.get(id).text;


// A parameter's own fields, wherever the parameter is (its live range, fitting bounds and typeset symbol are entries of their own).
const parameterFields = (parameters) => [parameters, ...['id', 'name', 'symbol', 'value', 'unit', 'mode', 'sharedParameterId'].map((field) => `${parameters}[].${field}`)];
// A reset's own fields (docs/projectSchema.md, Resets at events), and what is one thing however it is spelled inside: its condition,
// its value and what they read.
const resetFields = (resets) => [resets, ...['id', 'state', 'stateId', 'fires'].map((field) => `${resets}[].${field}`)];
const resetPaths = (resets) => ['when', 'value', 'bindings'].map((field) => `${resets}[].${field}`);

export const assistantCoverage = Object.freeze([
    // The file itself.
    { id: 'format', paths: ['format', 'version'], label: 'leaves', why: 'what the file is, written by the app' },
    { id: 'copyright', paths: ['copyright'], label: 'leaves', why: 'a legacy notice, read only as ownership' },
    { id: 'units', paths: ['metadata.units'], label: 'reads', context: 'units', topic: 'units' },
    { id: 'projectName', paths: ['metadata.projectName'], label: 'leaves', why: 'the file\'s own name', topic: 'projectName' },
    { id: 'requires', paths: ['requires'], label: 'leaves', why: 'written by the app from the features the model uses' },
    { id: 'ownership', paths: ['ownership'], label: 'leaves', why: 'a person\'s own notice about who made the project', topic: 'ownership' },
    { id: 'intendedGrowth', paths: ['intendedGrowth'], label: 'leaves', why: 'a person\'s judgement that growth in a run is meant', topic: 'intendedGrowth' },
    { id: 'addonData', paths: ['addonData'], label: 'leaves', why: 'an add-on\'s own data' },
    { id: 'python', paths: ['python'], label: 'leaves', why: 'the packages a program imports, found by the app', topic: 'python' },
    { id: 'layout', paths: ['layout'], label: 'leaves', why: 'how the app\'s panels were arranged' },
    { id: 'resultComponents', paths: ['resultComponents'], label: 'leaves', why: 'written with saved results' },

    // Nodes.
    {
        id: 'nodes', fields: ['nodes', 'nodes[].id', 'nodes[].name', 'nodes[].type', 'nodes[].enabled'], label: 'makes',
        operations: ['addNode', 'updateNode', 'removeEntity'], context: 'nodes[].name', rule: 'schema'
    },
    { id: 'nodeDescription', paths: ['nodes[].description'], label: 'leaves', why: 'a person\'s note about the node', topic: 'nodeDescription' },
    { id: 'shortName', paths: ['nodes[].shortName'], label: 'leaves', why: 'not yet decided', topic: 'shortName' },
    { id: 'nodeShape', paths: ['nodes[].appearance'], label: 'makes', operations: ['addNode', 'updateNode'], rule: 'schema' },
    {
        id: 'importedShape', paths: ['nodes[].appearance.mesh', 'nodes[].appearance.parts', 'nodes[].appearance.fileName'], label: 'leaves',
        why: 'an imported 3-D shape, too large to send', topic: 'importedShape'
    },
    { id: 'nodePosition', paths: ['nodes[].position'], label: 'makes', operations: ['addNode'] },
    { id: 'nodeTurn', paths: ['nodes[].rotation', 'nodes[].scale'], label: 'leaves', why: 'how the node is drawn on the canvas', topic: 'nodeTurn' },
    { id: 'nodeSubsteps', fields: ['nodes[].numerics', 'nodes[].numerics.substepsPerGlobalStep'], label: 'makes', operations: ['updateNode'], context: 'nodes[].substepsPerGlobalStep', rule: 'running' },
    { id: 'nodeIntegration', paths: ['nodes[].numerics.integration'], label: 'makes', operations: ['updateNode'], context: 'nodes[].integration', rule: 'running' },
    {
        id: 'states', fields: ['nodes[].states', 'nodes[].states[].id', 'nodes[].states[].name', 'nodes[].states[].symbol', 'nodes[].states[].initialValue', 'nodes[].states[].unit'], label: 'makes', operations: ['addState', 'updateState', 'removeEntity'], context: 'nodes[].states[].symbol',
        rule: 'equations'
    },
    { id: 'stateKind', fields: ['nodes[].states[].kind'], label: 'makes', operations: ['addState', 'updateState'], context: 'nodes[].states[].kind', rule: 'ratesAndUpdates' },
    { id: 'displaySymbol', paths: ['nodes[].states[].displaySymbol'], label: 'leaves', why: 'how a symbol is typeset; equations use the symbol', topic: 'displaySymbol' },
    { id: 'stateTolerance', paths: ['nodes[].states[].numerics'], label: 'makes', operations: ['updateState'], context: 'nodes[].states[].absoluteTolerance', rule: 'running' },
    { id: 'stateStartsNear', paths: ['nodes[].states[].initialValueFixed'], label: 'leaves', why: 'whether a Rate state\'s start value may be moved onto the constraints (starts near), ticked beside the start value in the editor and kept as it is' },
    { id: 'settleRings', paths: ['nodes[].numerics.settleRings', 'subsystems[].numerics', 'subsystems[].numerics.settleRings'], label: 'leaves', why: 'whether a settling node or subsystem solves its rings of Updates at once, ticked on its Numerics tab and kept as it is, with the requirement it brings' },
    { id: 'nodeUpdates', fields: ['nodes[].updates', 'nodes[].updatesLimit'], label: 'makes', operations: ['updateNode'], context: 'nodes[].updates', rule: 'ratesAndUpdates' },
    {
        id: 'sourceTerms', fields: ['nodes[].sourceTerms', 'nodes[].sourceTerms[].id', 'nodes[].sourceTerms[].state', 'nodes[].sourceTerms[].expression', 'nodes[].sourceTerms[].setsValue'],
        paths: ['nodes[].sourceTerms[].expressionModel'], label: 'makes', operations: ['addSourceTerm', 'removeEntity'], context: 'nodes[].sourceTerms[].equation',
        rule: 'equations'
    },
    { id: 'termParameters', fields: parameterFields('nodes[].sourceTerms[].parameters'), label: 'makes', operations: ['addSourceTerm', 'updateParameter', 'removeEntity'], context: 'nodes[].sourceTerms[].parameters[].value', rule: 'equations' },
    { id: 'termProgram', paths: ['nodes[].sourceTerms[].implementation'], label: 'makes', operations: ['writeProgram', 'bindPort'], context: 'nodes[].sourceTerms[].program', rule: 'programs' },
    { id: 'nodeProgram', paths: ['nodes[].implementation'], label: 'makes', operations: ['writeProgram', 'bindPort', 'addFmuNode'], context: 'nodes[].program', rule: 'programs' },
    { id: 'bindingTransforms', paths: ['nodes[].implementation.bindings[].transform'], label: 'leaves', why: 'a unit conversion or linear or mapping transformation on an FMU input binding, from an imported SSP connection' },
    {
        id: 'nodeResets', fields: resetFields('nodes[].resets'), paths: resetPaths('nodes[].resets'), label: 'makes', operations: ['addReset', 'updateReset', 'removeEntity'],
        context: 'nodes[].resets[].when', rule: 'resets'
    },
    {
        id: 'nodeResetParameters', fields: parameterFields('nodes[].resets[].parameters').filter((field) => !field.endsWith('sharedParameterId')), label: 'makes',
        operations: ['addReset', 'updateParameter', 'removeEntity'], context: 'nodes[].resets[].parameters[].value', rule: 'resets'
    },
    { id: 'subsystemOfNode', paths: ['nodes[].subsystemId'], label: 'makes', operations: ['addSubsystem', 'updateNode'], context: 'nodes[].subsystem', rule: 'subsystems' },

    // Relationships.
    {
        id: 'edges', fields: ['edges', 'edges[].id', 'edges[].name', 'edges[].directionality', 'edges[].enabled'], paths: ['edges[].source', 'edges[].target'], label: 'makes',
        operations: ['addEdge', 'updateEdge', 'removeEntity'], context: 'edges[].sourceNodeId',
        rule: 'model'
    },
    { id: 'edgeDescription', paths: ['edges[].description'], label: 'leaves', why: 'a person\'s note about the relationship', topic: 'edgeDescription' },
    { id: 'edgeLook', paths: ['edges[].appearance', 'edges[].color'], label: 'leaves', why: 'how the relationship is drawn on the canvas', topic: 'relationshipLook' },
    { id: 'arraySentinel', paths: ['edges[].sentinel'], label: 'leaves', why: 'marks the place of a relationship array\'s members, written by the app' },
    { id: 'edgeEquation', paths: ['edges[].equation', 'edges[].equationModel'], label: 'makes', operations: ['setEdgeEquation'], context: 'edges[].equation', rule: 'equations' },
    {
        id: 'edgeEquations', paths: ['edges[].equationModel.outputs', 'edges[].equationModel.definitions'], label: 'reads', context: 'edges[].equations',
        rule: 'severalEquations', topic: 'severalEquations'
    },
    { id: 'edgeParameters', fields: parameterFields('edges[].parameters'), label: 'makes', operations: ['addParameter', 'updateParameter', 'removeEntity'], context: 'edges[].parameters[].value', rule: 'model' },
    { id: 'edgeProgram', paths: ['edges[].implementation', 'edges[].equationModel.implementation'], label: 'makes', operations: ['writeProgram', 'bindPort'], context: 'edges[].program', rule: 'programs' },
    {
        id: 'edgeResets', fields: [...resetFields('edges[].resets'), 'edges[].resets[].role'], paths: resetPaths('edges[].resets'), label: 'makes',
        operations: ['addReset', 'updateReset', 'removeEntity'], context: 'edges[].resets[].when', rule: 'resets'
    },

    // A value's source in a document (docs/proposals/assistantDocuments.md): on a parameter wherever it is, and on a state's initial value.
    {
        id: 'parameterSource', paths: ['edges[].parameters[].source', 'nodes[].sourceTerms[].parameters[].source', 'sharedParameters[].source', 'nodes[].resets[].parameters[].source', 'edges[].resets[].parameters[].source'],
        label: 'makes', operations: ['addParameter', 'addSharedParameter', 'updateParameter'], context: 'edges[].parameters[].source', rule: 'documents'
    },
    { id: 'arrayParameterSource', paths: ['relationshipArrays[].definition.parameters[].source'], label: 'leaves', why: 'a value written once for every member of an array, which no request takes from a document' },
    { id: 'stateSource', paths: ['nodes[].states[].source'], label: 'makes', operations: ['addState', 'updateState'], context: 'nodes[].states[].source', rule: 'documents' },

    // A parameter's live range and fitting bounds, wherever the parameter is.
    ...['edges[].parameters[]', 'nodes[].sourceTerms[].parameters[]', 'sharedParameters[]', 'nodes[].resets[].parameters[]', 'edges[].resets[].parameters[]', 'relationshipArrays[].definition.parameters[]']
        .flatMap((parameter) => [
            { id: `${parameter}control`, paths: [`${parameter}.control`], label: 'leaves', why: 'the live range a person moves it in', topic: 'liveRange' },
            { id: `${parameter}tuning`, paths: [`${parameter}.tuning`], label: 'leaves', why: 'the bounds a person fits it within', topic: 'tuning' },
            { id: `${parameter}displaySymbol`, paths: [`${parameter}.displaySymbol`], label: 'leaves', why: 'how a symbol is typeset; equations use the symbol', topic: 'displaySymbol' }
        ]),

    // Shared parameters.
    {
        id: 'sharedParameters', fields: parameterFields('sharedParameters').filter((field) => !field.endsWith('sharedParameterId')), label: 'makes', operations: ['addSharedParameter', 'updateParameter', 'removeEntity'], context: 'sharedParameters[].value',
        rule: 'equations'
    },
    { id: 'schedule', paths: ['sharedParameters[].schedule'], label: 'makes', operations: ['addSharedParameter', 'updateParameter'], context: 'sharedParameters[].schedule', rule: 'schedules' },

    // Relationship arrays (docs/relationshipArrays.md).
    {
        id: 'relationshipArrays', fields: ['relationshipArrays', 'relationshipArrays[].id', 'relationshipArrays[].name', 'relationshipArrays[].definition',
            'relationshipArrays[].definition.directionality', 'relationshipArrays[].definition.enabled', 'relationshipArrays[].definition.equation'],
        paths: ['relationshipArrays[].memberIds', 'relationshipArrays[].members', 'relationshipArrays[].definition.equationModel', 'relationshipArrays[].definition.source', 'relationshipArrays[].definition.target'], label: 'makes',
        operations: ['storeAsArray', 'separateArray'], context: 'relationshipArrays[].memberIds', rule: 'relationshipArrays'
    },
    {
        id: 'arrayParameters', fields: parameterFields('relationshipArrays[].definition.parameters').filter((field) => !field.endsWith('sharedParameterId')), paths: ['relationshipArrays[].perMember'], label: 'makes', operations: ['updateArrayParameter'],
        context: 'relationshipArrays[].parameters', rule: 'relationshipArrays'
    },
    { id: 'arrayLook', paths: ['relationshipArrays[].definition.appearance'], label: 'leaves', why: 'how the array\'s relationships are drawn on the canvas, which no control of the app changes' },
    { id: 'arrayResets', paths: ['relationshipArrays[].definition.resets'], label: 'reads', context: 'relationshipArrays[].resets', rule: 'resets', topic: 'arrayResets' },
    { id: 'conditions', paths: ['nodes[].conditions', 'edges[].conditions'], label: 'reads', context: 'edges[].conditions', rule: 'conditions', topic: 'conditions' },
    { id: 'arrayDetached', paths: ['relationshipArrays[].detached'], label: 'reads', context: 'relationshipArrays[].detached', topic: 'arrayDetached', rule: 'relationshipArrays' },
    { id: 'edgeGroups', paths: ['edgeGroups'], label: 'leaves', why: 'not yet decided', topic: 'edgeGroups' },

    // Subsystems and components (docs/subsystems.md).
    {
        id: 'subsystems', fields: ['subsystems', 'subsystems[].id', 'subsystems[].name', 'subsystems[].parentSubsystemId'], label: 'makes',
        operations: ['addSubsystem', 'updateSubsystem', 'placeComponent', 'removeEntity'], context: 'subsystems[].name', rule: 'subsystems'
    },
    { id: 'subsystemPosition', paths: ['subsystems[].position'], label: 'makes', operations: ['addSubsystem', 'placeComponent'], rule: 'schema' },
    { id: 'terminalPositions', paths: ['subsystems[].terminalPositions'], label: 'leaves', why: 'where a person dragged the terminals inside the subsystem', topic: 'terminalPositions' },
    { id: 'legacyPorts', paths: ['subsystems[].ports'], label: 'leaves', why: 'written by earlier versions and read past' },
    { id: 'subsystemUpdates', fields: ['subsystems[].updates', 'subsystems[].updatesLimit'], label: 'makes', operations: ['updateSubsystem'], context: 'subsystems[].updates', rule: 'subsystems' },
    // An instance: the definition it shares with the other instances (whose document is the component, sealed), how many share it.
    {
        id: 'instances', fields: ['subsystems[].definitionId', 'subsystems[].definitionKey', 'subsystemDefinitions', 'subsystemDefinitions[].id'], paths: ['subsystemDefinitions[].document'],
        label: 'makes', operations: ['addSubsystem', 'placeComponent', 'updateSubsystem'], context: 'subsystems[].instances', rule: 'subsystems'
    },
    { id: 'componentLink', paths: ['subsystemDefinitions[].link'], label: 'makes', operations: ['placeComponent', 'updateSubsystem'], context: 'subsystems[].linked', rule: 'subsystems' },
    { id: 'sspOrigin', paths: ['subsystemDefinitions[].sspOrigin'], label: 'leaves', why: 'whether a component definition came from a nested SSP System, SSD, package, or placeholder (abstract/Modelica/ME/SE), kept for export' },
    { id: 'sspSignalDictionary', fields: ['nodes[].states[].sspSignalDictionary', 'nodes[].states[].sspSignalDictionaryEntry', 'nodes[].states[].sspEnumeration', 'sharedParameters[].sspEnumeration'], label: 'leaves', why: 'SSP signal dictionary and enumeration metadata kept on states and shared parameters for export' },
    { id: 'instanceParameterValues', paths: ['subsystems[].parameterValues'], label: 'makes', operations: ['updateSubsystem'], context: 'subsystems[].parameters', rule: 'subsystems' },
    { id: 'exposedParameters', fields: ['sharedParameters[].exposed'], label: 'makes', operations: ['exposeParameter'], context: 'subsystems[].parameters', rule: 'subsystems' },
    // Written by the app as it expands a definition into the model: each entity's id in the definition's document, and the instance a
    // shared parameter made from one belongs to.
    {
        id: 'componentKeys', fields: ['sharedParameters[].subsystemId', ...['nodes[]', 'nodes[].states[]', 'nodes[].sourceTerms[]', 'nodes[].sourceTerms[].parameters[]', 'nodes[].resets[]',
            'nodes[].resets[].parameters[]', 'edges[]', 'edges[].parameters[]', 'edges[].resets[]', 'sharedParameters[]', 'relationshipArrays[]'].map((entity) => `${entity}.definitionKey`)],
        label: 'leaves', why: 'written by the app: the id an entity has in the component it was made from'
    },
    // The model's own ports (docs/proposals/rootPorts.md): the states it offers outside, kept in its own component block, which a
    // component file opened as a project also names and describes, and where its terminals were dragged.
    { id: 'rootPorts', paths: ['component.ports'], label: 'makes', operations: ['setPort', 'removePort'], context: 'ports[].name', rule: 'ports' },
    { id: 'rootPortSignals', paths: ['component.ports[].signal'], label: 'makes', operations: ['setPort'], context: 'ports[].signal', rule: 'ports' },
    { id: 'componentBlock', paths: ['component'], label: 'leaves', why: 'the model\'s name and description as a component, and where its terminals were dragged', topic: 'componentBlock' },

    // Running.
    // The active run configuration's numbers (the Run dialog); the list itself, its names and its parallel execution are the app's.
    {
        id: 'runSettings', paths: ['runConfigurations[].globalTimeStep', 'runConfigurations[].outputInterval', 'runConfigurations[].method', 'runConfigurations[].stepsPerGlobalStep',
            'runConfigurations[].tolerance', 'runConfigurations[].jacobian', 'runConfigurations[].targetTime'],
        label: 'makes', operations: ['updateRun'], context: 'run.globalTimeStep', rule: 'running'
    },
    {
        id: 'runConfigurations', paths: ['runConfigurations', 'activeRunConfigurationId'], label: 'leaves',
        why: 'the configuration the model runs with, its name, how a run is shared across the computer\'s cores and which array parts it records', topic: 'runConfigurations'
    },
    { id: 'tuningSetup', paths: ['tuningSetup'], label: 'leaves', why: 'what Parameter tuning was last run with', topic: 'tuning' },
    // What an SSP import left out and the names it changed (docs/proposals/ssp.md, stage 1), kept for the export that writes them back.
    { id: 'sspImport', paths: ['sspImport'], label: 'leaves', why: 'the record of the SSP file the project was opened from: what it left out and the names it changed' },

    // The live twin.
    { id: 'twin', paths: ['twin'], label: 'leaves', why: 'the twin\'s connection to a device or file', topic: 'twin' },
    // The documents the person pointed the assistant at: the list, with each one's link and fingerprint, never its text.
    { id: 'documents', paths: ['documents'], label: 'reads', context: 'documents[].name', rule: 'documents', topic: 'documents' },
    // The folders the person pointed the assistant at: each document found in one is read from documents with its folder.
    { id: 'documentFolders', paths: ['documentFolders'], label: 'reads', context: 'documents[].folder', rule: 'documents', topic: 'documents' },
    { id: 'scenarios', paths: ['scenarios'], label: 'reads', context: 'scenarios[].name', rule: 'scenarios', topic: 'scenarios' }
]);

// What the checks still find, named so that each is cleared by the stage that closes it and cannot quietly return: an entry
// labelled makes or reads that the model is not told about, an operation no evaluation case tries, and a rule the MCP server
// does not serve.
export const assistantCoverageGaps = Object.freeze({
    told: Object.freeze(['units', 'nodePosition']),
    tried: Object.freeze(['updateArrayParameter']),
    served: Object.freeze([])
});
// i18n-ignore-end

// The entry that answers for a field: the one that names it, or whose path covering it is longest.
export function coverageEntryOf(path, entries = assistantCoverage) {
    let found = null;
    let length = -1;
    for (const entry of entries) {
        for (const field of entry.fields ?? []) {
            if (path === field && field.length > length) {
                found = entry;
                length = field.length;
            }
        }
        for (const prefix of entry.paths ?? []) {
            if ((path === prefix || path.startsWith(`${prefix}.`) || path.startsWith(`${prefix}[]`)) && prefix.length > length) {
                found = entry;
                length = prefix.length;
            }
        }
    }
    return found;
}
