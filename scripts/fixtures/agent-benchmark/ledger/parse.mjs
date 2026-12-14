export function parse(source) {
  return source.trim().split("\n").map((line) => {
    const [id, account, amount] = line.split(",");
    return { id, account, cents: Math.floor(Number(amount) * 100) };
  });
}
