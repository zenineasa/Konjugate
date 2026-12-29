// A plant with direct feedthrough, for the loops between Model Exchange FMUs (tests/engine/modelExchangeLoops.mjs,
// docs/proposals/algebraicConstraints.md, stage 1): x' = -x + u, y = x + u / 2. Copyright © 2026 Zenin Easa Panthakkalakath
model LoopPlant
  input Real u(start = 0);
  output Real y;
  Real x(start = 0, fixed = true);
equation
  der(x) = -x + u;
  y = x + 0.5 * u;
end LoopPlant;
