// A proportional controller with direct feedthrough, u = k (r - y), its reference r an input, for tests/engine/modelExchangeLoops.mjs.
// Copyright © 2026 Zenin Easa Panthakkalakath
model LoopController
  parameter Real k = 2;
  input Real r(start = 1);
  input Real y(start = 0);
  output Real u;
equation
  u = k * (r - y);
end LoopController;
