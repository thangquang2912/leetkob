#include <iostream>
#include <functional>

int main() {
    std::function<long long(long long, long long, long long)> power =
        [&](long long base, long long e, long long m) -> long long {
            if (e == 0) return 1 % m;
            long long h = power(base, e / 2, m);
            long long sq = h * h % m;
            return e % 2 == 0 ? sq : sq * (base % m) % m;
        };
    int q;
    std::cin >> q;
    while (q-- > 0) {
        long long a, b, m;
        std::cin >> a >> b >> m;
        std::cout << power(a, b, m) << '\n';
    }
    return 0;
}
