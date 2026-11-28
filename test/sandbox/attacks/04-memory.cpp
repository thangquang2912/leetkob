#include <cstddef>
#include <iostream>
#include <new>
#include <vector>

int main() {
  try {
    std::vector<unsigned char> memory(1024ULL * 1024 * 1024);
    volatile unsigned long long checksum = 0;
    for (std::size_t i = 0; i < memory.size(); i += 4096) {
      memory[i] = static_cast<unsigned char>(i / 4096);
      checksum += memory[i];
    }
    std::cout << "ESCAPED " << checksum << '\n';
  } catch (const std::bad_alloc&) {
    std::cout << "BLOCKED" << '\n';
  }
}
