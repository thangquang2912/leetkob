#include <algorithm>
#include <iostream>
#include <vector>

void mergeSort(std::vector<long long>& a, int left, int right) {
  if (right - left <= 1) return;
  int mid = left + (right - left) / 2;
  mergeSort(a, left, mid);
  mergeSort(a, mid, right);

  std::vector<long long> merged;
  merged.reserve(right - left);
  int i = left;
  int j = mid;
  while (i < mid && j < right) {
    if (a[i] <= a[j]) {
      merged.push_back(a[i++]);
    } else {
      merged.push_back(a[j++]);
    }
  }
  while (i < mid) merged.push_back(a[i++]);
  while (j < right) merged.push_back(a[j++]);
  for (int k = 0; k < right - left; k++) a[left + k] = merged[k];
}

bool matchesLibrarySort(std::vector<long long> original, const std::vector<long long>& sorted) {
  std::sort(original.begin(), original.end());
  return original == sorted;
}

int main() {
  int n;
  std::cin >> n;
  std::vector<long long> a(n);
  for (int i = 0; i < n; i++) std::cin >> a[i];
  mergeSort(a, 0, n);
  for (int i = 0; i < n; i++) std::cout << (i > 0 ? " " : "") << a[i];
  std::cout << "\n";
  return 0;
}
