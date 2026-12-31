SpringMassDamper: an FMU exported by Konjugate (https://github.com/zenineasa/Konjugate)

A 1 kg mass on a spring (4 N/m) and a damper (0.4 N*s/m) to a fixed support, released from 0.1 m: a damped oscillation of
period about 3.2 s. It is the shipped example examples/springMassDamper.kjt, the model of the Co-Simulation example
SpringMassDamper, here integrated by the host.

FMI features it tests: FMI 3.0 Model Exchange; two continuous Float64 states (displacement and velocity of the mass), each
an output with its derivative variable and ContinuousStateDerivative dependencies, and two discrete outputs (the fixed
support's); no event indicators and no events; providesDirectionalDerivatives="true", the Jacobian exact; four tunable
Float64 parameters with declared units; the independent variable "time"; fmi3GetFMUState/fmi3SetFMUState and
fmi3SerializeFMUState (canGetAndSetFMUState="true").

Files: SpringMassDamper.fmu (FMI 3.0 Model Exchange, binaries for aarch64-darwin (aarch64) only; no source code FMU, which Konjugate
does not export), SpringMassDamper_ref.csv (the Konjugate engine's own run of the same project under Tsit5 at a relative and absolute
tolerance of 1e-10), SpringMassDamper_ref.opt.
Simulate it from 0.0 s to 10.0 s with output every 0.05 s, with a variable-step solver (CVODE, say) at a
relative tolerance of 0.000001 or tighter: the host integrates it, so its results come within its solver's error of the
reference result, not equal to it. The FMU has no inputs.

How it was made and checked, and how to regenerate it: examples/fmi/README.md.
