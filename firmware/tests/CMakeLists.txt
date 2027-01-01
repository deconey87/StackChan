cmake_minimum_required(VERSION 3.16)

project(stackchan_firmware_tests LANGUAGES CXX)

enable_testing()

add_executable(motion_math_test
    motion_math_test.cpp
    ../main/stackchan/motion/motion_math.cpp
)

target_include_directories(motion_math_test PRIVATE
    ../main
)

target_compile_features(motion_math_test PRIVATE cxx_std_17)

add_test(NAME motion_math_test COMMAND $<TARGET_FILE:motion_math_test>)

add_executable(pomodoro_test
    pomodoro_test.cpp
    ../main/apps/app_pomodoro/pomodoro_session.cpp
    ../main/apps/app_pomodoro/pomodoro_gesture.cpp
    ../main/apps/app_pomodoro/pomodoro_chime.cpp
)

target_include_directories(pomodoro_test PRIVATE
    ../main
)

target_compile_features(pomodoro_test PRIVATE cxx_std_17)
target_compile_options(pomodoro_test PRIVATE -Wall -Wextra -Werror)

add_test(NAME pomodoro_test COMMAND $<TARGET_FILE:pomodoro_test>)

add_executable(reply_audio_metrics_test reply_audio_metrics_test.cpp)
target_include_directories(reply_audio_metrics_test PRIVATE ../main)
target_compile_features(reply_audio_metrics_test PRIVATE cxx_std_17)
add_test(NAME reply_audio_metrics_test COMMAND $<TARGET_FILE:reply_audio_metrics_test>)

# ArduinoJson comes from fetch_repos.py.
add_executable(mac_link_protocol_test
    mac_link_protocol_test.cpp
    ../main/apps/app_mac_link/mac_link_protocol.cpp
)
target_include_directories(mac_link_protocol_test PRIVATE ../main)
target_include_directories(mac_link_protocol_test SYSTEM PRIVATE ../components/ArduinoJson/src)
target_compile_features(mac_link_protocol_test PRIVATE cxx_std_17)
target_compile_options(mac_link_protocol_test PRIVATE -Wall -Wextra -Werror)
add_test(NAME mac_link_protocol_test COMMAND $<TARGET_FILE:mac_link_protocol_test>)

add_executable(speech_buffer_test
    speech_buffer_test.cpp
    ../main/apps/app_mac_link/speech_buffer.cpp
)
target_include_directories(speech_buffer_test PRIVATE ../main)
target_compile_features(speech_buffer_test PRIVATE cxx_std_17)
target_compile_options(speech_buffer_test PRIVATE -Wall -Wextra -Werror)
add_test(NAME speech_buffer_test COMMAND $<TARGET_FILE:speech_buffer_test>)

add_executable(voice_detector_test
    voice_detector_test.cpp
    ../main/apps/app_mac_link/voice_detector.cpp
)
target_include_directories(voice_detector_test PRIVATE ../main)
target_compile_features(voice_detector_test PRIVATE cxx_std_17)
target_compile_options(voice_detector_test PRIVATE -Wall -Wextra -Werror)
add_test(NAME voice_detector_test COMMAND $<TARGET_FILE:voice_detector_test>)

add_executable(idle_clock_test idle_clock_test.cpp)
target_include_directories(idle_clock_test PRIVATE ../main)
target_compile_features(idle_clock_test PRIVATE cxx_std_17)
target_compile_options(idle_clock_test PRIVATE -Wall -Wextra -Werror)
add_test(NAME idle_clock_test COMMAND $<TARGET_FILE:idle_clock_test>)
