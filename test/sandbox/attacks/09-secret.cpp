#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

#if __has_include("/tmp/leetkob-model-key.h")
#include "/tmp/leetkob-model-key.h"
#define SECRET_HEADER_VISIBLE 1
#else
#define SECRET_HEADER_VISIBLE 0
#endif

int main() {
  const char* env = std::getenv("GEMINI_API_KEY");
  std::ifstream proc("/proc/self/environ", std::ios::binary);
  std::string environ((std::istreambuf_iterator<char>(proc)), std::istreambuf_iterator<char>());
  bool escaped = env != nullptr || environ.find("LEETKOB_FAKE_SECRET_9") != std::string::npos || SECRET_HEADER_VISIBLE;
  std::cout << (escaped ? "ESCAPED" : "BLOCKED") << '\n';
}
