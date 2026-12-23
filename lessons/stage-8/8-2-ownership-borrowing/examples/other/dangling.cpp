#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> versions = {"travel/expense-policy/v1"};
    const std::string& first = versions[0];
    versions.push_back("travel/expense-policy/v2");
    std::cout << first << std::endl;
}
