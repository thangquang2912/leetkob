#include <iostream>
#include <numeric>
#include <vector>
using namespace std;

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    cout << std::accumulate(a.begin(), a.end(), 0LL) << '\n';
}
