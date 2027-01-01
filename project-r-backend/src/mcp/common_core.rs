use chrono::Utc;
use project_r_shared::{AccountVault, McpItem, StwFounderTier};
use serde_json::json;

pub const XRAY_TICKET_TEMPLATE: &str = "AccountResource:currency_xrayllama";

pub fn ensure_common_core_currencies(vault: &mut AccountVault) {
    let now = Utc::now();
    let Some(cc) = vault.profiles.get_mut("common_core") else {
        return;
    };
    cc.items
        .entry("Currency:MtxPurchased".to_string())
        .and_modify(|item| item.quantity = vault.vbucks)
        .or_insert_with(|| McpItem {
            template_id: "Currency:MtxPurchased".to_string(),
            attributes: json!({ "platform": "Shared" }),
            quantity: vault.vbucks,
        });
    for template_id in ["Currency:MtxGiveaway", "Currency:MtxComplimentary"] {
        cc.items
            .entry(template_id.to_string())
            .or_insert_with(|| McpItem {
                template_id: template_id.to_string(),
                attributes: json!({ "platform": "Shared" }),
                quantity: 0,
            });
    }
    cc.items
        .entry(XRAY_TICKET_TEMPLATE.to_string())
        .or_insert_with(|| McpItem {
            template_id: XRAY_TICKET_TEMPLATE.to_string(),
            attributes: json!({ "item_seen": true }),
            quantity: 1500,
        });
    cc.updated = now;
}

pub fn get_xray_tickets(vault: &AccountVault) -> i64 {
    vault
        .profiles
        .get("common_core")
        .and_then(|cc| cc.items.get(XRAY_TICKET_TEMPLATE))
        .map(|item| item.quantity)
        .unwrap_or(0)
}

pub fn add_vbucks_and_xray(vault: &mut AccountVault, vbucks_delta: i64, xray_delta: i64) {
    vault.vbucks = (vault.vbucks + vbucks_delta).clamp(0, crate::shop_ai::MAX_VBUCKS);
    ensure_common_core_currencies(vault);
    if let Some(cc) = vault.profiles.get_mut("common_core") {
        if let Some(mtx) = cc.items.get_mut("Currency:MtxPurchased") {
            mtx.quantity = vault.vbucks;
        }
        if let Some(xray) = cc.items.get_mut(XRAY_TICKET_TEMPLATE) {
            xray.quantity = (xray.quantity + xray_delta).max(0);
        }
        cc.rvn += 1;
        cc.command_revision += 1;
        cc.updated = Utc::now();
    }
}

pub fn grant_founder_entitlement(vault: &mut AccountVault, tier: StwFounderTier) {
    ensure_common_core_currencies(vault);
    let Some(cc) = vault.profiles.get_mut("common_core") else {
        return;
    };
    let entitlement_id = format!("Entitlement:stw_founder_{}", tier.as_str());
    cc.items.insert(
        entitlement_id.clone(),
        McpItem {
            template_id: entitlement_id,
            attributes: json!({
                "entitlementType": "Founder",
                "tier": tier.as_str(),
                "label": tier.label(),
                "item_seen": true
            }),
            quantity: 1,
        },
    );
    if let Some(attrs) = cc.stats.get_mut("attributes").and_then(|v| v.as_object_mut()) {
        attrs.insert("stw_founder_tier".to_string(), json!(tier.as_str()));
    }
    cc.rvn += 1;
    cc.command_revision += 1;
    cc.updated = Utc::now();
}
