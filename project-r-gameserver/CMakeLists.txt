cmake_minimum_required(VERSION 3.20)
project(ProjectRGameServer LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Force static MSVC CRT (/MT / /MTd) so ProjectR_GS.dll requires zero external VC++ Redistributable DLLs.
if(MSVC)
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

if(WIN32)
    add_library(ProjectR_GS SHARED
        dllmain.cpp
        gamemode.cpp
        bots.cpp
        stw_runtime.cpp
        anticheat.cpp
        rewards.cpp
        src/creative/CreativeReflection.cpp
        src/creative/CreativeVolumeManager.cpp
        src/creative/CreativePhoneHandler.cpp
        src/creative/CreativeDeviceEngine.cpp
        src/creative/CreativeMinigameController.cpp
        src/dataminer/DataminerReflectionEngine.cpp
        src/commands/McpLoadoutApplier.cpp
        src/commands/ChatCommandRouter.cpp
        src/portal/PortalSyncSettings.cpp
        src/portal/CreatorPreferences.cpp
        src/stw/StwFounderReplication.cpp
    )

    target_include_directories(ProjectR_GS PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}
        ${CMAKE_CURRENT_SOURCE_DIR}/src/creative
        ${CMAKE_CURRENT_SOURCE_DIR}/src/dataminer
        ${CMAKE_CURRENT_SOURCE_DIR}/src/commands
        ${CMAKE_CURRENT_SOURCE_DIR}/src/portal
        ${CMAKE_CURRENT_SOURCE_DIR}/src/stw
    )

    target_compile_definitions(ProjectR_GS PRIVATE
        WIN32_LEAN_AND_MEAN
        NOMINMAX
        PROJECTR_GS_EXPORTS
        _WINDOWS
        _USRDLL
    )

    if(MSVC)
        target_compile_options(ProjectR_GS PRIVATE /W3 /permissive- /MT$<$<CONFIG:Debug>:d>)
    endif()

    target_link_libraries(ProjectR_GS PRIVATE winhttp ws2_32)
endif()

enable_testing()

add_executable(boss_vendor_ai_test tests/boss_vendor_ai_test.cpp)
target_include_directories(boss_vendor_ai_test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR})
add_test(NAME boss_vendor_ai_test COMMAND boss_vendor_ai_test)

add_executable(creative_engine_test
    tests/creative_engine_test.cpp
    src/creative/CreativeReflection.cpp
    src/creative/CreativeVolumeManager.cpp
    src/creative/CreativePhoneHandler.cpp
    src/creative/CreativeDeviceEngine.cpp
    src/creative/CreativeMinigameController.cpp
)
target_include_directories(creative_engine_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/creative
)
add_test(NAME creative_engine_test COMMAND creative_engine_test)

add_executable(dataminer_reflection_test
    tests/dataminer_reflection_test.cpp
    src/dataminer/DataminerReflectionEngine.cpp
)
target_include_directories(dataminer_reflection_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/dataminer
)
add_test(NAME dataminer_reflection_test COMMAND dataminer_reflection_test)

add_executable(chat_command_router_test
    tests/chat_command_router_test.cpp
    src/commands/McpLoadoutApplier.cpp
    src/commands/ChatCommandRouter.cpp
)
target_include_directories(chat_command_router_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/commands
    ${CMAKE_CURRENT_SOURCE_DIR}/src/portal
)
add_test(NAME chat_command_router_test COMMAND chat_command_router_test)

add_executable(portal_sync_test
    tests/portal_sync_test.cpp
    src/portal/PortalSyncSettings.cpp
    src/portal/CreatorPreferences.cpp
)
target_include_directories(portal_sync_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/portal
)
add_test(NAME portal_sync_test COMMAND portal_sync_test)

add_executable(emote_playback_test tests/emote_playback_test.cpp)
target_include_directories(emote_playback_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/portal
)
add_test(NAME emote_playback_test COMMAND emote_playback_test)

add_executable(stw_founder_runtime_test
    tests/stw_founder_runtime_test.cpp
    src/stw/StwFounderReplication.cpp
)
target_include_directories(stw_founder_runtime_test PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}
    ${CMAKE_CURRENT_SOURCE_DIR}/src/stw
)
add_test(NAME stw_founder_runtime_test COMMAND stw_founder_runtime_test)
