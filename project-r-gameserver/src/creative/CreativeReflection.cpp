#include "CreativeReflection.hpp"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <cstring>

namespace ProjectR::Creative {

namespace {

std::string ToLowerTrimmed(const std::string& in) {
    size_t start = 0;
    while (start < in.size() && std::isspace(static_cast<unsigned char>(in[start]))) ++start;
    size_t end = in.size();
    while (end > start && std::isspace(static_cast<unsigned char>(in[end - 1]))) --end;
    std::string out = in.substr(start, end - start);
    for (char& ch : out) {
        ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
    }
    return out;
}

bool TryParseBoolText(const std::string& val, bool& out) {
    const std::string lower = ToLowerTrimmed(val);
    if (lower == "true" || lower == "1" || lower == "yes" || lower == "on" || lower == "enabled") {
        out = true;
        return true;
    }
    if (lower == "false" || lower == "0" || lower == "no" || lower == "off" || lower == "disabled") {
        out = false;
        return true;
    }
    return false;
}

bool TryParseVec3Text(const std::string& val, CreativeVec3& out) {
    // Supports "(X=1.0,Y=2.0,Z=3.0)" or "1.0,2.0,3.0"
    double parsed[3]{0.0, 0.0, 0.0};
    int count = 0;
    const char* p = val.c_str();
    while (*p && count < 3) {
        if (*p == '-' || *p == '+' || std::isdigit(static_cast<unsigned char>(*p))) {
            char* end_ptr = nullptr;
            const double v = std::strtod(p, &end_ptr);
            if (end_ptr != p) {
                parsed[count++] = v;
                p = end_ptr;
                continue;
            }
        }
        ++p;
    }
    if (count == 3) {
        out = {parsed[0], parsed[1], parsed[2]};
        return true;
    }
    return false;
}

void ParseMajorMinorLocal(const std::string& version, uint32_t& out_major, uint32_t& out_minor) {
    out_major = 44;
    out_minor = 10;
    if (version.empty()) return;
    if ((version[0] == 'O' || version[0] == 'o') &&
        (version.size() >= 2 && (version[1] == 'T' || version[1] == 't'))) {
        out_major = 0;
        out_minor = static_cast<uint32_t>(std::atoi(version.c_str() + 2));
        return;
    }
    const char* p = version.c_str();
    if (*p == 'v' || *p == 'V') ++p;
    out_major = static_cast<uint32_t>(std::strtoul(p, nullptr, 10));
    const char* dot = std::strchr(p, '.');
    out_minor = dot ? static_cast<uint32_t>(std::strtoul(dot + 1, nullptr, 10)) : 0;
}

} // namespace

CreativeEventRoutingMode DetermineEventRoutingMode(const std::string& build_version) {
    uint32_t major = 0;
    uint32_t minor = 0;
    ParseMajorMinorLocal(build_version, major, minor);
    (void)minor;
    if (major < 7) {
        return CreativeEventRoutingMode::None;
    }
    // Ch1 S7 (v7.00) through Ch3 S3 (v21.50) use Channels 1-300; Ch3 S4 (v22.00+) use Direct Binding.
    if (major <= 21) {
        return CreativeEventRoutingMode::Channels;
    }
    return CreativeEventRoutingMode::DirectBinding;
}

CreativeReflectionBridge& CreativeReflectionBridge::Instance() {
    static CreativeReflectionBridge inst;
    return inst;
}

bool CreativeReflectionBridge::InitializeForBuild(const std::string& build_version) {
    std::lock_guard<std::mutex> lock(mtx_);
    build_version_ = build_version.empty() ? "44.10" : build_version;
    ParseMajorMinorLocal(build_version_, major_, minor_);
    uses_fproperty_ = (major_ >= 12);
    uses_double_vectors_ = (major_ >= 19);
    routing_mode_ = DetermineEventRoutingMode(build_version_);

    class_cache_.clear();
    func_cache_.clear();
    classes_ = ResolvedCreativeClassSet{};

#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (!resolver.IsInitialized()) {
        resolver.InitializeRuntime(build_version_);
    }
    if (!resolver.IsInitialized()) {
        return false;
    }

    auto resolve_uclass = [&](const char* name) -> ProjectR::UE5::UClass* {
        if (!name) return nullptr;
        ProjectR::UE5::UObject* obj = resolver.FindObjectByFullName(name);
        auto* cls = reinterpret_cast<ProjectR::UE5::UClass*>(obj);
        if (cls) {
            class_cache_[name] = cls;
        }
        return cls;
    };

    classes_.portal_cls = resolve_uclass("FortAthenaCreativePortal");
    classes_.creative_volume_cls = resolve_uclass("FortCreativeVolume");
    classes_.volume_manager_cls = resolve_uclass("FortVolumeManager");
    classes_.editing_tool_cls = resolve_uclass("FortWeap_EditingTool");
    classes_.move_tool_cls = resolve_uclass("FortCreativeMoveTool");
    classes_.playset_def_cls = resolve_uclass("FortPlaysetItemDefinition");
    classes_.minigame_cls = resolve_uclass("FortMinigame");
    classes_.minigame_settings_cls = resolve_uclass("FortMinigameSettingsBuilding");
    classes_.device_prop_cls = resolve_uclass("FortCreativeDeviceProp");
    classes_.property_override_cls = resolve_uclass("FortPropertyOverrideComponent");
    classes_.channel_manager_cls = resolve_uclass("FortCreativeChannelManager");
    classes_.event_router_cls = resolve_uclass("FortCreativeEventRouterComponent");
    return true;
#else
    return major_ >= 7;
#endif
}

void CreativeReflectionBridge::Reset() {
    std::lock_guard<std::mutex> lock(mtx_);
    class_cache_.clear();
    func_cache_.clear();
    classes_ = ResolvedCreativeClassSet{};
}

ProjectR::UE5::UClass* CreativeReflectionBridge::ResolveClass(const char* class_name) {
    if (!class_name) return nullptr;
    std::lock_guard<std::mutex> lock(mtx_);
    if (auto it = class_cache_.find(class_name); it != class_cache_.end()) {
        return it->second;
    }
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (!resolver.IsInitialized()) return nullptr;
    auto* cls = reinterpret_cast<ProjectR::UE5::UClass*>(resolver.FindObjectByFullName(class_name));
    if (cls) {
        class_cache_[class_name] = cls;
    }
    return cls;
#else
    return nullptr;
#endif
}

ProjectR::UE5::UFunction* CreativeReflectionBridge::ResolveFunction(const char* full_or_short_name) {
    if (!full_or_short_name) return nullptr;
    std::lock_guard<std::mutex> lock(mtx_);
    if (auto it = func_cache_.find(full_or_short_name); it != func_cache_.end()) {
        return it->second;
    }
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (!resolver.IsInitialized()) return nullptr;
    ProjectR::UE5::UFunction* fn = resolver.FindFunction(full_or_short_name);
    if (fn) {
        func_cache_[full_or_short_name] = fn;
    }
    return fn;
#else
    return nullptr;
#endif
}

ProjectR::UE5::UObject* CreativeReflectionBridge::ResolveObject(const char* full_or_short_name) {
    if (!full_or_short_name) return nullptr;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (!resolver.IsInitialized()) return nullptr;
    return resolver.FindObjectByFullName(full_or_short_name);
#else
    return nullptr;
#endif
}

CreativePropertyDescriptor CreativeReflectionBridge::ResolveProperty(ProjectR::UE5::UStruct* struct_ptr,
                                                                     const std::string& prop_name) {
    CreativePropertyDescriptor desc{};
    desc.name = prop_name;
    desc.is_fproperty = uses_fproperty_;
    if (!struct_ptr || prop_name.empty()) return desc;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    desc.offset = resolver.FindPropertyOffset(struct_ptr, prop_name);
#endif
    return desc;
}

bool CreativeReflectionBridge::SafeProcessEvent(ProjectR::UE5::UObject* obj,
                                                const std::string& function_name,
                                                void* params) {
    if (!obj || function_name.empty()) return false;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (!resolver.IsInitialized()) return false;
    ProjectR::UE5::UFunction* fn = ResolveFunction(function_name.c_str());
    if (!fn) return false;
    return resolver.InvokeProcessEvent(obj, fn, params);
#else
    (void)params;
    return false;
#endif
}

bool CreativeReflectionBridge::WriteBool(ProjectR::UE5::UObject* obj, const std::string& prop_name, bool value) {
    if (!obj) return false;
#ifdef _WIN32
    const uint8_t v = value ? 1 : 0;
    return ProjectR::UE5::ReflectionResolver::Instance().WritePropertyBytes(obj, prop_name, &v, sizeof(v));
#else
    (void)prop_name;
    (void)value;
    return false;
#endif
}

bool CreativeReflectionBridge::ReadBool(const ProjectR::UE5::UObject* obj,
                                        const std::string& prop_name,
                                        bool& out_val) {
    if (!obj) return false;
#ifdef _WIN32
    uint8_t v = 0;
    if (!ProjectR::UE5::ReflectionResolver::Instance().ReadPropertyBytes(obj, prop_name, &v, sizeof(v))) {
        return false;
    }
    out_val = (v != 0);
    return true;
#else
    (void)prop_name;
    (void)out_val;
    return false;
#endif
}

bool CreativeReflectionBridge::WriteInt32(ProjectR::UE5::UObject* obj,
                                          const std::string& prop_name,
                                          int32_t value) {
    if (!obj) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().WritePropertyBytes(
        obj, prop_name, &value, sizeof(value));
#else
    (void)prop_name;
    (void)value;
    return false;
#endif
}

bool CreativeReflectionBridge::ReadInt32(const ProjectR::UE5::UObject* obj,
                                         const std::string& prop_name,
                                         int32_t& out_val) {
    if (!obj) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().ReadPropertyBytes(
        obj, prop_name, &out_val, sizeof(out_val));
#else
    (void)prop_name;
    (void)out_val;
    return false;
#endif
}

bool CreativeReflectionBridge::WriteFloat(ProjectR::UE5::UObject* obj,
                                          const std::string& prop_name,
                                          float value) {
    if (!obj) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().WritePropertyBytes(
        obj, prop_name, &value, sizeof(value));
#else
    (void)prop_name;
    (void)value;
    return false;
#endif
}

bool CreativeReflectionBridge::ReadFloat(const ProjectR::UE5::UObject* obj,
                                         const std::string& prop_name,
                                         float& out_val) {
    if (!obj) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().ReadPropertyBytes(
        obj, prop_name, &out_val, sizeof(out_val));
#else
    (void)prop_name;
    (void)out_val;
    return false;
#endif
}

bool CreativeReflectionBridge::WritePtr(ProjectR::UE5::UObject* obj,
                                        const std::string& prop_name,
                                        void* ptr_value) {
    if (!obj) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().WritePropertyBytes(
        obj, prop_name, &ptr_value, sizeof(ptr_value));
#else
    (void)prop_name;
    (void)ptr_value;
    return false;
#endif
}

bool CreativeReflectionBridge::ReadPtr(const ProjectR::UE5::UObject* obj,
                                       const std::string& prop_name,
                                       void** out_ptr) {
    if (!obj || !out_ptr) return false;
#ifdef _WIN32
    return ProjectR::UE5::ReflectionResolver::Instance().ReadPropertyBytes(
        obj, prop_name, out_ptr, sizeof(*out_ptr));
#else
    (void)prop_name;
    return false;
#endif
}

bool CreativeReflectionBridge::WriteVector(ProjectR::UE5::UObject* obj,
                                           const std::string& prop_name,
                                           const CreativeVec3& vec) {
    if (!obj) return false;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (uses_double_vectors_) {
        ProjectR::UE5::FVector v5{vec.x, vec.y, vec.z};
        return resolver.WritePropertyBytes(obj, prop_name, &v5, sizeof(v5));
    }
    ProjectR::UE5::FVector3f v4{
        static_cast<float>(vec.x),
        static_cast<float>(vec.y),
        static_cast<float>(vec.z),
    };
    return resolver.WritePropertyBytes(obj, prop_name, &v4, sizeof(v4));
#else
    (void)prop_name;
    (void)vec;
    return false;
#endif
}

bool CreativeReflectionBridge::ReadVector(const ProjectR::UE5::UObject* obj,
                                          const std::string& prop_name,
                                          CreativeVec3& out_vec) {
    if (!obj) return false;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (uses_double_vectors_) {
        ProjectR::UE5::FVector v5{};
        if (!resolver.ReadPropertyBytes(obj, prop_name, &v5, sizeof(v5))) return false;
        out_vec = {v5.X, v5.Y, v5.Z};
        return true;
    }
    ProjectR::UE5::FVector3f v4{};
    if (!resolver.ReadPropertyBytes(obj, prop_name, &v4, sizeof(v4))) return false;
    out_vec = {v4.X, v4.Y, v4.Z};
    return true;
#else
    (void)prop_name;
    (void)out_vec;
    return false;
#endif
}

bool CreativeReflectionBridge::WriteRotator(ProjectR::UE5::UObject* obj,
                                            const std::string& prop_name,
                                            const CreativeRot3& rot) {
    if (!obj) return false;
#ifdef _WIN32
    auto& resolver = ProjectR::UE5::ReflectionResolver::Instance();
    if (uses_double_vectors_) {
        ProjectR::UE5::FRotator r5{rot.pitch, rot.yaw, rot.roll};
        return resolver.WritePropertyBytes(obj, prop_name, &r5, sizeof(r5));
    }
    struct FRotator3f {
        float Pitch;
        float Yaw;
        float Roll;
    } r4{static_cast<float>(rot.pitch), static_cast<float>(rot.yaw), static_cast<float>(rot.roll)};
    return resolver.WritePropertyBytes(obj, prop_name, &r4, sizeof(r4));
#else
    (void)prop_name;
    (void)rot;
    return false;
#endif
}

bool CreativeReflectionBridge::ImportPropertyText(ProjectR::UE5::UObject* obj,
                                                  const std::string& prop_name,
                                                  const std::string& text_value) {
    if (!obj || prop_name.empty()) return false;

    bool bval = false;
    if (TryParseBoolText(text_value, bval)) {
        if (WriteBool(obj, prop_name, bval)) return true;
    }

    CreativeVec3 vec{};
    if (TryParseVec3Text(text_value, vec)) {
        if (WriteVector(obj, prop_name, vec)) return true;
    }

    char* end_int = nullptr;
    const long ival = std::strtol(text_value.c_str(), &end_int, 10);
    if (end_int != text_value.c_str() && *end_int == '\0') {
        if (WriteInt32(obj, prop_name, static_cast<int32_t>(ival))) return true;
    }

    char* end_flt = nullptr;
    const float fval = std::strtof(text_value.c_str(), &end_flt);
    if (end_flt != text_value.c_str() && *end_flt == '\0') {
        if (WriteFloat(obj, prop_name, fval)) return true;
    }

    if (!text_value.empty() && text_value[0] == '/') {
        if (ProjectR::UE5::UObject* asset = ResolveObject(text_value.c_str())) {
            if (WritePtr(obj, prop_name, asset)) return true;
        }
    }

    return false;
}

} // namespace ProjectR::Creative
