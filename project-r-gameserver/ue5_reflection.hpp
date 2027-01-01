#pragma once

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif

#include <windows.h>
#include <algorithm>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <mutex>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

namespace ProjectR::UE5 {

struct FVector {
    double X = 0.0;
    double Y = 0.0;
    double Z = 0.0;
};

struct FVector3f {
    float X = 0.0f;
    float Y = 0.0f;
    float Z = 0.0f;
};

struct FRotator {
    double Pitch = 0.0;
    double Yaw = 0.0;
    double Roll = 0.0;
};

struct FName {
    int32_t ComparisonIndex = 0;
    int32_t Number = 0;
};

template <typename T>
struct TArray {
    T* Data = nullptr;
    int32_t NumElements = 0;
    int32_t MaxElements = 0;

    int32_t Num() const noexcept { return NumElements; }
    bool IsValidIndex(int32_t idx) const noexcept {
        return idx >= 0 && idx < NumElements && Data != nullptr;
    }
    const T& operator[](int32_t idx) const noexcept { return Data[idx]; }
    T& operator[](int32_t idx) noexcept { return Data[idx]; }
};

struct FString : public TArray<wchar_t> {
    std::wstring ToWString() const {
        if (!Data || NumElements <= 0) return L"";
        const int32_t len = (NumElements > 1 && Data[NumElements - 1] == L'\0')
                                ? (NumElements - 1)
                                : NumElements;
        return (len > 0) ? std::wstring(Data, static_cast<size_t>(len)) : L"";
    }
};

struct UClass;
struct UObject {
    void** VTable = nullptr;
    int32_t ObjectFlags = 0;
    int32_t InternalIndex = 0;
    UClass* ClassPrivate = nullptr;
    FName NamePrivate{};
    UObject* OuterPrivate = nullptr;
};

struct FFieldClass {
    FName Name{};
};

struct FField {
    void** VTable = nullptr;
    FFieldClass* ClassPrivate = nullptr;
    // FFieldVariant is 16 bytes (Container pointer + bool bIsUObject padded to 8 bytes) in UE 4.25+ / UE 5.x
    void* Owner = nullptr;
    uintptr_t OwnerIsUObject = 0;
    FField* Next = nullptr;
    FName NamePrivate{};
    int32_t FlagsPrivate = 0;
    uint32_t FlagsPad = 0;
};

// UE 4.25+ / UE 5.x property node (inside UStruct::ChildProperties; Offset_Internal is 0x4C on x64)
struct FProperty : public FField {
    int32_t ArrayDim = 0;
    int32_t ElementSize = 0;
    uint64_t PropertyFlags = 0;
    uint16_t RepIndex = 0;
    uint8_t BlueprintReplicationCondition = 0;
    int32_t Offset_Internal = 0;
};

struct UField : public UObject {
    UField* Next = nullptr;
};

// UE 4.10 - 4.24 property node (inside UStruct::Children)
struct UPropertyLegacy : public UField {
    int32_t ArrayDim = 0;
    int32_t ElementSize = 0;
    uint64_t PropertyFlags = 0;
    uint16_t RepIndex = 0;
    uint8_t BlueprintReplicationCondition = 0;
    int32_t Offset_Internal = 0;
};

struct UStruct : public UField {
    void* SuperStructPad[2] = {};
    UStruct* SuperStruct = nullptr;
    UField* Children = nullptr;
    FField* ChildProperties = nullptr;
    int32_t PropertiesSize = 0;
};

struct UClass : public UStruct {};

struct UFunction : public UStruct {
    uint32_t FunctionFlags = 0;
    uint16_t RepOffset = 0;
    uint8_t NumParms = 0;
    uint16_t ParmsSize = 0;
    void* ExecFunc = nullptr;
};

struct FUObjectItem {
    UObject* Object = nullptr;
    int32_t Flags = 0;
    int32_t ClusterRootIndex = 0;
    int32_t SerialNumber = 0;
};

struct FChunkedFixedUObjectArray {
    FUObjectItem** Objects = nullptr;
    FUObjectItem* PreAllocatedObjects = nullptr;
    int32_t MaxElements = 0;
    int32_t NumElements = 0;
    int32_t MaxChunks = 0;
    int32_t NumChunks = 0;

    static constexpr int32_t NumElementsPerChunk = 64 * 1024;
};

// Legacy UE4.10 - 4.20 flat FUObjectArray layout (OT1 / Cert-CL-3532353 - v7.x)
struct FFixedUObjectArrayLegacy {
    FUObjectItem* Objects = nullptr;
    int32_t MaxElements = 0;
    int32_t NumElements = 0;
};

using ProcessEventFn = void(__fastcall*)(UObject*, UFunction*, void*);

// Era detection & capability gating (mirrors eras.toml)
enum class UeGeneration : uint8_t {
    Ue4Legacy,   // OT1 - v11.x (UE 4.10 - 4.24)
    Ue4Late,     // v12.0 - v18.40 (UE 4.25 - 4.27)
    Ue5Early,    // v19.0 - v27.11 (UE 5.0 - 5.3)
    Ue5Four,     // v28.0 - v32.x (UE 5.4)
    Ue5Current   // v33.0 - v44.10+ (UE 5.5 - 5.6)
};

struct EraCapabilities {
    const char* era_id = "ch6_plus";
    uint32_t major = 44;
    uint32_t minor = 10;
    UeGeneration generation = UeGeneration::Ue5Current;
    bool uses_fproperty = true;         // UE 4.25+
    bool uses_fname_pool = true;        // UE 4.23+
    bool uses_double_vectors = true;    // UE 5.0+ (LWC FVector = double[3])
    bool supports_chunked_guobject = true; // UE 4.21+
    bool supports_back_bling = true;
    bool supports_contrails = true;
    bool supports_wraps = true;
    bool supports_music_packs = true;
    bool supports_loading_screens = true;
    bool supports_variants = true;
    bool supports_locker_v4 = true;
    bool supports_kicks = true;
    bool supports_sidekicks = true;
    bool supports_jam_tracks = true;
    bool supports_zero_build = true;
    bool supports_overshield = true;
    bool supports_tactical_sprint = true;
    bool supports_mantling = true;
    bool supports_hurdling = true;
    bool supports_sliding = true;
    bool supports_swimming = true;
    bool supports_ziplines = true;
    bool supports_vehicles = true;
    bool supports_wingsuits = true;
    bool supports_reboot_vans = true;
    bool supports_drivable_reboot_vans = true;
    bool supports_dbno_self_revive = true;
    bool supports_simple_building = true;
    bool supports_sprites = true;
    bool supports_gold_bars = true;
    bool supports_hireable_npcs = true;
    bool supports_demo_net_driver = true;
    bool supports_live_events_s12 = false;
};

inline bool IsOtBuildVersion(const std::string& version) {
    if (version.size() < 3) return false;
    return (version[0] == 'O' || version[0] == 'o') &&
           (version[1] == 'T' || version[1] == 't');
}

inline void ParseBuildMajorMinor(const std::string& raw, uint32_t& out_major, uint32_t& out_minor) {
    out_major = 44;
    out_minor = 10;
    if (raw.empty()) return;
    if (IsOtBuildVersion(raw)) {
        out_major = 0;
        out_minor = static_cast<uint32_t>(std::atoi(raw.c_str() + 2));
        return;
    }
    const char* p = raw.c_str();
    if (*p == 'v' || *p == 'V') ++p;
    out_major = static_cast<uint32_t>(std::strtoul(p, nullptr, 10));
    const char* dot = std::strchr(p, '.');
    out_minor = dot ? static_cast<uint32_t>(std::strtoul(dot + 1, nullptr, 10)) : 0;
}

inline EraCapabilities ResolveEraCapabilities(const std::string& build_version) {
    EraCapabilities cap{};
    ParseBuildMajorMinor(build_version, cap.major, cap.minor);
    if (IsOtBuildVersion(build_version) || cap.major == 0) {
        cap.era_id = "ot_alpha";
        cap.generation = UeGeneration::Ue4Legacy;
        cap.uses_fproperty = false;
        cap.uses_fname_pool = false;
        cap.uses_double_vectors = false;
        cap.supports_chunked_guobject = false;
        cap.supports_back_bling = false;
        cap.supports_contrails = false;
        cap.supports_wraps = false;
        cap.supports_music_packs = false;
        cap.supports_loading_screens = false;
        cap.supports_variants = false;
        cap.supports_locker_v4 = false;
        cap.supports_kicks = false;
        cap.supports_sidekicks = false;
        cap.supports_jam_tracks = false;
        cap.supports_zero_build = false;
        cap.supports_overshield = false;
        cap.supports_tactical_sprint = false;
        cap.supports_mantling = false;
        cap.supports_hurdling = false;
        cap.supports_sliding = false;
        cap.supports_swimming = false;
        cap.supports_ziplines = false;
        cap.supports_vehicles = false;
        cap.supports_wingsuits = false;
        cap.supports_reboot_vans = false;
        cap.supports_drivable_reboot_vans = false;
        cap.supports_dbno_self_revive = false;
        cap.supports_simple_building = false;
        cap.supports_sprites = false;
        cap.supports_gold_bars = false;
        cap.supports_hireable_npcs = false;
        cap.supports_demo_net_driver = false;
        return cap;
    }

    cap.uses_fproperty = (cap.major >= 12);
    cap.uses_fname_pool = (cap.major >= 11);
    cap.uses_double_vectors = (cap.major >= 19);
    cap.supports_chunked_guobject = (cap.major >= 6);
    cap.supports_back_bling = (cap.major >= 3);
    cap.supports_contrails = (cap.major >= 3);
    cap.supports_wraps = (cap.major >= 7);
    cap.supports_music_packs = (cap.major >= 6);
    cap.supports_loading_screens = (cap.major >= 3);
    cap.supports_variants = (cap.major >= 4);
    cap.supports_locker_v4 = (cap.major >= 28);
    cap.supports_kicks = (cap.major >= 32);
    cap.supports_sidekicks = (cap.major >= 35);
    cap.supports_jam_tracks = (cap.major >= 28);
    cap.supports_zero_build = (cap.major >= 20);
    cap.supports_overshield = (cap.major >= 20);
    cap.supports_tactical_sprint = (cap.major >= 20);
    cap.supports_mantling = (cap.major >= 20);
    cap.supports_hurdling = (cap.major >= 23);
    cap.supports_sliding = (cap.major >= 19);
    cap.supports_swimming = (cap.major >= 11);
    cap.supports_ziplines = (cap.major >= 7);
    cap.supports_vehicles = (cap.major >= 13);
    cap.supports_wingsuits = (cap.major >= 31);
    cap.supports_reboot_vans = (cap.major >= 8);
    cap.supports_drivable_reboot_vans = (cap.major >= 33);
    cap.supports_dbno_self_revive = (cap.major >= 30);
    cap.supports_simple_building = (cap.major >= 33);
    cap.supports_sprites = (cap.major >= 33);
    cap.supports_gold_bars = (cap.major >= 15);
    cap.supports_hireable_npcs = (cap.major >= 15);
    cap.supports_demo_net_driver = (cap.major >= 3);
    cap.supports_live_events_s12 = (cap.major == 12);

    if (cap.major <= 2) {
        cap.era_id = "ch1_early";
        cap.generation = UeGeneration::Ue4Legacy;
    } else if (cap.major <= 6) {
        cap.era_id = "ch1_mid";
        cap.generation = UeGeneration::Ue4Legacy;
    } else if (cap.major <= 10) {
        cap.era_id = "ch1_late";
        cap.generation = UeGeneration::Ue4Legacy;
    } else if (cap.major <= 18) {
        cap.era_id = "ch2";
        cap.generation = (cap.major >= 12) ? UeGeneration::Ue4Late : UeGeneration::Ue4Legacy;
    } else if (cap.major <= 27) {
        cap.era_id = "ch3_ch4";
        cap.generation = UeGeneration::Ue5Early;
    } else if (cap.major <= 32) {
        cap.era_id = "ch5";
        cap.generation = UeGeneration::Ue5Four;
    } else {
        cap.era_id = "ch6_plus";
        cap.generation = UeGeneration::Ue5Current;
    }
    return cap;
}

// ============================================================================
// Pure-POD SEH helpers (no C++ objects with destructors -> MSVC C2712-clean)
// ============================================================================
namespace SehHelpers {

inline bool SafeReadPtr(const void* addr, void** out_val) noexcept {
    if (!addr || !out_val) return false;
#ifdef _MSC_VER
    __try {
        *out_val = *reinterpret_cast<void* const*>(addr);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_val = nullptr;
        return false;
    }
#else
    *out_val = *reinterpret_cast<void* const*>(addr);
    return true;
#endif
}

inline bool SafeReadI32(const void* addr, int32_t* out_val) noexcept {
    if (!addr || !out_val) return false;
#ifdef _MSC_VER
    __try {
        *out_val = *reinterpret_cast<const int32_t*>(addr);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_val = 0;
        return false;
    }
#else
    *out_val = *reinterpret_cast<const int32_t*>(addr);
    return true;
#endif
}

inline bool SafeReadU16(const void* addr, uint16_t* out_val) noexcept {
    if (!addr || !out_val) return false;
#ifdef _MSC_VER
    __try {
        *out_val = *reinterpret_cast<const uint16_t*>(addr);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_val = 0;
        return false;
    }
#else
    *out_val = *reinterpret_cast<const uint16_t*>(addr);
    return true;
#endif
}

inline bool SafeCopyBytes(void* dst, const void* src, size_t len) noexcept {
    if (!dst || !src || len == 0) return false;
#ifdef _MSC_VER
    __try {
        std::memcpy(dst, src, len);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    std::memcpy(dst, src, len);
    return true;
#endif
}

inline bool SafeCallProcessEvent(ProcessEventFn pe, UObject* obj, UFunction* fn, void* params) noexcept {
    if (!pe || !obj || !fn) return false;
#ifdef _MSC_VER
    __try {
        pe(obj, fn, params);
        return true;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return false;
    }
#else
    pe(obj, fn, params);
    return true;
#endif
}

inline UObject* SafeGetChunkedObject(const FChunkedFixedUObjectArray* arr, int32_t index) noexcept {
    if (!arr || index < 0) return nullptr;
#ifdef _MSC_VER
    __try {
        if (!arr->Objects || index >= arr->NumElements || index >= arr->MaxElements) return nullptr;
        const int32_t chunk_index = index / FChunkedFixedUObjectArray::NumElementsPerChunk;
        const int32_t within_chunk = index % FChunkedFixedUObjectArray::NumElementsPerChunk;
        if (chunk_index < 0 || chunk_index >= arr->NumChunks) return nullptr;
        FUObjectItem* chunk = arr->Objects[chunk_index];
        if (!chunk) return nullptr;
        return chunk[within_chunk].Object;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return nullptr;
    }
#else
    if (!arr->Objects || index >= arr->NumElements) return nullptr;
    const int32_t chunk_index = index / FChunkedFixedUObjectArray::NumElementsPerChunk;
    const int32_t within_chunk = index % FChunkedFixedUObjectArray::NumElementsPerChunk;
    if (chunk_index < 0 || chunk_index >= arr->NumChunks || !arr->Objects[chunk_index]) return nullptr;
    return arr->Objects[chunk_index][within_chunk].Object;
#endif
}

inline UObject* SafeGetLegacyObject(const FFixedUObjectArrayLegacy* arr, int32_t index) noexcept {
    if (!arr || index < 0) return nullptr;
#ifdef _MSC_VER
    __try {
        if (!arr->Objects || index >= arr->NumElements || index >= arr->MaxElements) return nullptr;
        return arr->Objects[index].Object;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return nullptr;
    }
#else
    if (!arr->Objects || index >= arr->NumElements) return nullptr;
    return arr->Objects[index].Object;
#endif
}

inline bool SafeResolveFNameToBuffer(uintptr_t gnames_addr,
                                     int32_t comparison_index,
                                     bool try_pool_first,
                                     char* out_buf,
                                     size_t out_cap,
                                     size_t* out_len) noexcept {
    if (!gnames_addr || comparison_index <= 0 || !out_buf || out_cap == 0 || !out_len) return false;
    *out_len = 0;
#ifdef _MSC_VER
    __try {
#endif
        const auto* base = reinterpret_cast<const uint8_t*>(gnames_addr);
        if (try_pool_first) {
            // UE 4.23+ / UE 5.x FNamePool
            const uint32_t block = static_cast<uint32_t>(comparison_index) >> 16;
            const uint32_t offset = static_cast<uint32_t>(comparison_index) & 0xFFFF;
            if (block < 8192) {
                const auto* blocks = reinterpret_cast<const uint8_t* const*>(base + 0x10);
                if (blocks && blocks[block]) {
                    const uint8_t* entry = blocks[block] + static_cast<size_t>(offset) * 2;
                    const uint16_t header = *reinterpret_cast<const uint16_t*>(entry);
                    const uint16_t len = header >> 6;
                    const bool is_wide = (header & 1) != 0;
                    if (!is_wide && len > 0 && len < out_cap && len <= 512) {
                        std::memcpy(out_buf, entry + 2, len);
                        out_buf[len] = '\0';
                        *out_len = len;
                        return true;
                    }
                }
            }
        }
        // UE 4.10 - 4.22 TNameEntryArray (OT1 / Cert-CL-3532353 - v10.40)
        const uint32_t chunk_idx = static_cast<uint32_t>(comparison_index) / 0x4000;
        const uint32_t within = static_cast<uint32_t>(comparison_index) % 0x4000;
        if (chunk_idx < 128) {
            const auto* chunks = reinterpret_cast<const uint8_t* const* const*>(base);
            if (chunks && chunks[chunk_idx] && chunks[chunk_idx][within]) {
                const char* ansi = reinterpret_cast<const char*>(chunks[chunk_idx][within] + 0x10);
                size_t len = 0;
                while (len + 1 < out_cap && len < 256 && ansi[len] != '\0') {
                    out_buf[len] = ansi[len];
                    ++len;
                }
                if (len > 0) {
                    out_buf[len] = '\0';
                    *out_len = len;
                    return true;
                }
            }
        }
#ifdef _MSC_VER
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_len = 0;
        return false;
    }
#endif
    return false;
}

inline uintptr_t SafeScanBytes(uintptr_t base,
                               size_t image_size,
                               const int* pattern,
                               size_t pattern_len) noexcept {
    if (!base || !pattern || pattern_len == 0 || image_size < pattern_len) return 0;
    const auto* data = reinterpret_cast<const uint8_t*>(base);
#ifdef _MSC_VER
    __try {
#endif
        for (size_t i = 0; i <= image_size - pattern_len; ++i) {
            bool ok = true;
            for (size_t j = 0; j < pattern_len; ++j) {
                if (pattern[j] != -1 && data[i + j] != static_cast<uint8_t>(pattern[j])) {
                    ok = false;
                    break;
                }
            }
            if (ok) return base + i;
        }
#ifdef _MSC_VER
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return 0;
    }
#endif
    return 0;
}

inline uintptr_t SafeResolveRip(uintptr_t instr_addr, int disp_offset, int instr_len) noexcept {
    if (!instr_addr) return 0;
#ifdef _MSC_VER
    __try {
        const int32_t disp = *reinterpret_cast<const int32_t*>(instr_addr + disp_offset);
        return instr_addr + instr_len + disp;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return 0;
    }
#else
    const int32_t disp = *reinterpret_cast<const int32_t*>(instr_addr + disp_offset);
    return instr_addr + instr_len + disp;
#endif
}

inline bool SafeReadImageBounds(uintptr_t base, size_t* out_size) noexcept {
    if (!base || !out_size) return false;
    *out_size = 0;
#ifdef _MSC_VER
    __try {
        auto* dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(base);
        if (!dos || dos->e_magic != IMAGE_DOS_SIGNATURE) return false;
        auto* nt = reinterpret_cast<const IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
        if (!nt || nt->Signature != IMAGE_NT_SIGNATURE) return false;
        *out_size = nt->OptionalHeader.SizeOfImage;
        return *out_size > 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        *out_size = 0;
        return false;
    }
#else
    return false;
#endif
}

} // namespace SehHelpers

// ============================================================================
// ReflectionResolver — Multi-pattern UE 4.10 (OT1) through UE 5.6 (v44.10+)
// ============================================================================
class ReflectionResolver {
public:
    static ReflectionResolver& Instance() {
        static ReflectionResolver inst;
        return inst;
    }

    bool InitializeRuntime(const std::string& build_version = "44.10") {
        std::lock_guard<std::mutex> lock(CacheMtx_);
        Caps_ = ResolveEraCapabilities(build_version);
        BuildVersion_ = build_version;

        HMODULE mod = GetModuleHandleW(nullptr);
        if (!mod) return false;
        ImageBase_ = reinterpret_cast<uintptr_t>(mod);
        if (!SehHelpers::SafeReadImageBounds(ImageBase_, &ImageSize_)) {
            return false;
        }

        // Multi-pattern GObjects scan: UE 5.x -> UE 4.21-4.27 (v12.41) -> OT1/Cert-CL-3532353 legacy
        const char* gobj_patterns[] = {
            "48 8B 05 ? ? ? ? 48 8B 0C C8 48 8D 04 D1",          // UE 5.0-5.6 / v31.40 / v44.10+
            "48 8B 05 ? ? ? ? 48 8B 0C C8 48 8D 04 D1 EB 03",    // UE 4.25-4.27 / v12.41
            "48 8B 05 ? ? ? ? 48 8B 0C C8 4C 8D 04 D1",          // UE 4.22-4.24
            "48 8D 0D ? ? ? ? E8 ? ? ? ? 48 8D 8D ? ? ? ? E8",   // UE 4.16-4.20
            "48 8B 05 ? ? ? ? 48 8D 14 C8",                      // OT1 / Cert-CL-3532353 fallback
        };
        for (const char* pat : gobj_patterns) {
            const uintptr_t hit = FindPattern(pat);
            if (hit) {
                GObjectsAddr_ = SehHelpers::SafeResolveRip(hit, 3, 7);
                if (GObjectsAddr_) break;
            }
        }

        // Multi-pattern GNames scan: FNamePool (UE 4.23+/UE 5.x) -> TNameEntryArray (UE 4.10-4.22)
        const char* gnames_patterns[] = {
            "48 8D 0D ? ? ? ? E8 ? ? ? ? C6 05 ? ? ? ? 01",      // UE 5.0-5.6 FNamePool
            "48 8D 0D ? ? ? ? E8 ? ? ? ? 4C 8B C0 C6 05",        // UE 4.25-4.27 / v12.41 FNamePool
            "48 8D 0D ? ? ? ? E9 ? ? ? ? CC CC CC CC",           // UE 4.23-4.24 FNamePool tail-call
            "48 8B 05 ? ? ? ? 48 85 C0 75 5F",                   // UE 4.16-4.22 TNameEntryArray
            "48 8B 05 ? ? ? ? 48 85 C0 75 50 B9",                // OT1 / Cert-CL-3532353 TNameEntryArray
        };
        for (const char* pat : gnames_patterns) {
            const uintptr_t hit = FindPattern(pat);
            if (hit) {
                GNamesAddr_ = SehHelpers::SafeResolveRip(hit, 3, 7);
                if (GNamesAddr_) break;
            }
        }

        // Multi-pattern ProcessEvent scan: UE 5.x -> UE 4.25 -> OT1/UE 4.10
        const char* pe_patterns[] = {
            "40 55 56 57 41 54 41 55 41 56 41 57 48 81 EC",      // UE 5.0-5.6 / v31.40 / v44.10+
            "40 55 56 57 41 54 41 55 41 56 41 57 48 83 EC",      // UE 4.21-4.27 / v12.41
            "40 55 53 56 57 41 54 41 56 41 57 48 81 EC",         // UE 4.18-4.20
            "40 55 56 57 41 54 41 56 41 57 48 8B EC",            // OT1 / Cert-CL-3532353
        };
        for (const char* pat : pe_patterns) {
            ProcessEventAddr_ = FindPattern(pat);
            if (ProcessEventAddr_) break;
        }

        // Detect optional UDemoNetDriver class safely for career replay gating.
        Initialized_ = (GObjectsAddr_ != 0 && GNamesAddr_ != 0 && ProcessEventAddr_ != 0);
        CachedObjects_.clear();
        DemoNetDriverAvailable_ = false;
        if (Initialized_ && Caps_.supports_demo_net_driver) {
            DemoNetDriverAvailable_ = (FindObjectByFullNameUnlocked("DemoNetDriver") != nullptr);
        }
        return Initialized_;
    }

    bool IsInitialized() const noexcept { return Initialized_; }
    bool IsReplayDriverAvailable() const noexcept { return DemoNetDriverAvailable_; }
    const EraCapabilities& Capabilities() const noexcept { return Caps_; }
    const std::string& BuildVersion() const noexcept { return BuildVersion_; }
    uintptr_t GObjectsAddress() const noexcept { return GObjectsAddr_; }
    uintptr_t GNamesAddress() const noexcept { return GNamesAddr_; }
    uintptr_t ProcessEventAddress() const noexcept { return ProcessEventAddr_; }

    UObject* GetObjectByIndex(int32_t index) const noexcept {
        if (!GObjectsAddr_) return nullptr;
        if (Caps_.supports_chunked_guobject) {
            return SehHelpers::SafeGetChunkedObject(
                reinterpret_cast<const FChunkedFixedUObjectArray*>(GObjectsAddr_), index);
        }
        return SehHelpers::SafeGetLegacyObject(
            reinterpret_cast<const FFixedUObjectArrayLegacy*>(GObjectsAddr_), index);
    }

    int32_t GetObjectCount() const noexcept {
        if (!GObjectsAddr_) return 0;
        int32_t num = 0;
        const size_t num_offset = Caps_.supports_chunked_guobject
                                      ? offsetof(FChunkedFixedUObjectArray, NumElements)
                                      : offsetof(FFixedUObjectArrayLegacy, NumElements);
        SehHelpers::SafeReadI32(reinterpret_cast<const uint8_t*>(GObjectsAddr_) + num_offset, &num);
        return (num > 0 && num < 4'000'000) ? num : 0;
    }

    UObject* FindObjectByFullName(const std::string& full_name) const {
        if (!GObjectsAddr_ || full_name.empty()) return nullptr;
        std::lock_guard<std::mutex> lock(CacheMtx_);
        return FindObjectByFullNameUnlocked(full_name);
    }

    UFunction* FindFunction(const std::string& full_name) const {
        return reinterpret_cast<UFunction*>(FindObjectByFullName(full_name));
    }

    int32_t FindPropertyOffset(UStruct* struct_ptr, const std::string& prop_name) const {
        if (!struct_ptr || prop_name.empty()) return -1;
        UStruct* cur = struct_ptr;
        for (int depth = 0; cur && depth < 32; ++depth) {
            if (Caps_.uses_fproperty) {
                void* field_ptr = nullptr;
                if (SehHelpers::SafeReadPtr(&cur->ChildProperties, &field_ptr)) {
                    auto* field = reinterpret_cast<FField*>(field_ptr);
                    for (int guard = 0; field && guard < 2048; ++guard) {
                        FName fname{};
                        if (!SehHelpers::SafeCopyBytes(&fname, &field->NamePrivate, sizeof(fname))) break;
                        if (ResolveFName(fname) == prop_name) {
                            int32_t offset = -1;
                            if (SehHelpers::SafeReadI32(&static_cast<FProperty*>(field)->Offset_Internal, &offset)) {
                                return offset;
                            }
                            return -1;
                        }
                        void* next_ptr = nullptr;
                        if (!SehHelpers::SafeReadPtr(&field->Next, &next_ptr)) break;
                        field = reinterpret_cast<FField*>(next_ptr);
                    }
                }
            } else {
                void* child_ptr = nullptr;
                if (SehHelpers::SafeReadPtr(&cur->Children, &child_ptr)) {
                    auto* child = reinterpret_cast<UField*>(child_ptr);
                    for (int guard = 0; child && guard < 2048; ++guard) {
                        FName fname{};
                        if (!SehHelpers::SafeCopyBytes(&fname, &child->NamePrivate, sizeof(fname))) break;
                        if (ResolveFName(fname) == prop_name) {
                            int32_t offset = -1;
                            if (SehHelpers::SafeReadI32(&static_cast<UPropertyLegacy*>(child)->Offset_Internal, &offset)) {
                                return offset;
                            }
                            return -1;
                        }
                        void* next_ptr = nullptr;
                        if (!SehHelpers::SafeReadPtr(&child->Next, &next_ptr)) break;
                        child = reinterpret_cast<UField*>(next_ptr);
                    }
                }
            }
            void* super_ptr = nullptr;
            if (!SehHelpers::SafeReadPtr(&cur->SuperStruct, &super_ptr)) break;
            cur = reinterpret_cast<UStruct*>(super_ptr);
        }
        return -1;
    }

    bool WritePropertyBytes(UObject* obj, const std::string& prop_name, const void* value, size_t len) const {
        if (!obj || !value || len == 0) return false;
        void* cls_ptr = nullptr;
        if (!SehHelpers::SafeReadPtr(&obj->ClassPrivate, &cls_ptr) || !cls_ptr) return false;
        const int32_t offset = FindPropertyOffset(reinterpret_cast<UStruct*>(cls_ptr), prop_name);
        if (offset < 0 || offset > 0x10000) return false;
        return SehHelpers::SafeCopyBytes(reinterpret_cast<uint8_t*>(obj) + offset, value, len);
    }

    bool ReadPropertyBytes(const UObject* obj, const std::string& prop_name, void* out_buf, size_t len) const {
        if (!obj || !out_buf || len == 0) return false;
        void* cls_ptr = nullptr;
        if (!SehHelpers::SafeReadPtr(&obj->ClassPrivate, &cls_ptr) || !cls_ptr) return false;
        const int32_t offset = FindPropertyOffset(reinterpret_cast<UStruct*>(cls_ptr), prop_name);
        if (offset < 0 || offset > 0x10000) return false;
        return SehHelpers::SafeCopyBytes(out_buf, reinterpret_cast<const uint8_t*>(obj) + offset, len);
    }

    bool InvokeProcessEvent(UObject* obj, UFunction* fn, void* params) const {
        if (!obj || !fn || !ProcessEventAddr_) return false;
        return SehHelpers::SafeCallProcessEvent(reinterpret_cast<ProcessEventFn>(ProcessEventAddr_), obj, fn, params);
    }

    bool InvokeNamedFunction(UObject* obj, const std::string& fn_full_name, void* params = nullptr) const {
        if (!obj || !ProcessEventAddr_) return false;
        UFunction* fn = FindFunction(fn_full_name);
        if (!fn) return false;
        return InvokeProcessEvent(obj, fn, params);
    }

    std::string ResolveFName(const FName& name) const {
        if (!GNamesAddr_ || name.ComparisonIndex <= 0) return "";
        char buf[516]{};
        size_t len = 0;
        if (SehHelpers::SafeResolveFNameToBuffer(
                GNamesAddr_, name.ComparisonIndex, Caps_.uses_fname_pool, buf, sizeof(buf), &len)) {
            return std::string(buf, len);
        }
        return "";
    }

    std::string GetObjectName(const UObject* obj) const {
        if (!obj) return "";
        FName fname{};
        if (!SehHelpers::SafeCopyBytes(&fname, &obj->NamePrivate, sizeof(fname))) return "";
        return ResolveFName(fname);
    }

    std::string GetObjectFullName(const UObject* obj) const {
        if (!obj) return "";
        std::string result = GetObjectName(obj);
        if (result.empty()) return "";
        const UObject* outer = nullptr;
        void* outer_ptr = nullptr;
        if (!SehHelpers::SafeReadPtr(&obj->OuterPrivate, &outer_ptr)) return result;
        outer = reinterpret_cast<const UObject*>(outer_ptr);
        for (int depth = 0; outer && depth < 16; ++depth) {
            const std::string outer_name = GetObjectName(outer);
            if (outer_name.empty()) break;
            result = outer_name + "." + result;
            if (!SehHelpers::SafeReadPtr(&outer->OuterPrivate, &outer_ptr)) break;
            outer = reinterpret_cast<const UObject*>(outer_ptr);
        }
        return result;
    }

    bool WriteRuntimeDiagnosticsJson(const char* preferred_path = "runtime_diagnostics.json") const {
        std::ostringstream out;
        out << "{\n"
            << "  \"initialized\": " << (Initialized_ ? "true" : "false") << ",\n"
            << "  \"build_version\": \"" << BuildVersion_ << "\",\n"
            << "  \"era_id\": \"" << Caps_.era_id << "\",\n"
            << "  \"replay_driver_available\": " << (DemoNetDriverAvailable_ ? "true" : "false") << ",\n"
            << "  \"uses_fproperty\": " << (Caps_.uses_fproperty ? "true" : "false") << ",\n"
            << "  \"uses_fname_pool\": " << (Caps_.uses_fname_pool ? "true" : "false") << ",\n"
            << "  \"image_base\": \"0x" << std::hex << ImageBase_ << "\",\n"
            << "  \"image_size\": \"0x" << ImageSize_ << "\",\n"
            << "  \"gobjects\": \"0x" << GObjectsAddr_ << "\",\n"
            << "  \"gnames\": \"0x" << GNamesAddr_ << "\",\n"
            << "  \"process_event\": \"0x" << ProcessEventAddr_ << std::dec << "\"\n"
            << "}\n";
        const std::string json = out.str();

        std::ofstream f(preferred_path, std::ios::out | std::ios::trunc);
        if (f.is_open()) {
            f << json;
            return f.good();
        }
        char local_app[MAX_PATH] = {};
        if (GetEnvironmentVariableA("LOCALAPPDATA", local_app, MAX_PATH) > 0) {
            const std::string dir = std::string(local_app) + "\\ProjectR";
            CreateDirectoryA(dir.c_str(), nullptr);
            const std::string fallback = dir + "\\runtime_diagnostics.json";
            std::ofstream ff(fallback, std::ios::out | std::ios::trunc);
            if (ff.is_open()) {
                ff << json;
                return ff.good();
            }
        }
        return false;
    }

private:
    ReflectionResolver() = default;

    UObject* FindObjectByFullNameUnlocked(const std::string& full_name) const {
        if (auto it = CachedObjects_.find(full_name); it != CachedObjects_.end()) {
            return it->second;
        }
        const int32_t count = GetObjectCount();
        for (int32_t i = 0; i < count; ++i) {
            UObject* obj = GetObjectByIndex(i);
            if (!obj) continue;
            if (GetObjectFullName(obj) == full_name || GetObjectName(obj) == full_name) {
                CachedObjects_[full_name] = obj;
                return obj;
            }
        }
        return nullptr;
    }

    uintptr_t FindPattern(const char* pattern) const {
        if (!ImageBase_ || !ImageSize_ || !pattern) return 0;
        std::vector<int> bytes;
        const char* p = pattern;
        while (*p) {
            if (*p == ' ') { ++p; continue; }
            if (*p == '?') {
                bytes.push_back(-1);
                ++p;
                if (*p == '?') ++p;
            } else if (std::isxdigit(static_cast<unsigned char>(*p))) {
                char* next = nullptr;
                const unsigned long val = std::strtoul(p, &next, 16);
                if (next == p) break;
                bytes.push_back(static_cast<int>(val & 0xFF));
                p = next;
            } else {
                ++p;
            }
        }
        if (bytes.empty()) return 0;
        return SehHelpers::SafeScanBytes(ImageBase_, ImageSize_, bytes.data(), bytes.size());
    }

    uintptr_t ImageBase_ = 0;
    size_t ImageSize_ = 0;
    uintptr_t GObjectsAddr_ = 0;
    uintptr_t GNamesAddr_ = 0;
    uintptr_t ProcessEventAddr_ = 0;
    bool Initialized_ = false;
    bool DemoNetDriverAvailable_ = false;
    std::string BuildVersion_ = "44.10";
    EraCapabilities Caps_{};
    mutable std::mutex CacheMtx_;
    mutable std::unordered_map<std::string, UObject*> CachedObjects_;
};

// ============================================================================
// McpLoadoutApplier — Era-safe cosmetic application behind SEH + EraCapabilities
// ============================================================================
struct LoadoutSlotRequest {
    std::string character_id;
    std::string backpack_id;
    std::string pickaxe_id;
    std::string glider_id;
    std::string contrail_id;
    std::string wrap_id;
    std::string kicks_id;
    std::string sidekick_id;
    std::vector<std::string> emotes;
    std::vector<std::string> jam_tracks;
};

struct LoadoutApplyResult {
    uint32_t slots_applied = 0;
    uint32_t slots_skipped_era = 0;
    uint32_t slots_missing_asset = 0;
};

class McpLoadoutApplier {
public:
    static LoadoutApplyResult ApplyToPlayerState(UObject* player_state,
                                                 const LoadoutSlotRequest& req,
                                                 const EraCapabilities& caps) {
        LoadoutApplyResult res{};
        if (!player_state) return res;
        auto& ref = ReflectionResolver::Instance();
        if (!ref.IsInitialized()) return res;

        auto apply_slot = [&](bool supported, const char* prop_name, const std::string& asset_name) {
            if (asset_name.empty()) return;
            if (!supported) {
                ++res.slots_skipped_era;
                return;
            }
            UObject* asset = ref.FindObjectByFullName(asset_name);
            if (!asset) {
                ++res.slots_missing_asset;
                return;
            }
            if (ref.WritePropertyBytes(player_state, prop_name, &asset, sizeof(asset))) {
                ++res.slots_applied;
            } else {
                ++res.slots_missing_asset;
            }
        };

        apply_slot(true, "CharacterPartOverride", req.character_id);
        apply_slot(caps.supports_back_bling, "BackpackItemDef", req.backpack_id);
        apply_slot(true, "PickaxeItemDef", req.pickaxe_id);
        apply_slot(true, "GliderItemDef", req.glider_id);
        apply_slot(caps.supports_contrails, "SkyDiveContrailItemDef", req.contrail_id);
        apply_slot(caps.supports_wraps, "PrimaryItemWrapDef", req.wrap_id);
        apply_slot(caps.supports_kicks, "ShoesItemDef", req.kicks_id);
        apply_slot(caps.supports_sidekicks, "SidekickItemDef", req.sidekick_id);

        if (caps.supports_jam_tracks && !req.jam_tracks.empty()) {
            apply_slot(true, "PrimaryJamTrackDef", req.jam_tracks[0]);
        } else if (!req.jam_tracks.empty()) {
            ++res.slots_skipped_era;
        }

        // Notify replication so connected clients receive the updated pawn appearance.
        if (res.slots_applied > 0) {
            (void)ref.InvokeNamedFunction(player_state, "ApplyCharacterCustomization");
        }
        return res;
    }
};

} // namespace ProjectR::UE5

namespace ProjectR::Server {

enum class GamePlaylistMode : uint8_t {
    BattleRoyale,
    ZeroBuild,
    Reload,
    OG,
    Blitz,
    LateGame,
    LiveEventAstronomical,
    Winterfest,
    Fortnitemares,
    PartyRoyale,
    Creative,
    SaveTheWorld
};

enum class StwMissionType : uint8_t {
    None,
    FightTheStorm,
    RetrieveTheData,
    RideTheLightning,
    DeliverTheBomb,
    EvacuateTheShelter,
    DestroyTheEncampments,
    RescueTheSurvivors,
    StormShieldDefense,
    Endurance,
    Ventures,
    Dungeons,
    MythicStormKing
};

enum class MskPhase : uint8_t {
    Inactive,
    CrystalPhase,
    HornBreakPhase,
    MeteorStormPhase,
    FinalEnragePhase,
    Defeated
};

enum class MatchPhase : uint8_t {
    WaitingForPlayers,
    Warmup,
    BusDrop,
    InMatch,
    EndGame,
    PostMatch
};

struct MatchConfig {
    uint16_t udp_port = 7777;
    uint32_t tick_rate_hz = 60;
    uint32_t team_size = 1;       // 1=Solo, 2=Duo, 3=Trio, 4=Squad
    bool auto_fill = false;
    bool late_game = false;
    bool bubble_builds = false;
    bool simple_building = false;
    bool auto_reset_builds_1v1 = false;
    uint32_t bot_count = 99;
    std::string bind_host = "127.0.0.1";
    std::string account_id = "ProjectR_OfflineUser";
    std::string match_id;
    std::string playlist_id = "Playlist_DefaultSolo";
    std::string build_version = "44.10";
};

struct MatchRewardPayload {
    std::string account_id = "ProjectR_OfflineUser";
    std::string match_id;
    std::string mode;
    uint32_t eliminations = 0;
    bool victory_royale = false;
    bool crown_win = false;
    uint32_t creative_minutes = 0;
    bool stw_mission_completed = false;
    uint64_t xp_earned = 0;
    int32_t gold_bars_delta = 0;
    uint32_t quests_progressed = 0;
    std::string stw_mission_type;
    std::string stw_zone;
    bool msk_mythic_cache = false;
    std::string playlist_id;
};

struct OutpostSnapshot {
    std::string account_id;
    std::string theater_id = "theater0";
    uint32_t structure_count = 0;
    uint32_t trap_count = 0;
    double avg_trap_durability = 1.0;
    std::string serialized_state_json = "{}";
};

struct StormPhaseConfig {
    uint32_t phase_index = 0;
    double target_radius = 18000.0;
    double shrink_duration_sec = 60.0;
    double hold_duration_sec = 30.0;
    double damage_per_sec = 1.0;
    bool moving_zone = false;
    bool storm_surge_active = false;
};

struct SpriteEntityState {
    uint32_t sprite_id = 0;
    std::string template_id; // e.g. WID_Sprite_Air, WID_Sprite_Water, ESD_Sprite_Shrine
    uint8_t mastery_level = 1; // 1..5
    uint32_t dust_amount = 0;
    bool extracted = false;
    ProjectR::UE5::FVector location{};
};

class GameModeManager {
public:
    static GameModeManager& Instance();
    bool Start(const MatchConfig& cfg);
    bool Start(uint16_t udp_port, uint32_t tick_rate_hz);
    void Stop();
    void SetPlaylist(const std::string& playlist_id);
    void SetBuildVersion(const std::string& version);
    void SetLateGame(bool enabled);
    void SetBubbleBuilds(bool enabled);
    void SetSimpleBuilding(bool enabled);
    void SetAutoResetBuilds1v1(bool enabled);
    void SetTeamConfig(uint32_t team_size, bool auto_fill);
    void TriggerMatchEnd(bool victory, uint32_t eliminations, bool crown_win = false);
    std::string CurrentBuildVersion() const;
    std::string CurrentPlaylist() const;
    GamePlaylistMode CurrentMode() const;
    MatchPhase CurrentPhase() const;
    double StormRadius() const;
    uint32_t StormPhaseIndex() const;
    uint32_t TickRate() const;
    uint64_t TickCount() const;
    bool IsLateGame() const;
    bool IsBubbleBuilds() const;
    bool IsSimpleBuilding() const;
    bool IsReloadRebootEnabled() const;
    bool IsBuildingEnabled() const;
    bool IsOvershieldEnabled() const;
    uint32_t TeamSize() const;
    uint32_t AssignTeamForPlayer(uint32_t player_index) const;
    std::string ActiveMatchId() const;
    std::string ActiveAccountId() const;

private:
    GameModeManager() = default;
    void TickLoop();
    void InitializeMatchWorld(const ProjectR::UE5::EraCapabilities& caps);
    void AdvanceStormPhase(double dt, double match_seconds);
    void EnsurePlayersPossessedAndLoadoutApplied(const ProjectR::UE5::EraCapabilities& caps);
    void PopulateEraLootAndShrines(const ProjectR::UE5::EraCapabilities& caps);
    void ApplyReplicationOptimizations(uint32_t active_actor_count);
    void PerformPostMatchCleanup();
};

class BotManager {
public:
    static BotManager& Instance();
    void ConfigureBotFill(uint32_t count);
    uint32_t ActiveBotCount() const;
    void SpawnBotsForMatch(bool late_game, bool is_stw);
    void SpawnBotsForMatch();
    void SpawnHireableNpcAndBosses(const ProjectR::UE5::EraCapabilities& caps);
    void SpawnHuskWave(uint32_t wave_number, StwMissionType mission_type, uint32_t power_level);
    bool SpawnCustomHuskGroup(const std::string& husk_type, uint32_t power_level, uint32_t count);
    void ClearHusks();
    void TickBots(double delta_seconds, double safe_radius, bool is_stw);
    void TickBots(double delta_seconds);
    void ClearAll();
};

struct StwSurvivor {
    uint32_t survivor_id = 0;
    std::string display_name;
    bool rescued = false;
    double health = 100.0;
};

struct StwLootPickup {
    uint32_t pickup_id = 0;
    std::string kind;
    std::string template_id;
    uint32_t amount = 1;
    bool collected = false;
};

class StwManager {
public:
    static StwManager& Instance();
    bool ConfigureMission(const std::string& playlist_id, uint32_t power_level = 140);
    bool IsActive() const;
    StwMissionType MissionType() const;
    MskPhase CurrentMskPhase() const;
    uint32_t ActiveWave() const;
    double ObjectiveTimerSeconds() const;
    double ObjectiveHealth() const;
    bool CollectBluGlo(uint32_t amount);
    bool ActivatePylon(const std::string& pylon_kind);
    uint32_t SpawnSurvivor(const std::string& display_name = "");
    uint32_t SpawnSurvivorsForMission();
    bool RescueSurvivor(uint32_t survivor_id);
    uint32_t ActiveSurvivorCount() const;
    uint32_t RescuedSurvivorCount() const;
    std::vector<StwSurvivor> SurvivorsSnapshot() const;
    uint32_t SpawnLootPickup(const std::string& kind, const std::string& template_id, uint32_t amount = 1);
    bool CollectLoot(uint32_t pickup_id);
    uint32_t ActiveLootCount() const;
    uint32_t CollectedLootCount() const;
    std::vector<StwLootPickup> LootSnapshot() const;
    bool CraftSchematic(const std::string& template_id, uint32_t durability = 100);
    bool PlaceTrap(const std::string& trap_id, uint32_t durability = 60);
    bool GiveMaterial(const std::string& material_id, uint32_t amount);
    bool SetWave(uint32_t wave);
    uint32_t SkipWave();
    bool ResetBase(const std::string& account_id);
    bool StartMskEncounter();
    void SetAbilityCooldownsEnabled(bool enabled);
    void SetInfiniteEnergy(bool infinite);
    void SetPowerLevelOverride(uint32_t power_level);
    bool AbilityCooldownsEnabled() const;
    bool InfiniteEnergyEnabled() const;
    uint32_t EffectivePowerLevel() const;
    void TickMission(double delta_seconds);
    bool ReplicateFounderItemEffects(const std::string& template_id);
    bool CommitOutpostAndRewards(bool victory, const std::string& account_id);
    void Reset();
};

class ServerShield {
public:
    static ServerShield& Instance();
    bool AuthorizeAdminSecret(const std::string& secret);
    ProjectR::UE5::FVector HandlePlayerHello(const std::string& player_id,
                                               const ProjectR::UE5::FVector& server_spawn,
                                               double now_seconds);
    bool SyncAuthoritativePosition(const std::string& player_id,
                                   const ProjectR::UE5::FVector& pos,
                                   double now_seconds,
                                   uint64_t tick);
    bool ApproveRespawn(const std::string& player_id,
                        const ProjectR::UE5::FVector& server_spawn,
                        double now_seconds,
                        uint64_t tick);
    bool ValidateAuthoritativeStep(const std::string& player_id,
                                   const ProjectR::UE5::FVector& next_pos,
                                   double now_seconds,
                                   uint64_t tick);
    bool ValidatePlayerMovement(const std::string& player_id,
                                const ProjectR::UE5::FVector& prev_pos,
                                const ProjectR::UE5::FVector& next_pos,
                                double delta_seconds);
    bool ValidateFireRate(const std::string& player_id,
                          double seconds_since_last_shot,
                          double min_weapon_interval);
    bool ValidateFireRateForWeapon(const std::string& player_id,
                                   const std::string& weapon_id,
                                   double seconds_since_last_shot);
    bool GetLastKnownPosition(const std::string& player_id,
                              ProjectR::UE5::FVector& out_pos,
                              double& out_last_move_time,
                              uint64_t& out_tick) const;
    uint64_t BlockedViolations() const;
};

class RewardReporter {
public:
    static RewardReporter& Instance();
    bool PostMatchReward(const MatchRewardPayload& payload);
    bool PostOutpostSnapshot(const OutpostSnapshot& snapshot);
    bool PostCampaignCraftedInventory(const std::string& payload_json);
    bool PostGameplayProgress(const std::string& account_id,
                              int32_t gold_bars_delta,
                              const std::string& quest_id,
                              uint32_t increment);
    bool PostVoiceRoomNotify(const std::string& match_id, const std::string& account_id);
    bool PutCreativeIsland(const std::string& account_id,
                           uint8_t slot_index,
                           const std::string& island_json);
    bool GetCreativeIsland(const std::string& account_id,
                           uint8_t slot_index,
                           std::string& out_json);
    bool GetCreativeMnemonic(const std::string& mnemonic, std::string& out_json);
};

} // namespace ProjectR::Server
