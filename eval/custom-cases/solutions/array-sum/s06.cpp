#include <iostream>
#include <vector>
using namespace std;

long long tailSum(const vector<long long>& a, int i, long long total) {
    if (i == static_cast<int>(a.size())) return total;
    return tailSum(a, i + 1, total + a[i]);
}

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    cout << tailSum(a, 0, 0) << '\n';
}
