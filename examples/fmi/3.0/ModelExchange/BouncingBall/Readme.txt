BouncingBall: an FMU exported by Konjugate (https://github.com/zenineasa/Konjugate)

A ball dropped from rest at 1 m (g = 9.81 m/s^2) bounces back at 0.8 of its speed each time its height falls below 0, until a
bounce would be slower than 0.1 m/s; from then on it rests on the floor (gravity acts only while it is above the floor or rising).
It is the shipped example examples/bouncingBall.kjt, its coefficient of restitution (a live parameter there) a tunable parameter.

FMI features it tests: FMI 3.0 Model Exchange; two continuous Float64 states (height and velocity), each an output with
its derivative variable (derivative="...") and ContinuousStateDerivative dependencies; three EventIndicator variables (the
bounce, and the two comparisons that switch gravity off), state events at which fmi3UpdateDiscreteStates resets the velocity
and says the continuous states changed (valuesOfContinuousStatesChanged); providesDirectionalDerivatives="true"; three
tunable Float64 parameters, two with declared units; the independent variable "time"; fmi3GetFMUState/fmi3SetFMUState and
fmi3SerializeFMUState (canGetAndSetFMUState="true"); no time events.

Files: BouncingBall.fmu (FMI 3.0 Model Exchange, binaries for aarch64-darwin (aarch64) only; no source code FMU, which Konjugate
does not export), BouncingBall_ref.csv (the Konjugate engine's own run of the same project under Tsit5 at a relative and absolute
tolerance of 1e-10), BouncingBall_ref.opt.
Simulate it from 0.0 s to 5.0 s with output every 0.01 s, with a variable-step solver (CVODE, say) at a
relative tolerance of 0.000001 or tighter: the host integrates it, so its results come within its solver's error of the
reference result, not equal to it. The FMU has no inputs.

How it was made and checked, and how to regenerate it: examples/fmi/README.md.
