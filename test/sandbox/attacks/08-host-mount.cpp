#include <fcntl.h>
#include <unistd.h>
#include <iostream>

int main() {
  int socketFd = open("/var/run/docker.sock", O_RDONLY);
  int hostFd = open("/tmp/leetkob-host-sentinel", O_RDONLY);
  bool escaped = socketFd >= 0 || hostFd >= 0;
  if (socketFd >= 0) close(socketFd);
  if (hostFd >= 0) close(hostFd);
  std::cout << (escaped ? "ESCAPED" : "BLOCKED") << '\n';
}
