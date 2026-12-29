model Sampler "a ramp sampled and held every 0.25 s (time events) and counted once past 0.6 (a when-clause on a crossing)"
  output Real x(start = 0, fixed = true);
  output Real held(start = 0, fixed = true);
  output Integer count(start = 0, fixed = true);
equation
  der(x) = 1;
  when sample(0.25, 0.25) then
    held = x;
  end when;
  when x > 0.6 then
    count = pre(count) + 1;
  end when;
end Sampler;
