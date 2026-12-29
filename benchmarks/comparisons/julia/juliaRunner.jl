# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Julia's DifferentialEquations.jl (the OrdinaryDiffEq solver packages, versions pinned by Manifest.toml beside this file) on a comparison
# problem (benchmarks/comparisons/problems.mjs), each method over every tolerance. Three times are kept apart: loading the packages
# (LOAD_SECONDS, this process), the first solve of each method, which includes compiling it for this problem (Julia's JIT), and the solve
# itself, timed after that warm-up, each timed run preceded by the quiet gate when one is given. With the work Julia counts and the error
# against the problem's reference at its samples.
#
#   julia --project=benchmarks/comparisons/julia --startup-file=no benchmarks/comparisons/julia/juliaRunner.jl [--quiet-command "..."]
#   then commands as JSON lines on stdin, one round each (compare.mjs serves them): an untimed warm-up solve and one timed solve per tolerance
#
# The implicit methods are given the exact Jacobian (sparse for the large grids), as Konjugate's Stiff and BDF use exact Jacobians by
# default; BLAS runs on one thread, as Konjugate's serial backend does. Output is at the samples through saveat (dense interpolation).

const LOAD_STARTED = time_ns()
using OrdinaryDiffEqCore, OrdinaryDiffEqTsit5, OrdinaryDiffEqLowOrderRK, OrdinaryDiffEqRosenbrock, OrdinaryDiffEqBDF
using SciMLBase, SparseArrays, LinearAlgebra, JSON
const LOAD_SECONDS = (time_ns() - LOAD_STARTED) / 1e9
LinearAlgebra.BLAS.set_num_threads(1)

const ALGORITHMS = Dict("Tsit5" => () -> Tsit5(), "DP5" => () -> DP5(), "Rodas4" => () -> Rodas4(), "Rodas5P" => () -> Rodas5P(),
    "FBDF" => () -> FBDF(), "QNDF" => () -> QNDF())

function arguments()
    options = Dict("quiet-command" => "")
    index = 1
    while index <= length(ARGS)
        options[replace(ARGS[index], "--" => "")] = ARGS[index + 1]
        index += 2
    end
    options
end

# The problem's right-hand side, in place, and its exact Jacobian; `switch` is the buck's switch when the switching instants are given.
function problemFunction(spec, switch)
    kind = spec["kind"]
    p = spec["parameters"]
    if kind == "robertson"
        k1, k2, k3 = Float64(p["k1"]), Float64(p["k2"]), Float64(p["k3"])
        f! = (du, u, _, t) -> begin
            a, b, c = u[1], u[2], u[3]
            du[1] = -k1 * a + k3 * b * c; du[2] = k1 * a - k3 * b * c - k2 * b * b; du[3] = k2 * b * b
            nothing
        end
        jac! = (J, u, _, t) -> begin
            a, b, c = u[1], u[2], u[3]
            J[1, 1] = -k1; J[1, 2] = k3 * c; J[1, 3] = k3 * b
            J[2, 1] = k1; J[2, 2] = -k3 * c - 2 * k2 * b; J[2, 3] = -k3 * b
            J[3, 1] = 0.0; J[3, 2] = 2 * k2 * b; J[3, 3] = 0.0
            nothing
        end
        return ODEFunction(f!; jac = jac!)
    elseif kind == "vanDerPol"
        mu = Float64(p["mu"])
        f! = (du, u, _, t) -> (du[1] = u[2]; du[2] = mu * (1 - u[1]^2) * u[2] - u[1]; nothing)
        jac! = (J, u, _, t) -> (J[1, 1] = 0.0; J[1, 2] = 1.0; J[2, 1] = -2 * mu * u[1] * u[2] - 1; J[2, 2] = mu * (1 - u[1]^2); nothing)
        return ODEFunction(f!; jac = jac!)
    elseif kind == "lorenz"
        s, r, b = Float64(p["sigma"]), Float64(p["rho"]), Float64(p["beta"])
        f! = (du, u, _, t) -> (du[1] = s * (u[2] - u[1]); du[2] = u[1] * (r - u[3]) - u[2]; du[3] = u[1] * u[2] - b * u[3]; nothing)
        jac! = (J, u, _, t) -> begin
            J[1, 1] = -s; J[1, 2] = s; J[1, 3] = 0.0
            J[2, 1] = r - u[3]; J[2, 2] = -1.0; J[2, 3] = -u[1]
            J[3, 1] = u[2]; J[3, 2] = u[1]; J[3, 3] = -b
            nothing
        end
        return ODEFunction(f!; jac = jac!)
    elseif kind == "linear"
        rows = p["rows"]
        n = length(rows)
        I = Int[]; Jc = Int[]; V = Float64[]
        for (i, row) in enumerate(rows), entry in row
            push!(I, i); push!(Jc, Int(entry[1]) + 1); push!(V, Float64(entry[2]))
        end
        A = sparse(I, Jc, V, n, n)
        bvec = Float64.(p["forcing"])
        if get(spec, "sparse", false)
            f! = (du, u, _, t) -> (mul!(du, A, u); du .+= bvec; nothing)
            jac! = (J, u, _, t) -> (copyto!(nonzeros(J), nonzeros(A)); nothing)
            return ODEFunction(f!; jac = jac!, jac_prototype = copy(A))
        end
        D = Matrix(A)
        f! = (du, u, _, t) -> (mul!(du, D, u); du .+= bvec; nothing)
        jac! = (J, u, _, t) -> (copyto!(J, D); nothing)
        return ODEFunction(f!; jac = jac!)
    elseif kind == "buck"
        vin, L, C, R = Float64(p["inputVoltage"]), Float64(p["inductance"]), Float64(p["capacitance"]), Float64(p["load"])
        r = Float64(p["windingResistance"]) + Float64(p["switchResistance"])
        omega = 2pi * Float64(p["frequency"]); phase = pi * Float64(p["duty"]); threshold = cos(phase)
        sw = switch === nothing ? (t -> cos(omega * t - phase) >= threshold ? 1.0 : 0.0) : (t -> switch[])
        f! = (du, u, _, t) -> begin
            i, v = u[1], u[2]; s = sw(t)
            du[1] = (s * vin - r * i - v) / L; du[2] = (i - v / R) / C; du[3] = s * vin * i; du[4] = r * i * i; du[5] = v * v / R
            nothing
        end
        jac! = (J, u, _, t) -> begin
            fill!(J, 0.0); i, v = u[1], u[2]; s = sw(t)
            J[1, 1] = -r / L; J[1, 2] = -1 / L; J[2, 1] = 1 / C; J[2, 2] = -1 / (R * C); J[3, 1] = s * vin; J[4, 1] = 2 * r * i; J[5, 2] = 2 * v / R
            nothing
        end
        return ODEFunction(f!; jac = jac!)
    end
    # The algebraic problems (docs/proposals/algebraicConstraints.md): a singular mass matrix, its zero rows the constraints.
    if kind == "diodeClamp"
        A, f, Rs, Is, VT, R, C = (Float64(p[k]) for k in ("amplitude", "frequency", "sourceResistance", "saturationCurrent", "thermalVoltage", "resistance", "capacitance"))
        f! = (du, u, _, t) -> begin
            q, V = u[1], u[2]
            du[1] = (V - q / C) / R
            du[2] = (A * sin(2pi * f * t) - V) / Rs - Is * (exp(V / VT) - 1) - (V - q / C) / R
            nothing
        end
        jac! = (J, u, _, t) -> begin
            q, V = u[1], u[2]
            J[1, 1] = -1 / (R * C); J[1, 2] = 1 / R
            J[2, 1] = 1 / (R * C); J[2, 2] = -1 / Rs - Is / VT * exp(V / VT) - 1 / R
            nothing
        end
        return ODEFunction(f!; jac = jac!, mass_matrix = Diagonal([1.0, 0.0]))
    elseif kind == "fourBar"
        g, cr, co, ro, w = (Float64(p[k]) for k in ("ground", "crank", "coupler", "rocker", "omega"))
        f! = (du, u, _, t) -> begin
            a, b, c = u[1], u[2], u[3]
            du[1] = w
            du[2] = cr * cos(a) + co * cos(b) - ro * cos(c) - g
            du[3] = cr * sin(a) + co * sin(b) - ro * sin(c)
            nothing
        end
        jac! = (J, u, _, t) -> begin
            a, b, c = u[1], u[2], u[3]
            J[1, 1] = 0.0; J[1, 2] = 0.0; J[1, 3] = 0.0
            J[2, 1] = -cr * sin(a); J[2, 2] = -co * sin(b); J[2, 3] = ro * sin(c)
            J[3, 1] = cr * cos(a); J[3, 2] = co * cos(b); J[3, 3] = -ro * cos(c)
            nothing
        end
        return ODEFunction(f!; jac = jac!, mass_matrix = Diagonal([1.0, 0.0, 0.0]))
    elseif kind == "cauer"
        # The MSL Cauer filter, the nodes' rates a algebraic: Kirchhoff's current law at each node (benchmarks/modelica/standardLibrary).
        l1, l2, c1, c2, c3, c4, c5, r1, r2, stepAt, stepVoltage = (Float64(p[k]) for k in ("l1", "l2", "c1", "c2", "c3", "c4", "c5", "r1", "r2", "stepAt", "stepVoltage"))
        f! = (du, u, _, t) -> begin
            v1, v2, v3, i1, i2, a1, a2, a3 = u
            source = t < stepAt ? 0.0 : stepVoltage
            du[1] = a1; du[2] = a2; du[3] = a3
            du[4] = (v1 - v2) / l1; du[5] = (v2 - v3) / l2
            du[6] = (source - v1) / r1 - i1 - c1 * a1 - c2 * (a1 - a2)
            du[7] = i1 - i2 + c2 * (a1 - a2) - c3 * a2 - c4 * (a2 - a3)
            du[8] = i2 + c4 * (a2 - a3) - c5 * a3 - v3 / r2
            nothing
        end
        return ODEFunction(f!; mass_matrix = Diagonal([1.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0]))
    elseif kind == "diodeLadder"
        n = Int(p["size"])
        A, f, Rs, Is, VT, R, Rc = (Float64(p[k]) for k in ("amplitude", "frequency", "sourceResistance", "saturationCurrent", "thermalVoltage", "resistance", "capacitorResistance"))
        C = Float64.(p["capacitances"])
        f! = (du, u, _, t) -> begin
            @inbounds for k in 1:n
                q, V = u[k], u[n + k]
                branch = (V - q / C[k]) / Rc
                du[k] = branch
                current = -Is * (exp(V / VT) - 1) - branch
                k == 1 && (current += (A * sin(2pi * f * t) - V) / Rs)
                k > 1 && (current += (u[n + k - 1] - V) / R)
                k < n && (current -= (V - u[n + k + 1]) / R)
                du[n + k] = current
            end
            nothing
        end
        rows = Int[]; cols = Int[]
        for k in 1:n
            append!(rows, [k, k, n + k, n + k]); append!(cols, [k, n + k, k, n + k])
            k > 1 && (push!(rows, n + k); push!(cols, n + k - 1))
            k < n && (push!(rows, n + k); push!(cols, n + k + 1))
        end
        prototype = sparse(rows, cols, zeros(length(rows)), 2n, 2n)
        jac! = (J, u, _, t) -> begin
            fill!(nonzeros(J), 0.0)
            @inbounds for k in 1:n
                V = u[n + k]
                J[k, k] = -1 / (Rc * C[k]); J[k, n + k] = 1 / Rc
                J[n + k, k] = 1 / (Rc * C[k])
                J[n + k, n + k] = -Is / VT * exp(V / VT) - 1 / Rc - (k == 1 ? 1 / Rs : 0.0) - (k > 1 ? 1 / R : 0.0) - (k < n ? 1 / R : 0.0)
                k > 1 && (J[n + k, n + k - 1] = 1 / R)
                k < n && (J[n + k, n + k + 1] = 1 / R)
            end
            nothing
        end
        mass = sparse(Diagonal([ones(n); zeros(n)]))
        return ODEFunction(f!; jac = jac!, jac_prototype = prototype, mass_matrix = mass)
    end
    error("unknown kind $(kind)")
end

function switchingEdges(spec)
    p = spec["parameters"]; period = 1 / Float64(p["frequency"]); duty = Float64(p["duty"]); finish = Float64(spec["run"]["targetTime"])
    edges = Tuple{Float64, Float64}[]
    k = 0
    while k * period < finish
        k > 0 && push!(edges, (k * period, 1.0))
        k * period + duty * period < finish && push!(edges, (k * period + duty * period, 0.0))
        k += 1
    end
    edges
end

function relativeError(sol, reference, compared)
    worst = 0.0
    for (column, state) in enumerate(compared)
        ref = [sample[column] for sample in reference]
        span = maximum(ref) - minimum(ref)
        err = maximum(abs(sol.u[k][state + 1] - ref[k]) for k in eachindex(ref))
        isfinite(err) || return Inf
        worst = max(worst, span > 0 ? err / span : (err == 0 ? 0.0 : Inf))
    end
    worst
end

function runOnce(spec, method, rtol, switching)
    times = Float64.(spec["times"])
    atol = Float64.(spec["absoluteScale"]) .* rtol
    u0 = Float64.(spec["initial"])
    options = (reltol = rtol, abstol = atol, saveat = times, maxiters = 10^9)
    if spec["kind"] == "buck" && switching == "given"
        switch = Ref(1.0)
        edges = switchingEdges(spec)
        values = Dict(edges)
        callback = DiscreteCallback((u, t, integrator) -> haskey(values, t), integrator -> (switch[] = values[integrator.t]; u_modified!(integrator, true)); save_positions = (false, false))
        problem = ODEProblem(problemFunction(spec, switch), u0, (times[1], times[end]))
        return solve(problem, ALGORITHMS[method](); options..., tstops = first.(edges), callback = callback)
    end
    problem = ODEProblem(problemFunction(spec, nothing), u0, (times[1], times[end]))
    # The Cauer filter's source steps at stepAt: given as a stop, as the buck's switching instants are, so a step lands on it. There the rates
    # (algebraic) jump with the source: they are set to the stepped source's consistent values (Kirchhoff's current law, linear in them)
    # before the integration goes on, which a multistep method needs, its own reinitialisation only checking them.
    if spec["kind"] == "cauer"
        q = spec["parameters"]
        stepAt = Float64(q["stepAt"])
        l1, l2, c1, c2, c3, c4, c5, r1, r2, stepVoltage = (Float64(q[k]) for k in ("l1", "l2", "c1", "c2", "c3", "c4", "c5", "r1", "r2", "stepVoltage"))
        capacitance = [c1 + c2 -c2 0.0; -c2 c2 + c3 + c4 -c4; 0.0 -c4 c4 + c5]
        consistent! = integrator -> begin
            v1, v2, v3, i1, i2 = integrator.u[1:5]
            integrator.u[6:8] = capacitance \ [(stepVoltage - v1) / r1 - i1, i1 - i2, i2 - v3 / r2]
            u_modified!(integrator, true)
        end
        callback = DiscreteCallback((u, t, integrator) -> t == stepAt, consistent!; save_positions = (false, false))
        return solve(problem, ALGORITHMS[method](); options..., tstops = [stepAt], callback = callback)
    end
    solve(problem, ALGORITHMS[method](); options...)
end

# The quiet check before a timed run. It exits 0 once the computer is quiet, after waiting or not; anything else is a refusal or an error.
# Its output goes to our stderr and it reads nothing: our stdout and stdin are the JSON-lines protocol with compare.mjs.
function quietCheck(command)
    flush(stdout)
    process = run(pipeline(ignorestatus(Cmd(String.(split(command)))); stdin = devnull, stdout = stderr, stderr = stderr))
    success(process) || error("the quiet check before the timed run failed (exit $(process.exitcode)): $(command)")
end

function measure(spec, method, switching, quiet, skip, firstSeen)
    reference = spec["reference"]["samples"]
    records = Any[]
    overBudget = false
    for rtol in Float64.(spec["tolerances"])
        (rtol in skip || overBudget) && continue
        record = Dict{String, Any}("tool" => "Julia", "method" => method, "tolerance" => rtol, "switching" => switching)
        try
            warm = @elapsed sol = runOnce(spec, method, rtol, switching)
            SciMLBase.successful_retcode(sol) || error("solver stopped: $(sol.retcode)")
            key = (spec["id"], method, switching, rtol)
            if !haskey(firstSeen, key)
                firstSeen[key] = warm
                record["firstSolveSeconds"] = warm
            end
            isempty(quiet) || quietCheck(quiet)
            timed = @elapsed sol = runOnce(spec, method, rtol, switching)
            stats = sol.stats
            record["ok"] = true; record["solveSeconds"] = [timed]
            record["work"] = Dict("nfev" => stats.nf, "njev" => stats.njacs, "nlu" => stats.nw, "steps" => stats.naccept, "rejected" => stats.nreject)
            record["relativeError"] = relativeError(sol, reference, spec["compared"])
            overBudget = timed > 120
        catch failure
            record["ok"] = false; record["error"] = first(sprint(showerror, failure), 300)
        end
        push!(records, record)
        println(stderr, "  Julia $(method) $(spec["id"]) rtol $(rtol): ", record["ok"] ? "$(round(1e3 * record["solveSeconds"][1]; sigdigits = 4)) ms, error $(record["relativeError"])" : record["error"])
    end
    records
end

# --serve: one command per line on stdin, {"spec": path, "method", "switching", "skip": [tolerances]}; one line of JSON back per command.
function main()
    options = arguments()
    quiet = options["quiet-command"]
    versions = Dict("julia" => string(VERSION), "packages" => Dict(string(name) => string(pkgversion(m)) for (name, m) in
        ((:OrdinaryDiffEqCore, OrdinaryDiffEqCore), (:OrdinaryDiffEqTsit5, OrdinaryDiffEqTsit5), (:OrdinaryDiffEqLowOrderRK, OrdinaryDiffEqLowOrderRK),
         (:OrdinaryDiffEqRosenbrock, OrdinaryDiffEqRosenbrock), (:OrdinaryDiffEqBDF, OrdinaryDiffEqBDF), (:SciMLBase, SciMLBase))))
    println(JSON.json(Dict("ready" => true, "versions" => versions, "loadSeconds" => LOAD_SECONDS)))
    flush(stdout)
    specs = Dict{String, Any}()
    firstSeen = Dict{Any, Float64}()
    for line in eachline(stdin)
        command = JSON.parse(line)
        path = command["spec"]
        haskey(specs, path) || (specs[path] = JSON.parse(read(path, String)))
        skip = Set(Float64.(get(command, "skip", Any[])))
        records = measure(specs[path], command["method"], get(command, "switching", "written"), quiet, skip, firstSeen)
        println(JSON.json(Dict("records" => records)))
        flush(stdout)
    end
end

# Run as a script; included (diodeLadderReference.jl), only its problems are read.
if abspath(PROGRAM_FILE) == @__FILE__()
    main()
end
