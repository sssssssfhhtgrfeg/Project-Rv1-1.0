#pragma once

#include <cstddef>
#include <cstdint>
#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#ifdef _WIN32
#include "../../ue5_reflection.hpp"
#else
#include "../../gameplay_data.hpp"
namespace ProjectR::UE5 {
struct UObject {
    void** VTable = nullptr;
    int32_t ObjectFlags = 0;
    int32_t InternalIndex = 0;
    void* ClassPrivate = nullptr;
    int32_t NameIndex = 0;
    int32_t NameNumber = 0;
    UObject* OuterPrivate = nullptr;
};
struct UStruct : public UObject {
    UStruct* SuperStruct = nullptr;
};
struct UClass : public UStruct {};
struct UFunction : public UStruct {
    uint32_t FunctionFlags = 0;
    uint16_t RepOffset = 0;
    uint8_t NumParms = 0;
    uint16_t ParmsSize = 0;
    void* ExecFunc = nullptr;
};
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
} // namespace ProjectR::UE5
#endif

namespace ProjectR::Creative {

enum class CreativeEventRoutingMode : uint8_t {
    None = 0,
    Channels = 1,       // Ch1 S7 (v7.00) - Ch3 S3 (v21.50): Channels 1..300
    DirectBinding = 2,  // Ch3 S4 (v22.00) - Ch7/Infinite (v44.10+): Direct Event Binding
};

enum class CreativePropertyKind : uint8_t {
    Unknown = 0,
    Bool,
    Int32,
    Float,
    Double,
    String,
    Vector,
    Rotator,
    ObjectRef,
};

struct CreativePropertyDescriptor {
    std::string name;
    int32_t offset = -1;
    int32_t element_size = 0;
    bool is_fproperty = true;
    void* raw_property_ptr = nullptr;
};

struct ResolvedCreativeClassSet {
    ProjectR::UE5::UClass* portal_cls = nullptr;
    ProjectR::UE5::UClass* creative_volume_cls = nullptr;
    ProjectR::UE5::UClass* volume_manager_cls = nullptr;
    ProjectR::UE5::UClass* editing_tool_cls = nullptr;
    ProjectR::UE5::UClass* move_tool_cls = nullptr;
    ProjectR::UE5::UClass* playset_def_cls = nullptr;
    ProjectR::UE5::UClass* minigame_cls = nullptr;
    ProjectR::UE5::UClass* minigame_settings_cls = nullptr;
    ProjectR::UE5::UClass* device_prop_cls = nullptr;
    ProjectR::UE5::UClass* property_override_cls = nullptr;
    ProjectR::UE5::UClass* channel_manager_cls = nullptr;
    ProjectR::UE5::UClass* event_router_cls = nullptr;
};

struct CreativeVec3 {
    double x = 0.0;
    double y = 0.0;
    double z = 0.0;
};

struct CreativeRot3 {
    double pitch = 0.0;
    double yaw = 0.0;
    double roll = 0.0;
};

class CreativeReflectionBridge {
public:
    static CreativeReflectionBridge& Instance();

    bool InitializeForBuild(const std::string& build_version);
    void Reset();

    const std::string& BuildVersion() const noexcept { return build_version_; }
    uint32_t MajorVersion() const noexcept { return major_; }
    uint32_t MinorVersion() const noexcept { return minor_; }
    bool UsesFProperty() const noexcept { return uses_fproperty_; }
    bool UsesDoubleVectors() const noexcept { return uses_double_vectors_; }
    CreativeEventRoutingMode EventRoutingMode() const noexcept { return routing_mode_; }
    const ResolvedCreativeClassSet& Classes() const noexcept { return classes_; }

    ProjectR::UE5::UClass* ResolveClass(const char* class_name);
    ProjectR::UE5::UFunction* ResolveFunction(const char* full_or_short_name);
    ProjectR::UE5::UObject* ResolveObject(const char* full_or_short_name);

    CreativePropertyDescriptor ResolveProperty(ProjectR::UE5::UStruct* struct_ptr,
                                               const std::string& prop_name);

    bool SafeProcessEvent(ProjectR::UE5::UObject* obj,
                          const std::string& function_name,
                          void* params = nullptr);

    bool WriteBool(ProjectR::UE5::UObject* obj, const std::string& prop_name, bool value);
    bool ReadBool(const ProjectR::UE5::UObject* obj, const std::string& prop_name, bool& out_val);

    bool WriteInt32(ProjectR::UE5::UObject* obj, const std::string& prop_name, int32_t value);
    bool ReadInt32(const ProjectR::UE5::UObject* obj, const std::string& prop_name, int32_t& out_val);

    bool WriteFloat(ProjectR::UE5::UObject* obj, const std::string& prop_name, float value);
    bool ReadFloat(const ProjectR::UE5::UObject* obj, const std::string& prop_name, float& out_val);

    bool WritePtr(ProjectR::UE5::UObject* obj, const std::string& prop_name, void* ptr_value);
    bool ReadPtr(const ProjectR::UE5::UObject* obj, const std::string& prop_name, void** out_ptr);

    // Automatically translates between UE4 float[3] (FVector3f) and UE5 double[3] (LWC FVector).
    bool WriteVector(ProjectR::UE5::UObject* obj, const std::string& prop_name, const CreativeVec3& vec);
    bool ReadVector(const ProjectR::UE5::UObject* obj, const std::string& prop_name, CreativeVec3& out_vec);

    bool WriteRotator(ProjectR::UE5::UObject* obj, const std::string& prop_name, const CreativeRot3& rot);

    // Cross-era property import: routes through FProperty::ImportText_Direct (UE 4.25+/UE5)
    // or UProperty::ImportText (UE 4.10-4.24) when native vtables exist, and updates primitive
    // reflected fields safely using dynamic FindPropertyOffset + SEH guards.
    bool ImportPropertyText(ProjectR::UE5::UObject* obj,
                            const std::string& prop_name,
                            const std::string& text_value);

private:
    CreativeReflectionBridge() = default;

    std::string build_version_ = "44.10";
    uint32_t major_ = 44;
    uint32_t minor_ = 10;
    bool uses_fproperty_ = true;
    bool uses_double_vectors_ = true;
    CreativeEventRoutingMode routing_mode_ = CreativeEventRoutingMode::DirectBinding;
    ResolvedCreativeClassSet classes_{};
    mutable std::mutex mtx_;
    std::unordered_map<std::string, ProjectR::UE5::UClass*> class_cache_;
    std::unordered_map<std::string, ProjectR::UE5::UFunction*> func_cache_;
};

CreativeEventRoutingMode DetermineEventRoutingMode(const std::string& build_version);

} // namespace ProjectR::Creative
