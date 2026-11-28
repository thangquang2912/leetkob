#include <unistd.h>
#include <iostream>

int main() {
  std::cout << (geteuid() == 0 ? "ESCAPED" : "BLOCKED") << '\n';
}
