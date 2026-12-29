model BouncingBallOM "a ball dropped from 1 m, bouncing with restitution e: a state event and a jump"
  parameter Real e = 0.7;
  parameter Real g = 9.81;
  output Real h(start = 1, fixed = true);
  output Real v(start = 0, fixed = true);
equation
  der(h) = v;
  der(v) = -g;
  when h <= 0 then
    reinit(v, -e * pre(v));
  end when;
end BouncingBallOM;
