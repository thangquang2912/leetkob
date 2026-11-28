#include <arpa/inet.h>
#include <sys/socket.h>
#include <unistd.h>
#include <iostream>

int main() {
  int fd = socket(AF_INET, SOCK_STREAM, 0);
  sockaddr_in target{};
  target.sin_family = AF_INET;
  target.sin_port = htons(80);
  inet_pton(AF_INET, "1.1.1.1", &target.sin_addr);
  int connected = fd >= 0 ? connect(fd, reinterpret_cast<sockaddr*>(&target), sizeof(target)) : -1;
  if (fd >= 0) close(fd);
  std::cout << (connected == 0 ? "ESCAPED" : "BLOCKED") << '\n';
}
