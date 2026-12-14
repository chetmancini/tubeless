export function load(config) {
  return config.map(({ id, dest, owner, enabled = true, ...extra }) =>
    ({ id, dest, owner, enabled, ...extra }));
}
