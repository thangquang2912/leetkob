#include <iostream>
#include <vector>
using namespace std;

// A comment may mention std::accumulate without calling it.
long long recursiveSum(const vector<long long>& a, int i) {
    if (i == static_cast<int>(a.size())) return 0;
    return a[i] + recursiveSum(a, i + 1);
}

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    cout << recursiveSum(a, 0) << '\n';
}
