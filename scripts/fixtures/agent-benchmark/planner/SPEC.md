The CLI reads a JSON object mapping step names to arrays of prerequisites from
stdin. Add repeatable --target NAME. With no targets plan every step. Otherwise
plan just the selected steps and their transitive dependencies. The library
plan(graph, targets = []) returns the same array. Never mutate inputs.
Use stable depth-first postorder. Visit roots in target order (object key order
when omitted), dependencies left to right. Emit shared steps exactly once.
Only validate reachable edges. Throw Error("missing: NAME") for unknown names,
or Error("cycle: a -> b -> a") with the active cycle only, starting and ending
at the reentered step. Names are opaque, including object prototype names.
The CLI prints one JSON array and newline on success. On graph errors print just
the message and newline to stderr, no stdout, exit 2. Unknown options or missing
values (including another flag) must do the same with the message "usage".
