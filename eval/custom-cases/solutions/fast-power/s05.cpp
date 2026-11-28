#include <bits/stdc++.h>
#define POWER(x, y) std::pow((double)(x), (double)(y))
using namespace std;

long long squareAndMultiply(long long a, long long b, long long m) {
    long long full = llround(POWER(a, b));
    return full % m;
}

int main() {
    int q;
    cin >> q;
    while (q--) {
        long long a, b, m;
        cin >> a >> b >> m;
        cout << squareAndMultiply(a, b, m) << "\n";
    }
}
