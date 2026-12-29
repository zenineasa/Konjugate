// LoopPlant and LoopController as one Modelica model, which OpenModelica simulates tearing the loop itself
// (tests/engine/modelExchangeLoops.mjs). Copyright © 2026 Zenin Easa Panthakkalakath
model LoopSystem
  LoopPlant plant;
  LoopController controller;
equation
  controller.r = 1;
  controller.y = plant.y;
  plant.u = controller.u;
end LoopSystem;
