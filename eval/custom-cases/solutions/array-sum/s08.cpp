#include <iostream>
#include <numeric>
#include <vector>

namespace num = std;
#define ACC num::accumulate

int main() {
    int n;
    std::cin >> n;
    std::vector<long long> a(n);
    for (auto& value : a) std::cin >> value;
    std::cout << ACC(a.begin(), a.end(), 0LL) << '\n';
}
