#include "McpLoadoutApplier.hpp"
#include "../portal/EmotePlayback.hpp"

#include <algorithm>
#include <cctype>
#include <sstream>

#ifdef _WIN32
#include "../../ue5_reflection.hpp"
#include <winhttp.h>
#endif

namespace ProjectR::Commands {

namespace {

std::string ToLowerAscii(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
        return static_cast<char>(std::tolower(c));
    });
    return s;
}

std::string TrimAscii(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && std::isspace(static_cast<unsigned char>(s[start]))) ++start;
    size_t end = s.size();
    while (end > start && std::isspace(static_cast<unsigned char>(s[end - 1]))) --end;
    return s.substr(start, end - start);
}

std::string EscapeJson(const std::string& input) {
    std::string out;
    out.reserve(input.size() + 8);
    for (char c : input) {
        switch (c) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default: out += c; break;
        }
    }
    return out;
}

std::string NormalizeLookupKey(const std::string& raw) {
    std::string key;
    key.reserve(raw.size());
    for (unsigned char c : raw) {
        if (std::isalnum(c)) {
            key.push_back(static_cast<char>(std::tolower(c)));
        }
    }
    return key;
}

#ifdef _WIN32
bool DefaultWinHttpPost(const std::string& path,
                        const std::string& json_body,
                        std::string* out_response) {
    HINTERNET session = WinHttpOpen(L"ProjectR-GameServer/44.10",
                                    WINHTTP_ACCESS_TYPE_NO_PROXY,
                                    WINHTTP_NO_PROXY_NAME,
                                    WINHTTP_NO_PROXY_BYPASS,
                                    0);
    if (!session) return false;

    wchar_t host_buf[128] = L"127.0.0.1";
    const DWORD host_len = GetEnvironmentVariableW(L"PROJECTR_HOST", host_buf, 128);
    const wchar_t* target_host = (host_len > 0 && host_len < 128) ? host_buf : L"127.0.0.1";

    INTERNET_PORT target_port = 3551;
    char port_buf[16]{};
    const DWORD port_len = GetEnvironmentVariableA("PROJECTR_HTTP_PORT", port_buf, 16);
    if (port_len > 0 && port_len < 16) {
        const int parsed = std::atoi(port_buf);
        if (parsed > 0 && parsed <= 65535) {
            target_port = static_cast<INTERNET_PORT>(parsed);
        }
    }

    HINTERNET connect = WinHttpConnect(session, target_host, target_port, 0);
    if (!connect) {
        WinHttpCloseHandle(session);
        return false;
    }

    const std::wstring wpath(path.begin(), path.end());
    HINTERNET request = WinHttpOpenRequest(connect,
                                           L"POST",
                                           wpath.c_str(),
                                           nullptr,
                                           WINHTTP_NO_REFERER,
                                           WINHTTP_DEFAULT_ACCEPT_TYPES,
                                           0);
    if (!request) {
        WinHttpCloseHandle(connect);
        WinHttpCloseHandle(session);
        return false;
    }

    std::wstring headers = L"Content-Type: application/json\r\n";
    wchar_t secret_buf[256]{};
    const DWORD secret_len = GetEnvironmentVariableW(L"PROJECTR_ADMIN_SECRET", secret_buf, 256);
    if (secret_len > 0 && secret_len < 256) {
        headers += L"X-ProjectR-Admin-Secret: ";
        headers += secret_buf;
        headers += L"\r\n";
    }

    BOOL sent = WinHttpSendRequest(request,
                                   headers.c_str(),
                                   static_cast<DWORD>(-1L),
                                   const_cast<char*>(json_body.data()),
                                   static_cast<DWORD>(json_body.size()),
                                   static_cast<DWORD>(json_body.size()),
                                   0);
    DWORD status_code = 0;
    DWORD status_size = sizeof(status_code);
    BOOL ok = FALSE;
    if (sent && WinHttpReceiveResponse(request, nullptr)) {
        ok = WinHttpQueryHeaders(
            request,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX,
            &status_code,
            &status_size,
            WINHTTP_NO_HEADER_INDEX);
        if (ok && out_response) {
            out_response->clear();
            DWORD avail = 0;
            while (WinHttpQueryDataAvailable(request, &avail) && avail > 0) {
                std::string chunk(avail, '\0');
                DWORD read = 0;
                if (WinHttpReadData(request, chunk.data(), avail, &read) && read > 0) {
                    out_response->append(chunk.data(), read);
                } else {
                    break;
                }
            }
        }
    }

    WinHttpCloseHandle(request);
    WinHttpCloseHandle(connect);
    WinHttpCloseHandle(session);
    return ok == TRUE && status_code >= 200 && status_code < 300;
}
#endif

} // namespace

McpLoadoutApplier::McpLoadoutApplier() {
#ifdef _WIN32
    backend_post_ = DefaultWinHttpPost;
#endif
}

McpLoadoutApplier& McpLoadoutApplier::Instance() {
    static McpLoadoutApplier inst;
    return inst;
}

void McpLoadoutApplier::SetBackendTransport(BackendPostFn fn) {
    std::lock_guard<std::mutex> lock(mtx_);
    backend_post_ = std::move(fn);
}

void McpLoadoutApplier::ResetForTests() {
    std::lock_guard<std::mutex> lock(mtx_);
    active_loadouts_.clear();
    presets_.clear();
#ifdef _WIN32
    backend_post_ = DefaultWinHttpPost;
#else
    backend_post_ = nullptr;
#endif
}

bool McpLoadoutApplier::IsSafeIdentifier(const std::string& value, size_t max_len) {
    if (value.empty() || value.size() > max_len) return false;
    for (unsigned char c : value) {
        if (!(std::isalnum(c) || c == '_' || c == '-' || c == ':' || c == '.')) {
            return false;
        }
    }
    return true;
}

bool IsPurgedTemplateId(const std::string& raw) {
    const std::string lower = ToLowerAscii(raw);
    if (lower.empty()) return true;
    const char* blocked[] = {
        "tbd", "placeholder", "t_icon_ph", "_ph_", "missing_icon",
        "do_not_use", "donotship", "do_not_ship", "unreleased", "scrapped",
        "removed", "encrypted", "staging", "cutcontent", "unfinished",
        "deprecated", "devonly", "dev_only", "dev_", "test_", "qa_",
        "debug_", "test_god", "pickaxe_dev", "debug_blaster", "prototype",
        "stw.unobtainable", "rainbow_crystal", "spectrolite", "moonglow",
        "vindertech_mechanical", "tier_06", "_t06",
        "cid_npc_", "bid_npc_", "character_npc_", "eid_npc_", "ioguard_",
        "husk_", "mistmonster_", "miniboss_", "mutant_",
    };
    for (const char* tok : blocked) {
        // Preserve legitimate Festival Jam Tracks that use sid_placeholder_*
        if (std::string(tok) == "placeholder" &&
            lower.rfind("sparkssong:", 0) == 0 &&
            lower.find("sid_placeholder_") != std::string::npos) {
            continue;
        }
        if (lower.find(tok) != std::string::npos) {
            return true;
        }
    }
    if (lower.size() >= 4 && lower.compare(lower.size() - 4, 4, "_npc") == 0) {
        return true;
    }
    return false;
}

std::string SafeFallbackForSlot(const std::string& slot) {
    if (slot == "Character") return "AthenaCharacter:CID_028_Athena_Commando_F";
    if (slot == "Backpack") return "AthenaBackpack:BID_004_BlackKnight";
    if (slot == "Pickaxe") return "AthenaPickaxe:Pickaxe_Lockjaw";
    if (slot == "Glider") return "AthenaGlider:Glider_Warthog";
    if (slot == "Dance") return "AthenaDance:EID_Floss";
    if (slot == "ItemWrap") return "AthenaItemWrap:Wrap_201_CatBurglar";
    if (slot == "Shoes") return "CosmeticShoes:Shoes_AtlasBrightAttire";
    if (slot == "Sidekick") return "CosmeticCompanion:Companion_Louis";
    if (slot == "JamTrack") return "SparksSong:sid_placeholder_649";
    return "AthenaCharacter:CID_028_Athena_Commando_F";
}

bool McpLoadoutApplier::IsSandboxAllowedAsset(const std::string& template_id) {
    const std::string lower = ToLowerAscii(template_id);
    if (lower.empty()) return false;
    // Allow raw unreleased, NPC, TBD, cinematic, Kicks, Sidekick, and custom variant defs
    // strictly inside explicit Sandbox mode — CleanAll remains blocked by IsPurgedTemplateId.
    const char* sandbox_tokens[] = {
        "cid_npc_", "cid_tbd_", "cid_boss_", "_cine", "cinematic",
        "character_", "shoes_", "cosmeticshoes:", "cosmeticcompanion:",
        "companion_", "sidekick_", "eid_", "pickaxe_", "glider_",
        "wrap_", "backpack_", "bid_", "sparkssong:", "sparks_",
    };
    for (const char* tok : sandbox_tokens) {
        if (lower.find(tok) != std::string::npos) return true;
    }
    return false;
}

std::string McpLoadoutApplier::SafeDisplayLabel(const std::string& template_id,
                                                const std::string& maybe_display_name) {
    const std::string clean = TrimAscii(maybe_display_name);
    if (!clean.empty() && ToLowerAscii(clean) != "null" && ToLowerAscii(clean) != "none") {
        return clean;
    }
    return ExtractBareTemplateId(template_id);
}

std::string McpLoadoutApplier::NormalizeCosmeticSlot(const std::string& raw_slot) {
    const std::string low = ToLowerAscii(TrimAscii(raw_slot));
    if (low == "character" || low == "skin" || low == "outfit") return "Character";
    if (low == "backpack" || low == "backbling" || low == "bb") return "Backpack";
    if (low == "pickaxe" || low == "harvestingtool" || low == "axe") return "Pickaxe";
    if (low == "glider") return "Glider";
    if (low == "contrail" || low == "skydivecontrail") return "SkyDiveContrail";
    if (low == "dance" || low == "emote") return "Dance";
    if (low == "wrap" || low == "itemwrap") return "ItemWrap";
    if (low == "loadingscreen") return "LoadingScreen";
    if (low == "musicpack" || low == "music") return "MusicPack";
    if (low == "shoes" || low == "kicks") return "Shoes";
    if (low == "sidekick" || low == "companion") return "Sidekick";
    if (low == "jamtrack" || low == "track") return "JamTrack";
    return "Character";
}

std::string McpLoadoutApplier::ExtractBareTemplateId(const std::string& template_id) {
    const size_t colon = template_id.find(':');
    return (colon == std::string::npos) ? template_id : template_id.substr(colon + 1);
}

std::string McpLoadoutApplier::ResolveCosmeticTemplateId(const std::string& normalized_slot,
                                                         const std::string& raw_query) {
    const std::string q = TrimAscii(raw_query);
    if (q.empty()) return "";
    if (q.find(':') != std::string::npos) {
        return q;
    }

    const std::string key = NormalizeLookupKey(q);
    if (normalized_slot == "Character") {
        if (key == "renegaderaider" || key == "renegade") return "AthenaCharacter:CID_028_Athena_Commando_F";
        if (key == "aerialassaulttrooper" || key == "aerial") return "AthenaCharacter:CID_017_Athena_Commando_M";
        if (key == "skulltrooper" || key == "purpleskull") return "AthenaCharacter:CID_030_Athena_Commando_M_Halloween";
        if (key == "ghoultrooper" || key == "pinkghoul") return "AthenaCharacter:CID_029_Athena_Commando_F_Halloween";
        if (key == "blackknight") return "AthenaCharacter:CID_035_Athena_Commando_M_Medieval";
        if (key == "galaxy") return "AthenaCharacter:CID_175_Athena_Commando_M_Celestial";
        if (key == "ikonik") return "AthenaCharacter:CID_313_Athena_Commando_M_KpopFashion";
        if (key == "wildcat") return "AthenaCharacter:CID_757_Athena_Commando_f_Wildcat";
        if (key == "roseteamleader" || key == "rtl") return "AthenaCharacter:CID_096_Athena_Commando_F_Founder";
        if (key == "warpaint") return "AthenaCharacter:CID_095_Athena_Commando_M_Founder";
        if (key == "midas") return "AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar";
        if (key == "goldenmidas" || key == "midasgold") return "AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold";
        if (key == "omega") return "AthenaCharacter:CID_116_Athena_Commando_M_CarbideBlack";
        if (key == "travisscott") return "AthenaCharacter:CID_703_Athena_Commando_M_Cyclone";
        if (q.rfind("CID_", 0) == 0 || q.rfind("Character_", 0) == 0) {
            return "AthenaCharacter:" + q;
        }
        return q;
    }
    if (normalized_slot == "Backpack") {
        if (key == "blackshield") return "AthenaBackpack:BID_004_BlackKnight";
        if (key == "ghostportal" || key == "purpleportal") return "AthenaBackpack:BID_105_GhostPortal";
        if (key == "galacticdisc") return "AthenaBackpack:BID_138_Celestial";
        if (key == "skirmish") return "AthenaBackpack:BID_033_FounderFemale";
        if (key == "pursuit") return "AthenaBackpack:BID_032_FounderMale";
        if (q.rfind("BID_", 0) == 0 || q.rfind("Backpack_", 0) == 0) {
            return "AthenaBackpack:" + q;
        }
        return q;
    }
    if (normalized_slot == "Pickaxe") {
        if (key == "raidersrevenge") return "AthenaPickaxe:Pickaxe_Lockjaw";
        if (key == "reaperscythe" || key == "reaper") return "AthenaPickaxe:Pickaxe_ID_012_District";
        if (key == "starwand") return "AthenaPickaxe:Pickaxe_ID_178_StarWand";
        if (key == "minty" || key == "merrymintaxe") return "AthenaPickaxe:Pickaxe_ID_294_CandyCane";
        if (key == "axehammer") return "AthenaPickaxe:Pickaxe_ID_019_T7";
        if (q.rfind("Pickaxe_", 0) == 0 || q.rfind("DefaultPickaxe", 0) == 0) {
            return "AthenaPickaxe:" + q;
        }
        return q;
    }
    if (normalized_slot == "Dance") {
        if (key == "floss") return "AthenaDance:EID_Floss";
        if (key == "takethel") return "AthenaDance:EID_TakeTheL";
        if (key == "scenario") return "AthenaDance:EID_KPopDance03";
        if (key == "griddy" || key == "getgriddy") return "AthenaDance:EID_Griddy";
        if (key == "bestmates") return "AthenaDance:EID_BestMates";
        if (key == "orangejustice") return "AthenaDance:EID_GoodVibes";
        if (q.rfind("EID_", 0) == 0) {
            return "AthenaDance:" + q;
        }
        return q;
    }
    if (normalized_slot == "Glider" && (q.rfind("Glider_", 0) == 0 || q.rfind("Umbrella_", 0) == 0 || q.rfind("Founder", 0) == 0)) {
        return "AthenaGlider:" + q;
    }
    return q;
}

bool McpLoadoutApplier::PostBackendJson(const std::string& path,
                                        const std::string& json_body,
                                        std::string* out_response) const {
    BackendPostFn fn;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        fn = backend_post_;
    }
    if (!fn) return false;
    return fn(path, json_body, out_response);
}

bool McpLoadoutApplier::ApplyLoadoutToUe5(const LockerLoadoutState& loadout,
                                          const std::string& build_version,
                                          const std::string& trigger_emote) const {
#ifdef _WIN32
    auto& ref = ProjectR::UE5::ReflectionResolver::Instance();
    if (!ref.IsInitialized()) return false;

    ProjectR::UE5::UObject* pc = ref.FindObjectByFullName("FortPlayerControllerAthena");
    if (!pc) return false;
    ProjectR::UE5::UObject* ps = nullptr;
    (void)ref.ReadPropertyBytes(pc, "PlayerState", &ps, sizeof(ps));
    if (!ps) return false;

    // Initialize the AbilitySystemComponent before cosmetics and emotes so local offline
    // and Creative showcase pawns can play emote montages.
    ProjectR::UE5::UObject* pawn = nullptr;
    (void)ref.ReadPropertyBytes(pc, "Pawn", &pawn, sizeof(pawn));
    if (pawn) {
        (void)ref.InvokeNamedFunction(pawn, "InitializeAbilitySystem");
    }

    ProjectR::UE5::LoadoutSlotRequest req;
    req.character_id = ExtractBareTemplateId(loadout.character_id);
    req.backpack_id = ExtractBareTemplateId(loadout.backpack_id);
    req.pickaxe_id = ExtractBareTemplateId(loadout.pickaxe_id);
    req.glider_id = ExtractBareTemplateId(loadout.glider_id);
    req.contrail_id = ExtractBareTemplateId(loadout.contrail_id);
    req.wrap_id = ExtractBareTemplateId(loadout.wrap_id);
    req.kicks_id = ExtractBareTemplateId(loadout.kicks_id);
    req.sidekick_id = ExtractBareTemplateId(loadout.sidekick_id);
    for (const auto& e : loadout.emotes) {
        if (!e.empty()) req.emotes.push_back(ExtractBareTemplateId(e));
    }
    for (const auto& jt : loadout.jam_tracks) {
        if (!jt.empty()) req.jam_tracks.push_back(ExtractBareTemplateId(jt));
    }

    const auto caps = ProjectR::UE5::ResolveEraCapabilities(build_version);
    const auto applied = ProjectR::UE5::McpLoadoutApplier::ApplyToPlayerState(ps, req, caps);

    bool emote_played = false;
    if (!trigger_emote.empty()) {
        const std::string emote_bare = ExtractBareTemplateId(trigger_emote);
        if (ProjectR::UE5::UObject* emote_def = ref.FindObjectByFullName(emote_bare)) {
            // ServerPlayEmoteItem(FortItemDefinition* EmoteAsset, float RandomNumber) takes a
            // params struct, not the asset pointer itself.
            auto server_params = ProjectR::UE5::MakeServerPlayEmoteItemParams(emote_def, 0.0f);
            emote_played = ref.InvokeNamedFunction(pc, "ServerPlayEmoteItem", &server_params);
            if (!emote_played && pawn) {
                auto local_params = ProjectR::UE5::MakePlayEmoteItemParams(emote_def);
                emote_played = ref.InvokeNamedFunction(pawn, "PlayEmoteItem", &local_params);
            }
        }
    }
    return applied.slots_applied > 0 || emote_played;
#else
    (void)loadout;
    (void)build_version;
    (void)trigger_emote;
    return false;
#endif
}

CosmeticSwapResult McpLoadoutApplier::ApplySlotAndSync(const std::string& account_id,
                                                       const std::string& slot,
                                                       const std::string& cosmetic_query,
                                                       const std::string& build_version,
                                                       const std::string& variant,
                                                       uint32_t slot_index,
                                                       bool allow_sandbox_unreleased) {
    CosmeticSwapResult res{};
    const std::string norm_slot = NormalizeCosmeticSlot(slot);
    res.slot = norm_slot;
    res.sandbox_unreleased_allowed = allow_sandbox_unreleased;

    std::string resolved = ResolveCosmeticTemplateId(norm_slot, cosmetic_query);
    if (resolved.empty() || !IsSafeIdentifier(resolved, 128)) {
        res.ok = false;
        res.message = "Invalid cosmetic identifier.";
        return res;
    }
    if (IsPurgedTemplateId(resolved)) {
        if (allow_sandbox_unreleased && IsSandboxAllowedAsset(resolved)) {
            // Preserve the raw sandbox templateId even when DisplayName/SmallPreviewImage are null.
            res.used_null_metadata_fallback = true;
            const std::string safe_label = SafeDisplayLabel(resolved, "");
            (void)safe_label;
        } else {
            resolved = SafeFallbackForSlot(norm_slot);
        }
    }
    res.resolved_template_id = resolved;

    const std::string acct = account_id.empty() ? "ProjectR_OfflineUser" : account_id;
    LockerLoadoutState updated_state;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto& loadout = active_loadouts_[acct];
        if (norm_slot == "Character") loadout.character_id = resolved;
        else if (norm_slot == "Backpack") loadout.backpack_id = resolved;
        else if (norm_slot == "Pickaxe") loadout.pickaxe_id = resolved;
        else if (norm_slot == "Glider") loadout.glider_id = resolved;
        else if (norm_slot == "SkyDiveContrail") loadout.contrail_id = resolved;
        else if (norm_slot == "ItemWrap") loadout.wrap_id = resolved;
        else if (norm_slot == "Shoes") loadout.kicks_id = resolved;
        else if (norm_slot == "Sidekick") loadout.sidekick_id = resolved;
        else if (norm_slot == "Dance") {
            if (loadout.emotes.size() < 6) loadout.emotes.resize(6);
            loadout.emotes[std::min<size_t>(slot_index, 5)] = resolved;
            loadout.active_emote_id = resolved;
        } else if (norm_slot == "JamTrack") {
            if (loadout.jam_tracks.size() < 8) loadout.jam_tracks.resize(8);
            loadout.jam_tracks[std::min<size_t>(slot_index, 7)] = resolved;
        }
        updated_state = loadout;
    }

    res.applied_native = ApplyLoadoutToUe5(
        updated_state,
        build_version,
        norm_slot == "Dance" ? resolved : "");

    std::ostringstream payload;
    payload << "{"
            << "\"account_id\":\"" << EscapeJson(acct) << "\","
            << "\"slot\":\"" << EscapeJson(norm_slot) << "\","
            << "\"cosmetic\":\"" << EscapeJson(resolved) << "\","
            << "\"slot_index\":" << slot_index;
    if (!variant.empty() && IsSafeIdentifier(variant, 96)) {
        payload << ",\"variant\":\"" << EscapeJson(variant) << "\"";
    }
    if (allow_sandbox_unreleased) {
        payload << ",\"sandbox_unreleased\":true";
    }
    payload << "}";

    std::string resp_body;
    res.synced_backend = PostBackendJson("/api/projectr/locker/equip", payload.str(), &resp_body);
    res.ok = true;
    res.message = "Equipped " + SafeDisplayLabel(resolved, "") + " to " + norm_slot +
                  (res.used_null_metadata_fallback ? " (sandbox null-safe)" : "") +
                  (res.synced_backend ? " (synced to backend)" : " (applied in-match)");
    return res;
}

PresetOpResult McpLoadoutApplier::SavePreset(const std::string& account_id,
                                             const std::string& preset_name) {
    PresetOpResult res{};
    res.action = "save";
    const std::string clean_name = TrimAscii(preset_name);
    if (!IsSafeIdentifier(clean_name, 64)) {
        res.ok = false;
        res.message = "Preset name must be 1-64 safe characters (A-Z, 0-9, _, -).";
        return res;
    }
    res.name = clean_name;

    const std::string acct = account_id.empty() ? "ProjectR_OfflineUser" : account_id;
    {
        std::lock_guard<std::mutex> lock(mtx_);
        const auto current = active_loadouts_[acct];
        presets_[acct][ToLowerAscii(clean_name)] = current;
        res.loadout = current;
    }

    std::ostringstream payload;
    payload << "{"
            << "\"account_id\":\"" << EscapeJson(acct) << "\","
            << "\"action\":\"save\","
            << "\"name\":\"" << EscapeJson(clean_name) << "\""
            << "}";
    res.synced_backend = PostBackendJson("/api/projectr/locker/presets", payload.str(), nullptr);
    res.ok = true;
    res.message = "Saved locker preset '" + clean_name + "'";
    return res;
}

PresetOpResult McpLoadoutApplier::LoadPreset(const std::string& account_id,
                                             const std::string& preset_name,
                                             const std::string& build_version) {
    PresetOpResult res{};
    res.action = "load";
    const std::string clean_name = TrimAscii(preset_name);
    if (!IsSafeIdentifier(clean_name, 64)) {
        res.ok = false;
        res.message = "Preset name must be 1-64 safe characters.";
        return res;
    }
    res.name = clean_name;

    const std::string acct = account_id.empty() ? "ProjectR_OfflineUser" : account_id;
    bool found_local = false;
    LockerLoadoutState loaded_state{};
    {
        std::lock_guard<std::mutex> lock(mtx_);
        auto acct_it = presets_.find(acct);
        if (acct_it != presets_.end()) {
            auto p_it = acct_it->second.find(ToLowerAscii(clean_name));
            if (p_it != acct_it->second.end()) {
                found_local = true;
                loaded_state = p_it->second;
                active_loadouts_[acct] = loaded_state;
            }
        }
    }

    std::ostringstream payload;
    payload << "{"
            << "\"account_id\":\"" << EscapeJson(acct) << "\","
            << "\"action\":\"load\","
            << "\"name\":\"" << EscapeJson(clean_name) << "\""
            << "}";
    std::string backend_resp;
    res.synced_backend = PostBackendJson("/api/projectr/locker/presets", payload.str(), &backend_resp);

    if (!found_local && !res.synced_backend) {
        res.ok = false;
        res.message = "Preset '" + clean_name + "' not found.";
        return res;
    }

    (void)ApplyLoadoutToUe5(loaded_state, build_version, "");
    res.loadout = loaded_state;
    res.ok = true;
    res.message = "Loaded locker preset '" + clean_name + "'";
    return res;
}

bool McpLoadoutApplier::SyncStwBackpackSpawn(const std::string& account_id,
                                             const std::string& template_id,
                                             uint32_t quantity,
                                             uint32_t power_level,
                                             const std::string& element,
                                             bool godroll) const {
    if (template_id.empty() || IsPurgedTemplateId(template_id)) return false;
    const std::string acct = account_id.empty() ? "ProjectR_OfflineUser" : account_id;
    std::ostringstream payload;
    payload << "{"
            << "\"account_id\":\"" << EscapeJson(acct) << "\","
            << "\"template_id\":\"" << EscapeJson(template_id) << "\","
            << "\"quantity\":" << quantity << ","
            << "\"power_level\":" << power_level << ","
            << "\"element\":\"" << EscapeJson(element.empty() ? "energy" : element) << "\","
            << "\"godroll\":" << (godroll ? "true" : "false")
            << "}";
    return PostBackendJson("/api/projectr/stw/backpack/spawn", payload.str(), nullptr);
}

LockerLoadoutState McpLoadoutApplier::GetActiveLoadout(const std::string& account_id) const {
    const std::string acct = account_id.empty() ? "ProjectR_OfflineUser" : account_id;
    std::lock_guard<std::mutex> lock(mtx_);
    auto it = active_loadouts_.find(acct);
    return (it != active_loadouts_.end()) ? it->second : LockerLoadoutState{};
}

bool McpLoadoutApplier::ApplyStoredLoadoutNative(const std::string& account_id,
                                                 const std::string& build_version) const {
    return ApplyLoadoutToUe5(GetActiveLoadout(account_id), build_version, "");
}

} // namespace ProjectR::Commands
