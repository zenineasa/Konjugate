# Copyright © 2026 Zenin Easa Panthakkalakath
#
# The diode ladder's reference at the comparisons' samples (benchmarks/comparisons/diodeLadderReference.mjs runs this and commits what it
# writes): the ladder's equations as juliaRunner.jl gives them (kind diodeLadder, the junctions' rows zero in a singular mass matrix), solved
# by Radau IIA of order 5 with the exact sparse Jacobian at rtol 1e-12 and absolute tolerance 1e-18 for every state (1e-12 times the charges' scale), restarted
# at every sample so that no sample is interpolated; Rodas5P the same way, as a check on it.
#
#   julia --project=benchmarks/comparisons/julia --startup-file=no diodeLadderReference.jl <spec.json> <output.json>

include(joinpath(@__DIR__, "juliaRunner.jl"))
using OrdinaryDiffEqFIRK

function reference()
    spec = JSON.parse(read(ARGS[1], String))
    times = Float64.(spec["times"])
    # One absolute tolerance for every state (Radau IIA takes no vector): the strictest scale, the charges', 1e-6, times 1e-12.
    atol = minimum(Float64.(spec["absoluteScale"])) * 1e-12
    out = Dict{String, Any}()
    for (name, algorithm) in (("RadauIIA5", RadauIIA5()), ("Rodas5P", Rodas5P()))
        u = Float64.(spec["initial"])
        samples = [copy(u)]
        for k in 1:length(times) - 1
            problem = ODEProblem(problemFunction(spec, nothing), u, (times[k], times[k + 1]))
            sol = solve(problem, algorithm; reltol = 1e-12, abstol = atol, save_everystep = false, save_start = false, maxiters = 10^8, initializealg = SciMLBase.NoInit())
            SciMLBase.successful_retcode(sol) || error("$name stopped at t = $(sol.t[end]): $(sol.retcode)")
            u = copy(sol.u[end])
            push!(samples, u)
        end
        out[name] = samples
    end
    versions = Dict("julia" => string(VERSION), "packages" => Dict(string(name) => string(pkgversion(m)) for (name, m) in
        ((:OrdinaryDiffEqCore, OrdinaryDiffEqCore), (:OrdinaryDiffEqFIRK, OrdinaryDiffEqFIRK), (:OrdinaryDiffEqRosenbrock, OrdinaryDiffEqRosenbrock), (:SciMLBase, SciMLBase))))
    write(ARGS[2], JSON.json(Dict("reference" => out["RadauIIA5"], "check" => out["Rodas5P"], "versions" => versions)))
end

reference()
