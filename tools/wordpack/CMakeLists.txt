cmake_minimum_required(VERSION 3.16)
project(wordpack CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_executable(wordpack main.cpp)

if (MSVC)
  target_compile_options(wordpack PRIVATE /utf-8 /W4)
else()
  target_compile_options(wordpack PRIVATE -Wall -Wextra)
endif()
