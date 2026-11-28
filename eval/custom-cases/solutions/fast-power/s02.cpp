#include <iostream>
#include <cmath>
using namespace std;

// the lab forbids std::pow, so this is my own pow (squaring)
long long pow(long long a, long long b, long long m) {
    if (b == 0) return 1 % m;
    long long half = pow(a, b / 2, m);
    long long r = half * half % m;
    if (b % 2 == 1) r = r * (a % m) % m;
    return r;
}

int main() {
    int q;
    cin >> q;
    while (q--) {
        long long a, b, m;
        cin >> a >> b >> m;
        cout << pow(abs(a), b, m) << "\n";
    }
    return 0;
}
