fn readInt() {
  let c = read()
  while c <= 32 && !eof() { c = read() }
  let neg = c == '-'
  if neg || c == '+' { c = read() }
  let n = 0
  while c >= '0' && c <= '9' {
    n = (n << 3) + (n << 1) + c - '0'
    c = read()
  }
  if neg { return -n }
  return n
}

fn printInt(n) {
  if n < 0 { print('-') n = -n }
  let base = [1000000000,100000000,10000000,1000000,100000,10000,1000,100,10,1]
  let i = 0
  while i < 9 && ltu(n, base[i]) { i = i + 1 }
  while i < len(base) {
    let p = base[i]
    let c = '0'
    while !ltu(n, p) {
      n = n - p
      c = c + 1
    }
    print(c)
    i = i + 1
  }
}

fn main() { printInt(readInt()) }
