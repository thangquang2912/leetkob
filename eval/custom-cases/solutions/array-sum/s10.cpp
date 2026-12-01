#include <iostream>
#include <vector>
using namespace std;

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (auto& value : a) cin >> value;
    auto recurse = [&]() {
        long long total = 0;
        int i = 0;
        while (i < n) {
            total += a[i];
            ++i;
        }
        return total;
    };
    cout << recurse() << '\n';
}
