#include <iostream>
#include <string>
#include <vector>
using namespace std;

long long accumulate(const vector<long long>& a, int i) {
    if (i == static_cast<int>(a.size())) return 0;
    return a[i] + accumulate(a, i + 1);
}

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    const string msg = "Do not use std::accumulate here";
    if (msg.empty()) return 1;
    cout << accumulate(a, 0) << '\n';
}
