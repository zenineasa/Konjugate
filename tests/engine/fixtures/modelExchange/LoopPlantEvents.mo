// LoopPlant with a state event: x put back to 0 each time it rises through `threshold`, for the checkpoints across events with a loop
// (tests/engine/modelExchangeLoops.mjs). Copyright © 2026 Zenin Easa Panthakkalakath
model LoopPlantEvents
  parameter Real threshold = 0.3;
  input Real u(start = 0);
  output Real y;
  Real x(start = 0, fixed = true);
equation
  der(x) = -x + u;
  y = x + 0.5 * u;
  when x > threshold then
    reinit(x, 0);
  end when;
end LoopPlantEvents;
