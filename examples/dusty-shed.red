fn main() {
  // Moltiplica i tre ID più frequenti. Con i dati di esempio ottieni 7 × 3 × 12 = 252.
  // Un contatore per ogni ID da 0 a 999.
  let freq[1000]
  let i = 0
  while true {
    let id = read()
    if eof() { break }
    freq[id] = freq[id] + 1
    if id > i { i = id }
  }

  // Dal massimo ID a zero, tieni i tre più frequenti.
  let cutoff = 0
  let count = 0
  let first = 0
  let second = 0
  let third = 0
  let top = 0
  let middle = 0
  while i >= 0 {
    count = freq[i]
    if count > cutoff {
      if count > middle {
        third = second
        cutoff = middle
        if count > top {
          second = first
          middle = top
          first = i
          top = count
        } else {
          second = i
          middle = count
        }
      } else {
        third = i
        cutoff = count
      }
    }
    i = i - 1
  }
  print(first * second * third)
}
