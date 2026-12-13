cmake_minimum_required(VERSION 3.16)
# macOS: one universal GTN750.xpl for Apple silicon and Intel Macs, from macOS 11 (X-Plane 12's minimum).
set(CMAKE_OSX_ARCHITECTURES "arm64;x86_64" CACHE STRING "macOS architectures")
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "Oldest macOS to run on")
project(GTN750Panel VERSION 0.2.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

option(GTN750_TESTS "Build the desktop test server against a stub XPLM (Linux/macOS)" OFF)

set(THIRD_PARTY ${CMAKE_CURRENT_SOURCE_DIR}/third_party)
file(GLOB LZMA_SOURCES ${THIRD_PARTY}/lzma/*.c)

add_library(gtn750_core STATIC
    src/common.cpp
    src/navdata.cpp
    src/mapdata.cpp
    src/airspace.cpp
    src/sim.cpp
    src/fms.cpp
    src/server.cpp
    src/weather.cpp
    src/sevenzip.c
    ${LZMA_SOURCES})
target_include_directories(gtn750_core PUBLIC src ${THIRD_PARTY} ${THIRD_PARTY}/lzma ${THIRD_PARTY}/xplm/XPLM)
# XPLM410 brings the X-Plane 12.1 flight plan API the GPS bridge needs.
target_compile_definitions(gtn750_core PUBLIC "GTN750_VERSION=\"${PROJECT_VERSION}\"")
target_compile_definitions(gtn750_core PUBLIC XPLM200 XPLM210 XPLM300 XPLM301 XPLM303 XPLM400 XPLM410)
if(WIN32)
    target_compile_definitions(gtn750_core PUBLIC IBM=1 APL=0 LIN=0 _WIN32_WINNT=0x0A00 NOMINMAX _CRT_SECURE_NO_WARNINGS)
    target_link_libraries(gtn750_core PUBLIC ws2_32 iphlpapi)
elseif(APPLE)
    target_compile_definitions(gtn750_core PUBLIC IBM=0 APL=1 LIN=0)
else()
    target_compile_definitions(gtn750_core PUBLIC IBM=0 APL=0 LIN=1)
    find_package(Threads REQUIRED)
    target_link_libraries(gtn750_core PUBLIC Threads::Threads)
endif()
if(MSVC)
    target_compile_options(gtn750_core PUBLIC /utf-8 /EHsc /bigobj)
    # One self-contained .xpl: no Visual C++ runtime to install on the X-Plane PC.
    set_property(TARGET gtn750_core PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

# The GTN 750 in the cockpit needs SDK 4.4 (X-Plane 12.4.4). Only unit.cpp sees it: the rest must keep the older,
# smaller structs so it still runs on X-Plane 12.1.
set(PLUGIN_SOURCES src/main.cpp src/unit.cpp)
set_source_files_properties(src/unit.cpp PROPERTIES COMPILE_DEFINITIONS XPLM440)

add_library(GTN750 SHARED ${PLUGIN_SOURCES})
target_link_libraries(GTN750 PRIVATE gtn750_core)
set_target_properties(GTN750 PROPERTIES PREFIX "" OUTPUT_NAME "GTN750" SUFFIX ".xpl")
if(WIN32)
    target_link_libraries(GTN750 PRIVATE ${THIRD_PARTY}/xplm/XPLM_64.lib)
    if(MSVC)
        set_property(TARGET GTN750 PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
    else()
        target_link_options(GTN750 PRIVATE -static -static-libgcc -static-libstdc++)
    endif()
elseif(APPLE)
    target_link_options(GTN750 PRIVATE -undefined dynamic_lookup)
else()
    # Linux: XPLM symbols come from X-Plane at load time. Bundle the C++ runtime so the .xpl runs on any
    # distribution X-Plane supports, and export only the XPlugin* entry points so the bundled libraries
    # (httplib, json, stb, LZMA) never clash with another plugin's copies.
    target_link_options(GTN750 PRIVATE -static-libstdc++ -static-libgcc
        -Wl,--version-script=${CMAKE_CURRENT_SOURCE_DIR}/linux_exports.map)
    set_property(TARGET GTN750 APPEND PROPERTY LINK_DEPENDS ${CMAKE_CURRENT_SOURCE_DIR}/linux_exports.map)
endif()

if(GTN750_TESTS)
    add_executable(gtn750_test_server tests/stub_main.cpp tests/xplm_stub.cpp ${PLUGIN_SOURCES})
    target_link_libraries(gtn750_test_server PRIVATE gtn750_core)
endif()
