// Tiny safe arithmetic evaluator for number fields: `100/2`, `(10+5)*2`, and relative edits
// `+10`, `-5`, `*2`, `/4` applied to the current value. No eval().

export function evaluateExpression(input: string, current: number): number | null {
  const s = input.replace(/[a-z%°\s]+$/i, '').trim().replace(/,/g, '.');
  if (!s) return null;
  // leading operator → relative to the current value ("-5" alone stays a negative number)
  const rel = /^([+*/])(.*)$/.exec(s);
  if (rel) {
    const v = parse(rel[2]);
    if (v === null) return null;
    if (rel[1] === '+') return current + v;
    if (rel[1] === '*') return current * v;
    return v === 0 ? null : current / v;
  }
  return parse(s);
}

function parse(src: string): number | null {
  let i = 0;
  const peek = () => src[i];
  const skip = () => {
    while (src[i] === ' ') i++;
  };
  const number = (): number | null => {
    skip();
    const m = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const factor = (): number | null => {
    skip();
    if (peek() === '-') {
      i++;
      const v = factor();
      return v === null ? null : -v;
    }
    if (peek() === '+') {
      i++;
      return factor();
    }
    if (peek() === '(') {
      i++;
      const v = expr();
      skip();
      if (peek() !== ')') return null;
      i++;
      return v;
    }
    return number();
  };
  const term = (): number | null => {
    let v = factor();
    for (;;) {
      if (v === null) return null;
      skip();
      const op = peek();
      if (op !== '*' && op !== '/') return v;
      i++;
      const r = factor();
      if (r === null) return null;
      if (op === '/' && r === 0) return null;
      v = op === '*' ? v * r : v / r;
    }
  };
  const expr = (): number | null => {
    let v = term();
    for (;;) {
      if (v === null) return null;
      skip();
      const op = peek();
      if (op !== '+' && op !== '-') return v;
      i++;
      const r = term();
      if (r === null) return null;
      v = op === '+' ? v + r : v - r;
    }
  };
  const v = expr();
  skip();
  if (v === null || i !== src.length || !Number.isFinite(v)) return null;
  return v;
}
