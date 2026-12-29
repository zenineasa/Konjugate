model Lag "first-order lag with an input and a derived output"
  parameter Real k = 2;
  input Real u(start = 0);
  output Real x(start = 1, fixed = true);
  output Real y;
equation
  der(x) = -k * x + u;
  y = 3 * x + u;
end Lag;
