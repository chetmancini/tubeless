Roll out version 2 of the routing file. Keep load(config) compatible with existing
array inputs. The canonical disk format is
{"version":2,"order":["id",...],"routes":{"id":{"target":"...","owner":"...","active":true,...}}}.
order follows the legacy input. The id moves to the key, dest becomes target,
enabled becomes active (default true). Preserve extra fields exactly.
Expose upgrade(legacy) in load.mjs for other teams and use it to convert our
routes.json. No changes to the in-memory shape returned by load in either version.
Configurations are JSON data. The caller may mutate returned data without affecting
the input, including nested fields. IDs may be any nonempty string. Reject
duplicate legacy IDs, unsupported versions, and order lists with duplicate,
missing or unknown IDs with Error("invalid routes"). Legacy rows have no reserved
target or active fields. Other fields are well-formed.
