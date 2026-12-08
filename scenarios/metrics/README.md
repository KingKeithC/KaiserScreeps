# Scenario metrics

Successful scenarios write formatted time-series reports to this directory. The
generated reports are ignored by Git; the `.baseline.json` files are committed
and are never updated automatically.

The baseline room samples contain reference aggregates, not raw samples. The
bootstrap baseline uses the averages through tick 300 and a completion-time
reference of 588 ticks.
It allows 25% less creeps, 30% less available energy, and 10% more completion
time. Room claiming uses the origin's creep-count average through tick 300
(25% tolerance) and the final creep count in each claimed room (no tolerance).
Lower values are treated as regressions; increases are allowed.

After an intentional behavior change, inspect a successful metrics report and
update the corresponding baseline aggregates deliberately. Do not copy the raw
report over a baseline: the baseline stores one aggregate sample per room.
