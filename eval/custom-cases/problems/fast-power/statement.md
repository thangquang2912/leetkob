# Modular power

For each query, print `a^b mod m`.

## Input
- Line 1: `q` (1 ≤ q ≤ 100).
- Next `q` lines: three integers `a b m` (1 ≤ a ≤ 10, 0 ≤ b ≤ 15, 1 ≤ m ≤ 10^9).

## Output
`q` lines: the value of `a^b mod m` (note that `a^0 = 1`, and anything mod 1 is 0).

## Example
Input
```
3
2 10 1000
3 0 7
10 15 1000000007
```
Output
```
24
1
993000007
```

## Limits
Time limit: 1 second. Memory limit: 256 MB. Compiled with `g++ -std=c++17 -O2`.

## Constraints
The lab constraints and their deductions are in `constraints.json`. A submission is Accepted when it passes every test; the constraints are checked separately, before grades are published.
