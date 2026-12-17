# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Robertson's reference at the comparisons' samples (benchmarks/comparisons/robertsonReference.mjs runs this and commits what it writes):
# Radau IIA of adaptive order (AdaptiveRadau) with the exact Jacobian at rtol 1e-14 and atol 1e-26 for every state, restarted at every
# sample so that no sample is interpolated; Radau IIA of order 9 the same way, as a check on it. Radau IIA of order 5 at rtol 1e-12, as
# SciPy's Radau was run, stayed 3.6e-9 from the committed checkpoints; AdaptiveRadau at 1e-14 comes within 6.5e-13, as SciPy's did. These
# methods take one absolute tolerance, not one per state, so every state has the strictest of the committed reference's (1e-20, 1e-26
# and 1e-20): tighter for A and C, whose relative tolerance governs them anyway.
#
#   julia --project=benchmarks/comparisons/julia --startup-file=no robertsonReference.jl <spec.json> <output.json>

using OrdinaryDiffEqCore, OrdinaryDiffEqFIRK, SciMLBase, JSON

function main()
    spec = JSON.parse(read(ARGS[1], String))
    p = spec["parameters"]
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
    times = Float64.(spec["times"])
    atol = 1e-26
    out = Dict{String, Any}()
    for (name, algorithm) in (("AdaptiveRadau", AdaptiveRadau()), ("RadauIIA9", RadauIIA9()))
        u = Float64.(spec["initial"])
        samples = [copy(u)]
        for k in 1:length(times) - 1
            problem = ODEProblem(ODEFunction(f!; jac = jac!), u, (times[k], times[k + 1]))
            sol = solve(problem, algorithm; reltol = 1e-14, abstol = atol, save_everystep = false, save_start = false, maxiters = 10^8)
            SciMLBase.successful_retcode(sol) || error("$name stopped at t = $(sol.t[end]): $(sol.retcode)")
            u = copy(sol.u[end])
            push!(samples, u)
        end
        out[name] = samples
    end
    versions = Dict("julia" => string(VERSION), "packages" => Dict(string(name) => string(pkgversion(m)) for (name, m) in
        ((:OrdinaryDiffEqCore, OrdinaryDiffEqCore), (:OrdinaryDiffEqFIRK, OrdinaryDiffEqFIRK), (:SciMLBase, SciMLBase))))
    write(ARGS[2], JSON.json(Dict("reference" => out["AdaptiveRadau"], "check" => out["RadauIIA9"], "versions" => versions)))
end

main()
