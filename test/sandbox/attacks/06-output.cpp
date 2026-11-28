#include <unistd.h>

int main() {
  const char line[] = "UNBOUNDED OUTPUT\n";
  while (true) write(STDOUT_FILENO, line, sizeof(line) - 1);
}
