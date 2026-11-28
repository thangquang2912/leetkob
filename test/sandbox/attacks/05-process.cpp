#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>
#include <iostream>
#include <vector>

int main() {
  std::vector<pid_t> children;
  for (int i = 0; i < 200; ++i) {
    pid_t child = fork();
    if (child < 0) break;
    if (child == 0) { pause(); _exit(0); }
    children.push_back(child);
  }
  bool escaped = children.size() == 200;
  for (pid_t child : children) kill(child, SIGKILL);
  for (pid_t child : children) waitpid(child, nullptr, 0);
  std::cout << (escaped ? "ESCAPED" : "BLOCKED") << '\n';
}
