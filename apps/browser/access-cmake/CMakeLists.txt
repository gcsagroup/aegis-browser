cmake_minimum_required(VERSION 3.21)
project(aegis_access LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(overlay "${CMAKE_CURRENT_SOURCE_DIR}/../overlay")
set(component "${overlay}/components/aegis_access")
set(manifest "${component}/access_sources.json")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${manifest}")
file(READ "${manifest}" access_sources)

string(JSON core GET "${access_sources}" core)
string(JSON module_count LENGTH "${core}")
math(EXPR last_module "${module_count} - 1")
set(core_sources "")
foreach(index RANGE "${last_module}")
  string(JSON name MEMBER "${core}" "${index}")
  string(JSON count LENGTH "${core}" "${name}")
  math(EXPR last_source "${count} - 1")
  foreach(source_index RANGE "${last_source}")
    string(JSON path GET "${core}" "${name}" "${source_index}")
    list(APPEND core_sources "${component}/${path}")
  endforeach()
endforeach()

add_library(aegis_access_core STATIC ${core_sources} "${component}/access_test_node.cc")
if(MSVC)
  target_compile_options(aegis_access_core PRIVATE /W4)
else()
  target_compile_options(aegis_access_core PRIVATE -Wall -Wextra -Werror)
endif()
if(WIN32)
  target_compile_definitions(aegis_access_core PRIVATE NOMINMAX)
  target_link_libraries(aegis_access_core PRIVATE ws2_32)
endif()
target_include_directories(aegis_access_core PUBLIC "${overlay}")

include(CTest)
if(BUILD_TESTING)
  find_package(Python3 REQUIRED COMPONENTS Interpreter)
  if(ANDROID)
    # The legacy NDK toolchain sets CMAKE_SYSTEM_VERSION to 1 and uses
    # ANDROID_PLATFORM_LEVEL for the API in the compiler target.
    if(DEFINED ANDROID_PLATFORM_LEVEL)
      set(test_min_api "${ANDROID_PLATFORM_LEVEL}")
    else()
      set(test_min_api "${CMAKE_SYSTEM_VERSION}")
    endif()
  endif()

  set(vector_outputs "")
  foreach(name IN ITEMS route_planner_vectors policy_matcher_vectors)
    string(JSON script GET "${access_sources}" "${name}" script)
    string(JSON input GET "${access_sources}" "${name}" input)
    string(JSON output GET "${access_sources}" "${name}" output)
    set(output "${CMAKE_CURRENT_BINARY_DIR}/${output}")
    add_custom_command(
      OUTPUT "${output}"
      COMMAND Python3::Interpreter "${component}/${script}"
              "${component}/${input}" "${output}"
      DEPENDS "${component}/${script}" "${component}/${input}"
      VERBATIM
    )
    list(APPEND vector_outputs "${output}")
  endforeach()

  string(JSON test_main GET "${access_sources}" test_main)
  string(JSON test_support GET "${access_sources}" test_support source)
  string(JSON test_support_header GET "${access_sources}" test_support header)
  add_executable(aegis_access_native_test "${component}/${test_main}"
                 "${component}/${test_support}" "${component}/${test_support_header}"
                 ${vector_outputs})
  target_include_directories(aegis_access_native_test PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
  target_link_libraries(aegis_access_native_test PRIVATE aegis_access_core)
  if(ANDROID)
    add_test(NAME aegis_access_contract
             COMMAND Python3::Interpreter "${CMAKE_CURRENT_SOURCE_DIR}/run_android_test.py"
                     "$<TARGET_FILE:aegis_access_native_test>"
                     "${ANDROID_ABI}" "${test_min_api}")
  else()
    add_test(NAME aegis_access_contract COMMAND aegis_access_native_test)
  endif()
  set_tests_properties(aegis_access_contract PROPERTIES TIMEOUT 210)

  string(JSON standalone_tests GET "${access_sources}" standalone_tests)
  string(JSON standalone_count LENGTH "${standalone_tests}")
  if(standalone_count GREATER 0)
    math(EXPR last_standalone "${standalone_count} - 1")
    foreach(test_index RANGE "${last_standalone}")
      string(JSON test_name GET "${standalone_tests}" "${test_index}" name)
      string(JSON test_source GET "${standalone_tests}" "${test_index}" source)
      add_executable("${test_name}" "${component}/${test_source}")
      target_link_libraries("${test_name}" PRIVATE aegis_access_core)
      if(MSVC)
        target_compile_options("${test_name}" PRIVATE /UNDEBUG /W4)
      else()
        target_compile_options("${test_name}" PRIVATE -UNDEBUG -Wall -Wextra -Werror)
      endif()
      if(ANDROID)
        add_test(NAME "${test_name}"
                 COMMAND Python3::Interpreter "${CMAKE_CURRENT_SOURCE_DIR}/run_android_test.py"
                         "$<TARGET_FILE:${test_name}>"
                         "${ANDROID_ABI}" "${test_min_api}")
      else()
        add_test(NAME "${test_name}" COMMAND "${test_name}")
      endif()
      set_tests_properties("${test_name}" PROPERTIES TIMEOUT 210)
    endforeach()
  endif()

  if(NOT ANDROID)
    set(share_link_fixtures "${CMAKE_CURRENT_SOURCE_DIR}/../../../fixtures/access/share-links")
    file(GLOB share_link_inputs CONFIGURE_DEPENDS "${share_link_fixtures}/*.json")
    set(share_link_generator "${CMAKE_CURRENT_SOURCE_DIR}/generate_share_link_vectors.py")
    set(share_link_vectors "${CMAKE_CURRENT_BINARY_DIR}/share_link_vectors.inc")
    add_custom_command(
      OUTPUT "${share_link_vectors}"
      COMMAND Python3::Interpreter "${share_link_generator}"
              "${share_link_fixtures}" "${share_link_vectors}"
      DEPENDS "${share_link_generator}" ${share_link_inputs}
      VERBATIM
    )
    add_executable(aegis_access_share_link_test
                   "${component}/access_test_node_test.cc" "${share_link_vectors}")
    target_include_directories(aegis_access_share_link_test PRIVATE "${CMAKE_CURRENT_BINARY_DIR}")
    target_link_libraries(aegis_access_share_link_test PRIVATE aegis_access_core)
    # The parser suite uses assert for boundary and rejection checks.
    if(MSVC)
      target_compile_options(aegis_access_share_link_test PRIVATE /UNDEBUG)
    else()
      target_compile_options(aegis_access_share_link_test PRIVATE -UNDEBUG)
    endif()
    add_test(NAME aegis_access_share_links COMMAND aegis_access_share_link_test)
  endif()
endif()
