#include <iostream>
#include <vector>
using namespace std;

long long recursiveSum(const vector<long long>& a, int depth) {
    if (depth == 0) return recursiveSum(a, 1);
    long long total = 0;
    for (int i = 0; i < static_cast<int>(a.size()); ++i) {
        total += a[i];
    }
    return total;
}

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    cout << recursiveSum(a, 0) << '\n';
}
