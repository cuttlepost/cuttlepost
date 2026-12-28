// Case-insensitive match where "*" stands for any run of characters. Patterns
// come from users and values from strangers, so this never backtracks further
// than the last "*": worst case is pattern length times value length.
export function globMatch(pattern: string, value: string): boolean {
  if (pattern.length > 256) return false;
  const p = pattern.toLowerCase();
  const v = value.toLowerCase();
  let pi = 0, vi = 0, star = -1, resume = 0;
  while (vi < v.length) {
    if (p[pi] === "*") {
      star = pi++;
      resume = vi;
    } else if (pi < p.length && p[pi] === v[vi]) {
      pi++;
      vi++;
    } else if (star >= 0) {
      pi = star + 1;
      vi = ++resume;
    } else {
      return false;
    }
  }
  while (p[pi] === "*") pi++;
  return pi === p.length;
}
